import { siteManifestSchema } from "@sbp/contracts";
import {
  buildPublicSearchProjection,
  createSearchProviderClient,
  SearchProviderError,
  type SearchProviderSettings,
  searchProviderNamespace,
} from "@sbp/core";
import {
  type ClaimedJob,
  type DatabaseHandle,
  listContactSearchRows,
  listDocumentSearchRows,
  listServiceSearchRows,
  listStaffDestinationRows,
  loadContactSearchRow,
  loadDocumentSearchRow,
  loadStaffDestinationSearchRow,
  type SearchAudience,
} from "@sbp/database";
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
  const rows: SearchIndexRowInput[] = [];
  if (live.releaseId) {
    const release = await tx.site.getRelease(live.releaseId);
    const raw =
      release && release.state === "active"
        ? await tx.site.getReleaseManifest(live.releaseId)
        : null;
    const parsed = raw ? siteManifestSchema.safeParse(raw) : null;
    if (parsed?.success) {
      const manifest = parsed.data;
      for (const page of manifest.pages) {
        if (page.access !== "public") continue;
        const route = manifest.routes.find(
          (entry) =>
            entry.locale === page.locale && entry.path === page.path && entry.kind === "page",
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
    }
  }
  rows.push(...(await listServiceSearchRows(tx)));
  rows.sort((a, b) => `${a.locale}:${a.subject}`.localeCompare(`${b.locale}:${b.subject}`));
  return rows;
}

async function readStaffRows(tx: TransactionContext): Promise<SearchIndexRowInput[]> {
  const rows: SearchIndexRowInput[] = [
    ...(await listStaffDestinationRows(tx)),
    ...(await listContactSearchRows(tx)),
    ...(await listDocumentSearchRows(tx, "staff")),
  ];
  rows.sort((a, b) => `${a.locale}:${a.subject}`.localeCompare(`${b.locale}:${b.subject}`));
  return rows;
}

async function readPortalRows(tx: TransactionContext): Promise<SearchIndexRowInput[]> {
  const rows: SearchIndexRowInput[] = [...(await listDocumentSearchRows(tx, "portal"))];
  rows.sort((a, b) => `${a.locale}:${a.subject}`.localeCompare(`${b.locale}:${b.subject}`));
  return rows;
}

function rowsForAudience(
  tx: TransactionContext,
  audience: SearchAudience,
): Promise<SearchIndexRowInput[]> {
  if (audience === "public") return readPublicRows(tx);
  if (audience === "portal") return readPortalRows(tx);
  return readStaffRows(tx);
}

export async function processSearchReindexJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly logger: Logger;
  readonly searchProvider?: SearchProviderSettings;
  readonly betterAuthSecret?: string;
}): Promise<SearchJobStatus> {
  const payload = input.claimed.job.payload;
  const audienceRaw = payload.audience === undefined ? "all" : payload.audience;
  if (
    audienceRaw !== "public" &&
    audienceRaw !== "staff" &&
    audienceRaw !== "portal" &&
    audienceRaw !== "all"
  ) {
    throw new Error("search.reindex job requires audience public, staff, portal or all");
  }
  const audiences: SearchAudience[] =
    audienceRaw === "all" ? ["public", "staff", "portal"] : [audienceRaw];
  const providerClient =
    input.searchProvider && input.searchProvider.kind !== "native"
      ? createSearchProviderClient(input.searchProvider, input.betterAuthSecret ?? "")
      : null;
  const cleanup: Array<{
    readonly namespace: string;
    readonly audience: SearchAudience;
    readonly keepGeneration: number;
  }> = [];
  const status = await input.database.transaction(async (tx) => {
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
    const installation = providerClient ? await tx.installations.getSingleton() : null;
    const namespace = providerClient ? searchProviderNamespace(installation?.id ?? "") : "";
    for (const audience of audiences) {
      const state = await tx.search.getIndexState(audience);
      const generation = state.activeGeneration + 1;
      const rows = await rowsForAudience(tx, audience);
      if (providerClient) {
        await providerClient.syncGeneration({
          namespace,
          audience,
          generation,
          rows,
        });
      }
      await tx.search.replaceGeneration({
        audience,
        generation,
        rows,
        at: input.now,
      });
      if (providerClient) {
        cleanup.push({ namespace, audience, keepGeneration: generation });
      }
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
          provider: providerClient?.kind ?? "native",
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
        provider: providerClient?.kind ?? "native",
        workerId: input.workerId,
        mode: input.mode,
      },
      "search index rebuilt",
    );
    return "completed" as const;
  });
  if (status === "completed" && providerClient) {
    for (const entry of cleanup) {
      try {
        await providerClient.pruneGenerations(entry);
      } catch (error) {
        input.logger.warn(
          {
            event: "search.provider_prune_failed",
            trace: input.claimed.job.trace,
            jobId: input.claimed.job.id,
            audience: entry.audience,
            keepGeneration: entry.keepGeneration,
            workerId: input.workerId,
            mode: input.mode,
            errorCode: error instanceof SearchProviderError ? error.code : "unknown",
          },
          "search provider old generation cleanup failed",
        );
      }
    }
  }
  return status;
}

export async function processSearchUpdateJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly logger: Logger;
  readonly searchProvider?: SearchProviderSettings;
  readonly betterAuthSecret?: string;
}): Promise<SearchJobStatus> {
  const payload = input.claimed.job.payload;
  const audience = payload.audience;
  const subject = typeof payload.subject === "string" ? payload.subject : "";
  const locale = typeof payload.locale === "string" ? payload.locale : "";
  if (audience !== "public" && audience !== "staff" && audience !== "portal") {
    throw new Error("search.update job requires public, staff or portal audience");
  }
  if (subject.length === 0 || locale.length === 0) {
    throw new Error("search.update job requires subject and locale");
  }
  const providerClient =
    input.searchProvider && input.searchProvider.kind !== "native"
      ? createSearchProviderClient(input.searchProvider, input.betterAuthSecret ?? "")
      : null;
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
    const installation = providerClient ? await tx.installations.getSingleton() : null;
    const namespace = providerClient ? searchProviderNamespace(installation?.id ?? "") : "";
    let projection: Record<string, unknown> | null = null;
    if (audience === "public") {
      const rows = await readPublicRows(tx);
      projection =
        rows.find((row) => row.subject === subject && row.locale === locale)?.projection ?? null;
    } else if (audience === "staff") {
      if (subject.startsWith("contact:")) {
        projection =
          (
            await loadContactSearchRow(tx, {
              contactId: subject.slice("contact:".length),
              locale,
            })
          )?.projection ?? null;
      } else if (subject.startsWith("document:")) {
        projection =
          (
            await loadDocumentSearchRow(tx, {
              itemId: subject.slice("document:".length),
              locale,
              channel: "staff",
            })
          )?.projection ?? null;
      } else {
        projection =
          (await loadStaffDestinationSearchRow(tx, { subject, locale }))?.projection ?? null;
      }
    } else if (subject.startsWith("document:")) {
      projection =
        (
          await loadDocumentSearchRow(tx, {
            itemId: subject.slice("document:".length),
            locale,
            channel: "portal",
          })
        )?.projection ?? null;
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
      if (providerClient) {
        await providerClient.upsertRow({
          namespace,
          audience,
          generation,
          subject,
          locale,
          projection,
        });
      }
    } else {
      await tx.search.deleteRow({ audience, subject, locale, generation });
      action = "remove";
      if (providerClient) {
        await providerClient.deleteRow({ namespace, audience, generation, subject, locale });
      }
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
        provider: providerClient?.kind ?? "native",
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
