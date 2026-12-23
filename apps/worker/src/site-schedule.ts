import type { ClaimedJob, DatabaseHandle } from "@sbp/database";
import type { Logger } from "pino";
import { activatePreparedSiteRelease } from "../../web/src/site-publish";
import type { WorkerMode } from "./runtime";

export async function processSiteScheduleJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly appUrl: string;
  readonly logger: Logger;
}): Promise<"completed" | "failed" | "lease_lost"> {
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
        "stale lease cannot finalize site schedule",
      );
      return "lease_lost" as const;
    }

    const completeJob = async (result: string) => {
      const completed = await tx.jobs.complete({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!completed) throw new Error("Site schedule job lease changed during completion");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result,
      });
    };
    const failJob = async (
      result: string,
      scheduleId: string,
      code: string,
      detail: Record<string, unknown>,
    ) => {
      const failed = await tx.jobs.fail({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!failed) throw new Error("Site schedule job lease changed during failure");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result,
      });
      const key = `site_schedule:${scheduleId}`;
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "site.schedule_failed",
        targetKey: key,
        outcome: "failure",
        change: {
          scheduleId,
          jobId: locked.id,
          failureCode: code,
          ...detail,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
      input.logger.warn(
        {
          event: "site.schedule_failed",
          trace: locked.trace,
          jobId: locked.id,
          scheduleId,
          failureCode: code,
          workerId: input.workerId,
          mode: input.mode,
        },
        "scheduled site change failed",
      );
      return "failed" as const;
    };

    const scheduleId =
      typeof locked.payload.scheduleId === "string" ? locked.payload.scheduleId : "";
    if (scheduleId.length === 0) {
      return failJob("invalid_payload", "unknown", "invalid_payload", {
        payloadValid: false,
      });
    }
    const schedule = await tx.site.getSchedule(scheduleId);
    if (!schedule) {
      return failJob("missing_schedule", scheduleId, "schedule_missing", {
        scheduleFound: false,
      });
    }
    if (schedule.state !== "scheduled") {
      await completeJob("skipped");
      return "completed" as const;
    }

    const markMissed = async (expectedGeneration: number, currentGeneration: number) => {
      const missed = await tx.site.markScheduleMissed({
        id: schedule.id,
        failureCode: "base_changed",
        failureDetail: {
          expectedBaseGeneration: expectedGeneration,
          currentGeneration,
          expectedBaseReleaseId: schedule.baseReleaseId,
        },
        at: input.now,
      });
      if (!missed) throw new Error("Site schedule changed while marking missed");
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "site.schedule_missed",
        targetKey: `site_schedule:${schedule.id}`,
        outcome: "failure",
        change: {
          scheduleId: schedule.id,
          action: schedule.action,
          scope: schedule.scope,
          pageKey: schedule.pageKey,
          locale: schedule.locale,
          releaseId: schedule.releaseId,
          expectedBaseGeneration: expectedGeneration,
          currentGeneration,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
      await tx.outbox.append({
        aggregateType: "site_schedule",
        aggregateId: schedule.id,
        streamSequence: missed.revision,
        eventType: "site.schedule_missed",
        eventVersion: 1,
        occurredAt: input.now,
        trace: locked.trace,
        payload: {
          scheduleId: schedule.id,
          action: schedule.action,
          scope: schedule.scope,
          reason: "base_changed",
          expectedBaseGeneration: expectedGeneration,
          currentGeneration,
        },
        availableAt: input.now,
      });
      await completeJob("missed");
      input.logger.warn(
        {
          event: "site.schedule_missed",
          trace: locked.trace,
          jobId: locked.id,
          scheduleId: schedule.id,
          expectedBaseGeneration: expectedGeneration,
          currentGeneration,
          workerId: input.workerId,
          mode: input.mode,
        },
        "scheduled site change missed because its base generation changed",
      );
      return "completed" as const;
    };

    const live = await tx.site.getLive();
    if (live.generation !== schedule.baseGeneration || live.releaseId !== schedule.baseReleaseId) {
      return markMissed(schedule.baseGeneration, live.generation);
    }
    if (!schedule.releaseId) {
      const failed = await tx.site.markScheduleFailed({
        id: schedule.id,
        failureCode: "release_missing",
        failureDetail: { reason: "prepared_release_missing" },
        at: input.now,
      });
      if (failed) {
        return failJob("release_missing", schedule.id, "release_missing", {
          releasePresent: false,
        });
      }
      throw new Error("Site schedule changed while marking failed");
    }
    const activation = await activatePreparedSiteRelease(tx, {
      releaseId: schedule.releaseId,
      baseGeneration: schedule.baseGeneration,
      at: input.now,
      traceId: locked.trace,
      actorKey: `worker:${input.workerId}`,
      appUrl: input.appUrl,
      scheduled: {
        scheduleId: schedule.id,
        action: schedule.action,
        scope: schedule.scope,
        pageKey: schedule.pageKey,
        locale: schedule.locale,
      },
    });
    if (activation.status === "stale_generation") {
      return markMissed(schedule.baseGeneration, activation.currentGeneration);
    }
    if (activation.status !== "ok") {
      const failureCode =
        activation.status === "release_not_ready"
          ? `release_${activation.state}`
          : "release_missing";
      await tx.site.markScheduleFailed({
        id: schedule.id,
        failureCode,
        failureDetail: {
          status: activation.status,
          ...(activation.status === "release_not_ready" ? { state: activation.state } : {}),
        },
        at: input.now,
      });
      return failJob("activation_failed", schedule.id, failureCode, {
        activationStatus: activation.status,
      });
    }
    if (schedule.action === "expire" || schedule.action === "unpublish") {
      const expiredPublications = await tx.cms.expirePublicationsForRemoval({
        scope: schedule.scope,
        pageKey: schedule.pageKey,
        locale: schedule.locale,
        at: input.now,
      });
      for (const removed of expiredPublications) {
        const publication = removed.publication;
        await tx.audit.append({
          actorKey: `worker:${input.workerId}`,
          action: "cms.publication_expired",
          targetKey: `cms_publication:${publication.id}`,
          outcome: "success",
          change: {
            publicationId: publication.id,
            collectionKey: publication.collectionKey,
            entryId: publication.entryId,
            revisionId: publication.revisionId,
            locale: publication.locale,
            pageKey: publication.pageKey,
            scheduleId: schedule.id,
            releaseId: activation.release.id,
            generation: activation.generation,
            bindingCount: removed.bindingCount,
            reason: schedule.action === "expire" ? "scheduled_expiration" : "scheduled_unpublish",
            mode: input.mode,
          },
          trace: locked.trace,
          at: input.now,
        });
        await tx.outbox.append({
          aggregateType: "cms_publication",
          aggregateId: publication.id,
          streamSequence: publication.revision,
          eventType: "cms.publication_removed",
          eventVersion: 1,
          occurredAt: input.now,
          trace: locked.trace,
          payload: {
            publicationId: publication.id,
            collectionKey: publication.collectionKey,
            entryId: publication.entryId,
            revisionId: publication.revisionId,
            locale: publication.locale,
            pageKey: publication.pageKey,
            scheduleId: schedule.id,
            releaseId: activation.release.id,
            generation: activation.generation,
            reason: "expired",
          },
          availableAt: input.now,
        });
      }
    }

    const updated = await tx.site.markScheduleApplied({
      id: schedule.id,
      appliedGeneration: activation.generation,
      at: input.now,
    });
    if (!updated) throw new Error("Site schedule changed while marking applied");
    await tx.audit.append({
      actorKey: `worker:${input.workerId}`,
      action: "site.schedule_applied",
      targetKey: `site_schedule:${schedule.id}`,
      outcome: "success",
      change: {
        scheduleId: schedule.id,
        action: schedule.action,
        scope: schedule.scope,
        pageKey: schedule.pageKey,
        locale: schedule.locale,
        releaseId: schedule.releaseId,
        baseGeneration: schedule.baseGeneration,
        generation: activation.generation,
        mode: input.mode,
      },
      trace: locked.trace,
      at: input.now,
    });
    await tx.outbox.append({
      aggregateType: "site_schedule",
      aggregateId: schedule.id,
      streamSequence: updated.revision,
      eventType: "site.schedule_applied",
      eventVersion: 1,
      occurredAt: input.now,
      trace: locked.trace,
      payload: {
        scheduleId: schedule.id,
        action: schedule.action,
        scope: schedule.scope,
        releaseId: schedule.releaseId,
        generation: activation.generation,
      },
      availableAt: input.now,
    });
    await completeJob("ok");
    input.logger.info(
      {
        event: "site.schedule_applied",
        trace: locked.trace,
        jobId: locked.id,
        scheduleId: schedule.id,
        action: schedule.action,
        releaseId: schedule.releaseId,
        generation: activation.generation,
        workerId: input.workerId,
        mode: input.mode,
      },
      "scheduled site change applied",
    );
    return "completed" as const;
  });
}
