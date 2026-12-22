#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  jobListResponseSchema,
  jobRetryResponseSchema,
  moduleTransitionResponseSchema,
} from "@sbp/contracts";
import { fixedClock } from "@sbp/core";
import { bootstrapInstallation, type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";
import { checkInstallationHealth } from "../apps/worker/src/health";
import { createWorkerLogger } from "../apps/worker/src/logger";
import { finalizeHealthSuccess, runDueJobsOnce } from "../apps/worker/src/runtime";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M55_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson(value: unknown): Record<string, unknown> {
  return typeof value === "string"
    ? (JSON.parse(value) as Record<string, unknown>)
    : (value as Record<string, unknown>);
}
interface Inspector {
  query<T>(sqlText: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path, { readonly: true });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return db.query(sqlText).all(...params) as T[];
    },
    async close() {
      db.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      let index = 0;
      const converted = sqlText.replaceAll("?", () => `$${++index}`);
      return (await pool.query(converted, params)).rows as T[];
    },
    async close() {
      await pool.end();
    },
  };
}
function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const values =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  return values
    .map((v) => v.split(";")[0] ?? "")
    .filter((v) => v.length > 0)
    .join("; ");
}
async function freePort(): Promise<number> {
  const { createServer } = await import("node:net");
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => resolve());
  });
  const address = listener.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return port;
}
interface Server {
  baseUrl: string;
  stop(): Promise<void>;
}
async function startServer(env: Record<string, string>, port: number): Promise<Server> {
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      NODE_ENV: "production",
      APP_URL: `http://127.0.0.1:${port}`,
      PORT: String(port),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  let live = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited: ${stderr.slice(0, 400)}`);
    try {
      if ((await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) })).status === 200) {
        live = true;
        break;
      }
    } catch {
      /* starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(live, `server not live: ${stderr.slice(0, 400)}`);
  return {
    baseUrl,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (child.exitCode === null) child.kill("SIGKILL");
          resolve();
        }, 4000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}
async function req(
  baseUrl: string,
  path: string,
  options: { method?: string; body?: unknown; cookie?: string } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "manual",
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, response, text };
}
function expectError(
  result: { status: number; json: unknown; response: Response; text: string },
  status: number,
  code: string,
) {
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(
    result.status === status && parsed.success && parsed.data.code === code,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
  check(
    result.response.headers.get("x-trace-id") === (parsed.success ? parsed.data.traceId : ""),
    "trace mismatch",
  );
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m55-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let handle: DatabaseHandle;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m55.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    handle = openSqliteDatabase(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m55", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m55_${process.pid}`;
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE "${name}"`);
    createdDatabases.push(name);
    const url = new URL(PG_ADMIN_URL);
    url.pathname = `/${name}`;
    const target = url.toString();
    const setup = openPostgresDatabase(target);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "postgres", DATABASE_URL: target };
    inspector = pgInspector(target);
    handle = openPostgresDatabase(target);
    workerArgs = ["--dialect=postgres", "--worker-id=w-m55", "--once"];
    workerEnv = { DATABASE_URL: target };
  }
  const runWorker = () => {
    const result = spawnSync(process.execPath, [WORKER_CLI, ...workerArgs], {
      env: { ...process.env, ...workerEnv },
      encoding: "utf8",
      timeout: 30_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const claimToken = `m55-claim-token-${dialect}-${process.pid}`;
  const port = await freePort();
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m55-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, "claim failed");
    claimOwnerResponseSchema.parse(claim.json);
    const signIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(signIn.response);
    const jobsPage = await req(base, "/admin/jobs");
    check(
      jobsPage.status === 200 && jobsPage.text.includes("Background jobs"),
      "jobs page missing",
    );

    // M55-1 due time + worker restart before/after due.
    const dueAt = Date.now() + 1300;
    const dueJob = await handle.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "health.check",
        dedupeKey: `m55:due:${dialect}`,
        dueAt,
        payload: {},
        trace: "trace-m55-due",
        now: Date.now(),
      }),
    );
    runWorker();
    const pendingRow = await inspector.query<{ state: string }>(
      "SELECT state FROM job WHERE id = ?",
      [dueJob.job.id],
    );
    check(pendingRow[0]?.state === "pending", "worker should not claim before due time");
    const listBefore = jobListResponseSchema.parse(
      (await req(base, "/api/v1/jobs", { cookie: ownerCookie })).json,
    );
    const beforeJob = listBefore.jobs.find((job) => job.id === dueJob.job.id);
    check(
      beforeJob?.state === "pending" && beforeJob.attempts.length === 0,
      "jobs API before due mismatch",
    );
    await new Promise((resolve) => setTimeout(resolve, 1500));
    runWorker();
    const doneRow = await inspector.query<{ state: string; attempt: number | string }>(
      "SELECT state, attempt FROM job WHERE id = ?",
      [dueJob.job.id],
    );
    check(
      doneRow[0]?.state === "completed" && Number(doneRow[0]?.attempt) === 1,
      "job did not complete after due restart",
    );
    const probeCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM probe",
    );
    const auditCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'health.check' AND trace = ?",
      ["trace-m55-due"],
    );
    check(
      Number(probeCount[0]?.count) === 1 && Number(auditCount[0]?.count) === 1,
      "expected one persisted health effect",
    );
    const listAfter = jobListResponseSchema.parse(
      (await req(base, "/api/v1/jobs", { cookie: ownerCookie })).json,
    );
    const afterJob = listAfter.jobs.find((job) => job.id === dueJob.job.id);
    check(
      afterJob?.state === "completed" && afterJob.attempts[0]?.result === "ok",
      "jobs API after due mismatch",
    );
    pass(
      `M55-1 ${dialect}: worker stopped before due and restarted after produced exactly one persisted health effect`,
    );

    // M55-2 stale lease cannot acknowledge over newer attempt.
    const leaseT = Date.now() + 60_000;
    const leaseJob = await handle.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "health.check",
        dedupeKey: `m55:lease:${dialect}`,
        dueAt: leaseT,
        payload: {},
        trace: "trace-m55-lease",
        now: Date.now(),
      }),
    );
    const oldClaim = await handle.transaction(async (tx) =>
      tx.jobs.claimNextDue({ now: leaseT, leaseMs: 1_000 }),
    );
    check(
      oldClaim?.job.id === leaseJob.job.id && oldClaim.job.fence === 1,
      "old lease claim mismatch",
    );
    const silentLogger = createWorkerLogger({ level: "silent" });
    const reclaimed = await runDueJobsOnce(handle, {
      workerId: "w-m55-new",
      mode: "local",
      clock: fixedClock(leaseT + 2_000),
      leaseMs: 5_000,
      logger: silentLogger,
    });
    check(reclaimed.claimed === 1 && reclaimed.completed === 1, "expired lease not reclaimed");
    const countsBeforeStale = await inspector.query<{
      probes: number | string;
      audits: number | string;
    }>("SELECT (SELECT COUNT(*) FROM probe) AS probes, (SELECT COUNT(*) FROM audit) AS audits");
    const oldHealth = await checkInstallationHealth(handle, fixedClock(leaseT + 2_000));
    const staleResult = await finalizeHealthSuccess({
      database: handle,
      claimed: oldClaim,
      health: oldHealth,
      workerId: "w-m55-old",
      mode: "local",
      clock: fixedClock(leaseT + 2_000),
      logger: silentLogger,
    });
    check(staleResult.status === "lease_lost", "old lease should be rejected");
    const countsAfterStale = await inspector.query<{
      probes: number | string;
      audits: number | string;
    }>("SELECT (SELECT COUNT(*) FROM probe) AS probes, (SELECT COUNT(*) FROM audit) AS audits");
    check(
      Number(countsAfterStale[0]?.probes) === Number(countsBeforeStale[0]?.probes) &&
        Number(countsAfterStale[0]?.audits) === Number(countsBeforeStale[0]?.audits),
      "stale lease wrote effects",
    );
    pass(
      `M55-2 ${dialect}: expired lease reclaimed with higher fence and old lease returned lease_lost without effects`,
    );

    // M55-3 permanent failure stops retrying; authorized operator can retry/resolve same effect.
    const activateExports = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 1 },
    });
    check(activateExports.status === 200, "activate exports failed");
    moduleTransitionResponseSchema.parse(activateExports.json);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    const staffId = (staffSignUp.json as { user?: { id?: string } }).user?.id;
    check(typeof staffId === "string", "staff id missing");
    const staffCookie = cookieHeader(staffSignUp.response);
    const grant = await req(base, "/api/v1/roles/receptionist/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "branch-a", enabled: true },
    });
    check(grant.status === 200, "grant failed");
    const exp = await req(base, "/api/v1/exports", {
      method: "POST",
      cookie: staffCookie,
      body: { scopeKey: "branch-a" },
    });
    check(exp.status === 202, "export enqueue failed");
    const exportJobId = (exp.json as { jobId: string }).jobId;
    const revoke = await req(base, "/api/v1/roles/receptionist/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "branch-a", enabled: false },
    });
    check(revoke.status === 200, "revoke failed");
    runWorker();
    const failedRow = await inspector.query<{ state: string; attempt: number | string }>(
      "SELECT state, attempt FROM job WHERE id = ?",
      [exportJobId],
    );
    check(
      failedRow[0]?.state === "failed" && Number(failedRow[0]?.attempt) === 1,
      "revoked export should permanently fail",
    );
    const exhausted = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'job.exhausted' AND aggregate_id = ?",
      [exportJobId],
    );
    check(
      exhausted.length === 1 &&
        parseJson(exhausted[0]?.payload).jobId === exportJobId &&
        parseJson(exhausted[0]?.payload).kind === "export",
      "job.exhausted event missing",
    );
    expectError(
      await req(base, `/api/v1/jobs/${exportJobId}/retry`, {
        method: "POST",
        cookie: staffCookie,
        body: { expectedAttempt: 1 },
      }),
      403,
      "FORBIDDEN",
    );
    const failedList = jobListResponseSchema.parse(
      (await req(base, "/api/v1/jobs?state=failed", { cookie: ownerCookie })).json,
    );
    const failedJob = failedList.jobs.find((job) => job.id === exportJobId);
    check(
      failedJob?.retryable === true &&
        failedJob.attempt === 1 &&
        failedJob.attempts[0]?.result === "denied",
      "failed job list mismatch",
    );
    expectError(
      await req(base, `/api/v1/jobs/${exportJobId}/retry`, {
        method: "POST",
        cookie: ownerCookie,
        body: { expectedAttempt: 99 },
      }),
      409,
      "STALE_ATTEMPT",
    );
    expectError(
      await req(base, `/api/v1/jobs/${dueJob.job.id}/retry`, {
        method: "POST",
        cookie: ownerCookie,
        body: { expectedAttempt: 1 },
      }),
      409,
      "JOB_NOT_RETRYABLE",
    );
    expectError(
      await req(base, "/api/v1/jobs/does-not-exist/retry", {
        method: "POST",
        cookie: ownerCookie,
        body: { expectedAttempt: 1 },
      }),
      404,
      "JOB_NOT_FOUND",
    );
    const retry = await req(base, `/api/v1/jobs/${exportJobId}/retry`, {
      method: "POST",
      cookie: ownerCookie,
      body: { expectedAttempt: 1 },
    });
    check(retry.status === 200, `retry failed: ${retry.text}`);
    const retried = jobRetryResponseSchema.parse(retry.json);
    check(retried.jobId === exportJobId && retried.state === "pending", "retry response mismatch");
    const retryTrace = retry.response.headers.get("x-trace-id");
    const retryAudit = await inspector.query<{ trace: string; change: unknown }>(
      "SELECT trace, change FROM audit WHERE action = 'job.retry'",
    );
    check(
      retryAudit.length === 1 &&
        retryAudit[0]?.trace === retryTrace &&
        parseJson(retryAudit[0]?.change).effect === "same_job",
      "retry audit mismatch",
    );
    const retryPending = await inspector.query<{ state: string; attempt: number | string }>(
      "SELECT state, attempt FROM job WHERE id = ?",
      [exportJobId],
    );
    check(
      retryPending[0]?.state === "pending" && Number(retryPending[0]?.attempt) === 1,
      "retry should resume same job preserving attempt history",
    );
    const regrant = await req(base, "/api/v1/roles/receptionist/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "branch-a", enabled: true },
    });
    check(regrant.status === 200, "regrant failed");
    runWorker();
    const resolved = await inspector.query<{ state: string; attempt: number | string }>(
      "SELECT state, attempt FROM job WHERE id = ?",
      [exportJobId],
    );
    check(
      resolved[0]?.state === "completed" && Number(resolved[0]?.attempt) === 2,
      "operator retry did not resolve job",
    );
    const delivered = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'export.delivered' AND aggregate_id = ?",
      [exportJobId],
    );
    check(Number(delivered[0]?.count) === 1, "resolved export did not deliver once");
    pass(
      `M55-3 ${dialect}: permanent failure emitted job.exhausted and stopped retrying; authorized retry resumed same job and resolved after cause fixed`,
    );
  } finally {
    await server.stop();
    await handle.close();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M55 checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      /* best effort */
    }
  }
  await adminPool.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
  for (const path of cleanupPaths)
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
}
