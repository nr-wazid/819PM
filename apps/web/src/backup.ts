import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  buildBackupArchive,
  createObjectStorage,
  decryptBackupArchive,
  encryptBackupArchive,
  newId,
  type ObjectStorage,
  parseBackupArchive,
  sha256HexBytes,
} from "@sbp/core";
import {
  type BackupCopyRecord,
  type BackupObjectRecord,
  type BackupRecord,
  backupSqliteDatabase,
  type DatabaseHandle,
  openPostgresDatabase,
  type RestoreRecord,
  replayPrivacyLedger,
  restoreSqliteBackup,
  schemaLevelFor,
  type UnitOfWorkContext,
} from "@sbp/database";
import type { AppConfig } from "./config";
import { readPrivacyLedger } from "./privacy-ledger";

export class BackupFailure extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "BackupFailure";
    this.code = code;
  }
}

export interface BackupManifestObject {
  readonly blobKey: string;
  readonly digest: string;
  readonly size: number;
  readonly contentType: string;
  readonly fileRef: string;
}

export interface BackupManifest {
  readonly manifestVersion: 1;
  readonly backupId: string;
  readonly kind: "disaster";
  readonly destinationRef: string;
  readonly dialect: "sqlite" | "postgres";
  readonly schemaVersion: string;
  readonly cutoffAt: number;
  readonly createdAt: number;
  readonly recoveryKeyRef: string;
  readonly database: {
    readonly file: string;
    readonly format: "sqlite-vacuum-into" | "pg-dump-custom";
    readonly digest: string;
    readonly bytes: number;
    readonly schemaJournal: readonly { readonly migrationId: string; readonly checksum: string }[];
  };
  readonly objects: readonly BackupManifestObject[];
  readonly counts: Readonly<Record<string, number>>;
  readonly configVersions: Readonly<Record<string, unknown>>;
}

const SAFE_DESTINATION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const SAFE_TARGET = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const SAFE_BUCKET = /^[a-z0-9][a-z0-9.-]{1,62}$/;

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => `${JSON.stringify(key)}:${canonicalJson(nested)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

function assertSafePathChild(root: string, child: string): string {
  const resolvedRoot = resolve(root);
  const resolvedChild = resolve(child);
  if (resolvedChild !== resolvedRoot && !resolvedChild.startsWith(`${resolvedRoot}/`)) {
    throw new BackupFailure("backup_invalid_path", "Backup path escaped its root directory.");
  }
  return resolvedChild;
}

export function backupStorage(config: AppConfig, bucket = config.storageBucket): ObjectStorage {
  return createObjectStorage({
    endpoint: config.storageEndpoint,
    region: config.storageRegion,
    accessKeyId: config.storageAccessKeyId,
    secretAccessKey: config.storageSecretAccessKey,
    bucket,
  });
}

export function backupOffsiteStorage(config: AppConfig): ObjectStorage {
  return backupStorage(config, config.backupOffsiteBucket);
}

function recoveryKeyValue(ref: string): string {
  const match = /^env:([A-Z][A-Z0-9_]*)$/.exec(ref);
  if (!match) {
    throw new BackupFailure("recovery_key_invalid", "The recovery key reference is invalid.");
  }
  const value = (process.env[match[1] ?? ""] ?? "").trim();
  if (value.length === 0) {
    throw new BackupFailure(
      "recovery_key_unavailable",
      "The recovery key referenced by this backup is not available on this host.",
    );
  }
  return value;
}

function offsiteDestinationRef(config: AppConfig): string {
  return `offsite:${config.backupOffsiteBucket}/${config.backupOffsitePrefix}`;
}

function offsiteStorageKey(config: AppConfig, backupId: string, copyId: string): string {
  return `${config.backupOffsitePrefix}/${backupId}/${copyId}.sbpbackup.enc`;
}

export function recoveryKeyAvailable(ref: string): boolean {
  const match = /^env:([A-Z][A-Z0-9_]*)$/.exec(ref);
  if (!match) return false;
  const name = match[1] ?? "";
  return (process.env[name] ?? "").trim().length > 0;
}

export function backupDirectory(config: AppConfig, destinationRef: string): string {
  if (!SAFE_DESTINATION.test(destinationRef)) {
    throw new BackupFailure("backup_invalid_destination", "Invalid backup destination reference.");
  }
  return assertSafePathChild(config.backupRootDir, join(config.backupRootDir, destinationRef));
}

function artifactRelativePath(fileRef: string): string {
  if (
    fileRef.length === 0 ||
    fileRef.startsWith("/") ||
    fileRef.includes("..") ||
    fileRef.includes("\\")
  ) {
    throw new BackupFailure(
      "backup_manifest_invalid",
      "Backup manifest contains an unsafe file reference.",
    );
  }
  return fileRef;
}

function manifestPathIn(dir: string): string {
  return join(dir, "manifest.json");
}

function readBackupManifest(dir: string, expectedBackupId?: string): BackupManifest {
  const path = manifestPathIn(dir);
  if (!existsSync(path)) {
    throw new BackupFailure("backup_manifest_missing", "The backup manifest file is missing.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new BackupFailure("backup_manifest_invalid", "The backup manifest is not valid JSON.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new BackupFailure("backup_manifest_invalid", "The backup manifest is invalid.");
  }
  const raw = parsed as Record<string, unknown>;
  if (
    raw.manifestVersion !== 1 ||
    typeof raw.backupId !== "string" ||
    raw.kind !== "disaster" ||
    typeof raw.destinationRef !== "string" ||
    (raw.dialect !== "sqlite" && raw.dialect !== "postgres") ||
    typeof raw.schemaVersion !== "string" ||
    typeof raw.cutoffAt !== "number" ||
    typeof raw.createdAt !== "number" ||
    typeof raw.recoveryKeyRef !== "string" ||
    raw.database === null ||
    typeof raw.database !== "object" ||
    Array.isArray(raw.database) ||
    !Array.isArray(raw.objects) ||
    raw.counts === null ||
    typeof raw.counts !== "object" ||
    Array.isArray(raw.counts) ||
    raw.configVersions === null ||
    typeof raw.configVersions !== "object" ||
    Array.isArray(raw.configVersions)
  ) {
    throw new BackupFailure("backup_manifest_invalid", "The backup manifest is incomplete.");
  }
  if (expectedBackupId !== undefined && raw.backupId !== expectedBackupId) {
    throw new BackupFailure(
      "backup_manifest_mismatch",
      "The backup manifest belongs to another backup.",
    );
  }
  const database = raw.database as Record<string, unknown>;
  if (
    typeof database.file !== "string" ||
    (database.format !== "sqlite-vacuum-into" && database.format !== "pg-dump-custom") ||
    typeof database.digest !== "string" ||
    typeof database.bytes !== "number" ||
    !Array.isArray(database.schemaJournal)
  ) {
    throw new BackupFailure(
      "backup_manifest_invalid",
      "The backup database manifest is incomplete.",
    );
  }
  return parsed as BackupManifest;
}

function expandCommand(command: string, variables: { url: string; database: string }): string[] {
  const parts = command.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  return parts.map((part) =>
    part
      .replace(/^["']|["']$/g, "")
      .replaceAll("{url}", variables.url)
      .replaceAll("{database}", variables.database),
  );
}

function postgresUrlParts(urlText: string): { url: URL; database: string } {
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    throw new BackupFailure(
      "backup_database_unavailable",
      "The PostgreSQL database URL is invalid.",
    );
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, "")) || "postgres";
  return { url, database };
}

function postgresDatabaseUrl(config: AppConfig, targetDatabase: string): string {
  if (!SAFE_TARGET.test(targetDatabase)) {
    throw new BackupFailure("restore_invalid_target", "Invalid PostgreSQL restore database name.");
  }
  const { url } = postgresUrlParts(config.databaseUrl ?? "");
  url.pathname = `/${targetDatabase}`;
  return url.toString();
}

function postgresAdminUrl(config: AppConfig): string {
  const { url } = postgresUrlParts(config.databaseUrl ?? "");
  url.pathname = "/postgres";
  return url.toString();
}

function runPgDump(config: AppConfig, targetPath: string): void {
  if (!config.databaseUrl) {
    throw new BackupFailure("backup_database_unavailable", "PostgreSQL database URL is missing.");
  }
  const { url, database } = postgresUrlParts(config.databaseUrl);
  const tokens = expandCommand(config.pgDumpCommand, { url: url.toString(), database });
  if (tokens.length === 0 || !tokens[0]) {
    throw new BackupFailure("backup_pg_dump_unavailable", "PostgreSQL dump command is empty.");
  }
  const fd = openSync(targetPath, "w");
  try {
    const result = spawnSync(tokens[0], tokens.slice(1), {
      stdio: ["ignore", fd, "pipe"],
      env: process.env,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) {
      throw new BackupFailure(
        "backup_database_dump_failed",
        `PostgreSQL dump failed with status ${result.status ?? "unavailable"}.`,
      );
    }
  } finally {
    closeSync(fd);
  }
}

async function postgresTargetExists(config: AppConfig, targetDatabase: string): Promise<boolean> {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: postgresAdminUrl(config), max: 1 });
  try {
    const result = await pool.query("SELECT 1 FROM pg_database WHERE datname = $1", [
      targetDatabase,
    ]);
    return (result.rowCount ?? 0) > 0;
  } finally {
    await pool.end();
  }
}

async function createPostgresTarget(config: AppConfig, targetDatabase: string): Promise<void> {
  if (!SAFE_TARGET.test(targetDatabase)) {
    throw new BackupFailure("restore_invalid_target", "Invalid PostgreSQL restore database name.");
  }
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: postgresAdminUrl(config), max: 1 });
  try {
    const existing = await pool.query("SELECT 1 FROM pg_database WHERE datname = $1", [
      targetDatabase,
    ]);
    if ((existing.rowCount ?? 0) > 0) {
      throw new BackupFailure("restore_target_exists", "The restore database already exists.");
    }
    await pool.query(`CREATE DATABASE "${targetDatabase}"`);
  } finally {
    await pool.end();
  }
}

async function dropPostgresTarget(config: AppConfig, targetDatabase: string): Promise<void> {
  try {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: postgresAdminUrl(config), max: 1 });
    try {
      await pool.query(`DROP DATABASE IF EXISTS "${targetDatabase}" WITH (FORCE)`);
    } finally {
      await pool.end();
    }
  } catch {
    // Best-effort cleanup of a failed isolated target.
  }
}

function runPgRestore(config: AppConfig, dumpPath: string, targetDatabase: string): void {
  const targetUrl = postgresDatabaseUrl(config, targetDatabase);
  const tokens = expandCommand(config.pgRestoreCommand, {
    url: targetUrl,
    database: targetDatabase,
  });
  if (tokens.length === 0 || !tokens[0]) {
    throw new BackupFailure(
      "restore_pg_restore_unavailable",
      "PostgreSQL restore command is empty.",
    );
  }
  const input = readFileSync(dumpPath);
  const result = spawnSync(tokens[0], tokens.slice(1), {
    input,
    env: process.env,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    throw new BackupFailure(
      "restore_database_failed",
      `PostgreSQL restore failed with status ${result.status ?? "unavailable"}.`,
    );
  }
}

function sqliteTargetPath(config: AppConfig, targetRef: string): string {
  if (!SAFE_TARGET.test(targetRef)) {
    throw new BackupFailure("restore_invalid_target", "Invalid restore target reference.");
  }
  return assertSafePathChild(
    config.restoreRootDir,
    join(config.restoreRootDir, `${targetRef}.sqlite`),
  );
}

export interface VerifiedBackupArtifacts {
  readonly dir: string;
  readonly manifest: BackupManifest;
  readonly databasePath: string;
  readonly objectPaths: ReadonlyMap<string, string>;
}

export function verifyBackupArtifacts(input: {
  readonly config: AppConfig;
  readonly backup: BackupRecord;
  readonly objects?: readonly BackupObjectRecord[];
}): VerifiedBackupArtifacts {
  const dir = backupDirectory(input.config, input.backup.destinationRef);
  const manifest = readBackupManifest(dir, input.backup.id);
  if (
    manifest.destinationRef !== input.backup.destinationRef ||
    manifest.schemaVersion !== input.backup.schemaVersion ||
    manifest.recoveryKeyRef !== input.backup.recoveryKeyRef ||
    manifest.dialect !== input.config.dbDialect
  ) {
    throw new BackupFailure(
      "backup_manifest_mismatch",
      "The backup manifest does not match its record.",
    );
  }
  if (
    input.backup.databaseDigest !== null &&
    manifest.database.digest !== input.backup.databaseDigest
  ) {
    throw new BackupFailure(
      "backup_manifest_mismatch",
      "The database digest does not match the backup record.",
    );
  }
  if (!recoveryKeyAvailable(manifest.recoveryKeyRef)) {
    throw new BackupFailure(
      "recovery_key_unavailable",
      "The recovery key referenced by this backup is not available on this host.",
    );
  }
  const databasePath = assertSafePathChild(
    dir,
    join(dir, artifactRelativePath(manifest.database.file)),
  );
  if (!existsSync(databasePath)) {
    throw new BackupFailure("backup_database_missing", "The backup database snapshot is missing.");
  }
  if (statSync(databasePath).size !== manifest.database.bytes) {
    throw new BackupFailure(
      "backup_database_corrupt",
      "The backup database snapshot size differs from its manifest.",
    );
  }
  if (sha256File(databasePath) !== manifest.database.digest) {
    throw new BackupFailure(
      "backup_database_corrupt",
      "The backup database snapshot digest differs from its manifest.",
    );
  }
  if (manifest.dialect === "postgres") {
    const header = readFileSync(databasePath).subarray(0, 5).toString("ascii");
    if (header !== "PGDMP") {
      throw new BackupFailure("backup_database_corrupt", "The PostgreSQL dump header is invalid.");
    }
  }
  const objectPaths = new Map<string, string>();
  for (const object of manifest.objects) {
    const path = assertSafePathChild(dir, join(dir, artifactRelativePath(object.fileRef)));
    if (!existsSync(path)) {
      throw new BackupFailure("backup_object_missing", "A pinned backup object file is missing.");
    }
    const bytes = readFileSync(path);
    if (bytes.byteLength !== object.size || sha256HexBytes(bytes) !== object.digest) {
      throw new BackupFailure(
        "backup_object_corrupt",
        "A pinned backup object failed checksum verification.",
      );
    }
    objectPaths.set(object.blobKey, path);
  }
  if (input.objects !== undefined) {
    const manifestKeys = new Set(manifest.objects.map((object) => object.blobKey));
    if (
      manifestKeys.size !== manifest.objects.length ||
      input.objects.length !== manifest.objects.length
    ) {
      throw new BackupFailure(
        "backup_object_set_mismatch",
        "The backup object list is incomplete.",
      );
    }
    for (const row of input.objects) {
      const manifestObject = manifest.objects.find((object) => object.blobKey === row.blobKey);
      if (
        !manifestObject ||
        manifestObject.digest !== row.digest ||
        manifestObject.size !== row.size ||
        manifestObject.fileRef !== row.fileRef
      ) {
        throw new BackupFailure(
          "backup_object_set_mismatch",
          "The backup object list does not match its manifest.",
        );
      }
    }
  }
  return { dir, manifest, databasePath, objectPaths };
}

export async function captureBackupArtifacts(input: {
  readonly config: AppConfig;
  readonly database: DatabaseHandle;
  readonly storage: ObjectStorage;
  readonly backup: BackupRecord;
  readonly at: number;
}): Promise<{
  readonly manifest: BackupManifest;
  readonly digest: string;
  readonly bytes: number;
}> {
  const { config, database, storage, backup, at } = input;
  if (!recoveryKeyAvailable(backup.recoveryKeyRef)) {
    throw new BackupFailure(
      "recovery_key_unavailable",
      "The configured recovery key reference is not available on this host.",
    );
  }
  const dir = backupDirectory(config, backup.destinationRef);
  if (existsSync(dir)) {
    throw new BackupFailure("backup_destination_exists", "That backup destination already exists.");
  }
  mkdirSync(join(dir, "objects"), { recursive: true });
  try {
    let databaseFile: string;
    let databaseFormat: "sqlite-vacuum-into" | "pg-dump-custom";
    let databasePath: string;
    if (database.dialect === "sqlite") {
      if (!config.sqlitePath) {
        throw new BackupFailure("backup_database_unavailable", "SQLite path is missing.");
      }
      databaseFile = "database.sqlite";
      databaseFormat = "sqlite-vacuum-into";
      databasePath = join(dir, databaseFile);
      await backupSqliteDatabase(config.sqlitePath, databasePath);
    } else {
      if (!config.databaseUrl) {
        throw new BackupFailure(
          "backup_database_unavailable",
          "PostgreSQL database URL is missing.",
        );
      }
      databaseFile = "database.dump";
      databaseFormat = "pg-dump-custom";
      databasePath = join(dir, databaseFile);
      runPgDump(config, databasePath);
    }
    const databaseBytes = statSync(databasePath).size;
    if (databaseBytes <= 0) {
      throw new BackupFailure("backup_database_dump_failed", "The database snapshot is empty.");
    }
    const digest = sha256File(databasePath);
    const inspection = await database.transaction((tx) => tx.backup.inspectSnapshot());
    const blobs = await database.transaction((tx) => tx.backup.listReferencedBlobs());
    const objects: BackupManifestObject[] = [];
    for (const blob of blobs) {
      let bytes: Uint8Array;
      try {
        bytes = await storage.getObject(blob.blobKey);
      } catch {
        throw new BackupFailure(
          "backup_object_missing",
          "A referenced object is missing from source object storage.",
        );
      }
      if (bytes.byteLength !== blob.size || sha256HexBytes(bytes) !== blob.digest) {
        throw new BackupFailure(
          "backup_object_corrupt",
          "A referenced source object failed checksum verification.",
        );
      }
      const fileRef = `objects/${blob.digest}.bin`;
      const target = join(dir, fileRef);
      if (!existsSync(target)) writeFileSync(target, bytes);
      objects.push({
        blobKey: blob.blobKey,
        digest: blob.digest,
        size: blob.size,
        contentType: blob.contentType,
        fileRef,
      });
    }
    const manifest: BackupManifest = {
      manifestVersion: 1,
      backupId: backup.id,
      kind: backup.kind,
      destinationRef: backup.destinationRef,
      dialect: database.dialect,
      schemaVersion: backup.schemaVersion,
      cutoffAt: backup.cutoffAt,
      createdAt: at,
      recoveryKeyRef: backup.recoveryKeyRef,
      database: {
        file: databaseFile,
        format: databaseFormat,
        digest,
        bytes: databaseBytes,
        schemaJournal: inspection.schemaJournal,
      },
      objects,
      counts: inspection.counts,
      configVersions: inspection.configVersions,
    };
    writeFileSync(manifestPathIn(dir), `${JSON.stringify(manifest, null, 2)}\n`);
    return { manifest, digest, bytes: databaseBytes };
  } catch (error) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup of a failed capture.
    }
    throw error;
  }
}

async function openTargetDatabase(
  config: AppConfig,
  dialect: "sqlite" | "postgres",
  targetRef: string,
): Promise<DatabaseHandle> {
  if (dialect === "sqlite") {
    const path = sqliteTargetPath(config, targetRef);
    const { openSqliteDatabase } = await import("@sbp/database/sqlite");
    return openSqliteDatabase(path);
  }
  return openPostgresDatabase(postgresDatabaseUrl(config, targetRef));
}

async function cleanupTarget(input: {
  readonly config: AppConfig;
  readonly manifest: BackupManifest;
  readonly targetRef: string;
  readonly targetStorage: ObjectStorage | null;
  readonly uploadedKeys: readonly string[];
  readonly targetCreated: boolean;
  readonly sqliteTargetPath: string | null;
}): Promise<void> {
  if (input.targetCreated) {
    if (input.manifest.dialect === "sqlite") {
      const targetPath = input.sqliteTargetPath;
      if (targetPath) {
        for (const suffix of ["", "-wal", "-shm"]) {
          try {
            rmSync(`${targetPath}${suffix}`, { force: true });
          } catch {
            // best effort
          }
        }
      }
    } else {
      await dropPostgresTarget(input.config, input.targetRef);
    }
  }
  if (input.targetStorage) {
    for (const key of input.uploadedKeys) {
      try {
        await input.targetStorage.deleteObject(key);
      } catch {
        // best effort
      }
    }
  }
}

export async function restoreBackupArtifacts(input: {
  readonly config: AppConfig;
  readonly backup: BackupRecord;
  readonly backupObjects: readonly BackupObjectRecord[];
  readonly restoreId: string;
  readonly targetRef: string;
  readonly targetStorageBucket: string;
  readonly at: number;
  readonly traceId: string;
}): Promise<{ readonly manifest: BackupManifest; readonly report: Record<string, unknown> }> {
  const { config, backup, restoreId, targetRef, targetStorageBucket, at, traceId } = input;
  if (!SAFE_TARGET.test(targetRef)) {
    throw new BackupFailure("restore_invalid_target", "Invalid restore target reference.");
  }
  if (!SAFE_BUCKET.test(targetStorageBucket)) {
    throw new BackupFailure("restore_invalid_bucket", "Invalid restore storage bucket name.");
  }
  if (targetStorageBucket === config.storageBucket) {
    throw new BackupFailure(
      "restore_target_conflict",
      "Restore must use a clean target bucket, not the source bucket.",
    );
  }
  const verified = verifyBackupArtifacts({
    config,
    backup,
    objects: input.backupObjects,
  });
  const manifest = verified.manifest;
  if (manifest.dialect !== config.dbDialect) {
    throw new BackupFailure(
      "restore_dialect_mismatch",
      "M58.A restores only onto the same database dialect; migration arrives with M58.C.",
    );
  }
  let sqlitePath: string | null = null;
  if (manifest.dialect === "sqlite") {
    sqlitePath = sqliteTargetPath(config, targetRef);
    if (existsSync(sqlitePath)) {
      throw new BackupFailure("restore_target_exists", "The restore target file already exists.");
    }
  } else {
    const source = postgresUrlParts(config.databaseUrl ?? "").database;
    if (source === targetRef) {
      throw new BackupFailure(
        "restore_target_conflict",
        "Restore must not overwrite the live source database.",
      );
    }
    if (await postgresTargetExists(config, targetRef)) {
      throw new BackupFailure(
        "restore_target_exists",
        "The restore target database already exists.",
      );
    }
  }
  const targetStorage = backupStorage(config, targetStorageBucket);
  await targetStorage.ensureBucket();
  for (const object of manifest.objects) {
    const existing = await targetStorage.headObject(object.blobKey);
    if (existing.exists) {
      throw new BackupFailure(
        "restore_target_not_clean",
        "The target storage bucket already contains a backing object.",
      );
    }
  }
  const uploadedKeys: string[] = [];
  let targetCreated = false;
  let targetHandle: DatabaseHandle | null = null;
  let targetClosed = false;
  const closeTarget = async (): Promise<void> => {
    if (targetHandle && !targetClosed) {
      targetClosed = true;
      const handle = targetHandle;
      targetHandle = null;
      try {
        await handle.close();
      } catch {
        // Best-effort close; cleanup still proceeds.
      }
    }
  };
  try {
    for (const object of manifest.objects) {
      const bytes = readFileSync(verified.objectPaths.get(object.blobKey) ?? "");
      const stored = await targetStorage.putObject({
        key: object.blobKey,
        bytes,
        contentType: object.contentType || "application/octet-stream",
      });
      uploadedKeys.push(object.blobKey);
      const readBack = await targetStorage.getObject(stored.key);
      if (readBack.byteLength !== object.size || sha256HexBytes(readBack) !== object.digest) {
        throw new BackupFailure(
          "restore_object_verification_failed",
          "A restored object failed target checksum verification.",
        );
      }
    }
    if (manifest.dialect === "sqlite") {
      if (!sqlitePath) throw new BackupFailure("restore_invalid_target", "SQLite target missing.");
      mkdirSync(dirname(sqlitePath), { recursive: true });
      await restoreSqliteBackup(verified.databasePath, sqlitePath);
      targetCreated = true;
      const { openSqliteDatabase } = await import("@sbp/database/sqlite");
      targetHandle = openSqliteDatabase(sqlitePath);
    } else {
      await createPostgresTarget(config, targetRef);
      targetCreated = true;
      runPgRestore(config, verified.databasePath, targetRef);
      targetHandle = openPostgresDatabase(postgresDatabaseUrl(config, targetRef));
    }
    await targetHandle.transaction(async (tx) => {
      await tx.backup.setRecoveryIsolation({
        isolated: true,
        restoreId,
        backupId: backup.id,
        reason: "restore_verification",
        at,
      });
    });
    const targetInspection = await targetHandle.transaction((tx) => tx.backup.inspectSnapshot());
    if (
      canonicalJson(targetInspection.schemaJournal) !==
        canonicalJson(manifest.database.schemaJournal) ||
      canonicalJson(targetInspection.counts) !== canonicalJson(manifest.counts) ||
      canonicalJson(targetInspection.configVersions) !== canonicalJson(manifest.configVersions)
    ) {
      throw new BackupFailure(
        "restore_database_verification_failed",
        "The restored database failed schema, count or configuration verification.",
      );
    }
    for (const object of manifest.objects) {
      let bytes: Uint8Array;
      try {
        bytes = await targetStorage.getObject(object.blobKey);
      } catch {
        throw new BackupFailure(
          "restore_object_verification_failed",
          "A restored object is missing from target storage.",
        );
      }
      if (bytes.byteLength !== object.size || sha256HexBytes(bytes) !== object.digest) {
        throw new BackupFailure(
          "restore_object_verification_failed",
          "A restored object failed checksum verification.",
        );
      }
    }
    const gate = await targetHandle.transaction((tx) => tx.backup.getRecoveryGate());
    if (!gate?.isolated || gate.restoreId !== restoreId) {
      throw new BackupFailure("restore_gate_missing", "Restored database is not isolated.");
    }
    let erasureEntries: ReturnType<typeof readPrivacyLedger> = [];
    try {
      erasureEntries = readPrivacyLedger(config);
    } catch (error) {
      throw new BackupFailure(
        "restore_erasure_ledger_invalid",
        error instanceof Error ? error.message : "The erasure ledger is invalid.",
      );
    }
    const erasureReplay = await targetHandle.transaction((tx) =>
      replayPrivacyLedger(tx, {
        entries: erasureEntries,
        restoreId,
        at,
        trace: traceId,
      }),
    );
    const report: Record<string, unknown> = {
      stage: "verified",
      backupId: backup.id,
      restoreId,
      targetRef,
      targetStorageBucket,
      dialect: manifest.dialect,
      schemaVersion: backup.schemaVersion,
      cutoffAt: backup.cutoffAt,
      verifiedAt: at,
      isolated: true,
      sendsDisabled: true,
      recoveryKeyRef: manifest.recoveryKeyRef,
      recoveryKeyAvailable: true,
      database: {
        digest: manifest.database.digest,
        bytes: manifest.database.bytes,
        format: manifest.database.format,
        schemaJournalCount: manifest.database.schemaJournal.length,
      },
      objectCount: manifest.objects.length,
      objectsVerified: manifest.objects.length,
      counts: manifest.counts,
      configVersions: manifest.configVersions,
      erasureReplay: {
        entries: erasureReplay.entries,
        applied: erasureReplay.applied,
        results: erasureReplay.results,
      },
      cutoverChecklist: [
        {
          key: "deletionsReconciled",
          required: true,
          description: "Review post-snapshot deletions and withdrawals before cutover.",
        },
        {
          key: "externalEffectsReconciled",
          required: true,
          description: "Confirm external deliveries and settled operations will not be resent.",
        },
        {
          key: "permissionsReconciled",
          required: true,
          description: "Review grants, revocations and session access after restore.",
        },
      ],
    };
    await targetHandle.transaction(async (tx) => {
      const existingBackup = await tx.backup.getBackup(backup.id);
      if (!existingBackup) {
        await tx.backup.createBackup({
          id: backup.id,
          snapshotKey: backup.snapshotKey,
          kind: backup.kind,
          destinationRef: backup.destinationRef,
          schemaVersion: backup.schemaVersion,
          cutoffAt: backup.cutoffAt,
          state: "verified",
          manifestRef: backup.manifestRef,
          recoveryKeyRef: backup.recoveryKeyRef,
          at,
        });
      }
      await tx.backup.updateBackup({
        id: backup.id,
        state: "verified",
        databaseDigest: manifest.database.digest,
        databaseBytes: manifest.database.bytes,
        verifiedAt: at,
        at,
      });
      const existingObjects = await tx.backup.listBackupObjects(backup.id);
      const existingKeys = new Set(existingObjects.map((row) => row.blobKey));
      for (const row of input.backupObjects) {
        if (existingKeys.has(row.blobKey)) continue;
        await tx.backup.createBackupObject({
          id: row.id,
          backupId: backup.id,
          blobKey: row.blobKey,
          digest: row.digest,
          size: row.size,
          fileRef: row.fileRef,
          at: row.createdAt,
        });
      }
      const targetRestore = await tx.backup.getRestore(restoreId);
      if (!targetRestore) {
        await tx.backup.createRestore({
          id: restoreId,
          backupId: backup.id,
          targetRef,
          targetStorageBucket,
          state: "verified",
          report,
          at,
        });
        await tx.backup.updateRestore({
          id: restoreId,
          state: "verified",
          report,
          verifiedAt: at,
          at,
        });
      } else {
        await tx.backup.updateRestore({
          id: restoreId,
          state: "verified",
          report,
          verifiedAt: at,
          at,
        });
      }
      await tx.audit.append({
        actorKey: "backup:restore",
        action: "restore.verified",
        targetKey: `restore:${restoreId}`,
        outcome: "success",
        change: {
          backupId: backup.id,
          restoreId,
          targetRef,
          objectCount: manifest.objects.length,
          databaseBytes: manifest.database.bytes,
          schemaVersion: backup.schemaVersion,
          isolated: true,
        },
        trace: traceId,
        at,
      });
    });
    return { manifest, report };
  } catch (error) {
    await closeTarget();
    await cleanupTarget({
      config,
      manifest,
      targetRef,
      targetStorage,
      uploadedKeys,
      targetCreated,
      sqliteTargetPath: sqlitePath,
    });
    throw error;
  } finally {
    await closeTarget();
  }
}

function writeVerifiedManifestPointer(input: {
  readonly config: AppConfig;
  readonly backup: BackupRecord;
  readonly restoreId: string;
  readonly at: number;
}): boolean {
  try {
    const path = input.config.backupManifestPath;
    mkdirSync(dirname(path), { recursive: true });
    const body = `${JSON.stringify(
      {
        backupId: input.backup.id,
        schemaVersion: input.backup.schemaVersion,
        verifiedAt: input.at,
        restoreId: input.restoreId,
        manifestRef: input.backup.manifestRef,
      },
      null,
      2,
    )}\n`;
    const temp = `${path}.tmp-${process.pid}`;
    writeFileSync(temp, body);
    renameSync(temp, path);
    return true;
  } catch {
    return false;
  }
}

async function recordVerifiedOnSource(input: {
  readonly tx: UnitOfWorkContext;
  readonly backup: BackupRecord;
  readonly restoreId: string;
  readonly report: Record<string, unknown>;
  readonly at: number;
  readonly actorKey: string;
  readonly traceId: string;
}): Promise<void> {
  const { tx, backup, restoreId, report, at, actorKey, traceId } = input;
  await tx.backup.updateBackup({
    id: backup.id,
    state: "verified",
    ...(typeof (report.database as Record<string, unknown> | undefined)?.digest === "string"
      ? { databaseDigest: (report.database as Record<string, unknown>).digest as string }
      : {}),
    ...(typeof (report.database as Record<string, unknown> | undefined)?.bytes === "number"
      ? { databaseBytes: (report.database as Record<string, unknown>).bytes as number }
      : {}),
    verifiedAt: at,
    at,
  });
  await tx.backup.updateRestore({
    id: restoreId,
    state: "verified",
    report,
    verifiedAt: at,
    at,
  });
  await tx.audit.append({
    actorKey,
    action: "restore.verified",
    targetKey: `restore:${restoreId}`,
    outcome: "success",
    change: {
      backupId: backup.id,
      restoreId,
      targetRef: report.targetRef,
      objectCount: report.objectCount,
      isolated: true,
      revision: 1,
    },
    trace: traceId,
    at,
  });
  await tx.audit.append({
    actorKey,
    action: "backup.verified",
    targetKey: `backup:${backup.id}`,
    outcome: "success",
    change: {
      backupId: backup.id,
      restoreId,
      objectCount: report.objectCount,
      schemaVersion: backup.schemaVersion,
      manifestPointerWritten: report.manifestPointerWritten === true,
    },
    trace: traceId,
    at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("backup", backup.id);
  await tx.outbox.append({
    aggregateType: "backup",
    aggregateId: backup.id,
    streamSequence,
    eventType: "backup.verified",
    eventVersion: 1,
    occurredAt: at,
    trace: traceId,
    payload: { backupId: backup.id, restoreId },
    availableAt: at,
  });
}

export async function performBackup(input: {
  readonly config: AppConfig;
  readonly database: DatabaseHandle;
  readonly destinationRef: string;
  readonly kind: "disaster";
  readonly actorKey: string;
  readonly traceId: string;
  readonly at: number;
}): Promise<BackupRecord> {
  const { config, database, destinationRef, kind, actorKey, traceId, at } = input;
  const dir = backupDirectory(config, destinationRef);
  if (existsSync(dir)) {
    throw new BackupFailure("backup_destination_exists", "That backup destination already exists.");
  }
  const backupId = newId();
  const manifestRef = `${destinationRef}/manifest.json`;
  const snapshotKey = `${destinationRef}:${at}:${backupId.slice(0, 8)}`;
  const schemaVersion = String(schemaLevelFor(database.dialect));
  const created = await database.transaction(async (tx) => {
    const backup = await tx.backup.createBackup({
      id: backupId,
      snapshotKey,
      kind,
      destinationRef,
      schemaVersion,
      cutoffAt: at,
      state: "preparing",
      manifestRef,
      recoveryKeyRef: config.recoveryKeyRef,
      at,
    });
    await tx.audit.append({
      actorKey,
      action: "backup.started",
      targetKey: `backup:${backup.id}`,
      outcome: "success",
      change: {
        backupId: backup.id,
        snapshotKey,
        kind,
        destinationRef,
        schemaVersion,
        cutoffAt: at,
        state: "preparing",
      },
      trace: traceId,
      at,
    });
    return backup;
  });
  try {
    const storage = backupStorage(config);
    const artifacts = await captureBackupArtifacts({
      config,
      database,
      storage,
      backup: created,
      at,
    });
    return await database.transaction(async (tx) => {
      const objects: BackupObjectRecord[] = [];
      for (const file of artifacts.manifest.objects) {
        objects.push(
          await tx.backup.createBackupObject({
            backupId: created.id,
            blobKey: file.blobKey,
            digest: file.digest,
            size: file.size,
            fileRef: file.fileRef,
            at,
          }),
        );
      }
      const updated = await tx.backup.updateBackup({
        id: created.id,
        state: "captured",
        databaseDigest: artifacts.digest,
        databaseBytes: artifacts.bytes,
        verifiedAt: null,
        at,
      });
      if (!updated)
        throw new BackupFailure("backup_failed", "Backup metadata could not be updated.");
      await tx.audit.append({
        actorKey,
        action: "backup.captured",
        targetKey: `backup:${updated.id}`,
        outcome: "success",
        change: {
          backupId: updated.id,
          snapshotKey: updated.snapshotKey,
          kind: updated.kind,
          destinationRef: updated.destinationRef,
          schemaVersion: updated.schemaVersion,
          state: updated.state,
          cutoffAt: updated.cutoffAt,
          recoveryRef: updated.recoveryKeyRef,
          databaseDigest: updated.databaseDigest,
          databaseBytes: updated.databaseBytes,
          objectCount: objects.length,
          manifestRef: updated.manifestRef,
          revision: updated.revision,
        },
        trace: traceId,
        at,
      });
      return updated;
    });
  } catch (error) {
    const failure =
      error instanceof BackupFailure
        ? error
        : new BackupFailure("backup_failed", "Backup capture failed.");
    try {
      await database.transaction(async (tx) => {
        await tx.backup.updateBackup({ id: created.id, state: "failed", at });
        await tx.audit.append({
          actorKey,
          action: "backup.failed",
          targetKey: `backup:${created.id}`,
          outcome: "failure",
          change: {
            backupId: created.id,
            kind,
            destinationRef,
            errorCode: failure.code,
            state: "failed",
          },
          trace: traceId,
          at,
        });
      });
    } catch {
      // preserve the original failure
    }
    throw failure;
  }
}

export async function performRestore(input: {
  readonly config: AppConfig;
  readonly database: DatabaseHandle;
  readonly backupId: string;
  readonly targetRef: string;
  readonly targetStorageBucket: string;
  readonly actorKey: string;
  readonly traceId: string;
  readonly at: number;
}): Promise<RestoreRecord> {
  const { config, database, backupId, targetRef, targetStorageBucket, actorKey, traceId, at } =
    input;
  const backup = await database.transaction((tx) => tx.backup.getBackup(backupId));
  if (!backup) throw new BackupFailure("backup_not_found", "That backup does not exist.");
  if (backup.state === "preparing" || backup.state === "failed") {
    throw new BackupFailure("backup_not_captured", "That backup is not available for restore.");
  }
  const restoreId = newId();
  const startedReport = {
    stage: "verifying",
    backupId,
    restoreId,
    targetRef,
    targetStorageBucket,
    startedAt: at,
    isolated: false,
  };
  await database.transaction(async (tx) => {
    await tx.backup.createRestore({
      id: restoreId,
      backupId: backup.id,
      targetRef,
      targetStorageBucket,
      state: "verifying",
      report: startedReport,
      at,
    });
    await tx.audit.append({
      actorKey,
      action: "restore.started",
      targetKey: `restore:${restoreId}`,
      outcome: "success",
      change: {
        backupId: backup.id,
        restoreId,
        targetRef,
        targetStorageBucket,
      },
      trace: traceId,
      at,
    });
  });
  try {
    const backupObjects = await database.transaction((tx) =>
      tx.backup.listBackupObjects(backup.id),
    );
    const restored = await restoreBackupArtifacts({
      config,
      backup,
      backupObjects,
      restoreId,
      targetRef,
      targetStorageBucket,
      at,
      traceId,
    });
    const pointerWritten = writeVerifiedManifestPointer({
      config,
      backup,
      restoreId,
      at,
    });
    const report = { ...restored.report, manifestPointerWritten: pointerWritten };
    return await database.transaction(async (tx) => {
      await recordVerifiedOnSource({
        tx,
        backup,
        restoreId,
        report,
        at,
        actorKey,
        traceId,
      });
      const updated = await tx.backup.getRestore(restoreId);
      if (!updated)
        throw new BackupFailure("restore_failed", "Restore metadata could not be updated.");
      return updated;
    });
  } catch (error) {
    const failure =
      error instanceof BackupFailure
        ? error
        : new BackupFailure("restore_failed", "Restore failed.");
    const failureReport = {
      ...startedReport,
      stage: "failed",
      errorCode: failure.code,
      failedAt: at,
      isolated: false,
      verified: false,
    };
    try {
      await database.transaction(async (tx) => {
        await tx.backup.updateRestore({
          id: restoreId,
          state: "failed",
          report: failureReport,
          at,
        });
        await tx.audit.append({
          actorKey,
          action: "restore.failed",
          targetKey: `restore:${restoreId}`,
          outcome: "failure",
          change: {
            backupId: backup.id,
            restoreId,
            targetRef,
            errorCode: failure.code,
            state: "failed",
          },
          trace: traceId,
          at,
        });
      });
    } catch {
      // preserve the original failure
    }
    throw failure;
  }
}

export async function performCutover(input: {
  readonly config: AppConfig;
  readonly database: DatabaseHandle;
  readonly restoreId: string;
  readonly confirmTarget: string;
  readonly deletionsReconciled: boolean;
  readonly externalEffectsReconciled: boolean;
  readonly permissionsReconciled: boolean;
  readonly actorKey: string;
  readonly traceId: string;
  readonly at: number;
}): Promise<RestoreRecord> {
  const { config, database, restoreId, confirmTarget, actorKey, traceId, at } = input;
  const restore = await database.transaction((tx) => tx.backup.getRestore(restoreId));
  if (!restore) throw new BackupFailure("restore_not_found", "That restore does not exist.");
  if (restore.state === "cutover") return restore;
  if (restore.state !== "verified") {
    throw new BackupFailure(
      "restore_not_verified",
      "That restore is not verified and cannot cut over.",
    );
  }
  if (
    !input.deletionsReconciled ||
    !input.externalEffectsReconciled ||
    !input.permissionsReconciled
  ) {
    throw new BackupFailure(
      "restore_checklist_required",
      "Reconcile deletions, external effects and permissions before cutover.",
    );
  }
  if (confirmTarget !== restore.targetRef) {
    throw new BackupFailure(
      "restore_target_mismatch",
      "Cutover must explicitly name the verified restore target.",
    );
  }
  const backup = await database.transaction((tx) => tx.backup.getBackup(restore.backupId));
  if (!backup) throw new BackupFailure("backup_not_found", "That backup does not exist.");
  const manifest = readBackupManifest(backupDirectory(config, backup.destinationRef), backup.id);
  const targetHandle = await openTargetDatabase(config, manifest.dialect, restore.targetRef);
  const checklist = {
    deletionsReconciled: true,
    externalEffectsReconciled: true,
    permissionsReconciled: true,
  };
  const cutoverReport = {
    ...restore.report,
    stage: "cutover",
    isolated: false,
    sendsDisabled: false,
    cutoverAt: at,
    cutoverChecklist: checklist,
  };
  try {
    await targetHandle.transaction(async (tx) => {
      const gate = await tx.backup.getRecoveryGate();
      if (!gate?.isolated || gate.restoreId !== restore.id) {
        throw new BackupFailure(
          "restore_gate_mismatch",
          "The target recovery gate does not match this isolated restore.",
        );
      }
      await tx.backup.setRecoveryIsolation({
        isolated: false,
        restoreId: restore.id,
        backupId: backup.id,
        reason: "cutover_approved",
        at,
      });
      await tx.backup.updateRestore({
        id: restore.id,
        state: "cutover",
        report: cutoverReport,
        cutoverAt: at,
        at,
      });
      await tx.audit.append({
        actorKey,
        action: "restore.cutover",
        targetKey: `restore:${restore.id}`,
        outcome: "success",
        change: {
          backupId: backup.id,
          restoreId: restore.id,
          targetRef: restore.targetRef,
          deletionsReconciled: true,
          externalEffectsReconciled: true,
          permissionsReconciled: true,
        },
        trace: traceId,
        at,
      });
    });
  } finally {
    await targetHandle.close();
  }
  return await database.transaction(async (tx) => {
    const updated = await tx.backup.updateRestore({
      id: restore.id,
      state: "cutover",
      report: cutoverReport,
      cutoverAt: at,
      at,
    });
    if (!updated) throw new BackupFailure("restore_not_found", "That restore does not exist.");
    await tx.audit.append({
      actorKey,
      action: "restore.cutover",
      targetKey: `restore:${restore.id}`,
      outcome: "success",
      change: {
        backupId: backup.id,
        restoreId: restore.id,
        targetRef: restore.targetRef,
        deletionsReconciled: true,
        externalEffectsReconciled: true,
        permissionsReconciled: true,
      },
      trace: traceId,
      at,
    });
    return updated;
  });
}

async function recordOffsiteCopyFailure(input: {
  readonly database: DatabaseHandle;
  readonly backupId: string;
  readonly destinationRef: string;
  readonly errorCode: string;
  readonly actorKey: string;
  readonly traceId: string;
  readonly at: number;
}): Promise<void> {
  try {
    await input.database.transaction(async (tx) => {
      await tx.audit.append({
        actorKey: input.actorKey,
        action: "backup.copy_failed",
        targetKey: `backup:${input.backupId}`,
        outcome: "failure",
        change: {
          backupId: input.backupId,
          destinationRef: input.destinationRef,
          errorCode: input.errorCode,
        },
        trace: input.traceId,
        at: input.at,
      });
    });
  } catch {
    // preserve the original copy failure
  }
}

export async function pruneOffsiteCopies(input: {
  readonly config: AppConfig;
  readonly database: DatabaseHandle;
  readonly storage: ObjectStorage;
  readonly keep: number;
  readonly actorKey: string;
  readonly traceId: string;
  readonly at: number;
}): Promise<string[]> {
  const keep = Math.max(1, Math.trunc(input.keep));
  const all = await input.database.transaction(async (tx) => tx.backup.listBackupCopies());
  const retained = all.filter((copy) => copy.state === "stored" || copy.state === "verified");
  if (retained.length <= keep) return [];
  const candidates = retained.slice(keep);
  const prunedIds: string[] = [];
  for (const copy of candidates) {
    try {
      await input.storage.deleteObject(copy.storageKey);
    } catch {
      continue;
    }
    await input.database.transaction(async (tx) => {
      const updated = await tx.backup.updateBackupCopy({
        id: copy.id,
        state: "pruned",
        prunedAt: input.at,
        at: input.at,
      });
      if (!updated) return;
      await tx.audit.append({
        actorKey: input.actorKey,
        action: "backup.copy_pruned",
        targetKey: `backup_copy:${copy.id}`,
        outcome: "success",
        change: {
          copyId: copy.id,
          backupId: copy.backupId,
          destinationRef: copy.destinationRef,
          archiveVersion: copy.archiveVersion,
          state: updated.state,
        },
        trace: input.traceId,
        at: input.at,
      });
    });
    prunedIds.push(copy.id);
  }
  return prunedIds;
}

export async function performOffsiteCopy(input: {
  readonly config: AppConfig;
  readonly database: DatabaseHandle;
  readonly backupId: string;
  readonly actorKey: string;
  readonly traceId: string;
  readonly at: number;
  readonly keep?: number;
}): Promise<BackupCopyRecord> {
  const { config, database, backupId, actorKey, traceId, at } = input;
  const destinationRef = offsiteDestinationRef(config);
  let secret: string;
  try {
    secret = recoveryKeyValue(config.recoveryKeyRef);
  } catch {
    await recordOffsiteCopyFailure({
      database,
      backupId,
      destinationRef,
      errorCode: "recovery_key_unavailable",
      actorKey,
      traceId,
      at,
    });
    throw new BackupFailure(
      "recovery_key_unavailable",
      "The recovery key referenced by this backup is not available on this host.",
    );
  }
  const loaded = await database.transaction(async (tx) => {
    const backup = await tx.backup.getBackup(backupId);
    if (!backup) return { kind: "missing" as const };
    if (backup.state !== "captured" && backup.state !== "verified") {
      return { kind: "not_copyable" as const };
    }
    const objects = await tx.backup.listBackupObjects(backup.id);
    const policy = await tx.backup.getBackupCopyPolicy();
    return { kind: "ok" as const, backup, objects, policy };
  });
  if (loaded.kind === "missing") {
    throw new BackupFailure("backup_not_found", "That backup does not exist.");
  }
  if (loaded.kind === "not_copyable") {
    throw new BackupFailure(
      "backup_not_copyable",
      "Only captured or verified backups can be copied off-host.",
    );
  }
  let verified: VerifiedBackupArtifacts;
  let archive: Uint8Array;
  try {
    verified = verifyBackupArtifacts({
      config,
      backup: loaded.backup,
      objects: loaded.objects,
    });
    const databaseBytes = new Uint8Array(readFileSync(verified.databasePath));
    const objects = verified.manifest.objects.map((object) => {
      const path = verified.objectPaths.get(object.blobKey);
      if (!path)
        throw new BackupFailure("backup_object_missing", "A pinned object file is missing.");
      return {
        blobKey: object.blobKey,
        digest: object.digest,
        size: object.size,
        fileRef: object.fileRef,
        bytes: new Uint8Array(readFileSync(path)),
      };
    });
    archive = buildBackupArchive({
      backupId: loaded.backup.id,
      manifest: verified.manifest as unknown as Record<string, unknown>,
      databaseFile: verified.manifest.database.file,
      databaseBytes,
      objects,
    });
  } catch (error) {
    const failure =
      error instanceof BackupFailure
        ? error
        : new BackupFailure("backup_copy_failed", "Backup archive preparation failed.");
    await recordOffsiteCopyFailure({
      database,
      backupId,
      destinationRef,
      errorCode: failure.code,
      actorKey,
      traceId,
      at,
    });
    throw failure;
  }
  const encrypted = encryptBackupArchive({
    backupId: loaded.backup.id,
    keyRef: loaded.backup.recoveryKeyRef,
    secret,
    plaintext: archive,
  });
  const storage = backupOffsiteStorage(config);
  const copyId = newId();
  const storageKey = offsiteStorageKey(config, loaded.backup.id, copyId);
  try {
    await storage.ensureBucket();
    await storage.putObject({
      key: storageKey,
      bytes: encrypted.encrypted,
      contentType: "application/octet-stream",
    });
    const downloaded = await storage.getObject(storageKey);
    if (
      downloaded.byteLength !== encrypted.ciphertextBytes ||
      sha256HexBytes(downloaded) !== encrypted.ciphertextDigest
    ) {
      throw new BackupFailure(
        "backup_copy_failed",
        "Uploaded off-host copy failed read-back verification.",
      );
    }
    const decrypted = decryptBackupArchive({
      backupId: loaded.backup.id,
      keyRef: loaded.backup.recoveryKeyRef,
      secret,
      encrypted: downloaded,
    });
    if (
      decrypted.byteLength !== encrypted.plaintextBytes ||
      sha256HexBytes(decrypted) !== encrypted.plaintextDigest
    ) {
      throw new BackupFailure("backup_copy_failed", "Off-host copy plaintext digest mismatch.");
    }
    parseBackupArchive(decrypted);
  } catch (error) {
    try {
      await storage.deleteObject(storageKey);
    } catch {
      // best effort cleanup
    }
    const failure =
      error instanceof BackupFailure
        ? error
        : new BackupFailure("backup_copy_failed", "Off-host backup copy failed.");
    await recordOffsiteCopyFailure({
      database,
      backupId: loaded.backup.id,
      destinationRef,
      errorCode: failure.code,
      actorKey,
      traceId,
      at,
    });
    throw failure;
  }
  const copy = await database.transaction(async (tx) => {
    const created = await tx.backup.createBackupCopy({
      id: copyId,
      backupId: loaded.backup.id,
      destinationRef,
      storageKey,
      keyRef: loaded.backup.recoveryKeyRef,
      nonce: encrypted.nonce,
      plaintextDigest: encrypted.plaintextDigest,
      plaintextBytes: encrypted.plaintextBytes,
      ciphertextDigest: encrypted.ciphertextDigest,
      ciphertextBytes: encrypted.ciphertextBytes,
      archiveVersion: 1,
      state: "verified",
      verifiedAt: at,
      at,
    });
    await tx.audit.append({
      actorKey,
      action: "backup.copy_verified",
      targetKey: `backup_copy:${created.id}`,
      outcome: "success",
      change: {
        copyId: created.id,
        backupId: created.backupId,
        destinationRef: created.destinationRef,
        keyRef: created.keyRef,
        archiveVersion: created.archiveVersion,
        plaintextBytes: created.plaintextBytes,
        ciphertextBytes: created.ciphertextBytes,
        plaintextDigest: created.plaintextDigest,
        ciphertextDigest: created.ciphertextDigest,
        state: created.state,
      },
      trace: traceId,
      at,
    });
    const streamSequence = await tx.outbox.nextStreamSequence("backup_copy", created.backupId);
    await tx.outbox.append({
      aggregateType: "backup_copy",
      aggregateId: created.backupId,
      streamSequence,
      eventType: "backup.copy_verified",
      eventVersion: 1,
      occurredAt: at,
      trace: traceId,
      payload: {
        backupId: created.backupId,
        copyId: created.id,
        destinationRef: created.destinationRef,
      },
      availableAt: at,
    });
    return created;
  });
  const keep = input.keep ?? loaded.policy?.keep ?? config.backupRetentionKeep;
  await pruneOffsiteCopies({ config, database, storage, keep, actorKey, traceId, at });
  return copy;
}

export async function verifyOffsiteCopy(input: {
  readonly config: AppConfig;
  readonly database: DatabaseHandle;
  readonly backupId: string;
  readonly copyId: string;
  readonly actorKey: string;
  readonly traceId: string;
  readonly at: number;
}): Promise<BackupCopyRecord> {
  const copy = await input.database.transaction(async (tx) => {
    const record = await tx.backup.getBackupCopy(input.copyId);
    return record && record.backupId === input.backupId ? record : null;
  });
  if (!copy || copy.state === "pruned") {
    throw new BackupFailure("backup_copy_not_found", "That off-host backup copy does not exist.");
  }
  let secret: string;
  try {
    secret = recoveryKeyValue(copy.keyRef);
  } catch {
    throw new BackupFailure(
      "recovery_key_unavailable",
      "The recovery key referenced by this backup is not available on this host.",
    );
  }
  let reason: string | null = null;
  try {
    const storage = backupOffsiteStorage(input.config);
    const encrypted = await storage.getObject(copy.storageKey);
    if (
      encrypted.byteLength !== copy.ciphertextBytes ||
      sha256HexBytes(encrypted) !== copy.ciphertextDigest
    ) {
      reason = "ciphertext_digest_mismatch";
    } else {
      const plaintext = decryptBackupArchive({
        backupId: copy.backupId,
        keyRef: copy.keyRef,
        secret,
        encrypted,
      });
      if (
        plaintext.byteLength !== copy.plaintextBytes ||
        sha256HexBytes(plaintext) !== copy.plaintextDigest
      ) {
        reason = "plaintext_digest_mismatch";
      } else {
        const archive = parseBackupArchive(plaintext);
        if (archive.backupId !== copy.backupId) reason = "archive_backup_mismatch";
      }
    }
  } catch {
    reason = "decrypt_or_read_failed";
  }
  if (reason !== null) {
    await input.database.transaction(async (tx) => {
      await tx.audit.append({
        actorKey: input.actorKey,
        action: "backup.copy_verify_failed",
        targetKey: `backup_copy:${copy.id}`,
        outcome: "failure",
        change: {
          copyId: copy.id,
          backupId: copy.backupId,
          destinationRef: copy.destinationRef,
          errorCode: reason,
        },
        trace: input.traceId,
        at: input.at,
      });
    });
    throw new BackupFailure("backup_copy_failed", "Off-host backup copy failed verification.");
  }
  return copy;
}
