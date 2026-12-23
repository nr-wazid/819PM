import { fixedClock } from "@sbp/core";
import type { ClaimedJob, DatabaseHandle } from "@sbp/database";
import type { Logger } from "pino";
import { checkInstallationHealth } from "./health";
import type { QueueWakeAdapter } from "./queue-adapters";
import { finalizeHealthSuccess, runDueJobsOnce, type WorkerMode } from "./runtime";

export interface QueueSuiteOptions {
  readonly database: DatabaseHandle;
  readonly adapterFactory: (scenario: string) => Promise<QueueWakeAdapter>;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly logger: Logger;
  readonly probeCount: () => Promise<number>;
  readonly runId: string;
}

export interface QueueScenarioResult {
  readonly deliveries: number;
  readonly probeDelta: number;
  readonly auditCount: number;
  readonly attempt: number;
  readonly staleStatus?: string;
}

export interface QueueSuiteResult {
  readonly adapter: string;
  readonly duplicate: QueueScenarioResult;
  readonly crash: QueueScenarioResult;
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(
  predicate: () => Promise<T | null | undefined | false>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(25);
  }
  throw new Error(
    `${label} timed out after ${timeoutMs}ms${lastError ? `: ${String(lastError)}` : ""}`,
  );
}

export async function runQueueCrashDuplicateSuite(
  options: QueueSuiteOptions,
): Promise<QueueSuiteResult> {
  const { database, logger, workerId, mode, runId } = options;
  const workerOptions = {
    workerId,
    mode,
    logger,
    leaseMs: 30_000,
    batchSize: 1,
    maxAttempts: 3,
  };

  // Duplicate delivery: two queue deliveries for one durable job produce one effect.
  const duplicateTrace = `queue-suite:duplicate:${runId}`;
  const duplicateDedupe = `queue-suite:duplicate:${runId}`;
  const duplicateJob = await database.transaction(async (tx) =>
    tx.jobs.enqueue({
      kind: "health.check",
      dedupeKey: duplicateDedupe,
      dueAt: Date.now() - 1000,
      payload: {},
      trace: duplicateTrace,
      now: Date.now(),
    }),
  );
  const duplicateAdapter = await options.adapterFactory("duplicate");
  try {
    let wakeCalls = 0;
    let allMessagesMatch = true;
    duplicateAdapter.setHandler(async (message) => {
      wakeCalls += 1;
      if (message.jobId !== duplicateJob.job.id || message.trace !== duplicateTrace) {
        allMessagesMatch = false;
      }
      try {
        await runDueJobsOnce(database, workerOptions);
      } catch (error) {
        logger.error({ error: String(error) }, "duplicate queue handler failed");
        return "retry";
      }
      return "ack";
    });
    const probesBefore = await options.probeCount();
    await Promise.all([
      duplicateAdapter.publish({ jobId: duplicateJob.job.id, trace: duplicateTrace }),
      duplicateAdapter.publish({ jobId: duplicateJob.job.id, trace: duplicateTrace }),
    ]);
    await waitFor(
      async () => {
        const job = await database.transaction(async (tx) =>
          tx.jobs.getByDedupeKey(duplicateDedupe),
        );
        return job?.state === "completed" ? job : null;
      },
      15_000,
      "duplicate queue job completion",
    );
    await waitFor(async () => wakeCalls >= 2, 5_000, "duplicate queue message redelivery");
    await delay(200);
    const duplicates = await database.transaction(async (tx) => ({
      job: await tx.jobs.getByDedupeKey(duplicateDedupe),
      audits: await tx.audit.query({ action: "health.check", trace: duplicateTrace, limit: 10 }),
    }));
    const probesAfter = await options.probeCount();
    check(allMessagesMatch, "duplicate queue messages changed jobId or trace");
    check(
      duplicates.job?.state === "completed" && duplicates.job.attempt === 1,
      "duplicate queue job should complete on attempt 1",
    );
    check(probesAfter === probesBefore + 1, "duplicate queue delivery wrote duplicate probes");
    check(duplicates.audits.items.length === 1, "duplicate queue delivery wrote duplicate audits");
    const duplicateResult: QueueScenarioResult = {
      deliveries: wakeCalls,
      probeDelta: probesAfter - probesBefore,
      auditCount: duplicates.audits.items.length,
      attempt: duplicates.job.attempt,
    };
    await duplicateAdapter.close();

    // Crash before finalization: message retries, expired lease is reclaimed with a higher
    // fence, exactly one effect is written, and the stale original lease cannot finalize.
    const crashTrace = `queue-suite:crash:${runId}`;
    const crashDedupe = `queue-suite:crash:${runId}`;
    const crashJob = await database.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "health.check",
        dedupeKey: crashDedupe,
        dueAt: Date.now() - 1000,
        payload: {},
        trace: crashTrace,
        now: Date.now(),
      }),
    );
    const crashAdapter = await options.adapterFactory("crash");
    try {
      let deliveries = 0;
      let oldClaim: ClaimedJob | null = null;
      let crashSimulated = false;
      let allMessagesMatch = true;
      crashAdapter.setHandler(async (message) => {
        deliveries += 1;
        if (message.jobId !== crashJob.job.id || message.trace !== crashTrace) {
          allMessagesMatch = false;
        }
        if (!crashSimulated) {
          crashSimulated = true;
          oldClaim = await database.transaction(async (tx) =>
            tx.jobs.claimNextDue({ now: Date.now(), leaseMs: 80 }),
          );
          check(oldClaim?.job.id === crashJob.job.id, "crash simulation did not claim target job");
          return "retry";
        }
        const current = await database.transaction(async (tx) =>
          tx.jobs.getByDedupeKey(crashDedupe),
        );
        if (
          current?.state === "leased" &&
          current.leaseUntil !== null &&
          current.leaseUntil > Date.now()
        ) {
          await delay(25);
          return "retry";
        }
        try {
          await runDueJobsOnce(database, workerOptions);
        } catch (error) {
          logger.error({ error: String(error) }, "crash recovery queue handler failed");
          return "retry";
        }
        return "ack";
      });
      const probesBefore = await options.probeCount();
      await crashAdapter.publish({ jobId: crashJob.job.id, trace: crashTrace });
      await waitFor(
        async () => {
          const job = await database.transaction(async (tx) => tx.jobs.getByDedupeKey(crashDedupe));
          return job?.state === "completed" && job.attempt >= 2 ? job : null;
        },
        20_000,
        "crash queue job reclaim and completion",
      );
      await waitFor(async () => deliveries >= 2, 5_000, "crash queue message redelivery");
      const recovered = await database.transaction(async (tx) => ({
        job: await tx.jobs.getByDedupeKey(crashDedupe),
        audits: await tx.audit.query({ action: "health.check", trace: crashTrace, limit: 10 }),
      }));
      const probesAfter = await options.probeCount();
      check(allMessagesMatch, "crash queue messages changed jobId or trace");
      check(oldClaim !== null, "crash simulation never claimed a lease");
      check(recovered.job?.state === "completed", "crash-recovered job not completed");
      check(
        recovered.job.attempt === 2,
        `expired lease should be reclaimed as attempt 2, got ${recovered.job.attempt}`,
      );
      check(probesAfter === probesBefore + 1, "crash recovery wrote duplicate/missing probes");
      check(recovered.audits.items.length === 1, "crash recovery wrote duplicate/missing audits");
      const staleHealth = await checkInstallationHealth(database, fixedClock(Date.now()));
      const staleResult = await finalizeHealthSuccess({
        database,
        claimed: oldClaim,
        health: staleHealth,
        workerId: "queue-suite-stale-worker",
        mode: "local",
        clock: fixedClock(Date.now()),
        logger,
      });
      check(staleResult.status === "lease_lost", "stale queue lease should be rejected");
      const probesAfterStale = await options.probeCount();
      const auditsAfterStale = await database.transaction(async (tx) =>
        tx.audit.query({ action: "health.check", trace: crashTrace, limit: 10 }),
      );
      check(probesAfterStale === probesAfter, "stale lease wrote an extra probe");
      check(auditsAfterStale.items.length === 1, "stale lease wrote an extra audit");
      const crashResult: QueueScenarioResult = {
        deliveries,
        probeDelta: probesAfter - probesBefore,
        auditCount: recovered.audits.items.length,
        attempt: recovered.job.attempt,
        staleStatus: staleResult.status,
      };
      await crashAdapter.close();
      return { adapter: crashAdapter.name, duplicate: duplicateResult, crash: crashResult };
    } catch (error) {
      await crashAdapter.close().catch(() => undefined);
      throw error;
    }
  } catch (error) {
    await duplicateAdapter.close().catch(() => undefined);
    throw error;
  }
}
