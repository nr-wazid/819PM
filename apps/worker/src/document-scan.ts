import {
  documentObjectKey,
  isSafeUploadObjectKey,
  type ObjectStorage,
  sha256HexBytes,
  uploadPolicyForDocument,
  validateDocumentBytes,
} from "@sbp/core";
import type { ClaimedJob, DatabaseHandle } from "@sbp/database";
import type { Logger } from "pino";
import type { WorkerMode } from "./runtime";

export type DocumentScanStatus = "completed" | "retried" | "failed" | "lease_lost";

export async function processDocumentScanJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly maxAttempts: number;
  readonly storage: ObjectStorage;
  readonly scannerUnavailable?: boolean;
  readonly logger: Logger;
}): Promise<DocumentScanStatus> {
  const payload = input.claimed.job.payload;
  const versionId = typeof payload.versionId === "string" ? payload.versionId : "";
  const itemId = typeof payload.itemId === "string" ? payload.itemId : "";
  const checklistId = typeof payload.checklistId === "string" ? payload.checklistId : "";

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
        "stale lease cannot finalize document scan",
      );
      return "lease_lost" as const;
    }

    const finishCompleted = async (
      emitted: boolean,
      metadata?: { digest: string; size: number },
    ): Promise<DocumentScanStatus> => {
      const completed = await tx.jobs.complete({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!completed) throw new Error("Document scan job lease changed during completion");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "ok",
      });
      if (emitted && metadata) {
        await tx.audit.append({
          actorKey: `worker:${input.workerId}`,
          action: "document.scan_completed",
          targetKey: `document_version:${versionId}`,
          outcome: "success",
          change: {
            checklistId,
            itemId,
            versionId,
            digest: metadata.digest,
            size: metadata.size,
            mode: input.mode,
          },
          trace: locked.trace,
          at: input.now,
        });
      }
      input.logger.info(
        {
          event: "document.scan_completed",
          trace: locked.trace,
          jobId: locked.id,
          versionId,
          itemId,
          workerId: input.workerId,
          mode: input.mode,
          emitted,
        },
        emitted
          ? "document inspection completed"
          : "document scan replayed without duplicate audit",
      );
      return "completed" as const;
    };

    const failAttempt = async (errorCode: string): Promise<DocumentScanStatus> => {
      const retry = input.claimed.attemptNumber < input.maxAttempts;
      const retryAt = retry ? input.now + 1000 * input.claimed.attemptNumber : undefined;
      const failed = await tx.jobs.fail({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
        ...(retryAt === undefined ? {} : { retryAt }),
      });
      if (!failed) throw new Error("Document scan job lease changed during failure");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: retry ? "retry" : "failed",
      });
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "document.scan_failed",
        targetKey: `document_version:${versionId || "unknown"}`,
        outcome: "failure",
        change: {
          checklistId,
          itemId,
          versionId,
          errorCode,
          attempt: input.claimed.attemptNumber,
          retry,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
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
      input.logger.warn(
        {
          event: "document.scan_failed",
          trace: locked.trace,
          jobId: locked.id,
          versionId,
          errorCode,
          attempt: input.claimed.attemptNumber,
          retry,
          workerId: input.workerId,
          mode: input.mode,
        },
        retry
          ? "document inspection failed and will retry"
          : "document inspection exhausted attempts",
      );
      return retry ? ("retried" as const) : ("failed" as const);
    };

    if (!versionId || !itemId || !checklistId) return failAttempt("invalid_job_payload");
    const version = await tx.documents.getVersion(versionId);
    if (!version) return failAttempt("document_version_missing");
    if (version.itemId !== itemId) return failAttempt("document_job_mismatch");
    const item = await tx.documents.getItem(itemId);
    const checklist = await tx.documents.getChecklist(checklistId);
    if (!item || !checklist || item.checklistId !== checklist.id) {
      return failAttempt("document_records_missing");
    }
    if (version.state !== "quarantined") {
      return finishCompleted(false);
    }
    if (input.scannerUnavailable) return failAttempt("scanner_unavailable");

    try {
      if (
        !isSafeUploadObjectKey(uploadPolicyForDocument(), version.blobKey) ||
        version.blobKey !== documentObjectKey(version.id, version.digest)
      ) {
        return failAttempt("unsafe_storage_key");
      }
      const bytes = await input.storage.getObject(version.blobKey);
      if (sha256HexBytes(bytes) !== version.digest) return failAttempt("document_digest_mismatch");
      if (bytes.byteLength !== version.size) return failAttempt("document_size_mismatch");
      if (!validateDocumentBytes(bytes, version.contentType).ok) {
        return failAttempt("document_inspection_failed");
      }
      await tx.documents.updateVersionState({
        id: version.id,
        state: "ready_for_review",
        at: input.now,
      });
      const versions = await tx.documents.listVersions(item.id);
      if (versions[0]?.id === version.id) {
        await tx.documents.updateItemState({
          id: item.id,
          state: "ready_for_review",
          at: input.now,
        });
      }
      return finishCompleted(true, { digest: version.digest, size: version.size });
    } catch (error) {
      if (error instanceof Error && error.name === "ObjectStorageError") {
        return failAttempt("storage_unavailable");
      }
      return failAttempt("document_inspection_failed");
    }
  });
}
