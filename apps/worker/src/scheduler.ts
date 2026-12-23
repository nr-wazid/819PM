import { randomUUID } from "node:crypto";
import { nextScheduleOccurrence } from "@sbp/core";
import type { DatabaseHandle } from "@sbp/database";
import type { Logger } from "pino";

export interface SchedulerOptions {
  readonly workerId: string;
  readonly mode: "local" | "separate";
  readonly logger: Logger;
}

export async function materializeDueSchedules(
  database: DatabaseHandle,
  now: number,
  options: SchedulerOptions,
): Promise<number> {
  const due = await database.transaction(async (tx) => tx.schedules.due(now));
  let enqueuedCount = 0;
  for (const candidate of due) {
    const outcome = await database.transaction(async (tx) => {
      const current = await tx.schedules.lockDue(candidate.id, now);
      if (!current) return { enqueued: false };
      const occurrenceAt = current.nextAt;
      const nextAt = nextScheduleOccurrence(current.rule, current.zone, now, current.nextAt);
      const trace = randomUUID();
      let jobId: string | null = null;
      if (current.catchUpPolicy === "run_once") {
        const enqueued = await tx.jobs.enqueue({
          kind: current.kind,
          dedupeKey: `schedule:${current.id}:${occurrenceAt}`,
          dueAt: occurrenceAt,
          priority: current.priority,
          payload: current.payload,
          trace,
          now,
          ...(current.timeoutMs !== null ? { timeoutMs: current.timeoutMs } : {}),
          ...(current.concurrencyKey !== null && current.concurrencyLimit !== null
            ? {
                concurrencyKey: current.concurrencyKey,
                concurrencyLimit: current.concurrencyLimit,
              }
            : {}),
        });
        jobId = enqueued.job.id;
      }
      const updated = await tx.schedules.recordTick({
        scheduleId: current.id,
        nextAt,
        jobId,
        at: now,
      });
      if (!updated) throw new Error("Schedule disappeared during tick");
      await tx.audit.append({
        actorKey: `worker:${options.workerId}`,
        action: "schedule.tick",
        targetKey: `schedule:${current.id}`,
        outcome: "success",
        change: {
          scheduleId: current.id,
          kind: current.kind,
          policy: current.catchUpPolicy,
          occurrenceAt,
          nextAt,
          enqueued: current.catchUpPolicy === "run_once",
          ...(jobId ? { jobId } : {}),
          mode: options.mode,
        },
        trace,
        at: now,
      });
      options.logger.info(
        {
          event: "schedule.tick",
          trace,
          scheduleId: current.id,
          policy: current.catchUpPolicy,
          occurrenceAt,
          nextAt,
          jobId,
          workerId: options.workerId,
          mode: options.mode,
        },
        "recurring schedule tick processed",
      );
      return { enqueued: current.catchUpPolicy === "run_once" };
    });
    if (outcome.enqueued) enqueuedCount += 1;
  }
  return enqueuedCount;
}
