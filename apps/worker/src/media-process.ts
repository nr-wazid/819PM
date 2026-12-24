import {
  createMediaImageVariants,
  createObjectStorage,
  evaluateUploadPolicy,
  inspectMediaUpload,
  isQuarantineObjectKey,
  isSafeUploadObjectKey,
  MEDIA_IMAGE_TYPES,
  type MediaImageContentType,
  type MediaUploadContentType,
  mediaKindForContentType,
  mediaOriginalObjectKey,
  mediaVariantObjectKey,
  type ObjectStorage,
  type ObjectStorageConfig,
  sha256HexBytes,
  uploadPolicyForMediaVisibility,
} from "@sbp/core";
import type { ClaimedJob, DatabaseHandle } from "@sbp/database";
import type { Logger } from "pino";
import type { WorkerMode } from "./runtime";

export type MediaProcessStatus = "completed" | "retried" | "failed" | "lease_lost";

export function storageConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): ObjectStorageConfig {
  return {
    endpoint: (env.S3_ENDPOINT && env.S3_ENDPOINT.trim()) || "http://localhost:9000",
    region: (env.S3_REGION && env.S3_REGION.trim()) || "us-east-1",
    accessKeyId: (env.S3_ACCESS_KEY && env.S3_ACCESS_KEY.trim()) || "rustfsadmin",
    secretAccessKey: (env.S3_SECRET_KEY && env.S3_SECRET_KEY.trim()) || "rustfsadmin",
    bucket: (env.S3_BUCKET && env.S3_BUCKET.trim()) || "service-platform",
  };
}

export function storageFromEnv(
  env: Record<string, string | undefined> = process.env,
): ObjectStorage {
  return createObjectStorage(storageConfigFromEnv(env));
}

export async function processMediaJob(input: {
  readonly database: DatabaseHandle;
  readonly claimed: ClaimedJob;
  readonly workerId: string;
  readonly mode: WorkerMode;
  readonly now: number;
  readonly maxAttempts: number;
  readonly storage: ObjectStorage;
  readonly logger: Logger;
}): Promise<MediaProcessStatus> {
  const payload = input.claimed.job.payload;
  const uploadId = typeof payload.uploadId === "string" ? payload.uploadId : "";
  const versionId = typeof payload.versionId === "string" ? payload.versionId : "";
  const assetId = typeof payload.assetId === "string" ? payload.assetId : "";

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
        "stale lease cannot finalize media job",
      );
      return "lease_lost" as const;
    }

    const finishCompleted = async (
      emitReady: boolean,
      metadata?: {
        digest: string;
        width: number | null;
        height: number | null;
        recipe: string | null;
        variantSize: number;
        variantCount: number;
        mediaKind: string;
      },
    ): Promise<MediaProcessStatus> => {
      const completed = await tx.jobs.complete({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
      });
      if (!completed) throw new Error("Media job lease changed during completion");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: "ok",
      });
      if (emitReady && metadata) {
        const streamSequence = await tx.outbox.nextStreamSequence("asset", assetId);
        await tx.outbox.append({
          aggregateType: "asset",
          aggregateId: assetId,
          streamSequence,
          eventType: "media.ready",
          eventVersion: 1,
          occurredAt: input.now,
          trace: locked.trace,
          payload: { assetId, versionId },
          availableAt: input.now,
        });
        await tx.audit.append({
          actorKey: `worker:${input.workerId}`,
          action: "media.ready",
          targetKey: `asset:${assetId}`,
          outcome: "success",
          change: {
            assetId,
            versionId,
            digest: metadata.digest,
            width: metadata.width,
            height: metadata.height,
            variantRecipe: metadata.recipe,
            variantSize: metadata.variantSize,
            variantCount: metadata.variantCount,
            mediaKind: metadata.mediaKind,
            mode: input.mode,
          },
          trace: locked.trace,
          at: input.now,
        });
      }
      input.logger.info(
        {
          event: "media.ready",
          trace: locked.trace,
          jobId: locked.id,
          assetId,
          versionId,
          workerId: input.workerId,
          mode: input.mode,
          emitted: emitReady,
        },
        emitReady ? "media asset variant ready" : "media job replayed without duplicate event",
      );
      return "completed" as const;
    };

    const failAttempt = async (errorCode: string): Promise<MediaProcessStatus> => {
      const retry = input.claimed.attemptNumber < input.maxAttempts;
      const retryAt = retry ? input.now + 1000 * input.claimed.attemptNumber : undefined;
      const failed = await tx.jobs.fail({
        jobId: locked.id,
        fence: input.claimed.job.fence,
        now: input.now,
        ...(retryAt === undefined ? {} : { retryAt }),
      });
      if (!failed) throw new Error("Media job lease changed during failure");
      await tx.attempts.finish({
        jobId: locked.id,
        number: input.claimed.attemptNumber,
        now: input.now,
        result: retry ? "retry" : "failed",
      });
      await tx.audit.append({
        actorKey: `worker:${input.workerId}`,
        action: "media.process_failed",
        targetKey: `upload:${uploadId}`,
        outcome: "failure",
        change: {
          uploadId,
          versionId,
          assetId,
          errorCode,
          attempt: input.claimed.attemptNumber,
          retry,
          mode: input.mode,
        },
        trace: locked.trace,
        at: input.now,
      });
      input.logger.warn(
        {
          event: "media.process_failed",
          trace: locked.trace,
          jobId: locked.id,
          uploadId,
          versionId,
          errorCode,
          attempt: input.claimed.attemptNumber,
          retry,
          workerId: input.workerId,
          mode: input.mode,
        },
        retry ? "media transform failed and will retry" : "media transform exhausted attempts",
      );
      return retry ? ("retried" as const) : ("failed" as const);
    };

    if (!uploadId || !versionId || !assetId) return failAttempt("invalid_job_payload");
    const upload = await tx.media.getUpload(uploadId);
    const version = await tx.media.getVersion(versionId);
    const asset = await tx.media.getAsset(assetId);
    if (!upload || !version || !asset) return failAttempt("media_records_missing");
    if (upload.versionId !== versionId || version.assetId !== assetId) {
      return failAttempt("media_job_mismatch");
    }
    if (upload.state === "finalized" && asset.state === "ready") {
      return finishCompleted(false);
    }
    const mediaKind = mediaKindForContentType(upload.contentType);
    if (
      upload.state !== "quarantined" ||
      !upload.digest ||
      !mediaKind ||
      mediaKind !== asset.kind ||
      (mediaKind === "image" && (upload.width === null || upload.height === null))
    ) {
      return failAttempt("upload_not_quarantined");
    }
    const policy = uploadPolicyForMediaVisibility(upload.visibility);
    const policyDecision = evaluateUploadPolicy({
      policy,
      contentType: upload.contentType,
      declaredSize: upload.declaredSize,
      maxBytes: upload.declaredSize,
    });
    if (!policyDecision.allowed || !isQuarantineObjectKey(upload.quarantineKey)) {
      return failAttempt("upload_policy_denied");
    }
    if (
      mediaKind === "image" &&
      !MEDIA_IMAGE_TYPES.includes(upload.contentType as MediaImageContentType)
    ) {
      return failAttempt("unsupported_content_type");
    }
    const contentType = upload.contentType as MediaUploadContentType;
    try {
      const bytes = await input.storage.getObject(upload.quarantineKey);
      if (bytes.byteLength !== upload.declaredSize) {
        return failAttempt("quarantine_size_mismatch");
      }
      const digest = sha256HexBytes(bytes);
      if (digest !== upload.digest) return failAttempt("quarantine_digest_mismatch");
      const meta = await inspectMediaUpload(bytes, contentType);
      if (!meta) return failAttempt("quarantine_type_mismatch");
      if (meta.width !== upload.width || meta.height !== upload.height) {
        return failAttempt("quarantine_metadata_mismatch");
      }
      const originalKey = mediaOriginalObjectKey({
        policy,
        digest: upload.digest,
        contentType,
      });
      if (!isSafeUploadObjectKey(policy, originalKey)) {
        return failAttempt("unsafe_storage_key");
      }
      await input.storage.putObject({
        key: originalKey,
        bytes,
        contentType,
      });
      const originalStored = await input.storage.getObject(originalKey);
      if (sha256HexBytes(originalStored) !== upload.digest) {
        return failAttempt("original_verification_failed");
      }
      if (mediaKind !== "image") {
        await input.storage.deleteObject(upload.quarantineKey);
        const originalBlob = await tx.media.getOrCreateCleanBlob({
          digest: upload.digest,
          visibility: upload.visibility,
          blobKey: originalKey,
          size: bytes.byteLength,
          contentType,
          width: null,
          height: null,
          at: input.now,
        });
        await tx.media.completeMediaProcess({ uploadId, versionId, assetId, at: input.now });
        return finishCompleted(true, {
          digest: originalBlob.digest,
          width: null,
          height: null,
          recipe: null,
          variantSize: 0,
          variantCount: 0,
          mediaKind,
        });
      }
      const rawCrop = version.crop;
      const crop =
        typeof rawCrop.x === "number" &&
        typeof rawCrop.y === "number" &&
        typeof rawCrop.width === "number" &&
        typeof rawCrop.height === "number"
          ? {
              x: rawCrop.x,
              y: rawCrop.y,
              width: rawCrop.width,
              height: rawCrop.height,
            }
          : null;
      const rawProcessing = version.processing;
      const quality = typeof rawProcessing.quality === "number" ? rawProcessing.quality : undefined;
      const responsiveWidths = Array.isArray(rawProcessing.responsiveWidths)
        ? rawProcessing.responsiveWidths.filter(
            (entry): entry is number => typeof entry === "number" && Number.isFinite(entry),
          )
        : [];
      const generatedVariants = await createMediaImageVariants(bytes, {
        crop,
        quality,
        responsiveWidths,
      });
      const firstVariant = generatedVariants[0];
      if (!firstVariant) return failAttempt("transform_failed");
      const originalBlob = await tx.media.getOrCreateCleanBlob({
        digest: upload.digest,
        visibility: upload.visibility,
        blobKey: originalKey,
        size: bytes.byteLength,
        contentType,
        width: meta.width,
        height: meta.height,
        at: input.now,
      });
      for (const variant of generatedVariants) {
        const variantDigest = sha256HexBytes(variant.bytes);
        const variantKey = mediaVariantObjectKey({
          policy,
          recipe: variant.recipe,
          digest: variantDigest,
        });
        if (!isSafeUploadObjectKey(policy, variantKey)) {
          return failAttempt("unsafe_storage_key");
        }
        await input.storage.putObject({
          key: variantKey,
          bytes: variant.bytes,
          contentType: variant.contentType,
        });
        const variantStored = await input.storage.getObject(variantKey);
        if (sha256HexBytes(variantStored) !== variantDigest) {
          return failAttempt("variant_verification_failed");
        }
        const variantBlob = await tx.media.getOrCreateCleanBlob({
          digest: variantDigest,
          visibility: upload.visibility,
          blobKey: variantKey,
          size: variant.bytes.byteLength,
          contentType: variant.contentType,
          width: variant.width,
          height: variant.height,
          at: input.now,
        });
        await tx.media.upsertVariant({
          versionId,
          recipe: variant.recipe,
          blobId: variantBlob.id,
          blobKey: variantKey,
          digest: variantDigest,
          size: variant.bytes.byteLength,
          contentType: variant.contentType,
          width: variant.width,
          height: variant.height,
          at: input.now,
        });
      }
      await input.storage.deleteObject(upload.quarantineKey);
      await tx.media.completeMediaProcess({ uploadId, versionId, assetId, at: input.now });
      return finishCompleted(true, {
        digest: originalBlob.digest,
        width: meta.width,
        height: meta.height,
        recipe: firstVariant.recipe,
        variantSize: firstVariant.bytes.byteLength,
        variantCount: generatedVariants.length,
        mediaKind,
      });
    } catch (error) {
      if (error instanceof Error && error.name === "ObjectStorageError") {
        return failAttempt("storage_unavailable");
      }
      return failAttempt("transform_failed");
    }
  });
}
