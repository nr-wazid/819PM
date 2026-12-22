#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixedClock, newId } from "@sbp/core";
import {
  backupSqliteDatabase,
  bootstrapInstallation,
  listMigrations,
  type MigrationDefinition,
  openPostgresDatabase,
  type PostgresDatabaseHandle,
  restoreSqliteBackup,
} from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const CLOCK_MIGRATION = 1_800_000_000_000;
const CLOCK_BOOTSTRAP = 1_800_000_001_000;
const CLOCK_WRITE = 1_800_000_002_000;
const PG_ADMIN_URL =
  process.env.K02_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PG_CONTAINER = process.env.K02_PG_CONTAINER ?? "819pm-postgres";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}

function sha256(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function withDatabaseName(adminUrl: string, databaseName: string): string {
  if (!/^[a-z0-9_]+$/.test(databaseName)) {
    throw new Error(`Unsafe database name: ${databaseName}`);
  }
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

async function runSqliteRace(
  databasePath: string,
): Promise<Array<{ tag: string; ok: boolean; stderr: string }>> {
  const worker = fileURLToPath(new URL("./k02-sqlite-race-worker.ts", import.meta.url));
  const runOne = (tag: string): Promise<{ tag: string; ok: boolean; stderr: string }> =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [worker, databasePath, tag], {
        env: { ...process.env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.once("error", reject);
      child.once("exit", (code) => {
        resolve({ tag, ok: code === 0, stderr });
      });
    });
  return Promise.all([runOne("a"), runOne("b")]);
}

const K02_SQLITE_MIGRATIONS = listMigrations("sqlite").slice(0, 1);
const K02_POSTGRES_MIGRATIONS = listMigrations("postgres").slice(0, 1);

const sqliteDir = mkdtempSync(join(WORK_DIR, "k02-sqlite-"));
const sqlitePath = join(sqliteDir, "service.sqlite");
const sqliteHandle = openSqliteDatabase(sqlitePath);

const createdDatabases: string[] = [];
let adminPool: Pool | undefined;
let pgHandle: PostgresDatabaseHandle | undefined;
let pgInspector: Pool | undefined;
let pgRestoreInspector: Pool | undefined;

async function adminQuery(sqlText: string): Promise<void> {
  adminPool ??= new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
  await adminPool.query(sqlText);
}

async function createDatabase(name: string): Promise<string> {
  check(/^[a-z0-9_]+$/.test(name), `unsafe database name ${name}`);
  await adminQuery(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await adminQuery(`CREATE DATABASE "${name}"`);
  createdDatabases.push(name);
  return withDatabaseName(PG_ADMIN_URL, name);
}

async function dropDatabase(name: string): Promise<void> {
  await adminQuery(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  createdDatabases.splice(createdDatabases.indexOf(name), 1);
}

try {
  // ---------------------------------------------------------------------------
  // K02-1 · SQLite empty migration, idempotent rerun and real installation row
  // ---------------------------------------------------------------------------
  const firstMigration = await sqliteHandle.migrate({
    migrations: K02_SQLITE_MIGRATIONS,
    clock: fixedClock(CLOCK_MIGRATION),
  });
  check(
    firstMigration.applied.length === 1,
    `expected 1 applied migration, got ${firstMigration.applied.length}`,
  );
  check(firstMigration.applied[0] === "0000_initial", "expected migration id 0000_initial");
  check(
    firstMigration.alreadyApplied.length === 0,
    "fresh database should have no applied migrations",
  );
  check(
    firstMigration.schemaLevel === 1,
    `expected schemaLevel 1, got ${firstMigration.schemaLevel}`,
  );
  pass("K02-1 SQLite empty migration applied 0000_initial");

  const rerun = await sqliteHandle.migrate({
    migrations: K02_SQLITE_MIGRATIONS,
    clock: fixedClock(CLOCK_MIGRATION),
  });
  check(rerun.applied.length === 0, "rerun should apply nothing");
  check(rerun.alreadyApplied.join(",") === "0000_initial", "rerun should see 0000_initial");
  check(rerun.checksumVerified === 1, "rerun should verify one checksum");
  pass("K02-1 SQLite migration rerun is idempotent");

  const sqliteInstallationId = newId();
  const sqliteInstallation = await bootstrapInstallation(sqliteHandle, {
    id: sqliteInstallationId,
    clock: fixedClock(CLOCK_BOOTSTRAP),
    schemaLevel: 1,
  });
  check(sqliteInstallation.id === sqliteInstallationId, "installation id mismatch");
  check(sqliteInstallation.environmentClass === "standalone", "environment class mismatch");
  check(sqliteInstallation.operatingState === "active", "operating state mismatch");
  check(
    sqliteInstallation.databaseIdentity === "sqlite:service.sqlite",
    "sqlite identity mismatch",
  );
  check(sqliteInstallation.schemaLevel === 1, "installation schema level mismatch");
  check(sqliteInstallation.createdAt === CLOCK_BOOTSTRAP, "installation clock mismatch");
  check(sqliteInstallation.revision === 1, "installation revision mismatch");

  const sqliteAgain = await bootstrapInstallation(sqliteHandle, {
    id: newId(),
    clock: fixedClock(CLOCK_BOOTSTRAP + 5_000),
    schemaLevel: 1,
  });
  check(sqliteAgain.id === sqliteInstallationId, "bootstrap must be idempotent");

  const sqliteInspector = new Database(sqlitePath, { readonly: true });
  const sqliteTables = sqliteInspector
    .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name);
  for (const table of ["audit", "installation", "outbox", "schema_journal"]) {
    check(sqliteTables.includes(table), `sqlite missing table ${table}`);
  }
  const sqliteJournal = sqliteInspector
    .query<{
      dialect: string;
      migration_id: string;
      checksum: string;
      started_at: number;
      completed_at: number;
      disposition: string;
    }>(
      "SELECT dialect, migration_id, checksum, started_at, completed_at, disposition FROM schema_journal",
    )
    .all();
  check(sqliteJournal.length === 1, "sqlite journal should have one row");
  const journalRow = sqliteJournal[0];
  check(journalRow?.dialect === "sqlite", "journal dialect mismatch");
  check(journalRow?.migration_id === "0000_initial", "journal migration id mismatch");
  check(journalRow?.checksum === K02_SQLITE_MIGRATIONS[0]?.checksum, "journal checksum mismatch");
  check(
    journalRow?.started_at === CLOCK_MIGRATION && journalRow?.completed_at === CLOCK_MIGRATION,
    "journal clock mismatch",
  );
  check(journalRow?.disposition === "applied", "journal disposition mismatch");
  const sqliteInstallRow = sqliteInspector
    .query<{
      id: string;
      environment_class: string;
      operating_state: string;
      schema_level: number;
      revision: number;
    }>("SELECT id, environment_class, operating_state, schema_level, revision FROM installation")
    .get();
  check(sqliteInstallRow?.id === sqliteInstallationId, "sqlite installation row id mismatch");
  check(sqliteInstallRow?.environment_class === "standalone", "sqlite installation class mismatch");
  let secondInstallationRejected = false;
  try {
    sqliteInspector.close();
    const writable = new Database(sqlitePath);
    writable
      .query(
        "INSERT INTO installation (singleton, id, environment_class, database_identity, schema_level, operating_state, created_at, updated_at, revision) VALUES (1, ?, 'standalone', 'x', 1, 'active', 1, 1, 1)",
      )
      .run(newId());
    writable.close();
  } catch {
    secondInstallationRejected = true;
  }
  check(
    secondInstallationRejected,
    "sqlite singleton installation constraint did not reject a second row",
  );
  pass("K02-1 SQLite real installation record persisted with singleton invariant");

  // ---------------------------------------------------------------------------
  // K02-2 · SQLite forced migration rollback (fresh and upgrade)
  // ---------------------------------------------------------------------------
  const badMigration = (ordinal: number): MigrationDefinition => ({
    id: `000${ordinal}_bad`,
    ordinal,
    checksum: sha256(`bad-${ordinal}`),
    sql: `CREATE TABLE partial_rollback_${ordinal} (id text PRIMARY KEY);\n--> statement-breakpoint\nINSERT INTO missing_table_${ordinal} (id) VALUES ('x');`,
    appMin: "0.1.0",
    appMax: "0.1.x",
  });

  const freshRollbackPath = join(sqliteDir, "rollback-fresh.sqlite");
  const freshRollback = openSqliteDatabase(freshRollbackPath);
  let freshRollbackFailed = false;
  try {
    await freshRollback.migrate({ migrations: [badMigration(0)] });
  } catch {
    freshRollbackFailed = true;
  }
  check(freshRollbackFailed, "fresh SQLite bad migration should fail");
  await freshRollback.close();
  const freshInspector = new Database(freshRollbackPath, { readonly: true });
  const freshObjects = freshInspector
    .query<{ name: string }>("SELECT name FROM sqlite_master WHERE type IN ('table','index')")
    .all();
  check(
    freshObjects.length === 0,
    `fresh rollback left objects: ${freshObjects.map((row) => row.name).join(",")}`,
  );
  freshInspector.close();
  pass("K02-2 SQLite fresh migration failure rolled back schema and journal");

  const upgradeRollbackPath = join(sqliteDir, "rollback-upgrade.sqlite");
  const upgradeHandle = openSqliteDatabase(upgradeRollbackPath);
  await upgradeHandle.migrate({
    migrations: K02_SQLITE_MIGRATIONS,
    clock: fixedClock(CLOCK_MIGRATION),
  });
  let upgradeFailed = false;
  try {
    await upgradeHandle.migrate({
      migrations: [...K02_SQLITE_MIGRATIONS, badMigration(1)],
      clock: fixedClock(CLOCK_MIGRATION + 1000),
    });
  } catch {
    upgradeFailed = true;
  }
  check(upgradeFailed, "SQLite upgrade bad migration should fail");
  await upgradeHandle.close();
  const upgradeInspector = new Database(upgradeRollbackPath, { readonly: true });
  const upgradeJournal = upgradeInspector
    .query<{ migration_id: string }>("SELECT migration_id FROM schema_journal ORDER BY ordinal")
    .all();
  check(
    upgradeJournal.length === 1 && upgradeJournal[0]?.migration_id === "0000_initial",
    "SQLite failed upgrade changed schema_journal",
  );
  const partialExists = upgradeInspector
    .query<{ name: string }>("SELECT name FROM sqlite_master WHERE name = 'partial_rollback_1'")
    .get();
  check(!partialExists, "SQLite failed upgrade left partial table");
  upgradeInspector.close();
  pass("K02-2 SQLite failed upgrade preserved prior migration and rolled back partial DDL");

  const sqliteGoodUpgrade: MigrationDefinition = {
    id: "0001_marker",
    ordinal: 1,
    checksum: sha256("sqlite-good-upgrade"),
    sql: "CREATE INDEX upgrade_marker_idx ON installation (environment_class);",
    appMin: "0.1.0",
    appMax: "0.1.x",
  };
  const upgradedHandle = openSqliteDatabase(upgradeRollbackPath);
  const sqliteUpgradeApplied = await upgradedHandle.migrate({
    migrations: [...K02_SQLITE_MIGRATIONS, sqliteGoodUpgrade],
    clock: fixedClock(CLOCK_MIGRATION + 2000),
  });
  check(
    sqliteUpgradeApplied.applied.join(",") === "0001_marker",
    "SQLite successful upgrade did not apply 0001_marker",
  );
  const sqliteUpgradeRerun = await upgradedHandle.migrate({
    migrations: [...K02_SQLITE_MIGRATIONS, sqliteGoodUpgrade],
    clock: fixedClock(CLOCK_MIGRATION + 3000),
  });
  check(
    sqliteUpgradeRerun.applied.length === 0 && sqliteUpgradeRerun.checksumVerified === 2,
    "SQLite upgraded rerun did not verify two checksums",
  );
  await upgradedHandle.close();
  const sqliteUpgradeInspector = new Database(upgradeRollbackPath, { readonly: true });
  const sqliteUpgradeJournal = sqliteUpgradeInspector
    .query<{ migration_id: string }>("SELECT migration_id FROM schema_journal ORDER BY ordinal")
    .all();
  check(
    sqliteUpgradeJournal.map((row) => row.migration_id).join(",") === "0000_initial,0001_marker",
    "SQLite upgrade journal mismatch",
  );
  const sqliteUpgradeIndex = sqliteUpgradeInspector
    .query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'upgrade_marker_idx'",
    )
    .get();
  check(Boolean(sqliteUpgradeIndex), "SQLite upgrade index missing");
  sqliteUpgradeInspector.close();
  pass("K02-2 SQLite successful upgrade applied 0001_marker and verified checksums");

  // ---------------------------------------------------------------------------
  // K02-3 · SQLite atomic audit/outbox transaction and failure behavior
  // ---------------------------------------------------------------------------
  const auditId = newId();
  const eventId = newId();
  await sqliteHandle.transaction(async (tx) => {
    await tx.audit.append({
      id: auditId,
      actorKey: "user:owner",
      action: "installation.configure",
      targetKey: sqliteInstallationId,
      outcome: "success",
      change: { environment: "standalone", note: "committed" },
      trace: "trace-k02-sqlite",
      at: CLOCK_WRITE,
    });
    await tx.outbox.append({
      id: eventId,
      aggregateType: "installation",
      aggregateId: sqliteInstallationId,
      streamSequence: 1,
      eventType: "installation.configured",
      eventVersion: 1,
      occurredAt: CLOCK_WRITE,
      trace: "trace-k02-sqlite",
      payload: { environment: "standalone" },
      availableAt: CLOCK_WRITE,
    });
  });

  const sqliteWriteInspector = new Database(sqlitePath, { readonly: true });
  const auditRows = sqliteWriteInspector
    .query<{
      id: string;
      actor_key: string;
      action: string;
      outcome: string;
      change: string;
      trace: string;
      at: number;
    }>("SELECT id, actor_key, action, outcome, change, trace, at FROM audit")
    .all();
  const outboxRows = sqliteWriteInspector
    .query<{
      id: string;
      aggregate_type: string;
      stream_sequence: number;
      event_type: string;
      payload: string;
    }>("SELECT id, aggregate_type, stream_sequence, event_type, payload FROM outbox")
    .all();
  check(auditRows.length === 1 && auditRows[0]?.id === auditId, "sqlite audit commit mismatch");
  check(
    JSON.parse(auditRows[0]?.change ?? "{}").note === "committed",
    "sqlite audit change mismatch",
  );
  check(outboxRows.length === 1 && outboxRows[0]?.id === eventId, "sqlite outbox commit mismatch");
  check(
    JSON.parse(outboxRows[0]?.payload ?? "{}").environment === "standalone",
    "sqlite outbox payload mismatch",
  );

  let rollbackObserved = false;
  try {
    await sqliteHandle.transaction(async (tx) => {
      await tx.audit.append({
        id: newId(),
        actorKey: "user:owner",
        action: "installation.configure",
        targetKey: sqliteInstallationId,
        outcome: "success",
        change: { shouldRollback: true },
        trace: "trace-rollback",
        at: CLOCK_WRITE + 1,
      });
      await tx.outbox.append({
        id: newId(),
        aggregateType: "installation",
        aggregateId: sqliteInstallationId,
        streamSequence: 2,
        eventType: "installation.configured",
        eventVersion: 1,
        occurredAt: CLOCK_WRITE + 1,
        trace: "trace-rollback",
        payload: { shouldRollback: true },
        availableAt: CLOCK_WRITE + 1,
      });
      throw new Error("forced rollback");
    });
  } catch {
    rollbackObserved = true;
  }
  check(rollbackObserved, "sqlite forced rollback should reject");
  const afterRollbackAudit = sqliteWriteInspector
    .query<{ count: number }>("SELECT COUNT(*) AS count FROM audit")
    .get();
  const afterRollbackOutbox = sqliteWriteInspector
    .query<{ count: number }>("SELECT COUNT(*) AS count FROM outbox")
    .get();
  check(afterRollbackAudit?.count === 1, "sqlite orphan audit after forced rollback");
  check(afterRollbackOutbox?.count === 1, "sqlite orphan outbox after forced rollback");

  let duplicateRejected = false;
  try {
    await sqliteHandle.transaction(async (tx) => {
      await tx.audit.append({
        id: newId(),
        actorKey: "user:owner",
        action: "outbox.duplicate",
        targetKey: sqliteInstallationId,
        outcome: "success",
        change: { duplicate: true },
        trace: "trace-dup",
        at: CLOCK_WRITE + 2,
      });
      await tx.outbox.append({
        id: newId(),
        aggregateType: "installation",
        aggregateId: sqliteInstallationId,
        streamSequence: 1,
        eventType: "installation.configured",
        eventVersion: 1,
        occurredAt: CLOCK_WRITE + 2,
        trace: "trace-dup",
        payload: {},
        availableAt: CLOCK_WRITE + 2,
      });
    });
  } catch {
    duplicateRejected = true;
  }
  check(duplicateRejected, "sqlite duplicate outbox stream sequence should be rejected");
  const afterDuplicateAudit = sqliteWriteInspector
    .query<{ count: number }>("SELECT COUNT(*) AS count FROM audit")
    .get();
  check(afterDuplicateAudit?.count === 1, "sqlite write failure left orphan audit");
  sqliteWriteInspector.close();
  pass(
    "K02-3 SQLite audit and outbox commit atomically; forced failure and duplicate leave no orphan rows",
  );

  await sqliteHandle.close();

  const raceResults = await runSqliteRace(sqlitePath);
  const raceWinners = raceResults.filter((result) => result.ok);
  const raceLosers = raceResults.filter((result) => !result.ok);
  check(
    raceWinners.length === 1 && raceLosers.length === 1,
    `SQLite concurrent writers should produce one winner and one conflict; got ${JSON.stringify(raceResults)}`,
  );
  const raceInspector = new Database(sqlitePath, { readonly: true });
  const raceOutboxCount = raceInspector
    .query<{ count: number }>("SELECT COUNT(*) AS count FROM outbox WHERE aggregate_id = 'race'")
    .get();
  const raceAuditCount = raceInspector
    .query<{ count: number }>("SELECT COUNT(*) AS count FROM audit")
    .get();
  check(raceOutboxCount?.count === 1, "SQLite concurrent writers produced wrong outbox count");
  check(raceAuditCount?.count === 2, "SQLite concurrent writers left orphan audit");
  raceInspector.close();
  pass("K02-3 SQLite concurrent writers: one committed, one conflicted, no orphan audit/outbox");

  // ---------------------------------------------------------------------------
  // K02-4 · SQLite backup with VACUUM INTO and restore into clean target
  // ---------------------------------------------------------------------------
  const backupDir = join(sqliteDir, "backups");
  const backupPath = join(backupDir, "service.backup.sqlite");
  const restoredPath = join(backupDir, "restored.sqlite");
  await backupSqliteDatabase(sqlitePath, backupPath);
  check(existsSync(backupPath), "sqlite backup file missing");
  const backupHash = sha256(readFileSync(backupPath));
  await restoreSqliteBackup(backupPath, restoredPath);
  const restoredHash = sha256(readFileSync(restoredPath));
  check(backupHash === restoredHash, "restored SQLite file digest differs from backup");

  const sourceCopy = new Database(sqlitePath, { readonly: true });
  const restored = new Database(restoredPath, { readonly: true });
  const snapshotQuery = async (inspector: Database) => ({
    installation: inspector.query("SELECT * FROM installation").all(),
    journal: inspector.query("SELECT * FROM schema_journal ORDER BY ordinal").all(),
    audit: inspector.query("SELECT * FROM audit ORDER BY id").all(),
    outbox: inspector.query("SELECT * FROM outbox ORDER BY id").all(),
  });
  const sourceSnapshot = await snapshotQuery(sourceCopy);
  const restoredSnapshot = await snapshotQuery(restored);
  check(
    JSON.stringify(sourceSnapshot) === JSON.stringify(restoredSnapshot),
    "restored SQLite rows do not match source",
  );
  const integrity = restored.query<{ integrity_check: string }>("PRAGMA integrity_check").get();
  check(integrity?.integrity_check === "ok", "restored SQLite integrity check failed");
  let restoreExistingRejected = false;
  try {
    await restoreSqliteBackup(backupPath, restoredPath);
  } catch {
    restoreExistingRejected = true;
  }
  check(restoreExistingRejected, "sqlite restore must refuse existing target");
  sourceCopy.close();
  restored.close();
  pass("K02-4 SQLite backup and clean restore match rows and digests");

  const fkPath = join(sqliteDir, "fk.sqlite");
  const fkDatabase = new Database(fkPath);
  fkDatabase.exec("PRAGMA foreign_keys = ON;");
  fkDatabase.exec(
    "CREATE TABLE fk_parent (id text PRIMARY KEY); CREATE TABLE fk_child (id text PRIMARY KEY, parent_id text NOT NULL REFERENCES fk_parent(id));",
  );
  let sqliteFkRejected = false;
  try {
    fkDatabase
      .query("INSERT INTO fk_child (id, parent_id) VALUES (?, ?)")
      .run("child-1", "missing");
  } catch {
    sqliteFkRejected = true;
  }
  check(sqliteFkRejected, "SQLite foreign key constraint was not enforced");
  fkDatabase.query("INSERT INTO fk_parent (id) VALUES (?)").run("parent-1");
  fkDatabase.query("INSERT INTO fk_child (id, parent_id) VALUES (?, ?)").run("child-2", "parent-1");
  fkDatabase.close();
  pass("K02-4 SQLite foreign key constraint enforced on real connection");

  // ---------------------------------------------------------------------------
  // K02-5 .. K02-10 · PostgreSQL migration, rollback, atomic writes, backup/restore
  // ---------------------------------------------------------------------------
  const suffix = `${process.pid}`;
  const pgDb = `svc_k02_verify_${suffix}`;
  const pgRestoreDb = `svc_k02_verify_restore_${suffix}`;
  const pgUrl = await createDatabase(pgDb);
  pgHandle = openPostgresDatabase(pgUrl);

  const pgMigration = await pgHandle.migrate({
    migrations: K02_POSTGRES_MIGRATIONS,
    clock: fixedClock(CLOCK_MIGRATION),
  });
  check(
    pgMigration.applied.length === 1 && pgMigration.applied[0] === "0000_initial",
    "PG migration not applied",
  );
  check(pgMigration.schemaLevel === 1, "PG schema level mismatch");
  const pgRerun = await pgHandle.migrate({
    migrations: K02_POSTGRES_MIGRATIONS,
    clock: fixedClock(CLOCK_MIGRATION),
  });
  check(pgRerun.applied.length === 0 && pgRerun.checksumVerified === 1, "PG rerun not idempotent");
  pass("K02-5 PostgreSQL empty migration and idempotent rerun");

  pgInspector = new Pool({ connectionString: pgUrl, max: 2 });
  const pgTables = await pgInspector.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
  );
  const pgTableNames = pgTables.rows.map((row) => row.table_name);
  for (const table of ["audit", "installation", "outbox", "schema_journal"]) {
    check(pgTableNames.includes(table), `PG missing table ${table}`);
  }
  const pgJournal = await pgInspector.query<{
    dialect: string;
    migration_id: string;
    checksum: string;
    started_at: string;
    completed_at: string;
    disposition: string;
  }>(
    "SELECT dialect, migration_id, checksum, started_at::text, completed_at::text, disposition FROM schema_journal",
  );
  check(pgJournal.rows.length === 1, "PG journal should have one row");
  const pgJournalRow = pgJournal.rows[0];
  check(pgJournalRow?.dialect === "postgres", "PG journal dialect mismatch");
  check(pgJournalRow?.migration_id === "0000_initial", "PG journal migration id mismatch");
  check(
    pgJournalRow?.checksum === K02_POSTGRES_MIGRATIONS[0]?.checksum,
    "PG journal checksum mismatch",
  );
  check(Number(pgJournalRow?.started_at) === CLOCK_MIGRATION, "PG journal clock mismatch");
  check(pgJournalRow?.disposition === "applied", "PG journal disposition mismatch");

  const pgInstallId = newId();
  const pgInstallation = await bootstrapInstallation(pgHandle, {
    id: pgInstallId,
    clock: fixedClock(CLOCK_BOOTSTRAP),
    schemaLevel: 1,
  });
  check(pgInstallation.id === pgInstallId, "PG installation id mismatch");
  check(pgInstallation.databaseIdentity === `postgres:${pgDb}`, "PG database identity mismatch");
  check(pgInstallation.createdAt === CLOCK_BOOTSTRAP, "PG installation clock mismatch");
  const pgInstallAgain = await bootstrapInstallation(pgHandle, {
    id: newId(),
    clock: fixedClock(CLOCK_BOOTSTRAP + 1000),
    schemaLevel: 1,
  });
  check(pgInstallAgain.id === pgInstallId, "PG bootstrap should be idempotent");
  const pgInstallRow = await pgInspector.query<{
    id: string;
    environment_class: string;
    operating_state: string;
    schema_level: number;
  }>("SELECT id, environment_class, operating_state, schema_level FROM installation");
  check(
    pgInstallRow.rows.length === 1 && pgInstallRow.rows[0]?.id === pgInstallId,
    "PG installation row mismatch",
  );
  let pgSecondInstallationRejected = false;
  try {
    await pgInspector.query(
      "INSERT INTO installation (singleton, id, environment_class, database_identity, schema_level, operating_state, created_at, updated_at, revision) VALUES (true, $1, 'standalone', 'x', 1, 'active', 1, 1, 1)",
      [newId()],
    );
  } catch {
    pgSecondInstallationRejected = true;
  }
  check(pgSecondInstallationRejected, "PG singleton constraint did not reject second installation");
  pass("K02-6 PostgreSQL real installation record persisted with singleton invariant");

  let pgBadMigrationFailed = false;
  try {
    await pgHandle.migrate({
      migrations: [...K02_POSTGRES_MIGRATIONS, badMigration(1)],
      clock: fixedClock(CLOCK_MIGRATION + 1000),
    });
  } catch {
    pgBadMigrationFailed = true;
  }
  check(pgBadMigrationFailed, "PG bad migration should fail");
  const pgPartial = await pgInspector.query<{ regclass: string | null }>(
    "SELECT to_regclass('public.partial_rollback_1')::text AS regclass",
  );
  check(pgPartial.rows[0]?.regclass === null, "PG failed upgrade left partial table");
  const pgJournalAfterBad = await pgInspector.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM schema_journal",
  );
  check(pgJournalAfterBad.rows[0]?.count === "1", "PG failed upgrade changed schema journal");
  pass("K02-7 PostgreSQL failed migration rolled back DDL and journal");

  const pgGoodUpgrade: MigrationDefinition = {
    id: "0001_marker",
    ordinal: 1,
    checksum: sha256("postgres-good-upgrade"),
    sql: "CREATE INDEX upgrade_marker_pg_idx ON installation (environment_class);",
    appMin: "0.1.0",
    appMax: "0.1.x",
  };
  const pgUpgradeApplied = await pgHandle.migrate({
    migrations: [...K02_POSTGRES_MIGRATIONS, pgGoodUpgrade],
    clock: fixedClock(CLOCK_MIGRATION + 2000),
  });
  check(
    pgUpgradeApplied.applied.join(",") === "0001_marker",
    "PostgreSQL successful upgrade did not apply 0001_marker",
  );
  const pgUpgradeRerun = await pgHandle.migrate({
    migrations: [...K02_POSTGRES_MIGRATIONS, pgGoodUpgrade],
    clock: fixedClock(CLOCK_MIGRATION + 3000),
  });
  check(
    pgUpgradeRerun.applied.length === 0 && pgUpgradeRerun.checksumVerified === 2,
    "PostgreSQL upgraded rerun did not verify two checksums",
  );
  const pgUpgradeJournal = await pgInspector.query<{ migration_id: string }>(
    "SELECT migration_id FROM schema_journal ORDER BY ordinal",
  );
  check(
    pgUpgradeJournal.rows.map((row) => row.migration_id).join(",") === "0000_initial,0001_marker",
    "PostgreSQL upgrade journal mismatch",
  );
  const pgUpgradeIndex = await pgInspector.query<{ indexname: string }>(
    "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'upgrade_marker_pg_idx'",
  );
  check(pgUpgradeIndex.rows.length === 1, "PostgreSQL upgrade index missing");
  pass("K02-7 PostgreSQL successful upgrade applied 0001_marker and verified checksums");

  const pgAuditId = newId();
  const pgEventId = newId();
  await pgHandle.transaction(async (tx) => {
    await tx.audit.append({
      id: pgAuditId,
      actorKey: "user:owner",
      action: "installation.configure",
      targetKey: pgInstallId,
      outcome: "success",
      change: { environment: "standalone", note: "committed" },
      trace: "trace-k02-pg",
      at: CLOCK_WRITE,
    });
    await tx.outbox.append({
      id: pgEventId,
      aggregateType: "installation",
      aggregateId: pgInstallId,
      streamSequence: 1,
      eventType: "installation.configured",
      eventVersion: 1,
      occurredAt: CLOCK_WRITE,
      trace: "trace-k02-pg",
      payload: { environment: "standalone" },
      availableAt: CLOCK_WRITE,
    });
  });
  const pgAuditRows = await pgInspector.query<{
    id: string;
    change: Record<string, unknown>;
    at: string;
  }>("SELECT id, change, at::text FROM audit");
  const pgOutboxRows = await pgInspector.query<{ id: string; payload: Record<string, unknown> }>(
    "SELECT id, payload FROM outbox",
  );
  check(
    pgAuditRows.rows.length === 1 && pgAuditRows.rows[0]?.id === pgAuditId,
    "PG audit commit mismatch",
  );
  check(pgAuditRows.rows[0]?.change.note === "committed", "PG audit change mismatch");
  check(Number(pgAuditRows.rows[0]?.at) === CLOCK_WRITE, "PG audit clock mismatch");
  check(
    pgOutboxRows.rows.length === 1 && pgOutboxRows.rows[0]?.id === pgEventId,
    "PG outbox commit mismatch",
  );
  check(pgOutboxRows.rows[0]?.payload.environment === "standalone", "PG outbox payload mismatch");

  let pgRollbackObserved = false;
  try {
    await pgHandle.transaction(async (tx) => {
      await tx.audit.append({
        id: newId(),
        actorKey: "user:owner",
        action: "installation.configure",
        targetKey: pgInstallId,
        outcome: "success",
        change: { shouldRollback: true },
        trace: "trace-pg-rollback",
        at: CLOCK_WRITE + 1,
      });
      await tx.outbox.append({
        id: newId(),
        aggregateType: "installation",
        aggregateId: pgInstallId,
        streamSequence: 2,
        eventType: "installation.configured",
        eventVersion: 1,
        occurredAt: CLOCK_WRITE + 1,
        trace: "trace-pg-rollback",
        payload: { shouldRollback: true },
        availableAt: CLOCK_WRITE + 1,
      });
      throw new Error("forced rollback");
    });
  } catch {
    pgRollbackObserved = true;
  }
  check(pgRollbackObserved, "PG forced rollback should reject");
  const pgAuditCount = await pgInspector.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM audit",
  );
  const pgOutboxCount = await pgInspector.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM outbox",
  );
  check(pgAuditCount.rows[0]?.count === "1", "PG orphan audit after rollback");
  check(pgOutboxCount.rows[0]?.count === "1", "PG orphan outbox after rollback");

  let pgDuplicateRejected = false;
  try {
    await pgHandle.transaction(async (tx) => {
      await tx.audit.append({
        id: newId(),
        actorKey: "user:owner",
        action: "outbox.duplicate",
        targetKey: pgInstallId,
        outcome: "success",
        change: { duplicate: true },
        trace: "trace-pg-dup",
        at: CLOCK_WRITE + 2,
      });
      await tx.outbox.append({
        id: newId(),
        aggregateType: "installation",
        aggregateId: pgInstallId,
        streamSequence: 1,
        eventType: "installation.configured",
        eventVersion: 1,
        occurredAt: CLOCK_WRITE + 2,
        trace: "trace-pg-dup",
        payload: {},
        availableAt: CLOCK_WRITE + 2,
      });
    });
  } catch {
    pgDuplicateRejected = true;
  }
  check(pgDuplicateRejected, "PG duplicate outbox stream sequence should reject");
  const pgAuditAfterDuplicate = await pgInspector.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM audit",
  );
  check(pgAuditAfterDuplicate.rows[0]?.count === "1", "PG failed outbox insert left orphan audit");
  pass("K02-8 PostgreSQL audit/outbox atomic commit, rollback and duplicate failure verified");

  const pgRace = await Promise.allSettled([
    pgHandle.transaction(async (tx) => {
      await tx.audit.append({
        actorKey: "user:owner",
        action: "outbox.race",
        targetKey: "race",
        outcome: "success",
        change: { tag: "a" },
        trace: "trace-pg-race-a",
        at: CLOCK_WRITE + 10,
      });
      await tx.outbox.append({
        aggregateType: "site",
        aggregateId: "pg-race",
        streamSequence: 1,
        eventType: "site.published",
        eventVersion: 1,
        occurredAt: CLOCK_WRITE + 10,
        trace: "trace-pg-race-a",
        payload: { tag: "a" },
        availableAt: CLOCK_WRITE + 10,
      });
    }),
    pgHandle.transaction(async (tx) => {
      await tx.audit.append({
        actorKey: "user:owner",
        action: "outbox.race",
        targetKey: "race",
        outcome: "success",
        change: { tag: "b" },
        trace: "trace-pg-race-b",
        at: CLOCK_WRITE + 10,
      });
      await tx.outbox.append({
        aggregateType: "site",
        aggregateId: "pg-race",
        streamSequence: 1,
        eventType: "site.published",
        eventVersion: 1,
        occurredAt: CLOCK_WRITE + 10,
        trace: "trace-pg-race-b",
        payload: { tag: "b" },
        availableAt: CLOCK_WRITE + 10,
      });
    }),
  ]);
  check(
    pgRace.filter((result) => result.status === "fulfilled").length === 1 &&
      pgRace.filter((result) => result.status === "rejected").length === 1,
    "PostgreSQL concurrent writers should produce one winner and one conflict",
  );
  const pgRaceOutbox = await pgInspector.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM outbox WHERE aggregate_id = 'pg-race'",
  );
  const pgRaceAudit = await pgInspector.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM audit WHERE action = 'outbox.race'",
  );
  check(
    pgRaceOutbox.rows[0]?.count === "1",
    "PostgreSQL concurrent writers produced wrong outbox count",
  );
  check(pgRaceAudit.rows[0]?.count === "1", "PostgreSQL concurrent writers left orphan audit");
  pass(
    "K02-8 PostgreSQL concurrent writers: one committed, one conflicted, no orphan audit/outbox",
  );

  const pgBackupData = await pgInspector.query("SELECT * FROM installation");
  const pgBackupJournal = await pgInspector.query("SELECT * FROM schema_journal ORDER BY ordinal");
  const pgBackupAudit = await pgInspector.query("SELECT * FROM audit ORDER BY id");
  const pgBackupOutbox = await pgInspector.query("SELECT * FROM outbox ORDER BY id");

  const dumpFile = join(sqliteDir, "service_platform.dump");
  const dumpRun = spawnSync(
    "docker",
    ["exec", PG_CONTAINER, "pg_dump", "-U", "postgres", "-d", pgDb, "-Fc"],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  check(
    dumpRun.status === 0 && dumpRun.stdout.length > 0,
    `pg_dump failed: ${dumpRun.stderr?.toString() ?? ""}`,
  );
  writeFileSync(dumpFile, dumpRun.stdout);
  const dumpDigest = sha256(dumpRun.stdout);
  check(dumpRun.stdout.byteLength > 1000, "pg_dump output too small");

  // Write after backup to prove restore is a point-in-time copy.
  await pgHandle.transaction(async (tx) => {
    await tx.audit.append({
      id: newId(),
      actorKey: "user:owner",
      action: "installation.post_backup",
      targetKey: pgInstallId,
      outcome: "success",
      change: { afterBackup: true },
      trace: "trace-after-backup",
      at: CLOCK_WRITE + 3,
    });
  });

  const restoreUrl = await createDatabase(pgRestoreDb);
  const restoreRun = spawnSync(
    "docker",
    [
      "exec",
      "-i",
      PG_CONTAINER,
      "pg_restore",
      "-U",
      "postgres",
      "-d",
      pgRestoreDb,
      "--no-owner",
      "--exit-on-error",
    ],
    { input: dumpRun.stdout, maxBuffer: 64 * 1024 * 1024 },
  );
  check(restoreRun.status === 0, `pg_restore failed: ${restoreRun.stderr?.toString() ?? ""}`);
  pgRestoreInspector = new Pool({ connectionString: restoreUrl, max: 2 });
  const restoredJournal = await pgRestoreInspector.query(
    "SELECT * FROM schema_journal ORDER BY ordinal",
  );
  const restoredAudit = await pgRestoreInspector.query("SELECT * FROM audit ORDER BY id");
  const restoredInstall = await pgRestoreInspector.query("SELECT * FROM installation");
  const restoredOutbox = await pgRestoreInspector.query("SELECT * FROM outbox ORDER BY id");
  check(
    JSON.stringify(restoredInstall.rows) === JSON.stringify(pgBackupData.rows),
    "PG restored installation differs",
  );
  check(
    JSON.stringify(restoredJournal.rows) === JSON.stringify(pgBackupJournal.rows),
    "PG restored journal differs",
  );
  check(
    JSON.stringify(restoredAudit.rows) === JSON.stringify(pgBackupAudit.rows),
    "PG restored audit differs",
  );
  check(
    JSON.stringify(restoredOutbox.rows) === JSON.stringify(pgBackupOutbox.rows),
    "PG restored outbox differs",
  );
  check(restoredAudit.rows.length === 2, "PG restored audit should exclude post-backup write");
  const postBackupCount = await pgInspector.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM audit",
  );
  check(postBackupCount.rows[0]?.count === "3", "PG source should contain post-backup audit");
  pass(
    `K02-9 PostgreSQL pg_dump/pg_restore clean restore verified (dump digest ${dumpDigest.slice(0, 16)}…)`,
  );

  await pgRestoreInspector.end();
  pgRestoreInspector = undefined;
  await pgInspector.end();
  pgInspector = undefined;
  await pgHandle.close();
  pgHandle = undefined;
  await dropDatabase(pgRestoreDb);
  await dropDatabase(pgDb);
  pass("K02-10 PostgreSQL clean-restore verification databases dropped");

  process.stdout.write("K02 checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  try {
    await sqliteHandle.close();
  } catch {
    // Already closed in the success path.
  }
  try {
    await pgRestoreInspector?.end();
  } catch {
    // Pool may already be closed.
  }
  try {
    await pgInspector?.end();
  } catch {
    // Pool may already be closed.
  }
  try {
    await pgHandle?.close();
  } catch {
    // Handle may already be closed.
  }
  for (const name of [...createdDatabases]) {
    try {
      await adminQuery(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // Best-effort cleanup; failure remains visible in the recorded run.
    }
  }
  try {
    await adminPool?.end();
  } catch {
    // Ignore cleanup failure; verification result already recorded.
  }
  rmSync(sqliteDir, { recursive: true, force: true });
}
