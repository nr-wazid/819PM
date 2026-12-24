import { mediaKindForContentType, newId, quarantineObjectKey } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  AssetBatchItemRecord,
  AssetBatchRecord,
  AssetRecord,
  AssetState,
  AssetUsageRecord,
  AssetVersionRecord,
  AssetVisibility,
  BlobRecord,
  BlobState,
  CreateUploadOutcome,
  DatabaseDialect,
  FinalizeUploadOutcome,
  FolderRecord,
  UploadRecord,
  UploadState,
  VariantRecord,
} from "./types";

export interface MediaSession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}

function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value))) {
    return Number(value);
  }
  throw new Error(`Expected numeric database value for ${field}`);
}
function nullableNumber(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : toNumber(value, field);
}
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}

function mapFolder(row: Record<string, unknown>): FolderRecord {
  return {
    id: String(row.id),
    parentId: nullableString(row.parent_id),
    name: String(row.name),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapBatch(row: Record<string, unknown>): AssetBatchRecord {
  return {
    id: String(row.id),
    batchKey: nullableString(row.batch_key),
    folderId: nullableString(row.folder_id),
    visibility: String(row.visibility) as AssetVisibility,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapBatchItem(row: Record<string, unknown>): AssetBatchItemRecord {
  return {
    id: String(row.id),
    batchId: String(row.batch_id),
    itemIndex: toNumber(row.item_index, "item_index"),
    assetId: String(row.asset_id),
    uploadId: String(row.upload_id),
    filename: String(row.filename),
    contentType: String(row.content_type),
    declaredSize: toNumber(row.declared_size, "declared_size"),
    state: String(row.state),
    errorCode: nullableString(row.error_code),
    retryCount: toNumber(row.retry_count, "retry_count"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapAsset(row: Record<string, unknown>): AssetRecord {
  const tags = toJson<unknown>(row.tags);
  return {
    id: String(row.id),
    folderId: nullableString(row.folder_id),
    kind: String(row.kind),
    title: String(row.title),
    alt: String(row.alt),
    tags: Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string") : [],
    visibility: String(row.visibility) as AssetVisibility,
    state: String(row.state) as AssetState,
    currentVersionId: nullableString(row.current_version_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapUpload(row: Record<string, unknown>): UploadRecord {
  return {
    id: String(row.id),
    assetId: String(row.asset_id),
    filename: String(row.filename),
    declaredSize: toNumber(row.declared_size, "declared_size"),
    contentType: String(row.content_type),
    visibility: String(row.visibility) as AssetVisibility,
    state: String(row.state) as UploadState,
    digest: nullableString(row.digest),
    width: nullableNumber(row.width, "width"),
    height: nullableNumber(row.height, "height"),
    quarantineKey: String(row.quarantine_key),
    versionId: nullableString(row.version_id),
    errorCode: nullableString(row.error_code),
    expiresAt: toNumber(row.expires_at, "expires_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapBlob(row: Record<string, unknown>): BlobRecord {
  return {
    id: String(row.id),
    digest: String(row.digest),
    visibility: String(row.visibility) as AssetVisibility,
    blobKey: String(row.blob_key),
    size: toNumber(row.size, "size"),
    contentType: String(row.content_type),
    width: nullableNumber(row.width, "width"),
    height: nullableNumber(row.height, "height"),
    state: String(row.state) as BlobState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapVersion(row: Record<string, unknown>): AssetVersionRecord {
  return {
    id: String(row.id),
    assetId: String(row.asset_id),
    uploadId: String(row.upload_id),
    blobId: String(row.blob_id),
    digest: String(row.digest),
    focus: toJson<Record<string, unknown>>(row.focus),
    crop: toJson<Record<string, unknown>>(row.crop),
    processing: toJson<Record<string, unknown>>(row.processing),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapVariant(row: Record<string, unknown>): VariantRecord {
  return {
    id: String(row.id),
    versionId: String(row.version_id),
    recipe: String(row.recipe),
    blobId: String(row.blob_id),
    blobKey: String(row.blob_key),
    digest: String(row.digest),
    size: toNumber(row.size, "size"),
    contentType: String(row.content_type),
    width: nullableNumber(row.width, "width"),
    height: nullableNumber(row.height, "height"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}

const FOLDER_COLUMNS = sql`id, parent_id, name, created_at, updated_at, revision`;
const ASSET_COLUMNS = sql`id, folder_id, kind, title, alt, tags, visibility, state, current_version_id, created_at, updated_at, revision`;
const BATCH_COLUMNS = sql`id, batch_key, folder_id, visibility, created_at, updated_at, revision`;
const BATCH_ITEM_COLUMNS = sql`id, batch_id, item_index, asset_id, upload_id, filename, content_type, declared_size, state, error_code, retry_count, created_at, updated_at, revision`;
const UPLOAD_COLUMNS = sql`id, asset_id, filename, declared_size, content_type, visibility, state, digest, width, height, quarantine_key, version_id, error_code, expires_at, created_at, updated_at, revision`;
const BLOB_COLUMNS = sql`id, digest, visibility, blob_key, size, content_type, width, height, state, created_at, updated_at`;
const VERSION_COLUMNS = sql`id, asset_id, upload_id, blob_id, digest, focus, crop, processing, created_at, updated_at`;
function mapUsage(row: Record<string, unknown>): AssetUsageRecord {
  return {
    id: String(row.id),
    versionId: String(row.version_id),
    consumer: String(row.consumer),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
const VARIANT_COLUMNS = sql`id, version_id, recipe, blob_id, blob_key, digest, size, content_type, width, height, created_at, updated_at`;

export function createMediaOperations(dialect: DatabaseDialect, session: MediaSession) {
  const getAsset = async (id: string): Promise<AssetRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ASSET_COLUMNS} FROM asset WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapAsset(rows[0]) : null;
  };
  const getUpload = async (id: string): Promise<UploadRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${UPLOAD_COLUMNS} FROM upload WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapUpload(rows[0]) : null;
  };
  const getFolder = async (id: string): Promise<FolderRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${FOLDER_COLUMNS} FROM folder WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapFolder(rows[0]) : null;
  };
  const getBatch = async (id: string): Promise<AssetBatchRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${BATCH_COLUMNS} FROM asset_batch WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapBatch(rows[0]) : null;
  };
  const getBatchItem = async (
    batchId: string,
    itemId: string,
  ): Promise<AssetBatchItemRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${BATCH_ITEM_COLUMNS} FROM asset_batch_item
      WHERE batch_id = ${batchId} AND id = ${itemId} LIMIT 1
    `);
    return rows[0] ? mapBatchItem(rows[0]) : null;
  };
  const usedStorageBytes = async (): Promise<number> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT
        COALESCE((SELECT SUM(size) FROM blob WHERE state = 'clean'), 0) +
        COALESCE((SELECT SUM(declared_size) FROM upload WHERE state IN ('reserved', 'quarantined')), 0)
        AS used
    `);
    return toNumber(rows[0]?.used ?? 0, "used");
  };
  const getVersion = async (id: string): Promise<AssetVersionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${VERSION_COLUMNS} FROM asset_version WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapVersion(rows[0]) : null;
  };
  const getBlob = async (id: string): Promise<BlobRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${BLOB_COLUMNS} FROM blob WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapBlob(rows[0]) : null;
  };
  const findBlobByDigest = async (
    digest: string,
    visibility: AssetVisibility,
  ): Promise<BlobRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${BLOB_COLUMNS} FROM blob
      WHERE digest = ${digest} AND visibility = ${visibility} LIMIT 1
    `);
    return rows[0] ? mapBlob(rows[0]) : null;
  };
  const markUpload = async (
    id: string,
    state: UploadState,
    errorCode: string | null,
    at: number,
  ): Promise<UploadRecord | null> => {
    await session.run(sql`
      UPDATE upload
      SET state = ${state}, error_code = ${errorCode}, updated_at = ${at}, revision = revision + 1
      WHERE id = ${id}
    `);
    return getUpload(id);
  };

  return {
    async listFolders(): Promise<readonly FolderRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FOLDER_COLUMNS} FROM folder ORDER BY parent_id NULLS FIRST, name ASC, id ASC
      `);
      return rows.map(mapFolder);
    },
    getFolder,
    async createFolder(input: {
      parentId: string | null;
      name: string;
      at: number;
    }): Promise<FolderRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO folder (id, parent_id, name, created_at, updated_at, revision)
        VALUES (${id}, ${input.parentId}, ${input.name}, ${input.at}, ${input.at}, 1)
      `);
      const created = await getFolder(id);
      if (!created) throw new Error("Folder insert failed");
      return created;
    },
    async updateFolder(input: {
      id: string;
      parentId?: string | null;
      name?: string;
      at: number;
    }): Promise<FolderRecord | null> {
      const existing = await getFolder(input.id);
      if (!existing) return null;
      const parentId = Object.hasOwn(input, "parentId")
        ? (input.parentId ?? null)
        : existing.parentId;
      const name = input.name ?? existing.name;
      await session.run(sql`
        UPDATE folder
        SET parent_id = ${parentId}, name = ${name}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getFolder(input.id);
    },
    async deleteFolder(id: string): Promise<boolean> {
      const existing = await getFolder(id);
      if (!existing) return false;
      await session.run(sql`DELETE FROM folder WHERE id = ${id}`);
      return true;
    },
    async countChildFolders(parentId: string): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM folder WHERE parent_id = ${parentId}
      `);
      return toNumber(rows[0]?.count ?? 0, "count");
    },
    async countAssetsInFolder(folderId: string): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM asset WHERE folder_id = ${folderId}
      `);
      return toNumber(rows[0]?.count ?? 0, "count");
    },
    async createAsset(input: {
      id?: string;
      folderId?: string | null;
      kind?: string;
      title: string;
      alt: string;
      tags: readonly string[];
      visibility: AssetVisibility;
      at: number;
    }): Promise<AssetRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO asset (
          id, folder_id, kind, title, alt, tags, visibility, state, current_version_id,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.folderId ?? null}, ${input.kind ?? "image"}, ${input.title},
          ${input.alt}, ${jsonValue(dialect, input.tags)}, ${input.visibility}, 'draft', NULL,
          ${input.at}, ${input.at}, 1
        )
      `);
      const saved = await getAsset(id);
      if (!saved) throw new Error("Asset insert failed");
      return saved;
    },
    async importAsset(input: {
      id: string;
      kind: string;
      title: string;
      alt: string;
      tags: readonly string[];
      visibility: AssetVisibility;
      currentVersionId: string | null;
      createdAt: number;
      updatedAt: number;
      blobs: readonly {
        id: string;
        digest: string;
        visibility: AssetVisibility;
        blobKey: string;
        size: number;
        contentType: string;
        width: number | null;
        height: number | null;
        createdAt: number;
        updatedAt: number;
      }[];
      versions: readonly {
        id: string;
        uploadId: string;
        blobId: string;
        digest: string;
        focus: Record<string, unknown>;
        crop: Record<string, unknown>;
        processing: Record<string, unknown>;
        createdAt: number;
        updatedAt: number;
      }[];
      variants: readonly {
        id: string;
        versionId: string;
        recipe: string;
        blobId: string;
        blobKey: string;
        digest: string;
        size: number;
        contentType: string;
        width: number | null;
        height: number | null;
        createdAt: number;
        updatedAt: number;
      }[];
    }): Promise<AssetRecord> {
      for (const blob of input.blobs) {
        await session.run(sql`
          INSERT INTO blob (
            id, digest, visibility, blob_key, size, content_type, width, height, state,
            created_at, updated_at
          ) VALUES (
            ${blob.id}, ${blob.digest}, ${blob.visibility}, ${blob.blobKey}, ${blob.size},
            ${blob.contentType}, ${blob.width}, ${blob.height}, 'clean',
            ${blob.createdAt}, ${blob.updatedAt}
          )
        `);
      }
      await session.run(sql`
        INSERT INTO asset (
          id, folder_id, kind, title, alt, tags, visibility, state, current_version_id,
          created_at, updated_at, revision
        ) VALUES (
          ${input.id}, NULL, ${input.kind}, ${input.title}, ${input.alt},
          ${jsonValue(dialect, input.tags)}, ${input.visibility}, 'ready',
          ${input.currentVersionId}, ${input.createdAt}, ${input.updatedAt}, 1
        )
      `);
      for (const version of input.versions) {
        await session.run(sql`
          INSERT INTO asset_version (
            id, asset_id, upload_id, blob_id, digest, focus, crop, processing,
            created_at, updated_at
          ) VALUES (
            ${version.id}, ${input.id}, ${version.uploadId}, ${version.blobId},
            ${version.digest}, ${jsonValue(dialect, version.focus)},
            ${jsonValue(dialect, version.crop)}, ${jsonValue(dialect, version.processing)},
            ${version.createdAt}, ${version.updatedAt}
          )
        `);
      }
      for (const variant of input.variants) {
        await session.run(sql`
          INSERT INTO variant (
            id, version_id, recipe, blob_id, blob_key, digest, size, content_type,
            width, height, created_at, updated_at
          ) VALUES (
            ${variant.id}, ${variant.versionId}, ${variant.recipe}, ${variant.blobId},
            ${variant.blobKey}, ${variant.digest}, ${variant.size}, ${variant.contentType},
            ${variant.width}, ${variant.height}, ${variant.createdAt}, ${variant.updatedAt}
          )
        `);
      }
      const saved = await getAsset(input.id);
      if (!saved) throw new Error("Imported asset insert failed");
      return saved;
    },
    getAsset,
    async updateAsset(input: {
      id: string;
      title?: string;
      alt?: string;
      tags?: readonly string[];
      folderId?: string | null;
      at: number;
    }): Promise<AssetRecord | null> {
      const existing = await getAsset(input.id);
      if (!existing) return null;
      const folderId = Object.hasOwn(input, "folderId")
        ? (input.folderId ?? null)
        : existing.folderId;
      const title = input.title ?? existing.title;
      const alt = input.alt ?? existing.alt;
      const tags = input.tags ?? existing.tags;
      await session.run(sql`
        UPDATE asset
        SET folder_id = ${folderId}, title = ${title}, alt = ${alt},
            tags = ${jsonValue(dialect, tags)}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getAsset(input.id);
    },
    async listAssets(): Promise<readonly AssetRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ASSET_COLUMNS} FROM asset ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapAsset);
    },
    usedStorageBytes,
    async createUpload(input: {
      id?: string;
      assetId: string;
      filename: string;
      declaredSize: number;
      contentType: string;
      expiresAt: number;
      quotaBytes: number;
      at: number;
    }): Promise<CreateUploadOutcome> {
      if (dialect === "postgres") {
        await session.all<Record<string, unknown>>(sql`
          SELECT id FROM installation LIMIT 1 FOR UPDATE
        `);
      }
      const asset = await getAsset(input.assetId);
      if (!asset) return { status: "asset_missing" };
      if (asset.state === "archived") return { status: "asset_archived" };
      if (mediaKindForContentType(input.contentType) !== asset.kind) {
        return { status: "kind_mismatch" };
      }
      const usedBytes = await usedStorageBytes();
      if (usedBytes + input.declaredSize > input.quotaBytes) {
        return { status: "quota_exceeded", usedBytes, quotaBytes: input.quotaBytes };
      }
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO upload (
          id, asset_id, filename, declared_size, content_type, visibility, state, digest,
          width, height, quarantine_key, version_id, error_code, expires_at, created_at,
          updated_at, revision
        ) VALUES (
          ${id}, ${input.assetId}, ${input.filename}, ${input.declaredSize}, ${input.contentType},
          ${asset.visibility}, 'reserved', NULL, NULL, NULL, ${quarantineObjectKey(id)}, NULL, NULL,
          ${input.expiresAt}, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getUpload(id);
      if (!created) throw new Error("Upload insert failed");
      return { status: "ok", upload: created };
    },
    getUpload,
    async markUploadRejected(
      id: string,
      errorCode: string,
      at: number,
    ): Promise<UploadRecord | null> {
      return markUpload(id, "rejected", errorCode, at);
    },
    async markUploadExpired(id: string, at: number): Promise<UploadRecord | null> {
      return markUpload(id, "expired", "upload_expired", at);
    },
    async markUploadQuarantined(input: {
      uploadId: string;
      digest: string;
      width: number | null;
      height: number | null;
      contentType: string;
      quarantineKey: string;
      at: number;
    }): Promise<UploadRecord | null> {
      await session.run(sql`
        UPDATE upload
        SET state = 'quarantined', digest = ${input.digest}, width = ${input.width},
            height = ${input.height}, content_type = ${input.contentType},
            quarantine_key = ${input.quarantineKey}, error_code = NULL,
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.uploadId}
      `);
      return getUpload(input.uploadId);
    },
    async finalizeUpload(input: {
      assetId: string;
      uploadId: string;
      alt: string;
      focus: Record<string, unknown>;
      crop: Record<string, unknown>;
      processing: Record<string, unknown>;
      at: number;
    }): Promise<FinalizeUploadOutcome> {
      const asset = await getAsset(input.assetId);
      if (!asset) return { status: "asset_missing" };
      const upload = await getUpload(input.uploadId);
      if (!upload) return { status: "upload_missing" };
      if (upload.assetId !== input.assetId) return { status: "upload_asset_mismatch" };
      if (upload.versionId) {
        const existing = await getVersion(upload.versionId);
        if (existing) {
          return {
            status: "ok",
            versionId: existing.id,
            assetId: asset.id,
            state: asset.state === "ready" ? "ready" : "processing",
            newlyFinalized: false,
          };
        }
      }
      if (asset.state === "archived") return { status: "asset_archived" };
      if (upload.state === "rejected") return { status: "upload_rejected" };
      if (upload.state === "expired" || upload.expiresAt <= input.at) {
        await markUpload(input.uploadId, "expired", "upload_expired", input.at);
        return { status: "upload_expired" };
      }
      const mediaKind = mediaKindForContentType(upload.contentType);
      if (
        upload.state !== "quarantined" ||
        !upload.digest ||
        !mediaKind ||
        mediaKind !== asset.kind ||
        (mediaKind === "image" && (upload.width === null || upload.height === null))
      ) {
        return { status: "upload_not_ready" };
      }
      let blob = await findBlobByDigest(upload.digest, upload.visibility);
      if (!blob) {
        const blobId = newId();
        await session.run(sql`
          INSERT INTO blob (
            id, digest, visibility, blob_key, size, content_type, width, height, state,
            created_at, updated_at
          ) VALUES (
            ${blobId}, ${upload.digest}, ${upload.visibility}, ${upload.quarantineKey},
            ${upload.declaredSize}, ${upload.contentType}, ${upload.width}, ${upload.height},
            'quarantined', ${input.at}, ${input.at}
          )
        `);
        blob = await getBlob(blobId);
        if (!blob) throw new Error("Blob insert failed");
      }
      const versionId = newId();
      await session.run(sql`
        INSERT INTO asset_version (
          id, asset_id, upload_id, blob_id, digest, focus, crop, processing, created_at, updated_at
        ) VALUES (
          ${versionId}, ${input.assetId}, ${input.uploadId}, ${blob.id}, ${upload.digest},
          ${jsonValue(dialect, input.focus)}, ${jsonValue(dialect, input.crop)},
          ${jsonValue(dialect, input.processing)}, ${input.at}, ${input.at}
        )
      `);
      await session.run(sql`
        UPDATE upload
        SET version_id = ${versionId}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.uploadId}
      `);
      await session.run(sql`
        UPDATE asset
        SET alt = ${input.alt}, state = 'processing', current_version_id = ${versionId},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.assetId}
      `);
      return {
        status: "ok",
        versionId,
        assetId: input.assetId,
        state: "processing",
        newlyFinalized: true,
      };
    },
    getVersion,
    async listVersions(assetId: string): Promise<readonly AssetVersionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VERSION_COLUMNS} FROM asset_version
        WHERE asset_id = ${assetId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapVersion);
    },
    async recordAssetUsage(input: {
      versionId: string;
      consumer: string;
      at: number;
    }): Promise<AssetUsageRecord> {
      const id = newId();
      if (dialect === "postgres") {
        await session.run(sql`
          INSERT INTO asset_usage (id, version_id, consumer, created_at)
          VALUES (${id}, ${input.versionId}, ${input.consumer}, ${input.at})
          ON CONFLICT (version_id, consumer) DO NOTHING
        `);
      } else {
        await session.run(sql`
          INSERT OR IGNORE INTO asset_usage (id, version_id, consumer, created_at)
          VALUES (${id}, ${input.versionId}, ${input.consumer}, ${input.at})
        `);
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id, version_id, consumer, created_at FROM asset_usage
        WHERE version_id = ${input.versionId} AND consumer = ${input.consumer} LIMIT 1
      `);
      const row = rows[0];
      if (!row) throw new Error("Asset usage insert failed");
      return mapUsage(row);
    },
    async listAssetUsages(
      assetId: string,
      versionId?: string | null,
    ): Promise<readonly AssetUsageRecord[]> {
      const rows = versionId
        ? await session.all<Record<string, unknown>>(sql`
            SELECT u.id, u.version_id, u.consumer, u.created_at
            FROM asset_usage u
            INNER JOIN asset_version v ON v.id = u.version_id
            WHERE v.asset_id = ${assetId} AND u.version_id = ${versionId}
            ORDER BY u.created_at ASC, u.consumer ASC, u.id ASC
          `)
        : await session.all<Record<string, unknown>>(sql`
            SELECT u.id, u.version_id, u.consumer, u.created_at
            FROM asset_usage u
            INNER JOIN asset_version v ON v.id = u.version_id
            WHERE v.asset_id = ${assetId}
            ORDER BY u.created_at ASC, u.consumer ASC, u.id ASC
          `);
      return rows.map(mapUsage);
    },
    async listVariants(versionId: string): Promise<readonly VariantRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VARIANT_COLUMNS} FROM variant
        WHERE version_id = ${versionId}
        ORDER BY recipe ASC, id ASC
      `);
      return rows.map(mapVariant);
    },
    async getVariant(versionId: string, recipe: string): Promise<VariantRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VARIANT_COLUMNS} FROM variant
        WHERE version_id = ${versionId} AND recipe = ${recipe} LIMIT 1
      `);
      return rows[0] ? mapVariant(rows[0]) : null;
    },
    getBlob,
    findBlobByDigest,
    async createQuarantinedBlob(input: {
      digest: string;
      visibility: AssetVisibility;
      blobKey: string;
      size: number;
      contentType: string;
      width: number;
      height: number;
      at: number;
    }): Promise<BlobRecord> {
      const existing = await findBlobByDigest(input.digest, input.visibility);
      if (existing) return existing;
      const id = newId();
      await session.run(sql`
        INSERT INTO blob (
          id, digest, visibility, blob_key, size, content_type, width, height, state,
          created_at, updated_at
        ) VALUES (
          ${id}, ${input.digest}, ${input.visibility}, ${input.blobKey}, ${input.size},
          ${input.contentType}, ${input.width}, ${input.height}, 'quarantined',
          ${input.at}, ${input.at}
        )
      `);
      const created = await getBlob(id);
      if (!created) throw new Error("Quarantined blob insert failed");
      return created;
    },
    async getOrCreateCleanBlob(input: {
      digest: string;
      visibility: AssetVisibility;
      blobKey: string;
      size: number;
      contentType: string;
      width: number | null;
      height: number | null;
      at: number;
    }): Promise<BlobRecord> {
      const existing = await findBlobByDigest(input.digest, input.visibility);
      if (existing) {
        if (existing.state === "clean" && existing.blobKey === input.blobKey) {
          return existing;
        }
        await session.run(sql`
          UPDATE blob
          SET blob_key = ${input.blobKey}, size = ${input.size},
              content_type = ${input.contentType}, width = ${input.width},
              height = ${input.height}, state = 'clean', updated_at = ${input.at}
          WHERE id = ${existing.id}
        `);
        const updated = await getBlob(existing.id);
        if (!updated) throw new Error("Blob clean update failed");
        return updated;
      }
      const id = newId();
      await session.run(sql`
        INSERT INTO blob (
          id, digest, visibility, blob_key, size, content_type, width, height, state,
          created_at, updated_at
        ) VALUES (
          ${id}, ${input.digest}, ${input.visibility}, ${input.blobKey}, ${input.size},
          ${input.contentType}, ${input.width}, ${input.height}, 'clean', ${input.at},
          ${input.at}
        )
      `);
      const created = await getBlob(id);
      if (!created) throw new Error("Clean blob insert failed");
      return created;
    },
    async upsertVariant(input: {
      versionId: string;
      recipe: string;
      blobId: string;
      blobKey: string;
      digest: string;
      size: number;
      contentType: string;
      width: number | null;
      height: number | null;
      at: number;
    }): Promise<VariantRecord> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT ${VARIANT_COLUMNS} FROM variant
        WHERE version_id = ${input.versionId} AND recipe = ${input.recipe} LIMIT 1
      `);
      if (existing[0]) {
        const variantId = String(existing[0].id);
        await session.run(sql`
          UPDATE variant
          SET blob_id = ${input.blobId}, blob_key = ${input.blobKey}, digest = ${input.digest},
              size = ${input.size}, content_type = ${input.contentType}, width = ${input.width},
              height = ${input.height}, updated_at = ${input.at}
          WHERE id = ${variantId}
        `);
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT ${VARIANT_COLUMNS} FROM variant WHERE id = ${variantId} LIMIT 1
        `);
        if (!rows[0]) throw new Error("Variant update lost row");
        return mapVariant(rows[0]);
      }
      const id = newId();
      await session.run(sql`
        INSERT INTO variant (
          id, version_id, recipe, blob_id, blob_key, digest, size, content_type, width,
          height, created_at, updated_at
        ) VALUES (
          ${id}, ${input.versionId}, ${input.recipe}, ${input.blobId}, ${input.blobKey},
          ${input.digest}, ${input.size}, ${input.contentType}, ${input.width}, ${input.height},
          ${input.at}, ${input.at}
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VARIANT_COLUMNS} FROM variant WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Variant insert failed");
      return mapVariant(rows[0]);
    },
    async completeMediaProcess(input: {
      uploadId: string;
      versionId: string;
      assetId: string;
      at: number;
    }): Promise<{ upload: UploadRecord | null; asset: AssetRecord | null }> {
      await session.run(sql`
        UPDATE upload
        SET state = 'finalized', error_code = NULL, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.uploadId}
      `);
      await session.run(sql`
        UPDATE asset
        SET state = 'ready', current_version_id = ${input.versionId}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.assetId}
      `);
      await session.run(sql`
        UPDATE asset_batch_item
        SET state = 'finalized', error_code = NULL, updated_at = ${input.at},
            revision = revision + 1
        WHERE upload_id = ${input.uploadId}
      `);
      return { upload: await getUpload(input.uploadId), asset: await getAsset(input.assetId) };
    },
    async syncBatchItemForUpload(input: {
      uploadId: string;
      state: string;
      errorCode: string | null;
      at: number;
    }): Promise<void> {
      await session.run(sql`
        UPDATE asset_batch_item
        SET state = ${input.state}, error_code = ${input.errorCode},
            updated_at = ${input.at}, revision = revision + 1
        WHERE upload_id = ${input.uploadId}
      `);
    },
    getBatch,
    async getBatchByKey(batchKey: string): Promise<AssetBatchRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BATCH_COLUMNS} FROM asset_batch WHERE batch_key = ${batchKey} LIMIT 1
      `);
      return rows[0] ? mapBatch(rows[0]) : null;
    },
    async listBatches(): Promise<readonly AssetBatchRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BATCH_COLUMNS} FROM asset_batch ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapBatch);
    },
    async createBatch(input: {
      batchKey: string | null;
      folderId: string | null;
      visibility: AssetVisibility;
      items: readonly {
        itemIndex: number;
        assetId: string;
        uploadId: string;
        filename: string;
        contentType: string;
        declaredSize: number;
      }[];
      at: number;
    }): Promise<AssetBatchRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO asset_batch (
          id, batch_key, folder_id, visibility, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.batchKey}, ${input.folderId}, ${input.visibility},
          ${input.at}, ${input.at}, 1
        )
      `);
      for (const item of input.items) {
        await session.run(sql`
          INSERT INTO asset_batch_item (
            id, batch_id, item_index, asset_id, upload_id, filename, content_type,
            declared_size, state, error_code, retry_count, created_at, updated_at, revision
          ) VALUES (
            ${newId()}, ${id}, ${item.itemIndex}, ${item.assetId}, ${item.uploadId},
            ${item.filename}, ${item.contentType}, ${item.declaredSize}, 'reserved', NULL, 0,
            ${input.at}, ${input.at}, 1
          )
        `);
      }
      const created = await getBatch(id);
      if (!created) throw new Error("Asset batch insert failed");
      return created;
    },
    async listBatchItems(batchId: string): Promise<readonly AssetBatchItemRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BATCH_ITEM_COLUMNS} FROM asset_batch_item
        WHERE batch_id = ${batchId}
        ORDER BY item_index ASC, id ASC
      `);
      return rows.map(mapBatchItem);
    },
    getBatchItem,
    async retryBatchItem(input: {
      batchId: string;
      itemId: string;
      uploadId: string;
      at: number;
    }): Promise<AssetBatchItemRecord | null> {
      const existing = await getBatchItem(input.batchId, input.itemId);
      if (!existing) return null;
      await session.run(sql`
        UPDATE asset_batch_item
        SET upload_id = ${input.uploadId}, state = 'reserved', error_code = NULL,
            retry_count = retry_count + 1, updated_at = ${input.at},
            revision = revision + 1
        WHERE batch_id = ${input.batchId} AND id = ${input.itemId}
      `);
      return getBatchItem(input.batchId, input.itemId);
    },
  };
}
