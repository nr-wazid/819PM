import { siteManifestSchema } from "@sbp/contracts";
import type { ClaimedJob, DatabaseHandle, SeoScanResult } from "@sbp/database";
import type { Logger } from "pino";
import type { WorkerMode } from "./runtime";

export type SeoScanStatus = "completed" | "lease_lost";

export async function processSeoScanJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly logger: Logger;
}): Promise<SeoScanStatus> {
  const payload = input.claimed.job.payload;
  const releaseId = typeof payload.releaseId === "string" ? payload.releaseId : "";
  const scanId = typeof payload.scanId === "string" ? payload.scanId : "";
  if (releaseId.length === 0 || scanId.length === 0) {
    throw new Error("seo.scan job requires releaseId and scanId");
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
        "stale lease cannot finalize seo scan job",
      );
      return "lease_lost" as const;
    }
    const release = await tx.site.getRelease(releaseId);
    const rawManifest = release ? await tx.site.getReleaseManifest(releaseId) : null;
    if (!release || !rawManifest) {
      throw new Error(`SEO scan release ${releaseId} is missing or unprepared`);
    }
    const parsed = siteManifestSchema.safeParse(rawManifest);
    if (!parsed.success) {
      throw new Error(`SEO scan release ${releaseId} manifest is invalid`);
    }
    const manifest = parsed.data;
    const entries: {
      url: string;
      result: SeoScanResult;
      detail: Record<string, unknown> | null;
    }[] = [];
    for (const route of manifest.routes) {
      const url = `${route.locale}:${route.path}`;
      if (route.kind === "redirect") {
        entries.push({
          url,
          result: "redirected",
          detail: { kind: "redirect", targetKey: route.targetKey },
        });
        continue;
      }
      const page = manifest.pages.find(
        (entry) => entry.locale === route.locale && entry.path === route.path,
      );
      if (!page) {
        entries.push({ url, result: "broken_internal", detail: { reason: "page_missing" } });
      } else if (page.access === "protected") {
        entries.push({
          url,
          result: "private",
          detail: { reason: "protected_page", pageKey: page.pageKey },
        });
      } else if (page.access === "password") {
        entries.push({
          url,
          result: "private",
          detail: { reason: "password_page", pageKey: page.pageKey },
        });
      } else {
        entries.push({
          url,
          result: "ok",
          detail: { kind: "page", pageKey: page.pageKey },
        });
      }
    }
    for (const page of manifest.pages) {
      const url = `${page.locale}:${page.path}`;
      const hasRoute = manifest.routes.some(
        (route) =>
          route.locale === page.locale && route.path === page.path && route.kind === "page",
      );
      if (!hasRoute && !entries.some((entry) => entry.url === url)) {
        entries.push({
          url,
          result: "broken_internal",
          detail: { reason: "route_missing", pageKey: page.pageKey },
        });
      }
    }
    entries.sort((a, b) => a.url.localeCompare(b.url));
    await tx.seo.insertScanBatch({
      releaseId,
      scanId,
      checkedAt: input.now,
      entries,
      at: input.now,
    });
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Job lease changed during seo scan finalization");
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: "ok",
    });
    await tx.audit.append({
      actorKey: `worker:${input.workerId}`,
      action: "seo.scanned",
      targetKey: `site_release:${releaseId}`,
      outcome: "success",
      change: {
        releaseId,
        scanId,
        urlCount: entries.length,
        okCount: entries.filter((entry) => entry.result === "ok").length,
        issueCount: entries.filter((entry) => entry.result !== "ok").length,
        mode: input.mode,
      },
      trace: locked.trace,
      at: input.now,
    });
    await tx.outbox.append({
      aggregateType: "seo_scan",
      aggregateId: scanId,
      streamSequence: 1,
      eventType: "seo.scanned",
      eventVersion: 1,
      occurredAt: input.now,
      trace: locked.trace,
      payload: { releaseId, scanId },
      availableAt: input.now,
    });
    input.logger.info(
      {
        event: "seo.scanned",
        trace: locked.trace,
        jobId: locked.id,
        releaseId,
        scanId,
        urlCount: entries.length,
        workerId: input.workerId,
        mode: input.mode,
      },
      "seo scan completed",
    );
    return "completed" as const;
  });
}
