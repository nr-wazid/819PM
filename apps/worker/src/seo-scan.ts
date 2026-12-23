import type { SiteManifest } from "@sbp/contracts";
import { siteManifestSchema } from "@sbp/contracts";
import {
  classifyRawLink,
  extractStudioLinks,
  planExternalChecks,
  resolveInternalLink,
  SEO_MAX_EXTERNAL_CHECKS,
  SEO_MAX_LINK_REFS_PER_SCAN,
} from "@sbp/core";
import type { ClaimedJob, DatabaseHandle, SeoLinkResult, SeoScanResult } from "@sbp/database";
import type { Logger } from "pino";
import type { WorkerMode } from "./runtime";

export type SeoScanStatus = "completed" | "lease_lost";

const EXTERNAL_TIMEOUT_MS = 2000;
const EXTERNAL_CONCURRENCY = 4;

interface PendingLinkFinding {
  readonly sourceUrl: string;
  readonly sourcePageKey: string;
  readonly sourceKind: "page" | "menu";
  readonly nodeIds: string[];
  readonly linkKind: "internal" | "external";
  readonly target: string;
  resolvedPath: string | null;
  result: SeoLinkResult | null;
  detail: Record<string, unknown> | null;
  readonly origin: string | null;
}

interface ExternalCheckOutcome {
  readonly result: "ok" | "broken_external" | "unreachable_external";
  readonly detail: Record<string, unknown>;
}

async function checkExternalTarget(url: string): Promise<ExternalCheckOutcome> {
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(EXTERNAL_TIMEOUT_MS),
      headers: { "user-agent": "ServiceBusinessPlatform-SEO-LinkCheck/1.0" },
    });
    const status = response.status;
    try {
      await response.body?.cancel();
    } catch {
      // Response bodies are never read or stored.
    }
    if (status >= 200 && status < 400) {
      return { result: "ok", detail: { httpStatus: status } };
    }
    if (status === 404 || status === 410) {
      return {
        result: "broken_external",
        detail: { httpStatus: status, reason: "http_not_found" },
      };
    }
    return {
      result: "unreachable_external",
      detail: { httpStatus: status, reason: "http_status" },
    };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return {
      result: "unreachable_external",
      detail: {
        reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network_error",
      },
    };
  }
}

async function runExternalChecks(
  urls: readonly string[],
): Promise<Map<string, ExternalCheckOutcome>> {
  const outcomes = new Map<string, ExternalCheckOutcome>();
  let cursor = 0;
  const workers = Array.from({ length: Math.min(EXTERNAL_CONCURRENCY, urls.length) }, async () => {
    while (cursor < urls.length) {
      const index = cursor;
      cursor += 1;
      const url = urls[index];
      if (url === undefined) continue;
      outcomes.set(url, await checkExternalTarget(url));
    }
  });
  await Promise.all(workers);
  return outcomes;
}

function routeEntriesForManifest(manifest: SiteManifest): {
  url: string;
  result: SeoScanResult;
  detail: Record<string, unknown> | null;
}[] {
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
      (route) => route.locale === page.locale && route.path === page.path && route.kind === "page",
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
  return entries;
}

export async function processSeoScanJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly logger: Logger;
  readonly appUrl?: string;
}): Promise<SeoScanStatus> {
  const payload = input.claimed.job.payload;
  const releaseId = typeof payload.releaseId === "string" ? payload.releaseId : "";
  const scanId = typeof payload.scanId === "string" ? payload.scanId : "";
  if (releaseId.length === 0 || scanId.length === 0) {
    throw new Error("seo.scan job requires releaseId and scanId");
  }

  // Read immutable release inputs before bounded external checks. No writes occur here.
  const preflight = await input.database.transaction(async (tx) => {
    const release = await tx.site.getRelease(releaseId);
    const rawManifest = release ? await tx.site.getReleaseManifest(releaseId) : null;
    if (!release || !rawManifest) {
      throw new Error(`SEO scan release ${releaseId} is missing or unprepared`);
    }
    const parsed = siteManifestSchema.safeParse(rawManifest);
    if (!parsed.success) {
      throw new Error(`SEO scan release ${releaseId} manifest is invalid`);
    }
    const approvedOrigins = (await tx.seo.listApprovedOrigins()).map((entry) => entry.origin);
    return { manifest: parsed.data, approvedOrigins };
  });

  const manifest = preflight.manifest;
  const approvedOrigins = preflight.approvedOrigins;
  const entries = routeEntriesForManifest(manifest);
  const findingsByKey = new Map<string, PendingLinkFinding>();
  let siteOrigin: string | undefined;
  if (input.appUrl) {
    try {
      const parsedSite = new URL(input.appUrl);
      if (parsedSite.protocol === "http:" || parsedSite.protocol === "https:") {
        siteOrigin = parsedSite.origin;
      }
    } catch {
      siteOrigin = undefined;
    }
  }

  const recordFinding = (inputFinding: {
    sourceUrl: string;
    sourcePageKey: string;
    sourceKind: "page" | "menu";
    nodeId: string;
    rawTarget: string;
    locale: string;
    sourcePath: string;
  }): void => {
    const key = `${inputFinding.sourceUrl}\u0000${inputFinding.rawTarget}`;
    const existing = findingsByKey.get(key);
    if (existing) {
      if (!existing.nodeIds.includes(inputFinding.nodeId))
        existing.nodeIds.push(inputFinding.nodeId);
      return;
    }
    const classified = classifyRawLink(inputFinding.rawTarget, inputFinding.sourcePath, siteOrigin);
    if (classified.kind === "skip") return;
    if (classified.kind === "unsafe") {
      findingsByKey.set(key, {
        sourceUrl: inputFinding.sourceUrl,
        sourcePageKey: inputFinding.sourcePageKey,
        sourceKind: inputFinding.sourceKind,
        nodeIds: [inputFinding.nodeId],
        linkKind: "internal",
        target: inputFinding.rawTarget,
        resolvedPath: null,
        result: "unsafe_target",
        detail: { reason: classified.reason },
        origin: null,
      });
      return;
    }
    if (classified.kind === "external") {
      findingsByKey.set(key, {
        sourceUrl: inputFinding.sourceUrl,
        sourcePageKey: inputFinding.sourcePageKey,
        sourceKind: inputFinding.sourceKind,
        nodeIds: [inputFinding.nodeId],
        linkKind: "external",
        target: inputFinding.rawTarget,
        resolvedPath: null,
        result: null,
        detail: null,
        origin: classified.origin,
      });
      return;
    }
    const resolved = resolveInternalLink(classified.path, inputFinding.locale, manifest.routes);
    if (resolved.status === "ok") {
      findingsByKey.set(key, {
        sourceUrl: inputFinding.sourceUrl,
        sourcePageKey: inputFinding.sourcePageKey,
        sourceKind: inputFinding.sourceKind,
        nodeIds: [inputFinding.nodeId],
        linkKind: "internal",
        target: inputFinding.rawTarget,
        resolvedPath: resolved.resolvedPath,
        result: "ok",
        detail: {
          routePattern: resolved.routePattern,
          params: resolved.params,
          ...(Object.keys(resolved.params).length > 0 ? { dynamic: true } : {}),
        },
        origin: null,
      });
      return;
    }
    if (resolved.status === "redirected") {
      findingsByKey.set(key, {
        sourceUrl: inputFinding.sourceUrl,
        sourcePageKey: inputFinding.sourcePageKey,
        sourceKind: inputFinding.sourceKind,
        nodeIds: [inputFinding.nodeId],
        linkKind: "internal",
        target: inputFinding.rawTarget,
        resolvedPath: resolved.resolvedPath,
        result: "redirected",
        detail: {
          routePattern: resolved.routePattern,
          redirects: resolved.redirects,
          params: resolved.params,
        },
        origin: null,
      });
      return;
    }
    findingsByKey.set(key, {
      sourceUrl: inputFinding.sourceUrl,
      sourcePageKey: inputFinding.sourcePageKey,
      sourceKind: inputFinding.sourceKind,
      nodeIds: [inputFinding.nodeId],
      linkKind: "internal",
      target: inputFinding.rawTarget,
      resolvedPath: classified.path,
      result: "broken_internal",
      detail: { reason: resolved.reason, locale: inputFinding.locale },
      origin: null,
    });
  };

  for (const page of manifest.pages) {
    const sourceUrl = `${page.locale}:${page.path}`;
    for (const ref of extractStudioLinks(page.tree)) {
      recordFinding({
        sourceUrl,
        sourcePageKey: page.pageKey,
        sourceKind: "page",
        nodeId: ref.nodeId,
        rawTarget: ref.target,
        locale: page.locale,
        sourcePath: page.path,
      });
    }
  }
  for (const menu of manifest.menus) {
    const sourceUrl = `${menu.locale}:menu:${menu.menuKey}`;
    for (const target of menu.targets) {
      const rawTarget = target.destination ?? target.subject;
      if (target.kind === "collection") {
        const key = `${sourceUrl}\u0000${rawTarget}`;
        const existing = findingsByKey.get(key);
        if (existing) {
          if (!existing.nodeIds.includes(target.nodeId)) existing.nodeIds.push(target.nodeId);
        } else {
          findingsByKey.set(key, {
            sourceUrl,
            sourcePageKey: menu.menuKey,
            sourceKind: "menu",
            nodeIds: [target.nodeId],
            linkKind: "internal",
            target: rawTarget,
            resolvedPath: null,
            result: "ok",
            detail: {
              collectionTarget: true,
              subject: target.subject,
              validatedAtMenuPublish: true,
            },
            origin: null,
          });
        }
        continue;
      }
      recordFinding({
        sourceUrl,
        sourcePageKey: menu.menuKey,
        sourceKind: "menu",
        nodeId: target.nodeId,
        rawTarget,
        locale: menu.locale,
        sourcePath: "/",
      });
    }
  }

  const allFindings = [...findingsByKey.values()];
  const findings = allFindings.slice(0, SEO_MAX_LINK_REFS_PER_SCAN);
  const linksTruncated = Math.max(0, allFindings.length - findings.length);

  const externalTargets = new Map<string, string>();
  for (const finding of findings) {
    if (finding.linkKind === "external" && finding.origin !== null) {
      if (!externalTargets.has(finding.target)) {
        externalTargets.set(finding.target, finding.origin);
      }
    }
  }
  const plan = planExternalChecks(
    [...externalTargets.entries()].map(([target, origin]) => ({ target, origin })),
    approvedOrigins,
    SEO_MAX_EXTERNAL_CHECKS,
  );
  const planByTarget = new Map(plan.map((entry) => [entry.target, entry]));
  const approvedToCheck = plan.filter((entry) => entry.check).map((entry) => entry.target);
  const checks = await runExternalChecks(approvedToCheck);
  let externalCheckCount = 0;
  let externalSkippedCount = 0;
  for (const finding of findings) {
    if (finding.linkKind !== "external" || finding.origin === null) continue;
    const entry = planByTarget.get(finding.target);
    if (!entry) {
      finding.result = "unapproved_external";
      finding.detail = {
        origin: finding.origin,
        approved: false,
        reason: "destination_not_approved",
      };
      externalSkippedCount += 1;
      continue;
    }
    if (!entry.check) {
      finding.result = entry.approved ? "not_checked" : "unapproved_external";
      finding.detail = {
        origin: finding.origin,
        approved: entry.approved,
        reason: entry.reason,
      };
      externalSkippedCount += 1;
      continue;
    }
    const outcome = checks.get(finding.target);
    finding.result = outcome?.result ?? "unreachable_external";
    finding.detail = { origin: finding.origin, approved: true, ...(outcome?.detail ?? {}) };
    externalCheckCount += 1;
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
    await tx.seo.insertScanBatch({
      releaseId,
      scanId,
      checkedAt: input.now,
      entries,
      at: input.now,
    });
    if (findings.length > 0) {
      await tx.seo.insertLinkFindings({
        scanId,
        releaseId,
        checkedAt: input.now,
        findings: findings.map((finding) => ({
          sourceUrl: finding.sourceUrl,
          sourcePageKey: finding.sourcePageKey,
          sourceKind: finding.sourceKind,
          nodeIds: [...finding.nodeIds],
          linkKind: finding.linkKind,
          target: finding.target,
          resolvedPath: finding.resolvedPath,
          result: finding.result ?? "unreachable_external",
          detail: finding.detail,
        })),
        at: input.now,
      });
    }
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
    const linkIssueCount = findings.filter(
      (finding) =>
        finding.result !== "ok" && finding.result !== "redirected" && finding.result !== null,
    ).length;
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
        linkCount: findings.length,
        linkIssueCount,
        externalCheckCount,
        externalSkippedCount,
        linksTruncated,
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
      payload: { releaseId, scanId, linkCount: findings.length, linkIssueCount },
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
        linkCount: findings.length,
        linkIssueCount,
        workerId: input.workerId,
        mode: input.mode,
      },
      "seo scan completed",
    );
    return "completed" as const;
  });
}
