import { siteManifestSchema } from "@sbp/contracts";
import {
  buildPublicSearchProjection,
  buildStaffSearchProjection,
  contactSearchProjection,
  SEARCH_STAFF_DESTINATIONS,
} from "@sbp/core";
import type { ClaimedJob, DatabaseHandle, SearchAudience } from "@sbp/database";
import type { Logger } from "pino";
import type { WorkerMode } from "./runtime";

export type SearchJobStatus = "completed" | "lease_lost";

type TransactionContext = Parameters<Parameters<DatabaseHandle["transaction"]>[0]>[0];

interface SearchIndexRowInput {
  readonly subject: string;
  readonly locale: string;
  readonly projection: Record<string, unknown>;
}

async function emitIndexedEvent(
  tx: TransactionContext,
  input: {
    audience: SearchAudience;
    subject: string;
    locale: string;
    generation: number;
    trace: string;
    at: number;
  },
): Promise<void> {
  const aggregateType = "search_row";
  const aggregateId = `${input.audience}:${input.subject}:${input.locale}`;
  const streamSequence = await tx.outbox.nextStreamSequence(aggregateType, aggregateId);
  await tx.outbox.append({
    aggregateType,
    aggregateId,
    streamSequence,
    eventType: "search.indexed",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.trace,
    payload: {
      subject: input.subject,
      generation: input.generation,
      audience: input.audience,
      locale: input.locale,
    },
    availableAt: input.at,
  });
}

async function readPublicRows(tx: TransactionContext): Promise<SearchIndexRowInput[]> {
  const live = await tx.site.getLive();
  if (!live.releaseId) return [];
  const release = await tx.site.getRelease(live.releaseId);
  if (!release || release.state !== "active") return [];
  const raw = await tx.site.getReleaseManifest(live.releaseId);
  if (!raw) return [];
  const parsed = siteManifestSchema.safeParse(raw);
  if (!parsed.success) return [];
  const manifest = parsed.data;
  const rows: SearchIndexRowInput[] = [];
  for (const page of manifest.pages) {
    if (page.access !== "public") continue;
    const route = manifest.routes.find(
      (entry) => entry.locale === page.locale && entry.path === page.path && entry.kind === "page",
    );
    if (!route) continue;
    const projection = buildPublicSearchProjection({
      pageKey: page.pageKey,
      locale: page.locale,
      path: page.path,
      tree: page.tree,
    });
    rows.push({
      subject: projection.subject,
      locale: projection.locale,
      projection: { ...projection },
    });
  }
  rows.sort((a, b) => `${a.locale}:${a.subject}`.localeCompare(`${b.locale}:${b.subject}`));
  return rows;
}

async function readStaffRows(tx: TransactionContext): Promise<SearchIndexRowInput[]> {
  const locales = await tx.localization.listLocales();
  const rows: SearchIndexRowInput[] = [];
  for (const locale of locales) {
    for (const destination of SEARCH_STAFF_DESTINATIONS) {
      const projection = buildStaffSearchProjection(destination, locale.tag);
      rows.push({
        subject: projection.subject,
        locale: projection.locale,
        projection: { ...projection },
      });
    }
  }
  for (const contact of await tx.crm.listContacts()) {
    if (contact.state === "merged") continue;
    const channels = await tx.crm.listChannels(contact.id);
    for (const locale of locales) {
      rows.push({
        subject: `contact:${contact.id}`,
        locale: locale.tag,
        projection: contactSearchProjection({ contact, channels, locale: locale.tag }),
      });
    }
  }
  rows.sort((a, b) => `${a.locale}:${a.subject}`.localeCompare(`${b.locale}:${b.subject}`));
  return rows;
}

export async function processSearchReindexJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly logger: Logger;
}): Promise<SearchJobStatus> {
  const payload = input.claimed.job.payload;
  const audienceRaw = payload.audience === undefined ? "all" : payload.audience;
  if (audienceRaw !== "public" && audienceRaw !== "staff" && audienceRaw !== "all") {
    throw new Error("search.reindex job requires audience public, staff or all");
  }
  const audiences: SearchAudience[] = audienceRaw === "all" ? ["public", "staff"] : [audienceRaw];
  return input.database.transaction(async (tx) => {
    const locked = await tx.jobs.lockLeased({
      jobId: input.claimed.job.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!locked) {
      input.logger.warn(
        {
          event: "job.lease_lost",
          trace: input.claimed.job.trace,
          jobId: input.claimed.job.id,
          fence: input.claimed.job.fence,
          workerId: input.workerId,
          mode: input.mode,
        },
        "stale lease cannot finalize search reindex job",
      );
      return "lease_lost" as const;
    }
    for (const audience of audiences) {
      const state = await tx.search.getIndexState(audience);
      const generation = state.activeGeneration + 1;
      const rows = audience === "public" ? await readPublicRows(tx) : await readStaffRows(tx);
      await tx.search.replaceGeneration({
        audience,
        generation,
        rows,
        at: input.now,
      });
      for (const row of rows) {
        await emitIndexedEvent(tx, {
          audience,
          subject: row.subject,
          locale: row.locale,
          generation,
          trace: locked.trace,
          at: input.now,
        });
      }
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "search.reindexed",
        targetKey: `search_index:${audience}`,
        outcome: "success",
        change: {
          audience,
          generation,
          previousGeneration: state.activeGeneration,
          rowCount: rows.length,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
    }
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Job lease changed during search reindex finalization");
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: "ok",
    });
    input.logger.info(
      {
        event: "search.reindexed",
        trace: locked.trace,
        jobId: locked.id,
        audiences,
        workerId: input.workerId,
        mode: input.mode,
      },
      "search index rebuilt",
    );
    return "completed" as const;
  });
}

export async function processSearchUpdateJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly logger: Logger;
}): Promise<SearchJobStatus> {
  const payload = input.claimed.job.payload;
  const audience = payload.audience;
  const subject = typeof payload.subject === "string" ? payload.subject : "";
  const locale = typeof payload.locale === "string" ? payload.locale : "";
  if (audience !== "public" && audience !== "staff") {
    throw new Error("search.update job requires public or staff audience");
  }
  if (subject.length === 0 || locale.length === 0) {
    throw new Error("search.update job requires subject and locale");
  }
  return input.database.transaction(async (tx) => {
    const locked = await tx.jobs.lockLeased({
      jobId: input.claimed.job.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!locked) {
      input.logger.warn(
        {
          event: "job.lease_lost",
          trace: input.claimed.job.trace,
          jobId: input.claimed.job.id,
          fence: input.claimed.job.fence,
          workerId: input.workerId,
          mode: input.mode,
        },
        "stale lease cannot finalize search update job",
      );
      return "lease_lost" as const;
    }
    const generation = await tx.search.ensureActiveGeneration({
      audience,
      at: input.now,
    });
    let projection: Record<string, unknown> | null = null;
    if (audience === "public") {
      const rows = await readPublicRows(tx);
      projection =
        rows.find((row) => row.subject === subject && row.locale === locale)?.projection ?? null;
    } else {
      const destination = SEARCH_STAFF_DESTINATIONS.find((entry) => entry.id === subject);
      const locales = await tx.localization.listLocales();
      if (destination && locales.some((entry) => entry.tag === locale)) {
        projection = { ...buildStaffSearchProjection(destination, locale) };
      } else if (subject.startsWith("contact:") && locales.some((entry) => entry.tag === locale)) {
        const contact = await tx.crm.getContact(subject.slice("contact:".length));
        if (contact && contact.state !== "merged") {
          const channels = await tx.crm.listChannels(contact.id);
          projection = contactSearchProjection({ contact, channels, locale });
        }
      }
    }
    let action: "upsert" | "remove";
    if (projection) {
      await tx.search.upsertRow({
        audience,
        subject,
        locale,
        generation,
        projection,
        at: input.now,
      });
      action = "upsert";
    } else {
      await tx.search.deleteRow({ audience, subject, locale, generation });
      action = "remove";
    }
    await emitIndexedEvent(tx, {
      audience,
      subject,
      locale,
      generation,
      trace: locked.trace,
      at: input.now,
    });
    await tx.audit.append({
      actorKey: `worker:${input.workerId}`,
      action: "search.updated",
      targetKey: `search_row:${audience}:${subject}:${locale}`,
      outcome: "success",
      change: {
        audience,
        generation,
        action,
        mode: input.mode,
      },
      trace: locked.trace,
      at: input.now,
    });
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Job lease changed during search update finalization");
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: "ok",
    });
    input.logger.info(
      {
        event: "search.updated",
        trace: locked.trace,
        jobId: locked.id,
        audience,
        generation,
        action,
        workerId: input.workerId,
        mode: input.mode,
      },
      "search row updated",
    );
    return "completed" as const;
  });
}
