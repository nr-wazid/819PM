#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixedClock, newId } from "@sbp/core";
import {
  bootstrapInstallation,
  type DatabaseHandle,
  listMigrations,
  openPostgresDatabase,
  type PostgresDatabaseHandle,
} from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import {
  evaluatePolicy,
  OWNER_BOOTSTRAP_RULES,
  OWNER_BOOTSTRAP_SCOPE_KEY,
  OWNER_ROLE_NAME,
} from "@sbp/permissions";
import { Pool } from "pg";
import { checkInstallationHealth } from "../apps/worker/src/health";
import { createWorkerLogger } from "../apps/worker/src/logger";
import { finalizeHealthSuccess, runDueJobsOnce } from "../apps/worker/src/runtime";

const WORK_DIR = "/tmp/opencode";
const BASE = 1_800_000_000_000;
const MIGRATION_TIME = BASE;
const BOOTSTRAP_TIME = BASE + 100;
const POLICY_TIME = BASE + 200;
const ALL_SQLITE = listMigrations("sqlite");
const ALL_POSTGRES = listMigrations("postgres");
const SQLITE_LEVEL = ALL_SQLITE.length;
const POSTGRES_LEVEL = ALL_POSTGRES.length;
const PG_ADMIN_URL =
  process.env.K03_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));

function check(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}

function withDatabaseName(adminUrl: string, databaseName: string): string {
  if (!/^[a-z0-9_]+$/.test(databaseName)) {
    throw new Error(`Unsafe database name: ${databaseName}`);
  }
  const url = new URL(adminUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

function sqliteAll<T>(path: string, query: string, ...params: unknown[]): T[] {
  const database = new Database(path, { readonly: true });
  try {
    return database.query(query).all(...params) as T[];
  } finally {
    database.close();
  }
}

function sqliteGet<T>(path: string, query: string, ...params: unknown[]): T | null {
  const database = new Database(path, { readonly: true });
  try {
    return database.query(query).get(...params) as T | null;
  } finally {
    database.close();
  }
}

const workDir = mkdtempSync(join(WORK_DIR, "k03-"));
const sqlitePath = join(workDir, "service.sqlite");
const localLogs: string[] = [];
const localLogger = createWorkerLogger({
  level: "info",
  destination: {
    write(message: string) {
      localLogs.push(message);
    },
  },
});

let sqliteHandle: DatabaseHandle | undefined;
let adminPool: Pool | undefined;
let pgHandle: PostgresDatabaseHandle | undefined;
let pgInspector: Pool | undefined;
const createdDatabases: string[] = [];

async function adminQuery(sqlText: string): Promise<void> {
  adminPool ??= new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
  await adminPool.query(sqlText);
}

async function createDatabase(name: string): Promise<string> {
  await adminQuery(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await adminQuery(`CREATE DATABASE "${name}"`);
  createdDatabases.push(name);
  return withDatabaseName(PG_ADMIN_URL, name);
}

function spawnWorker(args: string[], extraEnv: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [WORKER_CLI, ...args], {
    env: { ...process.env, ...extraEnv },
    encoding: "utf8",
    timeout: 30_000,
  });
  check(result.status === 0, `separate worker failed: ${result.stderr || result.stdout}`);
  const lines = result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { stdout: result.stdout, lines };
}

try {
  // ---------------------------------------------------------------------------
  // K03-1 · SQLite full migration (K02 -> K03 real upgrade) + policy boundary
  // ---------------------------------------------------------------------------
  const sqliteUpgradePath = join(workDir, "upgrade.sqlite");
  const sqliteUpgradeHandle = openSqliteDatabase(sqliteUpgradePath);
  const sqliteK02Only = ALL_SQLITE.slice(0, 1);
  await sqliteUpgradeHandle.migrate({
    migrations: sqliteK02Only,
    clock: fixedClock(MIGRATION_TIME),
  });
  await bootstrapInstallation(sqliteUpgradeHandle, {
    clock: fixedClock(BOOTSTRAP_TIME),
    schemaLevel: 1,
  });
  const sqliteUpgraded = await sqliteUpgradeHandle.migrate({
    clock: fixedClock(MIGRATION_TIME + 1000),
  });
  check(
    sqliteUpgraded.applied.join(",") ===
      ALL_SQLITE.slice(1)
        .map((m) => m.id)
        .join(",") && sqliteUpgraded.applied.includes("0001_foundation"),
    `SQLite K02->K03 upgrade applied ${sqliteUpgraded.applied.join(",")}`,
  );
  const sqliteUpgradedInstall = await sqliteUpgradeHandle.transaction(async (tx) =>
    tx.installations.getSingleton(),
  );
  check(
    sqliteUpgradedInstall?.schemaLevel === SQLITE_LEVEL,
    "SQLite upgraded installation schema level not updated",
  );
  check(
    sqliteUpgradedInstall?.revision === 2,
    "SQLite upgraded installation revision not incremented",
  );
  await sqliteUpgradeHandle.close();
  const sqliteUpgradeJournal = sqliteAll<{ migration_id: string }>(
    sqliteUpgradePath,
    "SELECT migration_id FROM schema_journal ORDER BY ordinal",
  );
  check(
    sqliteUpgradeJournal.map((row) => row.migration_id).join(",") ===
      ALL_SQLITE.map((m) => m.id).join(","),
    "SQLite upgrade journal mismatch",
  );
  pass(
    "K03-1 SQLite real K02->K03 upgrade applied 0001_foundation and updated installation schema level",
  );

  sqliteHandle = openSqliteDatabase(sqlitePath);
  const sqliteMigration = await sqliteHandle.migrate({ clock: fixedClock(MIGRATION_TIME) });
  check(
    sqliteMigration.applied.length === ALL_SQLITE.length,
    "SQLite fresh migration count mismatch",
  );
  check(
    sqliteMigration.applied.join(",") === ALL_SQLITE.map((m) => m.id).join(","),
    "SQLite fresh migration order mismatch",
  );
  const sqliteRerun = await sqliteHandle.migrate({ clock: fixedClock(MIGRATION_TIME) });
  check(
    sqliteRerun.applied.length === 0 && sqliteRerun.checksumVerified === ALL_SQLITE.length,
    "SQLite migration rerun not idempotent",
  );
  const sqliteInstallation = await bootstrapInstallation(sqliteHandle, {
    id: newId(),
    clock: fixedClock(BOOTSTRAP_TIME),
  });
  check(
    sqliteInstallation.schemaLevel === SQLITE_LEVEL,
    "SQLite fresh installation schema level mismatch",
  );
  pass(
    "K03-1 SQLite fresh database applied 0000_initial+0001_foundation, rerun verified both checksums",
  );

  await sqliteHandle.transaction(async (tx) => {
    const before = await tx.policy.getSnapshot();
    const deniedBefore = evaluatePolicy(before, {
      userId: "owner-1",
      ability: "health.inspect",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    check(
      !deniedBefore.allowed && deniedBefore.reason === "no_grant",
      "pre-bootstrap policy must deny",
    );

    const first = await tx.policy.bootstrapOwner({
      userId: "owner-1",
      at: POLICY_TIME,
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    check(first.created, "first owner bootstrap should create records");
    check(first.policyRevision === 1, `expected policy revision 1, got ${first.policyRevision}`);
    const afterFirst = await tx.policy.getSnapshot();
    check(
      afterFirst.roles.length === 1 && afterFirst.roles[0]?.name === OWNER_ROLE_NAME,
      "owner role missing",
    );
    check(afterFirst.roles[0]?.system === true, "owner role should be system role");
    check(afterFirst.rules.length === OWNER_BOOTSTRAP_RULES.length, "owner rules count mismatch");
    check(afterFirst.grants.length === 1, "owner grant count mismatch");
    const allowed = evaluatePolicy(afterFirst, {
      userId: "owner-1",
      ability: "health.inspect",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    check(allowed.allowed && allowed.policyRevision === 1, "bootstrapped owner should be allowed");

    const unknown = evaluatePolicy(afterFirst, {
      userId: "intruder",
      ability: "health.inspect",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    check(!unknown.allowed && unknown.reason === "no_grant", "unknown user should be denied");
    const unknownAbility = evaluatePolicy(afterFirst, {
      userId: "owner-1",
      ability: "not.a.real.ability",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    check(
      !unknownAbility.allowed && unknownAbility.reason === "no_rule",
      "unknown ability should be denied",
    );
    const wrongScope = evaluatePolicy(afterFirst, {
      userId: "owner-1",
      ability: "health.inspect",
      scopeKey: "other-scope",
    });
    check(
      !wrongScope.allowed && wrongScope.reason === "scope_mismatch",
      "wrong scope should be denied",
    );

    const repeat = await tx.policy.bootstrapOwner({
      userId: "owner-1",
      at: POLICY_TIME + 10,
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    check(!repeat.created, "repeat bootstrap should not create records");
    check(
      repeat.roleId === first.roleId && repeat.grantId === first.grantId,
      "repeat bootstrap ids changed",
    );
    check(repeat.policyRevision === 1, "repeat bootstrap should not bump policy revision");

    const secondUser = await tx.policy.bootstrapOwner({
      userId: "owner-2",
      at: POLICY_TIME + 20,
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    check(secondUser.created, "second owner bootstrap should create a new grant");
    check(secondUser.roleId === first.roleId, "owner role should be reused");
    check(secondUser.policyRevision === 2, "second owner grant should bump revision");
    return { first, afterFirst, secondUser };
  });
  const sqlitePolicyRow = sqliteGet<{ revision: number }>(
    sqlitePath,
    "SELECT revision FROM policy_head",
  );
  check(sqlitePolicyRow?.revision === 2, "persisted policy head revision mismatch");
  const sqliteRuleCount = sqliteGet<{ count: number }>(
    sqlitePath,
    "SELECT COUNT(*) AS count FROM policy_rule",
  );
  check(
    sqliteRuleCount?.count === OWNER_BOOTSTRAP_RULES.length,
    "persisted policy rule count mismatch",
  );
  const sqliteGrantCount = sqliteGet<{ count: number }>(
    sqlitePath,
    "SELECT COUNT(*) AS count FROM policy_grant",
  );
  check(sqliteGrantCount?.count === 2, "persisted policy grant count mismatch");
  pass(
    "K03-1 SQLite policy boundary default-denies and owner bootstrap port writes role/rules/grants atomically",
  );

  // ---------------------------------------------------------------------------
  // K03-2 · SQLite restart before dispatch, durable due time, health check/audit
  // ---------------------------------------------------------------------------
  const jobA = await sqliteHandle.transaction(async (tx) =>
    tx.jobs.enqueue({
      kind: "health.check",
      dedupeKey: "health:sqlite:restart-before",
      dueAt: BASE + 60_000,
      priority: 5,
      payload: {},
      trace: "trace-health-sqlite-a",
      now: BASE,
    }),
  );
  check(jobA.created && jobA.job.state === "pending", "SQLite enqueue did not create pending job");
  await sqliteHandle.close();
  sqliteHandle = openSqliteDatabase(sqlitePath);

  const earlyRun = await runDueJobsOnce(sqliteHandle, {
    workerId: "w-local-sqlite",
    mode: "local",
    clock: fixedClock(BASE),
    logger: localLogger,
    leaseMs: 5_000,
  });
  check(earlyRun.claimed === 0, "worker must not dispatch a job before its due time");
  const pendingJobRow = sqliteGet<{ state: string; fence: number; attempt: number }>(
    sqlitePath,
    "SELECT state, fence, attempt FROM job WHERE id = ?",
    jobA.job.id,
  );
  check(
    pendingJobRow?.state === "pending" &&
      pendingJobRow?.fence === 0 &&
      pendingJobRow?.attempt === 0,
    "job was not durable/pending before dispatch",
  );
  const probesBefore = sqliteGet<{ count: number }>(
    sqlitePath,
    "SELECT COUNT(*) AS count FROM probe",
  );
  check(probesBefore?.count === 0, "no probe should exist before dispatch");

  const dueClockValue = BASE + 60_001;
  const localRun = await runDueJobsOnce(sqliteHandle, {
    workerId: "w-local-sqlite",
    mode: "local",
    clock: fixedClock(dueClockValue),
    logger: localLogger,
    leaseMs: 5_000,
  });
  check(
    localRun.claimed === 1 && localRun.completed === 1,
    "local worker should complete one due job",
  );
  const jobRow = sqliteGet<{
    state: string;
    fence: number;
    attempt: number;
    lease_until: number | null;
    trace: string;
    revision: number;
  }>(
    sqlitePath,
    "SELECT state, fence, attempt, lease_until, trace, revision FROM job WHERE id = ?",
    jobA.job.id,
  );
  check(
    jobRow?.state === "completed" &&
      jobRow?.fence === 1 &&
      jobRow?.attempt === 1 &&
      jobRow?.lease_until === null &&
      jobRow?.trace === "trace-health-sqlite-a",
    "completed job fields mismatch",
  );
  const attemptRows = sqliteAll<{
    number: number;
    result: string;
    started_at: number;
    ended_at: number | null;
  }>(
    sqlitePath,
    "SELECT number, result, started_at, ended_at FROM job_attempt WHERE job_id = ?",
    jobA.job.id,
  );
  check(
    attemptRows.length === 1 &&
      attemptRows[0]?.number === 1 &&
      attemptRows[0]?.result === "ok" &&
      attemptRows[0]?.ended_at === dueClockValue,
    "job attempt record mismatch",
  );
  const probeRows = sqliteAll<{
    id: string;
    key: string;
    observed_at: number;
    latency_ms: number;
    state: string;
    detail_code: string;
  }>(sqlitePath, "SELECT id, key, observed_at, latency_ms, state, detail_code FROM probe");
  check(
    probeRows.length === 1 &&
      probeRows[0]?.key === "installation" &&
      probeRows[0]?.state === "ok" &&
      probeRows[0]?.detail_code === "ok" &&
      probeRows[0]?.observed_at === dueClockValue &&
      probeRows[0].latency_ms >= 0,
    "health probe row mismatch",
  );
  const auditRows = sqliteAll<{
    actor_key: string;
    action: string;
    target_key: string;
    outcome: string;
    change: string;
    trace: string;
    at: number;
  }>(sqlitePath, "SELECT actor_key, action, target_key, outcome, change, trace, at FROM audit");
  check(auditRows.length === 1, "expected exactly one audit row for health check");
  const auditRow = auditRows[0];
  check(
    auditRow?.action === "health.check" &&
      auditRow?.actor_key === "worker:w-local-sqlite" &&
      auditRow?.target_key === `installation:${sqliteInstallation.id}` &&
      auditRow?.outcome === "success" &&
      auditRow?.trace === "trace-health-sqlite-a" &&
      auditRow?.at === dueClockValue,
    "audit correlation fields mismatch",
  );
  const auditChange = JSON.parse(auditRow?.change ?? "{}") as Record<string, unknown>;
  check(
    auditChange.jobId === jobA.job.id &&
      auditChange.probeId === probeRows[0]?.id &&
      auditChange.mode === "local" &&
      auditChange.state === "ok",
    "audit change does not correlate job and probe",
  );
  const parsedLocalLogs = localLogs
    .join("")
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const completedLog = parsedLocalLogs.find((entry) => entry.event === "job.completed");
  check(
    completedLog?.trace === "trace-health-sqlite-a" &&
      completedLog?.jobId === jobA.job.id &&
      completedLog?.workerId === "w-local-sqlite" &&
      completedLog?.mode === "local" &&
      completedLog?.probeId === probeRows[0]?.id,
    "structured trace log missing expected correlation fields",
  );
  pass(
    "K03-2 SQLite restart before dispatch preserved due job; local worker produced one health probe and one matching audit trace",
  );

  // Idempotent enqueue and restart after commit: no duplicate effect.
  const duplicateEnqueue = await sqliteHandle.transaction(async (tx) =>
    tx.jobs.enqueue({
      kind: "health.check",
      dedupeKey: "health:sqlite:restart-before",
      dueAt: BASE + 120_000,
      payload: {},
      trace: "trace-health-sqlite-a-duplicate",
      now: BASE + 1,
    }),
  );
  check(
    !duplicateEnqueue.created && duplicateEnqueue.job.id === jobA.job.id,
    "idempotent enqueue should return the existing job",
  );
  const afterCommitRun = await runDueJobsOnce(sqliteHandle, {
    workerId: "w-local-sqlite",
    mode: "local",
    clock: fixedClock(BASE + 120_000),
    logger: localLogger,
  });
  check(afterCommitRun.claimed === 0, "restart after commit must not repeat completed job");
  const countsAfterReplay = sqliteGet<{ probes: number; audit: number; attempts: number }>(
    sqlitePath,
    "SELECT (SELECT COUNT(*) FROM probe) AS probes, (SELECT COUNT(*) FROM audit) AS audit, (SELECT COUNT(*) FROM job_attempt) AS attempts",
  );
  check(
    countsAfterReplay?.probes === 1 &&
      countsAfterReplay?.audit === 1 &&
      countsAfterReplay?.attempts === 1,
    "duplicate effect after restart/enqueue replay",
  );
  pass(
    "K03-2 SQLite idempotent enqueue and restart after commit left exactly one probe/audit/attempt",
  );

  // ---------------------------------------------------------------------------
  // K03-3 · SQLite local vs separate worker mode on the same persisted state
  // ---------------------------------------------------------------------------
  const systemNow = Date.now();
  const jobB = await sqliteHandle.transaction(async (tx) =>
    tx.jobs.enqueue({
      kind: "health.check",
      dedupeKey: "health:sqlite:separate",
      dueAt: systemNow - 1000,
      payload: {},
      trace: "trace-health-sqlite-b",
      now: systemNow - 1000,
    }),
  );
  const separateSqlite = spawnWorker([
    "--dialect=sqlite",
    `--path=${sqlitePath}`,
    "--worker-id=w-separate-sqlite",
    "--once",
  ]);
  const separateCompleted = separateSqlite.lines.find((entry) => entry.event === "job.completed");
  check(
    separateCompleted?.trace === "trace-health-sqlite-b" &&
      separateCompleted?.jobId === jobB.job.id &&
      separateCompleted?.workerId === "w-separate-sqlite" &&
      separateCompleted?.mode === "separate",
    "separate worker structured trace missing for SQLite job",
  );
  const sqliteState = sqliteGet<{
    jobs: number;
    completed: number;
    probes: number;
    audit: number;
    separate_audit: number;
  }>(
    sqlitePath,
    `SELECT
      (SELECT COUNT(*) FROM job) AS jobs,
      (SELECT COUNT(*) FROM job WHERE state = 'completed') AS completed,
      (SELECT COUNT(*) FROM probe) AS probes,
      (SELECT COUNT(*) FROM audit) AS audit,
      (SELECT COUNT(*) FROM audit WHERE actor_key = 'worker:w-separate-sqlite' AND trace = 'trace-health-sqlite-b') AS separate_audit`,
  );
  check(
    sqliteState?.jobs === 2 &&
      sqliteState?.completed === 2 &&
      sqliteState?.probes === 2 &&
      sqliteState?.audit === 2 &&
      sqliteState?.separate_audit === 1,
    "local and separate worker persisted state mismatch",
  );
  pass(
    "K03-3 SQLite local and separate worker modes produced matching persisted state on one database",
  );

  // ---------------------------------------------------------------------------
  // K03-4 · SQLite expired lease reclaimed with higher fence; old lease rejected
  // ---------------------------------------------------------------------------
  const fenceTime = BASE + 200_000;
  const jobC = await sqliteHandle.transaction(async (tx) =>
    tx.jobs.enqueue({
      kind: "health.check",
      dedupeKey: "health:sqlite:fence",
      dueAt: fenceTime,
      payload: {},
      trace: "trace-health-sqlite-fence",
      now: fenceTime,
    }),
  );
  const oldClaim = await sqliteHandle.transaction(async (tx) =>
    tx.jobs.claimNextDue({ now: fenceTime, leaseMs: 1_000 }),
  );
  check(oldClaim?.job.id === jobC.job.id && oldClaim?.job.fence === 1, "SQLite old claim mismatch");
  const reclaimedRun = await runDueJobsOnce(sqliteHandle, {
    workerId: "w-new-claim-sqlite",
    mode: "local",
    clock: fixedClock(fenceTime + 2_000),
    leaseMs: 5_000,
    logger: localLogger,
  });
  check(
    reclaimedRun.claimed === 1 && reclaimedRun.completed === 1,
    "expired lease was not reclaimed",
  );
  const claimedJobRow = sqliteGet<{ state: string; fence: number; attempt: number }>(
    sqlitePath,
    "SELECT state, fence, attempt FROM job WHERE id = ?",
    jobC.job.id,
  );
  check(
    claimedJobRow?.state === "completed" &&
      claimedJobRow?.fence === 2 &&
      claimedJobRow?.attempt === 2,
    "reclaimed lease did not advance fence/attempt",
  );
  const oldHealth = await checkInstallationHealth(sqliteHandle, fixedClock(fenceTime + 2_000));
  const staleOutcome = await finalizeHealthSuccess({
    database: sqliteHandle,
    claimed: oldClaim,
    health: oldHealth,
    workerId: "w-old-claim-sqlite",
    mode: "local",
    clock: fixedClock(fenceTime + 2_000),
    logger: localLogger,
  });
  check(staleOutcome.status === "lease_lost", "stale lease should not finalize");
  const fenceCounts = sqliteGet<{ probes: number; audit: number; attempts: number }>(
    sqlitePath,
    "SELECT (SELECT COUNT(*) FROM probe) AS probes, (SELECT COUNT(*) FROM audit) AS audit, (SELECT COUNT(*) FROM job_attempt) AS attempts",
  );
  check(
    fenceCounts?.probes === 3 && fenceCounts?.audit === 3 && fenceCounts?.attempts === 4,
    `stale lease wrote effects: ${JSON.stringify(fenceCounts)}`,
  );
  pass(
    "K03-4 SQLite expired lease reclaimed once with fence 2; stale fence 1 finalize returned lease_lost",
  );

  // ---------------------------------------------------------------------------
  // K03-5 · SQLite failed job retries with durable due time then remains failed
  // ---------------------------------------------------------------------------
  const retryBase = BASE + 300_000;
  const failedJob = await sqliteHandle.transaction(async (tx) =>
    tx.jobs.enqueue({
      kind: "unsupported.kind",
      dedupeKey: "unsupported:sqlite",
      dueAt: retryBase,
      payload: {},
      trace: "trace-unsupported-sqlite",
      now: retryBase,
    }),
  );
  const attemptRun1 = await runDueJobsOnce(sqliteHandle, {
    workerId: "w-retry-sqlite",
    mode: "local",
    clock: fixedClock(retryBase),
    logger: localLogger,
  });
  check(
    attemptRun1.retried === 1 && attemptRun1.claimed === 1,
    "first failure should schedule retry",
  );
  const retryJob1 = sqliteGet<{
    state: string;
    due_at: number;
    attempt: number;
    lease_until: number | null;
  }>(
    sqlitePath,
    "SELECT state, due_at, attempt, lease_until FROM job WHERE id = ?",
    failedJob.job.id,
  );
  check(
    retryJob1?.state === "pending" &&
      retryJob1?.attempt === 1 &&
      retryJob1?.due_at === retryBase + 1_000,
    "first retry due time mismatch",
  );
  const earlyRetry = await runDueJobsOnce(sqliteHandle, {
    workerId: "w-retry-sqlite",
    mode: "local",
    clock: fixedClock(retryBase + 500),
    logger: localLogger,
  });
  check(earlyRetry.claimed === 0, "retry ran before durable due time");
  await runDueJobsOnce(sqliteHandle, {
    workerId: "w-retry-sqlite",
    mode: "local",
    clock: fixedClock(retryBase + 1_000),
    logger: localLogger,
  });
  const attemptRun3 = await runDueJobsOnce(sqliteHandle, {
    workerId: "w-retry-sqlite",
    mode: "local",
    clock: fixedClock(retryBase + 3_000),
    logger: localLogger,
  });
  check(attemptRun3.failed === 1, "third failure should exhaust attempts");
  const finalJob = sqliteGet<{ state: string; attempt: number }>(
    sqlitePath,
    "SELECT state, attempt FROM job WHERE id = ?",
    failedJob.job.id,
  );
  check(
    finalJob?.state === "failed" && finalJob?.attempt === 3,
    "failed job terminal state mismatch",
  );
  const failureAuditCount = sqliteGet<{ count: number }>(
    sqlitePath,
    "SELECT COUNT(*) AS count FROM audit WHERE action = 'health.check' AND outcome = 'failure' AND trace = 'trace-unsupported-sqlite'",
  );
  check(failureAuditCount?.count === 3, "failure audits missing");
  const failureProbeCount = sqliteGet<{ count: number }>(
    sqlitePath,
    "SELECT COUNT(*) AS count FROM probe",
  );
  check(failureProbeCount?.count === 3, "failed jobs must not add health probes");
  pass(
    "K03-5 SQLite failed jobs retried at durable due times, then stopped failed with audit trail",
  );

  await sqliteHandle.close();
  sqliteHandle = undefined;

  // ---------------------------------------------------------------------------
  // K03-6 .. K03-10 · PostgreSQL upgrade, policy, worker modes, fencing
  // ---------------------------------------------------------------------------
  const suffix = `${process.pid}`;
  const pgUpgradeDb = `svc_k03_upgrade_${suffix}`;
  const pgDb = `svc_k03_verify_${suffix}`;
  const pgUpgradeUrl = await createDatabase(pgUpgradeDb);
  const pgUpgradeHandle = openPostgresDatabase(pgUpgradeUrl);
  const pgK02Migrations = ALL_POSTGRES.slice(0, 1);
  await pgUpgradeHandle.migrate({ migrations: pgK02Migrations, clock: fixedClock(MIGRATION_TIME) });
  await bootstrapInstallation(pgUpgradeHandle, {
    clock: fixedClock(BOOTSTRAP_TIME),
    schemaLevel: 1,
  });
  const pgUpgradeResult = await pgUpgradeHandle.migrate({
    clock: fixedClock(MIGRATION_TIME + 1000),
  });
  check(
    pgUpgradeResult.applied.join(",") ===
      ALL_POSTGRES.slice(1)
        .map((m) => m.id)
        .join(",") && pgUpgradeResult.applied.includes("0001_foundation"),
    `PostgreSQL upgrade applied ${pgUpgradeResult.applied.join(",")}`,
  );
  const pgUpgradedInstall = await pgUpgradeHandle.transaction(async (tx) =>
    tx.installations.getSingleton(),
  );
  check(
    pgUpgradedInstall?.schemaLevel === POSTGRES_LEVEL,
    "PG upgraded installation schema level not updated",
  );
  check(pgUpgradedInstall?.revision === 2, "PG upgraded installation revision not incremented");
  await pgUpgradeHandle.close();
  const pgUpgradeInspector = new Pool({ connectionString: pgUpgradeUrl, max: 2 });
  const pgUpgradeJournal = await pgUpgradeInspector.query<{ migration_id: string }>(
    "SELECT migration_id FROM schema_journal ORDER BY ordinal",
  );
  check(
    pgUpgradeJournal.rows.map((row) => row.migration_id).join(",") ===
      ALL_POSTGRES.map((m) => m.id).join(","),
    "PG upgrade journal mismatch",
  );
  await pgUpgradeInspector.end();
  await adminQuery(`DROP DATABASE IF EXISTS "${pgUpgradeDb}" WITH (FORCE)`);
  createdDatabases.splice(createdDatabases.indexOf(pgUpgradeDb), 1);
  pass(
    "K03-6 PostgreSQL real K02->K03 upgrade applied 0001_foundation and updated installation schema level",
  );

  const pgUrl = await createDatabase(pgDb);
  pgHandle = openPostgresDatabase(pgUrl);
  const pgMigration = await pgHandle.migrate({ clock: fixedClock(MIGRATION_TIME) });
  check(
    pgMigration.applied.join(",") === ALL_POSTGRES.map((m) => m.id).join(","),
    "PG fresh migration mismatch",
  );
  const pgInstallation = await bootstrapInstallation(pgHandle, {
    id: newId(),
    clock: fixedClock(BOOTSTRAP_TIME),
  });
  check(
    pgInstallation.schemaLevel === POSTGRES_LEVEL,
    "PG fresh installation schema level mismatch",
  );

  const pgPolicy = await pgHandle.transaction(async (tx) => {
    const before = await tx.policy.getSnapshot();
    const denied = evaluatePolicy(before, {
      userId: "owner-1",
      ability: "health.inspect",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    check(!denied.allowed, "PG pre-bootstrap policy must deny");
    const first = await tx.policy.bootstrapOwner({
      userId: "owner-1",
      at: POLICY_TIME,
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    const repeat = await tx.policy.bootstrapOwner({
      userId: "owner-1",
      at: POLICY_TIME + 10,
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    const second = await tx.policy.bootstrapOwner({
      userId: "owner-2",
      at: POLICY_TIME + 20,
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    check(first.created && !repeat.created && second.created, "PG bootstrap create flags mismatch");
    check(
      repeat.grantId === first.grantId && repeat.policyRevision === 1,
      "PG idempotent bootstrap mismatch",
    );
    check(
      second.roleId === first.roleId && second.policyRevision === 2,
      "PG second bootstrap mismatch",
    );
    const snapshot = await tx.policy.getSnapshot();
    const allowed = evaluatePolicy(snapshot, {
      userId: "owner-1",
      ability: "health.inspect",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    });
    check(allowed.allowed && snapshot.revision === 2, "PG owner not allowed after bootstrap");
    return snapshot;
  });
  pgInspector = new Pool({ connectionString: pgUrl, max: 2 });
  const pgPolicyRows = await pgInspector.query<{
    rule_count: string;
    grant_count: string;
    head_revision: number;
    system: boolean;
    role_name: string;
  }>(
    `SELECT
      (SELECT COUNT(*)::text FROM policy_rule) AS rule_count,
      (SELECT COUNT(*)::text FROM policy_grant) AS grant_count,
      (SELECT revision FROM policy_head) AS head_revision,
      (SELECT system FROM policy_role WHERE name = $1) AS system,
      (SELECT name FROM policy_role WHERE name = $1) AS role_name`,
    [OWNER_ROLE_NAME],
  );
  const pgPolicyRow = pgPolicyRows.rows[0];
  check(
    pgPolicyRow?.rule_count === String(OWNER_BOOTSTRAP_RULES.length) &&
      pgPolicyRow?.grant_count === "2" &&
      pgPolicyRow?.head_revision === 2 &&
      pgPolicyRow?.system === true &&
      pgPolicyRow?.role_name === OWNER_ROLE_NAME,
    "PG persisted policy rows mismatch",
  );
  check(pgPolicy.roles.length === 1 && pgPolicy.grants.length === 2, "PG policy snapshot mismatch");
  pass(
    "K03-6 PostgreSQL policy boundary default-denies and owner bootstrap port persisted role/rules/grants idempotently",
  );

  // PG restart before dispatch + due time + health result/audit.
  const pgJobA = await pgHandle.transaction(async (tx) =>
    tx.jobs.enqueue({
      kind: "health.check",
      dedupeKey: "health:pg:restart-before",
      dueAt: BASE + 60_000,
      priority: 5,
      payload: {},
      trace: "trace-health-pg-a",
      now: BASE,
    }),
  );
  await pgHandle.close();
  pgHandle = openPostgresDatabase(pgUrl);
  const pgEarly = await runDueJobsOnce(pgHandle, {
    workerId: "w-local-pg",
    mode: "local",
    clock: fixedClock(BASE),
    logger: localLogger,
    leaseMs: 5_000,
  });
  check(pgEarly.claimed === 0, "PG worker must not dispatch before due time");
  const pgPending = await pgInspector.query<{ state: string; fence: number; attempt: number }>(
    "SELECT state, fence, attempt FROM job WHERE id = $1",
    [pgJobA.job.id],
  );
  check(
    pgPending.rows[0]?.state === "pending" &&
      pgPending.rows[0]?.fence === 0 &&
      pgPending.rows[0]?.attempt === 0,
    "PG pending job durability mismatch",
  );
  const pgDue = BASE + 60_001;
  const pgLocalRun = await runDueJobsOnce(pgHandle, {
    workerId: "w-local-pg",
    mode: "local",
    clock: fixedClock(pgDue),
    logger: localLogger,
    leaseMs: 5_000,
  });
  check(
    pgLocalRun.claimed === 1 && pgLocalRun.completed === 1,
    "PG local worker should complete one job",
  );
  const pgJobRow = await pgInspector.query<{
    state: string;
    fence: number;
    attempt: number;
    lease_until: string | null;
    trace: string;
  }>("SELECT state, fence, attempt, lease_until::text, trace FROM job WHERE id = $1", [
    pgJobA.job.id,
  ]);
  check(
    pgJobRow.rows[0]?.state === "completed" &&
      pgJobRow.rows[0]?.fence === 1 &&
      pgJobRow.rows[0]?.attempt === 1 &&
      pgJobRow.rows[0]?.lease_until === null &&
      pgJobRow.rows[0]?.trace === "trace-health-pg-a",
    "PG completed job fields mismatch",
  );
  const pgProbeRows = await pgInspector.query<{
    id: string;
    key: string;
    state: string;
    detail_code: string;
    observed_at: string;
  }>("SELECT id, key, state, detail_code, observed_at::text FROM probe");
  check(
    pgProbeRows.rows.length === 1 &&
      pgProbeRows.rows[0]?.key === "installation" &&
      pgProbeRows.rows[0]?.state === "ok" &&
      pgProbeRows.rows[0]?.detail_code === "ok" &&
      Number(pgProbeRows.rows[0]?.observed_at) === pgDue,
    "PG health probe mismatch",
  );
  const pgAuditRows = await pgInspector.query<{
    action: string;
    trace: string;
    outcome: string;
    change: Record<string, unknown>;
    actor_key: string;
  }>("SELECT action, trace, outcome, change, actor_key FROM audit");
  check(
    pgAuditRows.rows.length === 1 &&
      pgAuditRows.rows[0]?.action === "health.check" &&
      pgAuditRows.rows[0]?.trace === "trace-health-pg-a" &&
      pgAuditRows.rows[0]?.outcome === "success" &&
      pgAuditRows.rows[0]?.change.probeId === pgProbeRows.rows[0]?.id &&
      pgAuditRows.rows[0]?.change.jobId === pgJobA.job.id &&
      pgAuditRows.rows[0]?.change.mode === "local",
    "PG audit correlation mismatch",
  );
  const pgAttemptRows = await pgInspector.query<{
    number: number;
    result: string;
    ended_at: string;
  }>("SELECT number, result, ended_at::text FROM job_attempt WHERE job_id = $1", [pgJobA.job.id]);
  check(
    pgAttemptRows.rows.length === 1 &&
      pgAttemptRows.rows[0]?.number === 1 &&
      pgAttemptRows.rows[0]?.result === "ok" &&
      Number(pgAttemptRows.rows[0]?.ended_at) === pgDue,
    "PG job attempt mismatch",
  );
  const pgDuplicateEnqueue = await pgHandle.transaction(async (tx) =>
    tx.jobs.enqueue({
      kind: "health.check",
      dedupeKey: "health:pg:restart-before",
      dueAt: BASE + 120_000,
      payload: {},
      trace: "trace-health-pg-duplicate",
      now: BASE + 1,
    }),
  );
  check(
    !pgDuplicateEnqueue.created && pgDuplicateEnqueue.job.id === pgJobA.job.id,
    "PG idempotent enqueue mismatch",
  );
  const pgReplay = await runDueJobsOnce(pgHandle, {
    workerId: "w-local-pg",
    mode: "local",
    clock: fixedClock(BASE + 120_000),
    logger: localLogger,
  });
  check(pgReplay.claimed === 0, "PG restart after commit must not repeat job");
  const pgCounts = await pgInspector.query<{ probes: string; audit: string; attempts: string }>(
    "SELECT (SELECT COUNT(*)::text FROM probe) AS probes, (SELECT COUNT(*)::text FROM audit) AS audit, (SELECT COUNT(*)::text FROM job_attempt) AS attempts",
  );
  check(
    pgCounts.rows[0]?.probes === "1" &&
      pgCounts.rows[0]?.audit === "1" &&
      pgCounts.rows[0]?.attempts === "1",
    "PG duplicate effect after replay",
  );
  pass(
    "K03-7 PostgreSQL restart before dispatch and after commit produced one health probe with matching audit trace",
  );

  // PG separate worker mode.
  const pgSystemNow = Date.now();
  const pgJobB = await pgHandle.transaction(async (tx) =>
    tx.jobs.enqueue({
      kind: "health.check",
      dedupeKey: "health:pg:separate",
      dueAt: pgSystemNow - 1000,
      payload: {},
      trace: "trace-health-pg-b",
      now: pgSystemNow - 1000,
    }),
  );
  const separatePg = spawnWorker(["--dialect=postgres", "--worker-id=w-separate-pg", "--once"], {
    DATABASE_URL: pgUrl,
  });
  const pgSeparateCompleted = separatePg.lines.find((entry) => entry.event === "job.completed");
  check(
    pgSeparateCompleted?.trace === "trace-health-pg-b" &&
      pgSeparateCompleted?.jobId === pgJobB.job.id &&
      pgSeparateCompleted?.workerId === "w-separate-pg" &&
      pgSeparateCompleted?.mode === "separate",
    "PG separate worker trace mismatch",
  );
  const pgModeState = await pgInspector.query<{
    jobs: string;
    completed: string;
    probes: string;
    audit: string;
    separate_audit: string;
  }>(
    `SELECT
      (SELECT COUNT(*)::text FROM job) AS jobs,
      (SELECT COUNT(*)::text FROM job WHERE state = 'completed') AS completed,
      (SELECT COUNT(*)::text FROM probe) AS probes,
      (SELECT COUNT(*)::text FROM audit) AS audit,
      (SELECT COUNT(*)::text FROM audit WHERE actor_key = 'worker:w-separate-pg' AND trace = 'trace-health-pg-b') AS separate_audit`,
  );
  check(
    pgModeState.rows[0]?.jobs === "2" &&
      pgModeState.rows[0]?.completed === "2" &&
      pgModeState.rows[0]?.probes === "2" &&
      pgModeState.rows[0]?.audit === "2" &&
      pgModeState.rows[0]?.separate_audit === "1",
    "PG local/separate persisted state mismatch",
  );
  pass(
    "K03-7 PostgreSQL local and separate worker modes produced matching persisted state on one database",
  );

  // PG stale lease fencing.
  const pgFenceTime = BASE + 200_000;
  const pgJobC = await pgHandle.transaction(async (tx) =>
    tx.jobs.enqueue({
      kind: "health.check",
      dedupeKey: "health:pg:fence",
      dueAt: pgFenceTime,
      payload: {},
      trace: "trace-health-pg-fence",
      now: pgFenceTime,
    }),
  );
  const pgOldClaim = await pgHandle.transaction(async (tx) =>
    tx.jobs.claimNextDue({ now: pgFenceTime, leaseMs: 1_000 }),
  );
  check(
    pgOldClaim?.job.id === pgJobC.job.id && pgOldClaim.job.fence === 1,
    "PG old claim mismatch",
  );
  const pgReclaim = await runDueJobsOnce(pgHandle, {
    workerId: "w-new-claim-pg",
    mode: "local",
    clock: fixedClock(pgFenceTime + 2_000),
    leaseMs: 5_000,
    logger: localLogger,
  });
  check(pgReclaim.claimed === 1 && pgReclaim.completed === 1, "PG expired lease was not reclaimed");
  const pgClaimedRow = await pgInspector.query<{ state: string; fence: number; attempt: number }>(
    "SELECT state, fence, attempt FROM job WHERE id = $1",
    [pgJobC.job.id],
  );
  check(
    pgClaimedRow.rows[0]?.state === "completed" &&
      pgClaimedRow.rows[0]?.fence === 2 &&
      pgClaimedRow.rows[0]?.attempt === 2,
    "PG reclaimed lease fence/attempt mismatch",
  );
  const pgOldHealth = await checkInstallationHealth(pgHandle, fixedClock(pgFenceTime + 2_000));
  const pgStaleOutcome = await finalizeHealthSuccess({
    database: pgHandle,
    claimed: pgOldClaim,
    health: pgOldHealth,
    workerId: "w-old-claim-pg",
    mode: "local",
    clock: fixedClock(pgFenceTime + 2_000),
    logger: localLogger,
  });
  check(pgStaleOutcome.status === "lease_lost", "PG stale lease should not finalize");
  const pgFenceCounts = await pgInspector.query<{
    probes: string;
    audit: string;
    attempts: string;
  }>(
    "SELECT (SELECT COUNT(*)::text FROM probe) AS probes, (SELECT COUNT(*)::text FROM audit) AS audit, (SELECT COUNT(*)::text FROM job_attempt) AS attempts",
  );
  check(
    pgFenceCounts.rows[0]?.probes === "3" &&
      pgFenceCounts.rows[0]?.audit === "3" &&
      pgFenceCounts.rows[0]?.attempts === "4",
    "PG stale lease wrote effects",
  );
  pass(
    "K03-8 PostgreSQL expired lease reclaimed once with fence 2; stale fence 1 finalize returned lease_lost",
  );

  await pgInspector.end();
  pgInspector = undefined;
  await pgHandle.close();
  pgHandle = undefined;
  await adminQuery(`DROP DATABASE IF EXISTS "${pgDb}" WITH (FORCE)`);
  createdDatabases.splice(createdDatabases.indexOf(pgDb), 1);
  pass("K03-9 PostgreSQL verification database dropped");

  process.stdout.write("K03 checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  try {
    await sqliteHandle?.close();
  } catch {
    // Already closed on success.
  }
  try {
    await pgInspector?.end();
  } catch {
    // Already closed on success.
  }
  try {
    await pgHandle?.close();
  } catch {
    // Already closed on success.
  }
  for (const name of [...createdDatabases]) {
    try {
      await adminQuery(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // Best-effort cleanup.
    }
  }
  try {
    await adminPool?.end();
  } catch {
    // Ignore cleanup failure.
  }
  rmSync(workDir, { recursive: true, force: true });
}
