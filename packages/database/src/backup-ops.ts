import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  BackupCopyPolicyRecord,
  BackupCopyRecord,
  BackupCopyState,
  BackupKind,
  BackupObjectRecord,
  BackupRecord,
  BackupState,
  DatabaseDialect,
  RecoveryGateRecord,
  RestoreRecord,
  RestoreState,
  SnapshotBlobRecord,
  SnapshotInspection,
} from "./types";

export interface BackupSession {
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
function singletonValue(dialect: DatabaseDialect): SQL {
  return dialect === "postgres" ? sql`true` : sql`1`;
}
function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}
function mapBackup(row: Record<string, unknown>): BackupRecord {
  return {
    id: String(row.id),
    snapshotKey: String(row.snapshot_key),
    kind: String(row.kind) as BackupKind,
    destinationRef: String(row.destination_ref),
    schemaVersion: String(row.schema_version),
    cutoffAt: toNumber(row.cutoff_at, "cutoff_at"),
    state: String(row.state) as BackupState,
    manifestRef: String(row.manifest_ref),
    recoveryKeyRef: String(row.recovery_key_ref),
    databaseDigest: nullableString(row.database_digest),
    databaseBytes: nullableNumber(row.database_bytes, "database_bytes"),
    verifiedAt: nullableNumber(row.verified_at, "verified_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapBackupObject(row: Record<string, unknown>): BackupObjectRecord {
  return {
    id: String(row.id),
    backupId: String(row.backup_id),
    blobKey: String(row.blob_key),
    digest: String(row.digest),
    size: toNumber(row.size, "size"),
    fileRef: String(row.file_ref),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapRestore(row: Record<string, unknown>): RestoreRecord {
  const raw = toJson<unknown>(row.report);
  const report =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    id: String(row.id),
    backupId: String(row.backup_id),
    targetRef: String(row.target_ref),
    targetStorageBucket: String(row.target_storage_bucket),
    state: String(row.state) as RestoreState,
    report,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    verifiedAt: nullableNumber(row.verified_at, "verified_at"),
    cutoverAt: nullableNumber(row.cutover_at, "cutover_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapGate(row: Record<string, unknown>): RecoveryGateRecord {
  return {
    isolated: Boolean(row.isolated),
    restoreId: nullableString(row.restore_id),
    backupId: nullableString(row.backup_id),
    reason: String(row.reason ?? ""),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

function mapBackupCopy(row: Record<string, unknown>): BackupCopyRecord {
  return {
    id: String(row.id),
    backupId: String(row.backup_id),
    destinationRef: String(row.destination_ref),
    storageKey: String(row.storage_key),
    keyRef: String(row.key_ref),
    nonce: String(row.nonce),
    plaintextDigest: String(row.plaintext_digest),
    plaintextBytes: toNumber(row.plaintext_bytes, "plaintext_bytes"),
    ciphertextDigest: String(row.ciphertext_digest),
    ciphertextBytes: toNumber(row.ciphertext_bytes, "ciphertext_bytes"),
    archiveVersion: toNumber(row.archive_version, "archive_version"),
    state: String(row.state) as BackupCopyState,
    verifiedAt: nullableNumber(row.verified_at, "verified_at"),
    prunedAt: nullableNumber(row.pruned_at, "pruned_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapBackupCopyPolicy(row: Record<string, unknown>): BackupCopyPolicyRecord {
  return {
    enabled: Boolean(row.enabled),
    intervalMinutes: toNumber(row.interval_minutes, "interval_minutes"),
    keep: toNumber(row.keep, "keep"),
    scheduleId: nullableString(row.schedule_id),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

const BACKUP_COPY_COLUMNS = sql`id, backup_id, destination_ref, storage_key, key_ref, nonce, plaintext_digest, plaintext_bytes, ciphertext_digest, ciphertext_bytes, archive_version, state, verified_at, pruned_at, created_at, updated_at, revision`;
const BACKUP_COPY_POLICY_COLUMNS = sql`singleton, enabled, interval_minutes, keep, schedule_id, updated_at, revision`;
const BACKUP_COLUMNS = sql`id, snapshot_key, kind, destination_ref, schema_version, cutoff_at, state, manifest_ref, recovery_key_ref, database_digest, database_bytes, verified_at, created_at, updated_at, revision`;
const BACKUP_OBJECT_COLUMNS = sql`id, backup_id, blob_key, digest, size, file_ref, created_at`;
const RESTORE_COLUMNS = sql`id, backup_id, target_ref, target_storage_bucket, state, report, created_at, updated_at, verified_at, cutover_at, revision`;
const GATE_COLUMNS = sql`singleton, isolated, restore_id, backup_id, reason, updated_at, revision`;

const SNAPSHOT_COUNT_TABLES = [
  "installation",
  "schema_journal",
  "policy_head",
  "policy_role",
  "policy_rule",
  "policy_grant",
  "audit",
  "outbox",
  "job",
  "job_attempt",
  "blob",
  "asset",
  "asset_version",
  "variant",
  "upload",
  "site_live",
  "site_release",
  "site_page",
  "cms_publication",
  "crm_contact",
  "connection",
  "outbound_subscription",
  "delivery",
  "developer_trace_ref",
  "search_row",
  "translation",
  "template",
  "locale_config",
  "activation",
  "privacy_field_mask",
  "service_identity",
  "data_request",
  "privacy_export",
  "privacy_hold",
  "privacy_retention_rule",
  "privacy_erasure_event",
  "backup_copy",
  "backup_copy_policy",
] as const;

export function createBackupOperations(dialect: DatabaseDialect, session: BackupSession) {
  const getBackup = async (id: string): Promise<BackupRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${BACKUP_COLUMNS} FROM backup WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapBackup(rows[0]) : null;
  };
  const getRestore = async (id: string): Promise<RestoreRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${RESTORE_COLUMNS} FROM restore WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapRestore(rows[0]) : null;
  };
  const getRecoveryGate = async (): Promise<RecoveryGateRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${GATE_COLUMNS} FROM recovery_gate LIMIT 1
    `);
    return rows[0] ? mapGate(rows[0]) : null;
  };

  return {
    async createBackup(input: {
      id?: string;
      snapshotKey: string;
      kind: BackupKind;
      destinationRef: string;
      schemaVersion: string;
      cutoffAt: number;
      state: BackupState;
      manifestRef: string;
      recoveryKeyRef: string;
      at: number;
    }): Promise<BackupRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO backup (
          id, snapshot_key, kind, destination_ref, schema_version, cutoff_at, state,
          manifest_ref, recovery_key_ref, database_digest, database_bytes, verified_at,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.snapshotKey}, ${input.kind}, ${input.destinationRef},
          ${input.schemaVersion}, ${input.cutoffAt}, ${input.state}, ${input.manifestRef},
          ${input.recoveryKeyRef}, NULL, NULL, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getBackup(id);
      if (!created) throw new Error("Backup create failed");
      return created;
    },
    getBackup,
    async getBackupBySnapshotKey(snapshotKey: string): Promise<BackupRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_COLUMNS} FROM backup WHERE snapshot_key = ${snapshotKey} LIMIT 1
      `);
      return rows[0] ? mapBackup(rows[0]) : null;
    },
    async listBackups(): Promise<readonly BackupRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_COLUMNS} FROM backup ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapBackup);
    },
    async updateBackup(input: {
      id: string;
      state?: BackupState;
      databaseDigest?: string;
      databaseBytes?: number;
      verifiedAt?: number | null;
      at: number;
    }): Promise<BackupRecord | null> {
      const existing = await getBackup(input.id);
      if (!existing) return null;
      const state = input.state ?? existing.state;
      const databaseDigest = input.databaseDigest ?? existing.databaseDigest;
      const databaseBytes = input.databaseBytes ?? existing.databaseBytes;
      const verifiedAt = Object.hasOwn(input, "verifiedAt")
        ? (input.verifiedAt ?? null)
        : existing.verifiedAt;
      await session.run(sql`
        UPDATE backup
        SET state = ${state}, database_digest = ${databaseDigest},
            database_bytes = ${databaseBytes}, verified_at = ${verifiedAt},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getBackup(input.id);
    },
    async createBackupObject(input: {
      id?: string;
      backupId: string;
      blobKey: string;
      digest: string;
      size: number;
      fileRef: string;
      at: number;
    }): Promise<BackupObjectRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO backup_object (id, backup_id, blob_key, digest, size, file_ref, created_at)
        VALUES (${id}, ${input.backupId}, ${input.blobKey}, ${input.digest}, ${input.size}, ${input.fileRef}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_OBJECT_COLUMNS} FROM backup_object WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Backup object create failed");
      return mapBackupObject(rows[0]);
    },
    async listBackupObjects(backupId: string): Promise<readonly BackupObjectRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_OBJECT_COLUMNS} FROM backup_object
        WHERE backup_id = ${backupId}
        ORDER BY blob_key ASC
      `);
      return rows.map(mapBackupObject);
    },
    async createBackupCopy(input: {
      id?: string;
      backupId: string;
      destinationRef: string;
      storageKey: string;
      keyRef: string;
      nonce: string;
      plaintextDigest: string;
      plaintextBytes: number;
      ciphertextDigest: string;
      ciphertextBytes: number;
      archiveVersion: number;
      state: BackupCopyState;
      verifiedAt: number | null;
      at: number;
    }): Promise<BackupCopyRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO backup_copy (
          id, backup_id, destination_ref, storage_key, key_ref, nonce,
          plaintext_digest, plaintext_bytes, ciphertext_digest, ciphertext_bytes,
          archive_version, state, verified_at, pruned_at, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.backupId}, ${input.destinationRef}, ${input.storageKey}, ${input.keyRef},
          ${input.nonce}, ${input.plaintextDigest}, ${input.plaintextBytes},
          ${input.ciphertextDigest}, ${input.ciphertextBytes}, ${input.archiveVersion},
          ${input.state}, ${input.verifiedAt}, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_COPY_COLUMNS} FROM backup_copy WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Backup copy create failed");
      return mapBackupCopy(rows[0]);
    },
    async updateBackupCopy(input: {
      id: string;
      state?: BackupCopyState;
      verifiedAt?: number | null;
      prunedAt?: number | null;
      at: number;
    }): Promise<BackupCopyRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_COPY_COLUMNS} FROM backup_copy WHERE id = ${input.id} LIMIT 1
      `);
      if (!rows[0]) return null;
      const existing = mapBackupCopy(rows[0]);
      const state = input.state ?? existing.state;
      const verifiedAt = Object.hasOwn(input, "verifiedAt")
        ? (input.verifiedAt ?? null)
        : existing.verifiedAt;
      const prunedAt = Object.hasOwn(input, "prunedAt")
        ? (input.prunedAt ?? null)
        : existing.prunedAt;
      await session.run(sql`
        UPDATE backup_copy
        SET state = ${state}, verified_at = ${verifiedAt}, pruned_at = ${prunedAt},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      const updated = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_COPY_COLUMNS} FROM backup_copy WHERE id = ${input.id} LIMIT 1
      `);
      return updated[0] ? mapBackupCopy(updated[0]) : null;
    },
    async getBackupCopy(id: string): Promise<BackupCopyRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_COPY_COLUMNS} FROM backup_copy WHERE id = ${id} LIMIT 1
      `);
      return rows[0] ? mapBackupCopy(rows[0]) : null;
    },
    async listBackupCopies(backupId?: string): Promise<readonly BackupCopyRecord[]> {
      const rows = backupId
        ? await session.all<Record<string, unknown>>(sql`
            SELECT ${BACKUP_COPY_COLUMNS} FROM backup_copy
            WHERE backup_id = ${backupId}
            ORDER BY created_at DESC, id DESC
          `)
        : await session.all<Record<string, unknown>>(sql`
            SELECT ${BACKUP_COPY_COLUMNS} FROM backup_copy
            ORDER BY created_at DESC, id DESC
          `);
      return rows.map(mapBackupCopy);
    },
    async getBackupCopyPolicy(): Promise<BackupCopyPolicyRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_COPY_POLICY_COLUMNS} FROM backup_copy_policy LIMIT 1
      `);
      return rows[0] ? mapBackupCopyPolicy(rows[0]) : null;
    },
    async upsertBackupCopyPolicy(input: {
      enabled: boolean;
      intervalMinutes: number;
      keep: number;
      scheduleId: string | null;
      at: number;
    }): Promise<BackupCopyPolicyRecord> {
      const existingRows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_COPY_POLICY_COLUMNS} FROM backup_copy_policy LIMIT 1
      `);
      if (existingRows[0]) {
        await session.run(sql`
          UPDATE backup_copy_policy
          SET enabled = ${boolValue(dialect, input.enabled)},
              interval_minutes = ${input.intervalMinutes},
              keep = ${input.keep},
              schedule_id = ${input.scheduleId},
              updated_at = ${input.at},
              revision = revision + 1
          WHERE singleton = 1
        `);
      } else {
        await session.run(sql`
          INSERT INTO backup_copy_policy (
            singleton, enabled, interval_minutes, keep, schedule_id, updated_at, revision
          ) VALUES (
            1, ${boolValue(dialect, input.enabled)},
            ${input.intervalMinutes}, ${input.keep}, ${input.scheduleId}, ${input.at}, 1
          )
        `);
      }
      const saved = await session.all<Record<string, unknown>>(sql`
        SELECT ${BACKUP_COPY_POLICY_COLUMNS} FROM backup_copy_policy LIMIT 1
      `);
      if (!saved[0]) throw new Error("Backup copy policy write failed");
      return mapBackupCopyPolicy(saved[0]);
    },
    async createRestore(input: {
      id?: string;
      backupId: string;
      targetRef: string;
      targetStorageBucket: string;
      state: RestoreState;
      report: Record<string, unknown>;
      at: number;
    }): Promise<RestoreRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO restore (
          id, backup_id, target_ref, target_storage_bucket, state, report,
          created_at, updated_at, verified_at, cutover_at, revision
        ) VALUES (
          ${id}, ${input.backupId}, ${input.targetRef}, ${input.targetStorageBucket},
          ${input.state}, ${jsonValue(dialect, input.report)}, ${input.at}, ${input.at},
          NULL, NULL, 1
        )
      `);
      const created = await getRestore(id);
      if (!created) throw new Error("Restore create failed");
      return created;
    },
    getRestore,
    async listRestores(): Promise<readonly RestoreRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${RESTORE_COLUMNS} FROM restore ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapRestore);
    },
    async latestVerifiedRestore(): Promise<RestoreRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${RESTORE_COLUMNS} FROM restore
        WHERE state IN ('verified', 'cutover') AND verified_at IS NOT NULL
        ORDER BY verified_at DESC, created_at DESC, id DESC
        LIMIT 1
      `);
      return rows[0] ? mapRestore(rows[0]) : null;
    },
    async updateRestore(input: {
      id: string;
      state?: RestoreState;
      report?: Record<string, unknown>;
      verifiedAt?: number | null;
      cutoverAt?: number | null;
      at: number;
    }): Promise<RestoreRecord | null> {
      const existing = await getRestore(input.id);
      if (!existing) return null;
      const state = input.state ?? existing.state;
      const report = input.report ?? existing.report;
      const verifiedAt = Object.hasOwn(input, "verifiedAt")
        ? (input.verifiedAt ?? null)
        : existing.verifiedAt;
      const cutoverAt = Object.hasOwn(input, "cutoverAt")
        ? (input.cutoverAt ?? null)
        : existing.cutoverAt;
      await session.run(sql`
        UPDATE restore
        SET state = ${state}, report = ${jsonValue(dialect, report)},
            verified_at = ${verifiedAt}, cutover_at = ${cutoverAt},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getRestore(input.id);
    },
    getRecoveryGate,
    async setRecoveryIsolation(input: {
      isolated: boolean;
      restoreId: string | null;
      backupId: string | null;
      reason: string;
      at: number;
    }): Promise<RecoveryGateRecord> {
      const existing = await getRecoveryGate();
      if (existing) {
        await session.run(sql`
          UPDATE recovery_gate
          SET isolated = ${boolValue(dialect, input.isolated)}, restore_id = ${input.restoreId},
              backup_id = ${input.backupId}, reason = ${input.reason},
              updated_at = ${input.at}, revision = revision + 1
        `);
      } else {
        await session.run(sql`
          INSERT INTO recovery_gate (
            singleton, isolated, restore_id, backup_id, reason, updated_at, revision
          ) VALUES (
            ${singletonValue(dialect)}, ${boolValue(dialect, input.isolated)},
            ${input.restoreId}, ${input.backupId}, ${input.reason}, ${input.at}, 1
          )
        `);
      }
      const gate = await getRecoveryGate();
      if (!gate) throw new Error("Recovery gate write failed");
      return gate;
    },
    async listReferencedBlobs(): Promise<readonly SnapshotBlobRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT blob_key, digest, size, content_type FROM blob WHERE state = 'clean'
        UNION
        SELECT blob_key, digest, size, content_type FROM variant
        ORDER BY blob_key ASC
      `);
      const byKey = new Map<string, SnapshotBlobRecord>();
      for (const row of rows) {
        const blobKey = String(row.blob_key);
        const record: SnapshotBlobRecord = {
          blobKey,
          digest: String(row.digest),
          size: toNumber(row.size, "size"),
          contentType: String(row.content_type),
        };
        const existing = byKey.get(blobKey);
        if (existing && (existing.digest !== record.digest || existing.size !== record.size)) {
          throw new Error(`Conflicting object metadata for ${blobKey}`);
        }
        if (!existing) byKey.set(blobKey, record);
      }
      return [...byKey.values()].sort((left, right) => left.blobKey.localeCompare(right.blobKey));
    },
    async inspectSnapshot(): Promise<SnapshotInspection> {
      const journalRows = await session.all<Record<string, unknown>>(sql`
        SELECT migration_id, checksum FROM schema_journal ORDER BY ordinal ASC
      `);
      const counts: Record<string, number> = {};
      for (const table of SNAPSHOT_COUNT_TABLES) {
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT COUNT(*) AS count FROM ${sql.raw(table)}
        `);
        counts[table] = toNumber(rows[0]?.count ?? 0, "count");
      }
      const installationRows = await session.all<Record<string, unknown>>(sql`
        SELECT id, schema_level, operating_state, revision FROM installation LIMIT 1
      `);
      const policyRows = await session.all<Record<string, unknown>>(sql`
        SELECT revision FROM policy_head LIMIT 1
      `);
      const liveRows = await session.all<Record<string, unknown>>(sql`
        SELECT release_id, generation FROM site_live LIMIT 1
      `);
      const localeRows = await session.all<Record<string, unknown>>(sql`
        SELECT tag FROM locale_config ORDER BY tag ASC
      `);
      const moduleRows = await session.all<Record<string, unknown>>(sql`
        SELECT key FROM activation WHERE state = 'active' ORDER BY key ASC
      `);
      const install = installationRows[0];
      const live = liveRows[0];
      const configVersions: Record<string, unknown> = {
        installationId: install ? String(install.id) : null,
        installationRevision: install ? toNumber(install.revision, "revision") : null,
        schemaLevel: install ? toNumber(install.schema_level, "schema_level") : null,
        operatingState: install ? String(install.operating_state) : null,
        policyRevision: policyRows[0] ? toNumber(policyRows[0].revision, "revision") : null,
        siteLiveReleaseId: live ? nullableString(live.release_id) : null,
        siteLiveGeneration: live ? toNumber(live.generation, "generation") : null,
        locales: localeRows.map((row) => String(row.tag)),
        activeModules: moduleRows.map((row) => String(row.key)),
      };
      return {
        schemaJournal: journalRows.map((row) => ({
          migrationId: String(row.migration_id),
          checksum: String(row.checksum),
        })),
        counts,
        configVersions,
      };
    },
  };
}
