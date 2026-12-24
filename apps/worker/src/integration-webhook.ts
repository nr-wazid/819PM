import { createHmac } from "node:crypto";
import { connectionHealth, decryptSecret } from "@sbp/core";
import type { ClaimedJob, DatabaseHandle } from "@sbp/database";
import type { Logger } from "pino";
import type { WorkerMode } from "./runtime";

export type IntegrationWebhookStatus = "completed" | "retried" | "failed" | "lease_lost";

export interface IntegrationWebhookInput {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly maxAttempts: number;
  readonly betterAuthSecret?: string;
  readonly logger: Logger;
}

export async function processIntegrationWebhookJob(
  input: IntegrationWebhookInput,
): Promise<IntegrationWebhookStatus> {
  const payload = input.claimed.job.payload;
  const connectionId = typeof payload.connectionId === "string" ? payload.connectionId : "";
  const eventId = typeof payload.eventId === "string" ? payload.eventId : "";
  const eventType = typeof payload.eventType === "string" ? payload.eventType : "";
  const data =
    payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : {};

  async function finalizeBlocked(
    reason: string,
    ids: { connectionId: string; eventId: string; eventType: string },
  ): Promise<IntegrationWebhookStatus> {
    return input.database.transaction(async (tx) => {
      const locked = await tx.jobs.lockLeased({
        jobId: input.claimed.job.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!locked) return "lease_lost" as const;
      await tx.integrations.recordDelivery({
        connectionId: ids.connectionId,
        eventId: ids.eventId,
        attempt: input.claimed.attemptNumber,
        status: "blocked",
        at: input.now,
      });
      const completed = await tx.jobs.complete({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!completed) throw new Error("Integration webhook job lease changed during block");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "blocked",
      });
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "integration.delivery_blocked",
        targetKey: `connection:${ids.connectionId}`,
        outcome: "failure",
        change: {
          connectionId: ids.connectionId,
          eventId: ids.eventId,
          eventType: ids.eventType,
          reason,
          attempt: input.claimed.attemptNumber,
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
          connectionId: ids.connectionId,
          eventId: ids.eventId,
          reason,
          workerId: input.workerId,
          mode: input.mode,
        },
        "signed outbound delivery blocked",
      );
      return "completed" as const;
    });
  }

  if (!connectionId || !eventId || !eventType) {
    return input.database.transaction(async (tx) => {
      const locked = await tx.jobs.lockLeased({
        jobId: input.claimed.job.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!locked) return "lease_lost" as const;
      const failed = await tx.jobs.fail({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!failed) throw new Error("Invalid webhook job lease changed during failure");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "failed",
      });
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "integration.webhook_failed",
        targetKey: `job:${locked.id}`,
        outcome: "failure",
        change: {
          jobId: locked.id,
          errorCode: "invalid_payload",
          attempt: input.claimed.attemptNumber,
          retry: false,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
      return "failed" as const;
    });
  }

  const preflight = await input.database.transaction(async (tx) => {
    const connection = await tx.integrations.getConnection(connectionId);
    if (!connection) return { kind: "blocked" as const, reason: "connection_missing" };
    const health = connectionHealth(connection, input.now);
    if (health.status !== "connected") {
      return {
        kind: "blocked" as const,
        reason: health.status === "expired" ? "connection_expired" : connection.state,
      };
    }
    const subscription = await tx.integrations.getSubscriptionByConnection(connectionId);
    if (!subscription || !subscription.enabled || !subscription.secretRef) {
      return { kind: "blocked" as const, reason: "subscription_unavailable" };
    }
    const secretRecord = await tx.integrations.getSubscriptionSecret(subscription.secretRef);
    if (!secretRecord) {
      return { kind: "blocked" as const, reason: "secret_missing" };
    }
    return {
      kind: "ok" as const,
      url: subscription.url,
      provider: connection.provider,
      secretRef: subscription.secretRef,
      secretRecord,
    };
  });

  if (preflight.kind === "blocked") {
    return finalizeBlocked(preflight.reason, { connectionId, eventId, eventType });
  }
  if (!input.betterAuthSecret) {
    return finalizeBlocked("worker_secret_unavailable", { connectionId, eventId, eventType });
  }
  let secretValue: string;
  try {
    secretValue = decryptSecret(input.betterAuthSecret, preflight.secretRecord);
  } catch {
    return finalizeBlocked("secret_unreadable", { connectionId, eventId, eventType });
  }
  let url: URL;
  try {
    url = new URL(preflight.url);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("bad protocol");
  } catch {
    return finalizeBlocked("invalid_subscription_url", { connectionId, eventId, eventType });
  }

  const rawBody = JSON.stringify({ id: eventId, type: eventType, data });
  const signature = createHmac("sha256", secretValue).update(rawBody).digest("hex");
  let httpStatus: number | null = null;
  let deliveryError: string | null = null;
  const fetchStartedAt = Date.now();
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-sbp-event-id": eventId,
        "x-sbp-event-type": eventType,
        "x-sbp-signature": `sha256=${signature}`,
      },
      body: rawBody,
      redirect: "manual",
      signal: AbortSignal.timeout(3000),
    });
    httpStatus = response.status;
    try {
      await response.body?.cancel();
    } catch {
      // Do not read or store provider response bodies.
    }
    if (response.status < 200 || response.status >= 300) {
      deliveryError = "http_error";
    }
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    deliveryError = name === "TimeoutError" || name === "AbortError" ? "timeout" : "network_error";
  }
  const fetchDurationMs = Math.max(0, Date.now() - fetchStartedAt);

  const recordProviderSpan = async (
    tx: Parameters<Parameters<DatabaseHandle["transaction"]>[0]>[0],
    trace: string,
    outcome: string,
  ) => {
    await tx.telemetry.recordSpan({
      trace,
      kind: "provider",
      name: preflight.provider,
      startedAt: Math.max(0, input.now),
      durationMs: fetchDurationMs,
      outcome,
      attributes: {
        provider: preflight.provider,
        eventType,
        attempt: input.claimed.attemptNumber,
      },
      at: input.now,
    });
  };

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
        "stale lease cannot finalize integration webhook",
      );
      return "lease_lost" as const;
    }
    const connection = await tx.integrations.getConnection(connectionId);
    const subscription = await tx.integrations.getSubscriptionByConnection(connectionId);
    const connectionCheck = connection ? connectionHealth(connection, input.now) : null;
    let blockedReason: string | null = null;
    if (!connection) blockedReason = "connection_missing";
    else if (connectionCheck?.status !== "connected") {
      blockedReason =
        connectionCheck?.status === "expired" ? "connection_expired" : connection.state;
    } else if (!subscription || !subscription.enabled || !subscription.secretRef) {
      blockedReason = "subscription_unavailable";
    } else if (subscription.secretRef !== preflight.secretRef) {
      blockedReason = "secret_rotated";
    } else if (subscription.url !== preflight.url) {
      blockedReason = "subscription_changed";
    }
    if (blockedReason) {
      await tx.integrations.recordDelivery({
        connectionId,
        eventId,
        attempt: input.claimed.attemptNumber,
        status: "blocked",
        at: input.now,
      });
      const completed = await tx.jobs.complete({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!completed) throw new Error("Integration webhook lease changed during block");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "blocked",
      });
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "integration.delivery_blocked",
        targetKey: `connection:${connectionId}`,
        outcome: "failure",
        change: {
          connectionId,
          eventId,
          eventType,
          reason: blockedReason,
          attempt: input.claimed.attemptNumber,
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
          reason: blockedReason,
          workerId: input.workerId,
          mode: input.mode,
        },
        "signed outbound delivery blocked on recheck",
      );
      await recordProviderSpan(tx, locked.trace, "blocked");
      return "completed" as const;
    }

    if (!deliveryError) {
      await tx.integrations.recordDelivery({
        connectionId,
        eventId,
        attempt: input.claimed.attemptNumber,
        status: "delivered",
        at: input.now,
      });
      const completed = await tx.jobs.complete({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!completed) throw new Error("Integration webhook lease changed during completion");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "ok",
      });
      await tx.outbox.append({
        aggregateType: "integration_webhook",
        aggregateId: `${connectionId}:${eventId}`,
        streamSequence: 1,
        eventType: "integration.webhook.delivered",
        eventVersion: 1,
        occurredAt: input.now,
        trace: locked.trace,
        payload: {
          connectionId,
          eventId,
          eventType,
          attempt: input.claimed.attemptNumber,
        },
        availableAt: input.now,
      });
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "integration.webhook_delivered",
        targetKey: `connection:${connectionId}`,
        outcome: "success",
        change: {
          connectionId,
          eventId,
          eventType,
          attempt: input.claimed.attemptNumber,
          httpStatus,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
      input.logger.info(
        {
          event: "integration.webhook_delivered",
          trace: locked.trace,
          jobId: locked.id,
          connectionId,
          eventId,
          attempt: input.claimed.attemptNumber,
          workerId: input.workerId,
          mode: input.mode,
        },
        "signed outbound delivery completed",
      );
      await recordProviderSpan(tx, locked.trace, "success");
      return "completed" as const;
    }

    const retry = input.claimed.attemptNumber < input.maxAttempts;
    const retryAt = retry ? input.now + 1000 * input.claimed.attemptNumber : undefined;
    const failed = await tx.jobs.fail({
      jobId: locked.id,
      fence: input.claimed.job.fence,
      now: input.now,
      ...(retryAt === undefined ? {} : { retryAt }),
    });
    if (!failed) throw new Error("Integration webhook lease changed during failure");
    await tx.integrations.recordDelivery({
      connectionId,
      eventId,
      attempt: input.claimed.attemptNumber,
      status: retry ? "failed" : "exhausted",
      at: input.now,
    });
    await tx.attempts.finish({
      jobId: locked.id,
      number: input.claimed.attemptNumber,
      now: input.now,
      result: retry ? "failed" : "exhausted",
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
      action: retry ? "integration.webhook_retry" : "integration.webhook_exhausted",
      targetKey: `connection:${connectionId}`,
      outcome: "failure",
      change: {
        connectionId,
        eventId,
        eventType,
        attempt: input.claimed.attemptNumber,
        errorCode: deliveryError,
        httpStatus,
        retry,
        mode: input.mode,
      },
      trace: locked.trace,
      at: input.now,
    });
    input.logger.warn(
      {
        event: retry ? "integration.webhook_retry" : "integration.webhook_exhausted",
        trace: locked.trace,
        jobId: locked.id,
        connectionId,
        eventId,
        attempt: input.claimed.attemptNumber,
        errorCode: deliveryError,
        workerId: input.workerId,
        mode: input.mode,
      },
      retry
        ? "signed outbound delivery failed and is retried"
        : "signed outbound delivery exhausted attempts",
    );
    await recordProviderSpan(tx, locked.trace, "failure");
    return retry ? ("retried" as const) : ("failed" as const);
  });
}
