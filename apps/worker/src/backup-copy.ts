import type { ClaimedJob, DatabaseHandle } from "@sbp/database";
import type { Logger } from "pino";
import { BackupFailure, performOffsiteCopy } from "../../web/src/backup";
import { loadConfig } from "../../web/src/config";
import type { WorkerMode } from "./runtime";

export async function processBackupCopyJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly logger: Logger;
  readonly appUrl?: string;
  readonly betterAuthSecret?: string;
}): Promise<"completed" | "failed" | "lease_lost"> {
  const { database, claimed, workerId, mode, now, logger } = input;
  const lease = await database.transaction(async (tx) => {
    const locked = await tx.jobs.lockLeased({
      jobId: claimed.job.id,
      fence: claimed.job.fence,
      now,
    });
    if (!locked) return { kind: "lease_lost" as const };
    const policy = await tx.backup.getBackupCopyPolicy();
    if (!policy || !policy.enabled) {
      const completed = await tx.jobs.complete({
        jobId: locked.id,
        fence: claimed.job.fence,
        now,
      });
      if (!completed) return { kind: "lease_lost" as const };
      await tx.attempts.finish({
        jobId: locked.id,
        number: claimed.attemptNumber,
        now,
        result: "skipped",
      });
      return { kind: "skipped" as const, reason: "policy_disabled" };
    }
    const backups = await tx.backup.listBackups();
    const latest = [...backups]
      .filter((backup) => backup.state === "captured" || backup.state === "verified")
      .sort(
        (left, right) => right.createdAt - left.createdAt || right.id.localeCompare(left.id),
      )[0];
    if (!latest) {
      const completed = await tx.jobs.complete({
        jobId: locked.id,
        fence: claimed.job.fence,
        now,
      });
      if (!completed) return { kind: "lease_lost" as const };
      await tx.attempts.finish({
        jobId: locked.id,
        number: claimed.attemptNumber,
        now,
        result: "skipped",
      });
      await tx.audit.append({
        actorKey: `worker:${workerId}`,
        action: "backup.copy_skipped",
        targetKey: "backup_copy_policy:singleton",
        outcome: "success",
        change: {
          reason: "no_backup",
          policyRevision: policy.revision,
          keep: policy.keep,
        },
        trace: locked.trace,
        at: now,
      });
      return { kind: "skipped" as const, reason: "no_backup" };
    }
    return {
      kind: "copy" as const,
      backupId: latest.id,
      traceId: locked.trace,
      keep: policy.keep,
    };
  });
  if (lease.kind === "lease_lost") return "lease_lost";
  if (lease.kind === "skipped") {
    logger.info(
      {
        event: "backup.copy_skipped",
        trace: claimed.job.trace,
        jobId: claimed.job.id,
        reason: lease.reason,
        workerId,
        mode,
      },
      "scheduled backup copy skipped",
    );
    return "completed";
  }
  let errorCode: string | null = null;
  try {
    const config = loadConfig({
      APP_URL: input.appUrl ?? process.env.APP_URL ?? "http://localhost:3000",
      BETTER_AUTH_SECRET:
        input.betterAuthSecret ??
        process.env.BETTER_AUTH_SECRET ??
        "worker-backup-copy-secret-0123456789abcdef",
      INSTALL_CLAIM_TOKEN: process.env.INSTALL_CLAIM_TOKEN ?? "worker-claim-token",
      ...process.env,
    });
    await performOffsiteCopy({
      config,
      database,
      backupId: lease.backupId,
      actorKey: `worker:${workerId}`,
      traceId: lease.traceId,
      at: now,
      keep: lease.keep,
    });
  } catch (error) {
    errorCode =
      error instanceof BackupFailure
        ? error.code
        : error instanceof Error
          ? error.name.slice(0, 80)
          : "unknown";
  }
  return database.transaction(async (tx) => {
    const completed =
      errorCode === null
        ? await tx.jobs.complete({ jobId: claimed.job.id, fence: claimed.job.fence, now })
        : await tx.jobs.fail({ jobId: claimed.job.id, fence: claimed.job.fence, now });
    if (!completed) return "lease_lost" as const;
    await tx.attempts.finish({
      jobId: claimed.job.id,
      number: claimed.attemptNumber,
      now,
      result: errorCode === null ? "ok" : "failed",
    });
    if (errorCode !== null) {
      await tx.audit.append({
        actorKey: `worker:${workerId}`,
        action: "backup.copy_job_failed",
        targetKey: `backup:${lease.backupId}`,
        outcome: "failure",
        change: {
          backupId: lease.backupId,
          errorCode,
        },
        trace: lease.traceId,
        at: now,
      });
    }
    logger.info(
      {
        event: "backup.copy_job",
        trace: lease.traceId,
        jobId: claimed.job.id,
        backupId: lease.backupId,
        status: errorCode === null ? "completed" : "failed",
        errorCode,
        workerId,
        mode,
      },
      "scheduled backup copy job processed",
    );
    return errorCode === null ? ("completed" as const) : ("failed" as const);
  });
}
