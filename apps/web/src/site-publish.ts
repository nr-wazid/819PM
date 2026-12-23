import { siteManifestSchema } from "@sbp/contracts";
import type { SiteReleaseRecord, UnitOfWorkContext } from "@sbp/database";
import { recordReleaseAssetUsages } from "./media-usage";
import { evaluateSetupCompletion } from "./setup";

export interface ScheduledSiteActivation {
  readonly scheduleId: string;
  readonly action: "publish" | "unpublish" | "expire";
  readonly scope: "page" | "site";
  readonly pageKey: string | null;
  readonly locale: string | null;
}

export type SitePublishActivationResult =
  | { readonly status: "stale_generation"; readonly currentGeneration: number }
  | { readonly status: "release_missing" }
  | { readonly status: "release_not_ready"; readonly state: string }
  | {
      readonly status: "ok";
      readonly release: SiteReleaseRecord;
      readonly generation: number;
      readonly previousReleaseId: string | null;
      readonly changed: boolean;
    };

export async function activatePreparedSiteRelease(
  tx: UnitOfWorkContext,
  input: {
    releaseId: string;
    baseGeneration: number;
    at: number;
    traceId: string;
    actorKey: string;
    appUrl: string;
    scheduled?: ScheduledSiteActivation;
  },
): Promise<SitePublishActivationResult> {
  const outcome = await tx.site.activateRelease({
    releaseId: input.releaseId,
    baseGeneration: input.baseGeneration,
    at: input.at,
  });
  if (outcome.status === "stale_generation") {
    return { status: "stale_generation", currentGeneration: outcome.currentGeneration };
  }
  if (outcome.status === "release_missing") return { status: "release_missing" };
  if (outcome.status === "release_not_ready") {
    return { status: "release_not_ready", state: outcome.state };
  }
  const release = outcome.release;
  const rawManifest = await tx.site.getReleaseManifest(release.id);
  const parsedManifest = rawManifest ? siteManifestSchema.safeParse(rawManifest) : null;
  if (parsedManifest?.success) {
    await recordReleaseAssetUsages(tx, release.id, parsedManifest.data, input.at);
  }
  const changed = outcome.previousReleaseId !== release.id;
  if (!changed) {
    return {
      status: "ok",
      release,
      generation: outcome.generation,
      previousReleaseId: outcome.previousReleaseId,
      changed: false,
    };
  }
  const change: Record<string, unknown> = {
    releaseId: release.id,
    generation: outcome.generation,
    baseReleaseId: outcome.previousReleaseId,
    digest: release.digest,
  };
  if (input.scheduled) {
    change.scheduled = true;
    change.scheduleId = input.scheduled.scheduleId;
    change.action = input.scheduled.action;
    change.scope = input.scheduled.scope;
    change.pageKey = input.scheduled.pageKey;
    change.locale = input.scheduled.locale;
  } else {
    change.rolledBack = true;
  }
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "site.published",
    targetKey: `site_release:${release.id}`,
    outcome: "success",
    change,
    trace: input.traceId,
    at: input.at,
  });
  await tx.outbox.append({
    aggregateType: "site",
    aggregateId: "live",
    streamSequence: outcome.generation,
    eventType: "site.published",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: {
      releaseId: release.id,
      generation: outcome.generation,
      ...(input.scheduled
        ? {
            scheduled: true,
            scheduleId: input.scheduled.scheduleId,
            action: input.scheduled.action,
            scope: input.scheduled.scope,
          }
        : {}),
    },
    availableAt: input.at,
  });
  await tx.jobs.enqueue({
    kind: "search.reindex",
    dedupeKey: `search.reindex:public:site:${release.id}:gen:${outcome.generation}`,
    dueAt: input.at,
    payload: {
      audience: "public",
      reason: input.scheduled ? "site.scheduled" : "site.activated",
    },
    trace: input.traceId,
    now: input.at,
  });
  await evaluateSetupCompletion(tx, {
    appUrl: input.appUrl,
    at: input.at,
    traceId: input.traceId,
    actorKey: input.actorKey,
    releaseId: release.id,
  });
  return {
    status: "ok",
    release,
    generation: outcome.generation,
    previousReleaseId: outcome.previousReleaseId,
    changed: true,
  };
}
