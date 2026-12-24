import {
  type Clock,
  connectionHealth,
  type ObjectStorage,
  type SearchProviderSettings,
  systemClock,
} from "@sbp/core";
import type { ClaimedJob, DatabaseHandle, JobRecord } from "@sbp/database";
import { canAccessOwnedResource, evaluatePolicy } from "@sbp/permissions";
import type { Logger } from "pino";
import { processBackupCopyJob } from "./backup-copy";
import { processDocumentScanJob } from "./document-scan";
import { processFunnelAbandonmentJob } from "./funnel-jobs";
import { checkInstallationHealth, type HealthCheckResult } from "./health";
import { processIntegrationWebhookJob } from "./integration-webhook";
import { processMediaJob } from "./media-process";
import { materializeDueSchedules } from "./scheduler";
import { processSearchReindexJob, processSearchUpdateJob } from "./search-index";
import { processSeoScanJob } from "./seo-scan";
import { processSiteScheduleJob } from "./site-schedule";

export type WorkerMode = "local" | "separate";

export interface WorkerRunOptions {
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly logger: Logger;
  readonly clock?: Clock;
  readonly leaseMs?: number;
  readonly batchSize?: number;
  readonly maxAttempts?: number;
  readonly betterAuthSecret?: string;
  readonly storage?: ObjectStorage;
  readonly documentScannerUnavailable?: boolean;
  readonly appUrl?: string;
  readonly searchProvider?: SearchProviderSettings;
}

export interface WorkerJobResult {
  readonly jobId: string;
  readonly trace: string;
  readonly status: "completed" | "retried" | "failed" | "lease_lost" | "paused";
  readonly probeId?: string;
}

export interface WorkerRunSummary {
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly isolated: boolean;
  readonly scheduled: number;
  readonly claimed: number;
  readonly completed: number;
  readonly retried: number;
  readonly failed: number;
  readonly paused: number;
  readonly leaseLost: number;
  readonly results: readonly WorkerJobResult[];
}

export interface FinalizeHealthInput {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly health: HealthCheckResult;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly maxAttempts?: number;
}

type TransactionContext = Parameters<Parameters<DatabaseHandle["transaction"]>[0]>[0];
type TimeoutOutcome = "retried" | "failed" | null;

async function abortTimedOutAttempt(input: {
  tx: TransactionContext;
  locked: JobRecord;
  claimed: ClaimedJob;
  workerId: string;
  mode: WorkerMode;
  now: number;
  maxAttempts: number;
  logger: Logger;
}): Promise<TimeoutOutcome> {
  if (input.locked.timeoutMs === null) return null;
  if (input.now - input.locked.updatedAt <= input.locked.timeoutMs) return null;
  const retry = input.claimed.attemptNumber < input.maxAttempts;
  const retryAt = retry ? input.now + 1000 * input.claimed.attemptNumber : undefined;
  const changed = await input.tx.jobs.fail({
    jobId: input.locked.id,
    fence: input.claimed.job.fence,
    now: input.now,
    ...(retryAt === undefined ? {} : { retryAt }),
  });
  if (!changed) throw new Error("Job lease changed during timeout finalization");
  await input.tx.attempts.finish({
    jobId: input.locked.id,
    number: input.claimed.attemptNumber,
    now: input.now,
    result: "timeout",
  });
  if (!retry) {
    await input.tx.outbox.append({
      aggregateType: "job",
      aggregateId: input.locked.id,
      streamSequence: input.claimed.job.fence,
      eventType: "job.exhausted",
      eventVersion: 1,
      occurredAt: input.now,
      trace: input.locked.trace,
      payload: { jobId: input.locked.id, kind: input.locked.kind },
      availableAt: input.now,
    });
  }
  await input.tx.audit.append({
    actorKey: `worker:${input.workerId}`,
    action: "job.timeout",
    targetKey: `job:${input.locked.id}`,
    outcome: "failure",
    change: {
      jobId: input.locked.id,
      attempt: input.claimed.attemptNumber,
      timeoutMs: input.locked.timeoutMs,
      retry,
      mode: input.mode,
    },
    trace: input.locked.trace,
    at: input.now,
  });
  input.logger.warn(
    {
      event: retry ? "job.timeout_retry" : "job.timeout_failed",
      trace: input.locked.trace,
      jobId: input.locked.id,
      attempt: input.claimed.attemptNumber,
      timeoutMs: input.locked.timeoutMs,
      workerId: input.workerId,
      mode: input.mode,
    },
    retry ? "job timed out and is retried later" : "job timed out and exhausted attempts",
  );
  return retry ? "retried" : "failed";
}

async function pauseIfModuleChanged(input: {
  tx: TransactionContext;
  locked: JobRecord;
  claimed: ClaimedJob;
  workerId: string;
  mode: WorkerMode;
  now: number;
  logger: Logger;
}): Promise<boolean> {
  if (input.locked.moduleKey === null) return false;
  const activation = await input.tx.modules.getActivation(input.locked.moduleKey);
  if (
    activation &&
    activation.state === "active" &&
    input.locked.moduleGeneration !== null &&
    activation.generation === input.locked.moduleGeneration
  ) {
    return false;
  }
  const paused = await input.tx.jobs.pauseForModule({
    jobId: input.locked.id,
    fence: input.claimed.job.fence,
    now: input.now,
  });
  if (!paused) throw new Error("Job lease changed while pausing for module change");
  await input.tx.attempts.finish({
    jobId: input.locked.id,
    number: input.claimed.attemptNumber,
    now: input.now,
    result: "module_paused",
  });
  await input.tx.audit.append({
    actorKey: `worker:${input.workerId}`,
    action: "job.module_paused",
    targetKey: `job:${input.locked.id}`,
    outcome: "success",
    change: {
      jobId: input.locked.id,
      moduleKey: input.locked.moduleKey,
      claimedGeneration: input.locked.moduleGeneration,
      currentGeneration: activation?.generation ?? null,
      moduleState: activation?.state ?? "missing",
      mode: input.mode,
    },
    trace: input.locked.trace,
    at: input.now,
  });
  input.logger.warn(
    {
      event: "job.module_paused",
      trace: input.locked.trace,
      jobId: input.locked.id,
      moduleKey: input.locked.moduleKey,
      claimedGeneration: input.locked.moduleGeneration,
      currentGeneration: activation?.generation ?? null,
      workerId: input.workerId,
      mode: input.mode,
    },
    "stale worker stopped after module generation change",
  );
  return true;
}

export async function finalizeHealthSuccess(
  input: FinalizeHealthInput,
): Promise<
  | { readonly status: "completed"; readonly probeId: string }
  | { readonly status: "retried" }
  | { readonly status: "failed" }
  | { readonly status: "lease_lost" }
> {
  const now = input.clock.nowMs();
  return input.database.transaction(async (tx) => {
    const locked = await tx.jobs.lockLeased({
      jobId: input.claimed.job.id,
      fence: input.claimed.job.fence,
      now,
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
        "stale lease cannot finalize",
      );
      return { status: "lease_lost" } as const;
    }
    const timedOut = await abortTimedOutAttempt({
      tx,
      locked,
      claimed: input.claimed,
      workerId: input.workerId,
      mode: input.mode,
      now,
      maxAttempts: input.maxAttempts ?? 3,
      logger: input.logger,
    });
    if (timedOut) return { status: timedOut } as const;

    const probe = await tx.probes.record({
      key: input.health.key,
      observedAt: input.health.observedAt,
      latencyMs: input.health.latencyMs,
      state: input.health.state,
      detailCode: input.health.detailCode,
    });
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now,
    });
    if (!completed) {
      throw new Error("Job lease changed during finalization");
    }
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now,
      result: "ok",
    });
    await tx.audit.append({
      actorKey: `worker:${input.workerId}`,
      action: "health.check",
      targetKey: `installation:${input.health.installationId ?? "missing"}`,
      outcome: "success",
      change: {
        jobId: locked.id,
        probeId: probe.id,
        state: probe.state,
        detailCode: probe.detailCode,
        latencyMs: probe.latencyMs,
        mode: input.mode,
      },
      trace: locked.trace,
      at: now,
    });
    input.logger.info(
      {
        event: "job.completed",
        trace: locked.trace,
        jobId: locked.id,
        probeId: probe.id,
        state: probe.state,
        workerId: input.workerId,
        mode: input.mode,
      },
      "health job completed",
    );
    return { status: "completed", probeId: probe.id } as const;
  });
}

export async function finalizeExportJob(input: {
  database: DatabaseHandle;
  claimed: ClaimedJob;
  workerId: string;
  mode: WorkerMode;
  now: number;
  maxAttempts: number;
  logger: Logger;
}): Promise<"completed" | "failed" | "retried" | "lease_lost" | "paused"> {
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
        "stale lease cannot finalize export",
      );
      return "lease_lost" as const;
    }
    const timedOut = await abortTimedOutAttempt({
      tx,
      locked,
      claimed: input.claimed,
      workerId: input.workerId,
      mode: input.mode,
      now: input.now,
      maxAttempts: input.maxAttempts,
      logger: input.logger,
    });
    if (timedOut) return timedOut;
    if (
      await pauseIfModuleChanged({
        tx,
        locked,
        claimed: input.claimed,
        workerId: input.workerId,
        mode: input.mode,
        now: input.now,
        logger: input.logger,
      })
    ) {
      return "paused" as const;
    }
    const snapshot = await tx.policy.getSnapshot();
    const userId = typeof locked.payload.userId === "string" ? locked.payload.userId : "";
    const scopeKey = typeof locked.payload.scopeKey === "string" ? locked.payload.scopeKey : "";
    const decision = evaluatePolicy(snapshot, { userId, ability: "data.export", scopeKey });
    if (!decision.allowed) {
      const failed = await tx.jobs.fail({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!failed) throw new Error("Export job lease changed during denial");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "denied",
      });
      await tx.outbox.append({
        aggregateType: "job",
        aggregateId: locked.id,
        streamSequence: input.claimed.job.fence,
        eventType: "job.exhausted",
        eventVersion: 1,
        occurredAt: input.now,
        trace: locked.trace,
        payload: { jobId: locked.id, kind: locked.kind },
        availableAt: input.now,
      });
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "export.denied",
        targetKey: `job:${locked.id}`,
        outcome: "failure",
        change: {
          jobId: locked.id,
          reason: decision.reason,
          policyRevision: decision.policyRevision,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
      input.logger.warn(
        {
          event: "export.denied",
          trace: locked.trace,
          jobId: locked.id,
          reason: decision.reason,
          workerId: input.workerId,
          mode: input.mode,
        },
        "queued export denied after authorization change",
      );
      return "failed" as const;
    }
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Export job lease changed during completion");
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: "ok",
    });
    await tx.outbox.append({
      aggregateType: "export",
      aggregateId: locked.id,
      streamSequence: 1,
      eventType: "export.delivered",
      eventVersion: 1,
      occurredAt: input.now,
      trace: locked.trace,
      payload: { jobId: locked.id, userId, scopeKey, deliveredAt: input.now },
      availableAt: input.now,
    });
    await tx.audit.append({
      actorKey: `worker:${input.workerId}`,
      action: "export.delivered",
      targetKey: `job:${locked.id}`,
      outcome: "success",
      change: {
        jobId: locked.id,
        userId,
        scopeKey,
        policyRevision: decision.policyRevision,
        mode: input.mode,
      },
      trace: locked.trace,
      at: input.now,
    });
    input.logger.info(
      {
        event: "export.delivered",
        trace: locked.trace,
        jobId: locked.id,
        scopeKey,
        workerId: input.workerId,
        mode: input.mode,
      },
      "queued export delivered",
    );
    return "completed" as const;
  });
}

async function finalizeIntegrationDelivery(input: {
  database: DatabaseHandle;
  claimed: ClaimedJob;
  workerId: string;
  mode: WorkerMode;
  now: number;
  maxAttempts: number;
  logger: Logger;
}): Promise<"completed" | "retried" | "failed" | "lease_lost"> {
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
        "stale lease cannot finalize integration delivery",
      );
      return "lease_lost" as const;
    }
    const timedOut = await abortTimedOutAttempt({
      tx,
      locked,
      claimed: input.claimed,
      workerId: input.workerId,
      mode: input.mode,
      now: input.now,
      maxAttempts: input.maxAttempts,
      logger: input.logger,
    });
    if (timedOut) return timedOut;
    const connectionId =
      typeof locked.payload.connectionId === "string" ? locked.payload.connectionId : "";
    const eventId = typeof locked.payload.eventId === "string" ? locked.payload.eventId : "";
    const connection = await tx.integrations.getConnection(connectionId);
    const health = connection ? connectionHealth(connection, input.now) : null;
    const connected = health?.status === "connected";
    const blockedReason =
      health?.status === "expired"
        ? "connection_expired"
        : connection
          ? connection.state
          : "missing";
    const recorded = await tx.integrations.recordDelivery({
      connectionId,
      eventId,
      attempt: input.claimed.attemptNumber,
      status: connected ? "delivered" : "blocked",
      at: input.now,
    });
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Integration delivery job lease changed during completion");
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: connected ? "ok" : "blocked",
    });
    if (!connected) {
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "integration.delivery_blocked",
        targetKey: `connection:${connectionId}`,
        outcome: "failure",
        change: {
          connectionId,
          eventId,
          reason: blockedReason,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
      input.logger.warn(
        {
          event: "integration.delivery_blocked",
          trace: locked.trace,
          jobId: locked.id,
          connectionId,
          eventId,
          workerId: input.workerId,
          mode: input.mode,
        },
        "queued integration delivery blocked",
      );
    } else if (recorded) {
      await tx.outbox.append({
        aggregateType: "integration",
        aggregateId: `${connectionId}:${eventId}`,
        streamSequence: 1,
        eventType: "integration.delivered",
        eventVersion: 1,
        occurredAt: input.now,
        trace: locked.trace,
        payload: { connectionId, eventId },
        availableAt: input.now,
      });
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "integration.delivered",
        targetKey: `connection:${connectionId}`,
        outcome: "success",
        change: { connectionId, eventId, attempt: input.claimed.attemptNumber, mode: input.mode },
        trace: locked.trace,
        at: input.now,
      });
      input.logger.info(
        {
          event: "integration.delivered",
          trace: locked.trace,
          jobId: locked.id,
          connectionId,
          eventId,
          workerId: input.workerId,
          mode: input.mode,
        },
        "integration delivery recorded",
      );
    }
    return "completed" as const;
  });
}

async function finalizeNoticeEvent(input: {
  database: DatabaseHandle;
  claimed: ClaimedJob;
  workerId: string;
  mode: WorkerMode;
  now: number;
  maxAttempts: number;
  logger: Logger;
}): Promise<"completed" | "retried" | "failed" | "lease_lost"> {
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
        "stale lease cannot finalize notification event",
      );
      return "lease_lost" as const;
    }
    const timedOut = await abortTimedOutAttempt({
      tx,
      locked,
      claimed: input.claimed,
      workerId: input.workerId,
      mode: input.mode,
      now: input.now,
      maxAttempts: input.maxAttempts,
      logger: input.logger,
    });
    if (timedOut) return timedOut;
    const sourceKey = typeof locked.payload.sourceKey === "string" ? locked.payload.sourceKey : "";
    const kind = typeof locked.payload.kind === "string" ? locked.payload.kind : "";
    const target = typeof locked.payload.target === "string" ? locked.payload.target : "";
    const severity = locked.payload.severity;
    if (severity !== "info" && severity !== "warning" && severity !== "critical") {
      throw new Error("Invalid notice severity in job payload");
    }
    const result = await tx.notifications.fanOut({
      sourceKey,
      kind,
      target,
      severity,
      at: input.now,
      trace: locked.trace,
    });
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Notification event job lease changed during completion");
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: "ok",
    });
    if (result.created.length > 0) {
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "notice.fanout",
        targetKey: `source:${sourceKey}`,
        outcome: "success",
        change: {
          sourceKey,
          kind,
          created: result.created.length,
          recipients: result.recipientCount,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
    }
    input.logger.info(
      {
        event: "notice.fanout",
        trace: locked.trace,
        jobId: locked.id,
        sourceKey,
        created: result.created.length,
        recipients: result.recipientCount,
        workerId: input.workerId,
        mode: input.mode,
      },
      "notifications fanned out",
    );
    return "completed" as const;
  });
}

async function finalizeInvoiceReminder(input: {
  database: DatabaseHandle;
  claimed: ClaimedJob;
  workerId: string;
  mode: WorkerMode;
  now: number;
  maxAttempts: number;
  logger: Logger;
}): Promise<"completed" | "retried" | "failed" | "lease_lost"> {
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
        "stale lease cannot finalize invoice reminder",
      );
      return "lease_lost" as const;
    }
    const timedOut = await abortTimedOutAttempt({
      tx,
      locked,
      claimed: input.claimed,
      workerId: input.workerId,
      mode: input.mode,
      now: input.now,
      maxAttempts: input.maxAttempts,
      logger: input.logger,
    });
    if (timedOut) return timedOut;
    const invoiceId = typeof locked.payload.invoiceId === "string" ? locked.payload.invoiceId : "";
    const reminderId =
      typeof locked.payload.reminderId === "string" ? locked.payload.reminderId : "";
    let outcome = "stale";
    if (invoiceId.length > 0 && reminderId.length > 0) {
      const reminder = await tx.billing.getReminder(reminderId);
      const invoice = await tx.billing.getInvoice(invoiceId);
      if (!reminder || reminder.invoiceId !== invoiceId || reminder.state !== "scheduled") {
        outcome = "stale";
      } else if (reminder.scheduledFor > input.now) {
        outcome = "not_due";
      } else if (
        !invoice ||
        invoice.state === "draft" ||
        invoice.state === "void" ||
        invoice.state === "paid" ||
        invoice.state === "credited"
      ) {
        await tx.billing.updateReminderState({
          id: reminder.id,
          state: "cancelled",
          sentAt: null,
          at: input.now,
        });
        await tx.audit.append({
          actorKey: `worker:${input.workerId}`,
          action: "invoice.reminder_cancelled",
          targetKey: `invoice:${invoiceId}`,
          outcome: "success",
          change: { invoiceId, reminderId, reason: "no_balance_due" },
          trace: locked.trace,
          at: input.now,
        });
        outcome = "ineligible";
      } else {
        await tx.notifications.fanOut({
          sourceKey: `business.invoice_due:${invoice.id}:${reminder.id}`,
          kind: "business.invoice_due",
          target: `/admin/invoices?invoice=${invoice.id}`,
          severity: "warning",
          at: input.now,
          trace: locked.trace,
        });
        await tx.billing.updateReminderState({
          id: reminder.id,
          state: "sent",
          sentAt: input.now,
          at: input.now,
        });
        await tx.audit.append({
          actorKey: `worker:${input.workerId}`,
          action: "invoice.reminder_sent",
          targetKey: `invoice:${invoice.id}`,
          outcome: "success",
          change: {
            invoiceId: invoice.id,
            reminderId: reminder.id,
            scheduledFor: reminder.scheduledFor,
            state: "sent",
          },
          trace: locked.trace,
          at: input.now,
        });
        outcome = "sent";
      }
    }
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Invoice reminder job lease changed during completion");
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: "ok",
    });
    input.logger.info(
      {
        event: "invoice.reminder",
        trace: locked.trace,
        jobId: locked.id,
        invoiceId,
        reminderId,
        outcome,
        workerId: input.workerId,
        mode: input.mode,
      },
      "invoice reminder processed",
    );
    return "completed" as const;
  });
}

async function finalizeDocumentReminder(input: {
  database: DatabaseHandle;
  claimed: ClaimedJob;
  workerId: string;
  mode: WorkerMode;
  now: number;
  maxAttempts: number;
  logger: Logger;
}): Promise<"completed" | "retried" | "failed" | "lease_lost"> {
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
        "stale lease cannot finalize document reminder",
      );
      return "lease_lost" as const;
    }
    const timedOut = await abortTimedOutAttempt({
      tx,
      locked,
      claimed: input.claimed,
      workerId: input.workerId,
      mode: input.mode,
      now: input.now,
      maxAttempts: input.maxAttempts,
      logger: input.logger,
    });
    if (timedOut) return timedOut;
    const checklistId =
      typeof locked.payload.checklistId === "string" ? locked.payload.checklistId : "";
    const reminderId =
      typeof locked.payload.reminderId === "string" ? locked.payload.reminderId : "";
    let outcome = "stale";
    if (checklistId.length > 0 && reminderId.length > 0) {
      const reminder = await tx.documents.getReminder(reminderId);
      const checklist = await tx.documents.getChecklist(checklistId);
      if (!reminder || reminder.checklistId !== checklistId || reminder.state !== "scheduled") {
        outcome = "stale";
      } else if (reminder.scheduledFor > input.now) {
        outcome = "not_due";
      } else {
        const items = checklist ? await tx.documents.listItems(checklist.id) : [];
        const outstanding = items.some((item) => item.required && item.state !== "accepted");
        if (!checklist || checklist.state !== "open" || !outstanding) {
          await tx.documents.updateReminderState({
            id: reminder.id,
            state: "cancelled",
            sentAt: null,
            at: input.now,
          });
          await tx.audit.append({
            actorKey: `worker:${input.workerId}`,
            action: "document.reminder_cancelled",
            targetKey: `document_checklist:${checklistId}`,
            outcome: "success",
            change: { checklistId, reminderId, reason: "no_outstanding_items" },
            trace: locked.trace,
            at: input.now,
          });
          outcome = "ineligible";
        } else {
          await tx.notifications.fanOut({
            sourceKey: `business.document_due:${checklist.id}:${reminder.id}`,
            kind: "business.document_due",
            target: `/admin/documents?checklist=${checklist.id}`,
            severity: "warning",
            at: input.now,
            trace: locked.trace,
          });
          await tx.documents.updateReminderState({
            id: reminder.id,
            state: "sent",
            sentAt: input.now,
            at: input.now,
          });
          await tx.audit.append({
            actorKey: `worker:${input.workerId}`,
            action: "document.reminder_sent",
            targetKey: `document_checklist:${checklist.id}`,
            outcome: "success",
            change: {
              checklistId: checklist.id,
              reminderId: reminder.id,
              scheduledFor: reminder.scheduledFor,
              dueAt: checklist.dueAt,
              state: "sent",
            },
            trace: locked.trace,
            at: input.now,
          });
          outcome = "sent";
        }
      }
    }
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Document reminder job lease changed during completion");
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: "ok",
    });
    input.logger.info(
      {
        event: "document.reminder",
        trace: locked.trace,
        jobId: locked.id,
        checklistId,
        reminderId,
        outcome,
        workerId: input.workerId,
        mode: input.mode,
      },
      "document reminder processed",
    );
    return "completed" as const;
  });
}

async function finalizeTaskReminder(input: {
  database: DatabaseHandle;
  claimed: ClaimedJob;
  workerId: string;
  mode: WorkerMode;
  now: number;
  maxAttempts: number;
  logger: Logger;
}): Promise<"completed" | "retried" | "failed" | "lease_lost"> {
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
        "stale lease cannot finalize task reminder",
      );
      return "lease_lost" as const;
    }
    const timedOut = await abortTimedOutAttempt({
      tx,
      locked,
      claimed: input.claimed,
      workerId: input.workerId,
      mode: input.mode,
      now: input.now,
      maxAttempts: input.maxAttempts,
      logger: input.logger,
    });
    if (timedOut) return timedOut;

    const taskId = typeof locked.payload.taskId === "string" ? locked.payload.taskId : "";
    const generation =
      typeof locked.payload.generation === "number" &&
      Number.isSafeInteger(locked.payload.generation)
        ? locked.payload.generation
        : 0;
    let outcome: "sent" | "duplicate" | "stale" | "ineligible" | "not_due" = "stale";
    let noticeId: string | null = null;
    if (taskId.length > 0 && generation > 0) {
      const task = await tx.tasks.getTask(taskId);
      if (!task || task.reminderGeneration !== generation) {
        outcome = "stale";
      } else if (task.state !== "open" && task.state !== "in_progress") {
        outcome = "stale";
      } else if (task.dueAt === null || task.dueAt > input.now) {
        outcome = "not_due";
      } else {
        await tx.notifications.fanOut({
          sourceKey: `business.task_due:${task.id}:${task.dueAt}`,
          kind: "business.task_due",
          target: `/admin/tasks?task=${task.id}`,
          severity: task.dueAt < input.now ? "warning" : "info",
          at: input.now,
          trace: locked.trace,
        });
        const contact = await tx.crm.getContact(task.target);
        const snapshot = await tx.policy.getSnapshot();
        const assigneeExists = await tx.scopeRecords.userExists(task.assigneeUserId);
        const assigneeHasAbility = evaluatePolicy(snapshot, {
          userId: task.assigneeUserId,
          ability: "tasks.assign",
          scopeKey: "installation",
        }).allowed;
        const canAccessTarget =
          contact !== null &&
          contact.state !== "merged" &&
          canAccessOwnedResource(
            snapshot,
            task.assigneeUserId,
            "crm.manage",
            contact.ownerUserId,
            contact.ownerUserId,
          );
        if (!assigneeExists || !assigneeHasAbility || !canAccessTarget) {
          outcome = "ineligible";
        } else {
          const result = await tx.notifications.createForRecipient({
            recipientUserId: task.assigneeUserId,
            sourceKey: `task.reminder:${task.id}:g${task.reminderGeneration}`,
            kind: "task.reminder",
            target: `/admin/tasks?task=${task.id}`,
            severity: task.dueAt < input.now ? "warning" : "info",
            at: input.now,
            trace: locked.trace,
          });
          outcome = result.created ? "sent" : "duplicate";
          noticeId = result.notice?.id ?? null;
          if (result.created) {
            await tx.audit.append({
              actorKey: `worker:${input.workerId}`,
              action: "task.reminder_sent",
              targetKey: `task:${task.id}`,
              outcome: "success",
              change: {
                taskId: task.id,
                assigneeUserId: task.assigneeUserId,
                generation: task.reminderGeneration,
                noticeId,
              },
              trace: locked.trace,
              at: input.now,
            });
          }
        }
      }
    }
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Task reminder job lease changed during completion");
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: "ok",
    });
    input.logger.info(
      {
        event: "task.reminder",
        trace: locked.trace,
        jobId: locked.id,
        taskId,
        generation,
        outcome,
        noticeId,
        workerId: input.workerId,
        mode: input.mode,
      },
      "task reminder processed",
    );
    return "completed" as const;
  });
}

async function finalizeTaskEscalation(input: {
  database: DatabaseHandle;
  claimed: ClaimedJob;
  workerId: string;
  mode: WorkerMode;
  now: number;
  maxAttempts: number;
  logger: Logger;
}): Promise<"completed" | "retried" | "failed" | "lease_lost"> {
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
        "stale lease cannot finalize task escalation",
      );
      return "lease_lost" as const;
    }
    const timedOut = await abortTimedOutAttempt({
      tx,
      locked,
      claimed: input.claimed,
      workerId: input.workerId,
      mode: input.mode,
      now: input.now,
      maxAttempts: input.maxAttempts,
      logger: input.logger,
    });
    if (timedOut) return timedOut;

    const taskId = typeof locked.payload.taskId === "string" ? locked.payload.taskId : "";
    const generation =
      typeof locked.payload.generation === "number" &&
      Number.isSafeInteger(locked.payload.generation)
        ? locked.payload.generation
        : 0;
    let outcome: "escalated" | "duplicate" | "stale" | "ineligible" | "not_due" = "stale";
    if (taskId.length > 0 && generation > 0) {
      const task = await tx.tasks.getTask(taskId);
      if (
        !task ||
        task.reminderGeneration !== generation ||
        (task.state !== "open" && task.state !== "in_progress")
      ) {
        outcome = "stale";
      } else if (
        task.dueAt === null ||
        task.escalationMinutes === null ||
        task.dueAt + task.escalationMinutes * 60_000 > input.now
      ) {
        outcome = "not_due";
      } else {
        const contact = await tx.crm.getContact(task.target);
        const snapshot = await tx.policy.getSnapshot();
        const assigneeExists = await tx.scopeRecords.userExists(task.assigneeUserId);
        const assigneeHasAbility = evaluatePolicy(snapshot, {
          userId: task.assigneeUserId,
          ability: "tasks.assign",
          scopeKey: "installation",
        }).allowed;
        const canAccessTarget =
          contact !== null &&
          contact.state !== "merged" &&
          canAccessOwnedResource(
            snapshot,
            task.assigneeUserId,
            "crm.manage",
            contact.ownerUserId,
            contact.ownerUserId,
          );
        if (!assigneeExists || !assigneeHasAbility || !canAccessTarget) {
          outcome = "ineligible";
        } else {
          const result = await tx.notifications.fanOut({
            sourceKey: `task.escalation:${task.id}:g${task.reminderGeneration}`,
            kind: "task.escalation",
            target: `/admin/tasks?task=${task.id}`,
            severity: "critical",
            at: input.now,
            trace: locked.trace,
          });
          outcome = result.created.length > 0 ? "escalated" : "duplicate";
          await tx.audit.append({
            actorKey: `worker:${input.workerId}`,
            action: "task.escalated",
            targetKey: `task:${task.id}`,
            outcome: "success",
            change: {
              taskId: task.id,
              assigneeUserId: task.assigneeUserId,
              generation: task.reminderGeneration,
              created: result.created.length,
              recipients: result.recipientCount,
              noticeIds: result.created.map((notice) => notice.id),
            },
            trace: locked.trace,
            at: input.now,
          });
        }
      }
    }
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Task escalation job lease changed during completion");
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: "ok",
    });
    input.logger.info(
      {
        event: "task.escalation",
        trace: locked.trace,
        jobId: locked.id,
        taskId,
        generation,
        outcome,
        workerId: input.workerId,
        mode: input.mode,
      },
      "task escalation processed",
    );
    return "completed" as const;
  });
}

async function finalizeDeliveryJob(input: {
  database: DatabaseHandle;
  claimed: ClaimedJob;
  workerId: string;
  mode: WorkerMode;
  now: number;
  maxAttempts: number;
  logger: Logger;
}): Promise<"completed" | "retried" | "failed" | "lease_lost"> {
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
        "stale lease cannot finalize delivery",
      );
      return "lease_lost" as const;
    }
    const timedOut = await abortTimedOutAttempt({
      tx,
      locked,
      claimed: input.claimed,
      workerId: input.workerId,
      mode: input.mode,
      now: input.now,
      maxAttempts: input.maxAttempts,
      logger: input.logger,
    });
    if (timedOut) return timedOut;
    const subject = typeof locked.payload.subject === "string" ? locked.payload.subject : "";
    const purpose = typeof locked.payload.purpose === "string" ? locked.payload.purpose : "";
    const channel = typeof locked.payload.channel === "string" ? locked.payload.channel : "";
    const decision = await tx.privacy.getDecision({ subject, purpose, channel });
    const completed = await tx.jobs.complete({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
    });
    if (!completed) throw new Error("Delivery job lease changed during completion");
    if (decision.effective !== "granted") {
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "suppressed",
      });
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "delivery.suppressed",
        targetKey: `job:${locked.id}`,
        outcome: "success",
        change: {
          jobId: locked.id,
          purpose,
          channel,
          known: decision.known,
          policyVersion: decision.policyVersion,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
      input.logger.info(
        {
          event: "delivery.suppressed",
          trace: locked.trace,
          jobId: locked.id,
          purpose,
          channel,
          workerId: input.workerId,
          mode: input.mode,
        },
        "scheduled delivery suppressed by privacy preference",
      );
    } else {
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "ok",
      });
      await tx.outbox.append({
        aggregateType: "delivery",
        aggregateId: locked.id,
        streamSequence: 1,
        eventType: "delivery.delivered",
        eventVersion: 1,
        occurredAt: input.now,
        trace: locked.trace,
        payload: { jobId: locked.id, purpose, channel },
        availableAt: input.now,
      });
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "delivery.delivered",
        targetKey: `job:${locked.id}`,
        outcome: "success",
        change: {
          jobId: locked.id,
          purpose,
          channel,
          policyVersion: decision.policyVersion,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
      input.logger.info(
        {
          event: "delivery.delivered",
          trace: locked.trace,
          jobId: locked.id,
          purpose,
          channel,
          workerId: input.workerId,
          mode: input.mode,
        },
        "scheduled delivery authorized by privacy preference",
      );
    }
    return "completed" as const;
  });
}

async function finalizeFailure(input: {
  database: DatabaseHandle;
  claimed: ClaimedJob;
  error: unknown;
  workerId: string;
  mode: WorkerMode;
  now: number;
  maxAttempts: number;
  logger: Logger;
}): Promise<WorkerJobResult["status"]> {
  const errorCode = input.error instanceof Error ? input.error.name : "UnknownError";
  const retry = input.claimed.attemptNumber < input.maxAttempts;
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
        "stale lease cannot finalize failure",
      );
      return "lease_lost" as const;
    }
    const retryAt = retry ? input.now + 1000 * input.claimed.attemptNumber : undefined;
    const changed = await tx.jobs.fail({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
      ...(retryAt === undefined ? {} : { retryAt }),
    });
    if (!changed) {
      throw new Error("Job lease changed during failure finalization");
    }
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: "error",
    });
    if (!retry) {
      await tx.outbox.append({
        aggregateType: "job",
        aggregateId: locked.id,
        streamSequence: input.claimed.job.fence,
        eventType: "job.exhausted",
        eventVersion: 1,
        occurredAt: input.now,
        trace: locked.trace,
        payload: { jobId: locked.id, kind: locked.kind },
        availableAt: input.now,
      });
    }
    await tx.audit.append({
      actorKey: `worker:${input.workerId}`,
      action: "health.check",
      targetKey: `job:${locked.id}`,
      outcome: "failure",
      change: {
        jobId: locked.id,
        attempt: input.claimed.attemptNumber,
        errorCode,
        mode: input.mode,
      },
      trace: locked.trace,
      at: input.now,
    });
    input.logger.warn(
      {
        event: retry ? "job.retry_scheduled" : "job.failed",
        trace: locked.trace,
        jobId: locked.id,
        attempt: input.claimed.attemptNumber,
        errorCode,
        workerId: input.workerId,
        mode: input.mode,
      },
      retry ? "health job failed and is retried later" : "health job exhausted attempts",
    );
    return retry ? ("retried" as const) : ("failed" as const);
  });
}

export async function runDueJobsOnce(
  database: DatabaseHandle,
  options: WorkerRunOptions,
): Promise<WorkerRunSummary> {
  const clock = options.clock ?? systemClock;
  const leaseMs = options.leaseMs ?? 30_000;
  const batchSize = options.batchSize ?? 10;
  const maxAttempts = options.maxAttempts ?? 3;

  const gate = await database.transaction((tx) => tx.backup.getRecoveryGate());
  if (gate?.isolated) {
    options.logger.warn(
      {
        event: "worker.isolated",
        workerId: options.workerId,
        mode: options.mode,
        restoreId: gate.restoreId,
        reason: gate.reason,
      },
      "restored database is isolated; jobs paused",
    );
    return {
      workerId: options.workerId,
      mode: options.mode,
      isolated: true,
      scheduled: 0,
      claimed: 0,
      completed: 0,
      retried: 0,
      failed: 0,
      paused: 0,
      leaseLost: 0,
      results: [],
    };
  }

  const scheduled = await materializeDueSchedules(database, clock.nowMs(), {
    workerId: options.workerId,
    mode: options.mode,
    logger: options.logger,
  });
  let claimedCount = 0;
  let completed = 0;
  let retried = 0;
  let failed = 0;
  let paused = 0;
  let leaseLost = 0;
  const results: WorkerJobResult[] = [];

  const recordJobSpan = async (claimed: ClaimedJob, status: WorkerJobResult["status"]) => {
    try {
      const finishedAt = Math.max(claimed.job.updatedAt, Date.now());
      await database.transaction(async (tx) => {
        await tx.telemetry.recordSpan({
          trace: claimed.job.trace,
          kind: "job",
          name: claimed.job.kind,
          startedAt: claimed.job.updatedAt,
          durationMs: Math.max(0, finishedAt - claimed.job.updatedAt),
          outcome:
            status === "completed"
              ? "success"
              : status === "lease_lost"
                ? "lost"
                : status === "paused"
                  ? "skipped"
                  : "failure",
          attributes: {
            jobId: claimed.job.id,
            attempt: claimed.attemptNumber,
            mode: options.mode,
          },
          at: finishedAt,
        });
      });
    } catch {
      // Diagnostics must not break job processing.
    }
  };

  for (let index = 0; index < batchSize; index += 1) {
    const now = clock.nowMs();
    const claimed = await database.transaction(async (tx) =>
      tx.jobs.claimNextDue({ now, leaseMs }),
    );
    if (!claimed) {
      break;
    }
    claimedCount += 1;
    options.logger.info(
      {
        event: "job.claimed",
        trace: claimed.job.trace,
        jobId: claimed.job.id,
        kind: claimed.job.kind,
        attempt: claimed.attemptNumber,
        fence: claimed.job.fence,
        workerId: options.workerId,
        mode: options.mode,
      },
      "job claimed",
    );

    if (claimed.job.kind === "media.process") {
      const storage = options.storage ?? (await import("./media-process")).storageFromEnv();
      const status = await processMediaJob({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        storage,
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "document.scan") {
      const storage = options.storage ?? (await import("./media-process")).storageFromEnv();
      const status = await processDocumentScanJob({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        storage,
        ...(options.documentScannerUnavailable ? { scannerUnavailable: true } : {}),
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "integration.webhook") {
      const status = await processIntegrationWebhookJob({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        ...(options.betterAuthSecret ? { betterAuthSecret: options.betterAuthSecret } : {}),
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "integration.delivery") {
      const status = await finalizeIntegrationDelivery({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "search.reindex" || claimed.job.kind === "search.update") {
      let status: WorkerJobResult["status"];
      try {
        status =
          claimed.job.kind === "search.reindex"
            ? await processSearchReindexJob({
                database,
                claimed,
                workerId: options.workerId,
                mode: options.mode,
                now: clock.nowMs(),
                ...(options.searchProvider ? { searchProvider: options.searchProvider } : {}),
                ...(options.betterAuthSecret ? { betterAuthSecret: options.betterAuthSecret } : {}),
                logger: options.logger,
              })
            : await processSearchUpdateJob({
                database,
                claimed,
                workerId: options.workerId,
                mode: options.mode,
                now: clock.nowMs(),
                ...(options.searchProvider ? { searchProvider: options.searchProvider } : {}),
                ...(options.betterAuthSecret ? { betterAuthSecret: options.betterAuthSecret } : {}),
                logger: options.logger,
              });
      } catch (error) {
        status = await finalizeFailure({
          database,
          claimed,
          error,
          workerId: options.workerId,
          mode: options.mode,
          now: clock.nowMs(),
          maxAttempts,
          logger: options.logger,
        });
      }
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "site.schedule") {
      let status: WorkerJobResult["status"];
      try {
        status = await processSiteScheduleJob({
          database,
          claimed,
          workerId: options.workerId,
          mode: options.mode,
          now: clock.nowMs(),
          appUrl: options.appUrl ?? process.env.APP_URL ?? "http://localhost:3000",
          logger: options.logger,
        });
      } catch (error) {
        status = await finalizeFailure({
          database,
          claimed,
          error,
          workerId: options.workerId,
          mode: options.mode,
          now: clock.nowMs(),
          maxAttempts,
          logger: options.logger,
        });
      }
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else if (status === "paused") paused += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "seo.scan") {
      let status: WorkerJobResult["status"];
      try {
        status = await processSeoScanJob({
          database,
          claimed,
          workerId: options.workerId,
          mode: options.mode,
          now: clock.nowMs(),
          logger: options.logger,
          appUrl: options.appUrl ?? process.env.APP_URL,
        });
      } catch (error) {
        status = await finalizeFailure({
          database,
          claimed,
          error,
          workerId: options.workerId,
          mode: options.mode,
          now: clock.nowMs(),
          maxAttempts,
          logger: options.logger,
        });
      }
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "backup.copy") {
      const status = await processBackupCopyJob({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        logger: options.logger,
        ...(options.appUrl ? { appUrl: options.appUrl } : {}),
        ...(options.betterAuthSecret ? { betterAuthSecret: options.betterAuthSecret } : {}),
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "document.remind") {
      const status = await finalizeDocumentReminder({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "invoice.remind") {
      const status = await finalizeInvoiceReminder({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "task.remind") {
      const status = await finalizeTaskReminder({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "task.escalate") {
      const status = await finalizeTaskEscalation({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "notice.event") {
      const status = await finalizeNoticeEvent({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "funnel.abandonment") {
      const status = await processFunnelAbandonmentJob({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "delivery") {
      const status = await finalizeDeliveryJob({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else leaseLost += 1;
      continue;
    }

    if (claimed.job.kind === "export") {
      const status = await finalizeExportJob({
        database,
        claimed,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "completed") completed += 1;
      else if (status === "retried") retried += 1;
      else if (status === "failed") failed += 1;
      else if (status === "paused") paused += 1;
      else leaseLost += 1;
      continue;
    }

    let health: HealthCheckResult | null = null;
    let handlerError: unknown = null;
    try {
      if (claimed.job.kind !== "health.check") {
        throw new Error(`Unsupported job kind: ${claimed.job.kind}`);
      }
      health = await checkInstallationHealth(database, clock);
    } catch (error) {
      handlerError = error;
    }

    if (handlerError !== null || health === null) {
      const status = await finalizeFailure({
        database,
        claimed,
        error: handlerError,
        workerId: options.workerId,
        mode: options.mode,
        now: clock.nowMs(),
        maxAttempts,
        logger: options.logger,
      });
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status });
      await recordJobSpan(claimed, status);
      if (status === "lease_lost") leaseLost += 1;
      else if (status === "retried") retried += 1;
      else failed += 1;
      continue;
    }

    const outcome = await finalizeHealthSuccess({
      database,
      claimed,
      health,
      workerId: options.workerId,
      mode: options.mode,
      clock,
      maxAttempts,
      logger: options.logger,
    });
    if (outcome.status === "completed") {
      completed += 1;
      results.push({
        jobId: claimed.job.id,
        trace: claimed.job.trace,
        status: "completed",
        probeId: outcome.probeId,
      });
      await recordJobSpan(claimed, "completed");
    } else if (outcome.status === "retried") {
      retried += 1;
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status: "retried" });
      await recordJobSpan(claimed, "retried");
    } else if (outcome.status === "failed") {
      failed += 1;
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status: "failed" });
      await recordJobSpan(claimed, "failed");
    } else {
      leaseLost += 1;
      results.push({ jobId: claimed.job.id, trace: claimed.job.trace, status: "lease_lost" });
      await recordJobSpan(claimed, "lease_lost");
    }
  }

  return {
    workerId: options.workerId,
    mode: options.mode,
    isolated: false,
    scheduled,
    claimed: claimedCount,
    completed,
    retried,
    failed,
    paused,
    leaseLost,
    results,
  };
}
