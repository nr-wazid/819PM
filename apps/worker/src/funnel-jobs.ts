import type { ClaimedJob, DatabaseHandle } from "@sbp/database";
import type { Logger } from "pino";
import type { WorkerMode } from "./runtime";

export async function processFunnelAbandonmentJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly logger: Logger;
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
        "stale lease cannot finalize funnel abandonment",
      );
      return "lease_lost" as const;
    }
    const completeJob = async (result: string) => {
      const completed = await tx.jobs.complete({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!completed) throw new Error("Funnel abandonment job lease changed during completion");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result,
      });
    };
    const journeyId = typeof locked.payload.journeyId === "string" ? locked.payload.journeyId : "";
    if (journeyId.length === 0) {
      const failed = await tx.jobs.fail({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!failed) throw new Error("Funnel abandonment job lease changed during failure");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "invalid_payload",
      });
      return "failed" as const;
    }
    const journey = await tx.funnels.getJourneyForUpdate(journeyId);
    if (!journey) {
      await completeJob("journey_missing");
      return "completed" as const;
    }
    if (journey.state !== "active") {
      await completeJob("skipped_not_active");
      return "completed" as const;
    }
    const version = await tx.funnels.getVersion(journey.versionId);
    if (!version) {
      await completeJob("version_missing");
      return "completed" as const;
    }
    const dueAt = journey.lastAt + version.inactivityMin * 60_000;
    if (input.now < dueAt) {
      const rescheduled = await tx.jobs.fail({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
        retryAt: dueAt,
      });
      if (!rescheduled) throw new Error("Funnel abandonment job lease changed during reschedule");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "rescheduled",
      });
      return "retried" as const;
    }
    const abandoned = await tx.funnels.updateJourney({
      id: journey.id,
      state: "abandoned",
      lastAt: journey.lastAt,
      completedAt: null,
      abandonedAt: input.now,
      at: input.now,
    });
    if (!abandoned) throw new Error("Funnel abandonment update failed");
    await tx.audit.append({
      actorKey: `worker:${input.workerId}`,
      action: "funnel.abandoned",
      targetKey: `funnel_journey:${abandoned.id}`,
      outcome: "success",
      change: {
        journeyId: abandoned.id,
        versionId: version.id,
        lastAt: abandoned.lastAt,
        abandonedAt: abandoned.abandonedAt,
        mode: input.mode,
      },
      trace: locked.trace,
      at: input.now,
    });
    await tx.outbox.append({
      aggregateType: "funnel_journey",
      aggregateId: abandoned.id,
      streamSequence: await tx.outbox.nextStreamSequence("funnel_journey", abandoned.id),
      eventType: "funnel.abandoned",
      eventVersion: 1,
      occurredAt: input.now,
      trace: locked.trace,
      payload: { journeyId: abandoned.id, versionId: version.id },
      availableAt: input.now,
    });
    await completeJob("abandoned");
    input.logger.info(
      {
        event: "funnel.abandoned",
        trace: locked.trace,
        jobId: locked.id,
        journeyId: abandoned.id,
        versionId: version.id,
        workerId: input.workerId,
        mode: input.mode,
      },
      "funnel journey abandoned",
    );
    return "completed" as const;
  });
}
