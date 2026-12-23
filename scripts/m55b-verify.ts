#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  jobCancelResponseSchema,
  jobListResponseSchema,
  scheduleCancelResponseSchema,
  scheduleListResponseSchema,
  scheduleResponseSchema,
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
  process.env.M55B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
    : ((value ?? {}) as Record<string, unknown>);
}

interface Inspector {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  write(sql: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const read = new Database(path, { readonly: true });
  const writeDb = new Database(path);
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return read.query(s).all(...p) as T[];
    },
    async write(s: string, p: unknown[] = []) {
      writeDb.query(s).run(...p);
    },
    async close() {
      read.close();
      writeDb.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  const convert = (s: string) => {
    let i = 0;
    return s.replaceAll("?", () => `$${++i}`);
  };
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return (await pool.query(convert(s), p)).rows as T[];
    },
    async write(s: string, p: unknown[] = []) {
      await pool.query(convert(s), p);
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
    if (child.exitCode !== null) throw new Error(`server exited: ${stderr.slice(0, 500)}`);
    try {
      if ((await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) })).status === 200) {
        live = true;
        break;
      }
    } catch {
      // starting
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(live, `server not live: ${stderr.slice(0, 500)}`);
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
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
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
  result: { status: number; json: unknown; text: string },
  status: number,
  code: string,
): void {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
}

class SteppingClock {
  private current: number;
  constructor(
    start: number,
    private readonly stepMs: number,
  ) {
    this.current = start;
  }
  nowMs(): number {
    const value = this.current;
    this.current += this.stepMs;
    return value;
  }
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m55b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let handle: DatabaseHandle;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m55b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    handle = openSqliteDatabase(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m55b", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m55b_${process.pid}`;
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
    workerArgs = ["--dialect=postgres", "--worker-id=w-m55b", "--once"];
    workerEnv = { DATABASE_URL: target };
  }
  const runWorker = () => {
    const result = spawnSync(process.execPath, [WORKER_CLI, ...workerArgs], {
      env: { ...process.env, ...workerEnv },
      encoding: "utf8",
      timeout: 30_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
    return result.stdout;
  };
  const port = await freePort();
  const claimToken = `m55b-claim-token-${dialect}-${process.pid}`;
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m55b-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m55b-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const signIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signIn.status === 200, `owner sign-in failed: ${signIn.text}`);
    const ownerCookie = cookieHeader(signIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m55b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, `staff sign-up failed: ${staffSignUp.text}`);
    const staffCookie = cookieHeader(staffSignUp.response);
    const jobsPage = await req(base, "/admin/jobs");
    check(
      jobsPage.status === 200 && jobsPage.text.includes("Background jobs"),
      "jobs admin page missing",
    );

    // Recurring interval schedule with run_once catch-up, copied job limits and automatic worker tick.
    const healthCreate = await req(base, "/api/v1/schedules", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "health-recurring",
        kind: "health.check",
        rule: { type: "interval", everyMs: 300 },
        zone: "UTC",
        payload: {},
        catchUpPolicy: "run_once",
        timeoutMs: 2000,
        concurrencyKey: "health",
        concurrencyLimit: 1,
      },
    });
    check(healthCreate.status === 201, `schedule create failed: ${healthCreate.text}`);
    const healthSchedule = scheduleResponseSchema.parse(healthCreate.json).schedule;
    const createdAfter = Date.now();
    check(
      healthSchedule.enabled &&
        healthSchedule.nextAt > createdAfter - 1000 &&
        healthSchedule.catchUpPolicy === "run_once" &&
        healthSchedule.timeoutMs === 2000 &&
        healthSchedule.concurrencyKey === "health" &&
        healthSchedule.concurrencyLimit === 1,
      "health schedule response mismatch",
    );
    const createdAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'schedule.created' AND target_key = ?",
      [`schedule:${healthSchedule.id}`],
    );
    check(
      createdAudit.length === 1 &&
        parseJson(createdAudit[0]?.change).ruleType === "interval" &&
        parseJson(createdAudit[0]?.change).nextAt === healthSchedule.nextAt,
      "schedule.created audit mismatch",
    );
    expectError(
      await req(base, "/api/v1/schedules", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          name: "health-recurring",
          kind: "health.check",
          rule: { type: "interval", everyMs: 60000 },
          zone: "UTC",
          catchUpPolicy: "skip",
        },
      }),
      409,
      "SCHEDULE_EXISTS",
    );
    expectError(
      await req(base, "/api/v1/schedules", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          name: "bad-zone",
          kind: "health.check",
          rule: { type: "daily", hour: 9, minute: 0 },
          zone: "Mars/Olympus",
          catchUpPolicy: "skip",
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/schedules", {
        method: "POST",
        cookie: staffCookie,
        body: {
          name: "forbidden-schedule",
          kind: "health.check",
          rule: { type: "interval", everyMs: 60000 },
          zone: "UTC",
          catchUpPolicy: "skip",
        },
      }),
      403,
      "FORBIDDEN",
    );
    const dailyCreate = await req(base, "/api/v1/schedules", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "daily-open",
        kind: "health.check",
        rule: { type: "daily", hour: 9, minute: 30 },
        zone: "America/New_York",
        catchUpPolicy: "skip",
      },
    });
    check(dailyCreate.status === 201, `daily schedule create failed: ${dailyCreate.text}`);
    const dailySchedule = scheduleResponseSchema.parse(dailyCreate.json).schedule;
    check(
      dailySchedule.rule.type === "daily" &&
        dailySchedule.rule.hour === 9 &&
        dailySchedule.zone === "America/New_York" &&
        dailySchedule.nextAt > Date.now(),
      "daily schedule response mismatch",
    );
    const scheduleList = scheduleListResponseSchema.parse(
      (await req(base, "/api/v1/schedules", { cookie: ownerCookie })).json,
    );
    check(
      scheduleList.schedules.length === 2 &&
        scheduleList.schedules.some((s) => s.id === healthSchedule.id),
      "schedule list mismatch",
    );
    expectError(await req(base, "/api/v1/schedules", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(await req(base, "/api/v1/schedules"), 401, "UNAUTHENTICATED");

    const probesBeforeRecurring = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    await new Promise((resolve) => setTimeout(resolve, 380));
    runWorker();
    const recurringJobKey = `schedule:${healthSchedule.id}:${healthSchedule.nextAt}`;
    const recurringJobs = await inspector.query<{
      id: string;
      kind: string;
      state: string;
      timeout_ms: number | string | null;
      concurrency_key: string | null;
      concurrency_limit: number | string | null;
    }>(
      "SELECT id, kind, state, timeout_ms, concurrency_key, concurrency_limit FROM job WHERE dedupe_key = ?",
      [recurringJobKey],
    );
    check(recurringJobs.length === 1, "recurring schedule did not enqueue exactly one job");
    const recurringJob = recurringJobs[0]!;
    check(
      recurringJob.kind === "health.check" &&
        recurringJob.state === "completed" &&
        Number(recurringJob.timeout_ms) === 2000 &&
        recurringJob.concurrency_key === "health" &&
        Number(recurringJob.concurrency_limit) === 1,
      "recurring job fields mismatch",
    );
    const recurringScheduleRows = await inspector.query<{
      next_at: number | string;
      last_tick_at: number | string | null;
      last_job_id: string | null;
      revision: number | string;
    }>("SELECT next_at, last_tick_at, last_job_id, revision FROM job_schedule WHERE id = ?", [
      healthSchedule.id,
    ]);
    check(
      Number(recurringScheduleRows[0]?.next_at) > healthSchedule.nextAt &&
        Number(recurringScheduleRows[0]?.next_at) > Date.now() - 1000 &&
        recurringScheduleRows[0]?.last_tick_at !== null &&
        recurringScheduleRows[0]?.last_job_id === recurringJob.id &&
        Number(recurringScheduleRows[0]?.revision) === 2,
      "schedule nextAt/last tick mismatch",
    );
    const recurringTickAudit = await inspector.query<{ change: unknown; trace: string }>(
      "SELECT change, trace FROM audit WHERE action = 'schedule.tick' AND target_key = ?",
      [`schedule:${healthSchedule.id}`],
    );
    check(
      recurringTickAudit.length === 1 &&
        parseJson(recurringTickAudit[0]?.change).enqueued === true &&
        parseJson(recurringTickAudit[0]?.change).policy === "run_once" &&
        parseJson(recurringTickAudit[0]?.change).occurrenceAt === healthSchedule.nextAt &&
        parseJson(recurringTickAudit[0]?.change).jobId === recurringJob.id,
      "schedule.tick audit mismatch",
    );
    const probesAfterRecurring = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    check(
      probesAfterRecurring === probesBeforeRecurring + 1,
      "recurring health job did not create exactly one probe",
    );
    const jobsList = jobListResponseSchema.parse(
      (await req(base, "/api/v1/jobs", { cookie: ownerCookie })).json,
    );
    const listedRecurring = jobsList.jobs.find((job) => job.id === recurringJob.id);
    check(
      listedRecurring?.timeoutMs === 2000 &&
        listedRecurring.concurrencyKey === "health" &&
        listedRecurring.concurrencyLimit === 1 &&
        listedRecurring.cancellable === false &&
        listedRecurring.attempts[0]?.result === "ok",
      "recurring job list fields mismatch",
    );
    // Cancel schedules after their normal tick checks.
    const cancelHealth = await req(base, `/api/v1/schedules/${healthSchedule.id}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(cancelHealth.status === 200, `schedule cancel failed: ${cancelHealth.text}`);
    check(
      scheduleCancelResponseSchema.parse(cancelHealth.json).schedule.enabled === false,
      "cancelled schedule should be disabled",
    );
    const cancelHealthAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'schedule.cancelled' AND target_key = ?",
      [`schedule:${healthSchedule.id}`],
    );
    check(Number(cancelHealthAudit[0]?.count) === 1, "schedule.cancelled audit missing");
    pass(
      `M55-B ${dialect}: interval schedule materialized a completed job with copied timeout/cap and advanced nextAt`,
    );

    // Missed recurrence with skip policy creates no job and advances nextAt past now.
    const skipCreate = await req(base, "/api/v1/schedules", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "skip-recurring",
        kind: "health.check",
        rule: { type: "interval", everyMs: 60_000 },
        zone: "UTC",
        catchUpPolicy: "skip",
      },
    });
    check(skipCreate.status === 201, `skip schedule create failed: ${skipCreate.text}`);
    const skipSchedule = scheduleResponseSchema.parse(skipCreate.json).schedule;
    const missedAt = Date.now() - 180_000;
    await inspector.write("UPDATE job_schedule SET next_at = ? WHERE id = ?", [
      missedAt,
      skipSchedule.id,
    ]);
    const jobsBeforeSkip = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM job"))[0]
        ?.count ?? 0,
    );
    const probesBeforeSkip = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    runWorker();
    const skipRows = await inspector.query<{
      next_at: number | string;
      last_tick_at: number | string | null;
      last_job_id: string | null;
    }>("SELECT next_at, last_tick_at, last_job_id FROM job_schedule WHERE id = ?", [
      skipSchedule.id,
    ]);
    check(
      Number(skipRows[0]?.next_at) > Date.now() &&
        skipRows[0]?.last_tick_at !== null &&
        skipRows[0]?.last_job_id === null,
      "skip schedule nextAt/last fields mismatch",
    );
    const skipJobs = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM job"))[0]
        ?.count ?? 0,
    );
    const probesAfterSkip = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    check(
      skipJobs === jobsBeforeSkip && probesAfterSkip === probesBeforeSkip,
      "skip policy created a job or probe",
    );
    const skipTickAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'schedule.tick' AND target_key = ?",
      [`schedule:${skipSchedule.id}`],
    );
    check(
      skipTickAudit.length === 1 &&
        parseJson(skipTickAudit[0]?.change).policy === "skip" &&
        parseJson(skipTickAudit[0]?.change).enqueued === false &&
        parseJson(skipTickAudit[0]?.change).occurrenceAt === missedAt,
      "skip schedule.tick audit mismatch",
    );
    pass(
      `M55-B ${dialect}: missed recurrence with skip policy followed recorded policy with no job and advanced nextAt`,
    );

    // Missed recurrence with run_once policy creates exactly one job.
    const catchupCreate = await req(base, "/api/v1/schedules", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "catchup-recurring",
        kind: "health.check",
        rule: { type: "interval", everyMs: 60_000 },
        zone: "UTC",
        catchUpPolicy: "run_once",
      },
    });
    check(catchupCreate.status === 201, `catchup schedule create failed: ${catchupCreate.text}`);
    const catchupSchedule = scheduleResponseSchema.parse(catchupCreate.json).schedule;
    const catchupMissedAt = Date.now() - 180_000;
    await inspector.write("UPDATE job_schedule SET next_at = ? WHERE id = ?", [
      catchupMissedAt,
      catchupSchedule.id,
    ]);
    const jobsBeforeCatchup = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM job"))[0]
        ?.count ?? 0,
    );
    const probesBeforeCatchup = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    runWorker();
    const catchupDedupe = `schedule:${catchupSchedule.id}:${catchupMissedAt}`;
    const catchupJobs = await inspector.query<{
      id: string;
      state: string;
      due_at: number | string;
    }>("SELECT id, state, due_at FROM job WHERE dedupe_key = ?", [catchupDedupe]);
    check(
      catchupJobs.length === 1 &&
        catchupJobs[0]?.state === "completed" &&
        Number(catchupJobs[0]?.due_at) === catchupMissedAt,
      "run_once catch-up did not create one completed job with occurrence key",
    );
    const jobsAfterCatchup = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM job"))[0]
        ?.count ?? 0,
    );
    const probesAfterCatchup = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    check(
      jobsAfterCatchup === jobsBeforeCatchup + 1 && probesAfterCatchup === probesBeforeCatchup + 1,
      "run_once catch-up created wrong number of jobs/effects",
    );
    const catchupRows = await inspector.query<{
      next_at: number | string;
      last_job_id: string | null;
    }>("SELECT next_at, last_job_id FROM job_schedule WHERE id = ?", [catchupSchedule.id]);
    check(
      Number(catchupRows[0]?.next_at) > Date.now() &&
        catchupRows[0]?.last_job_id === catchupJobs[0]?.id,
      "run_once catch-up schedule nextAt/lastJob mismatch",
    );
    const catchupTickAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'schedule.tick' AND target_key = ?",
      [`schedule:${catchupSchedule.id}`],
    );
    check(
      catchupTickAudit.length === 1 &&
        parseJson(catchupTickAudit[0]?.change).enqueued === true &&
        parseJson(catchupTickAudit[0]?.change).occurrenceAt === catchupMissedAt,
      "run_once catch-up audit mismatch",
    );
    pass(
      `M55-B ${dialect}: missed recurrence with run_once policy enqueued exactly one occurrence job and advanced nextAt`,
    );

    // Cancel schedules; disabled schedule with backdated nextAt must not materialize.
    const cancelCatchup = await req(base, `/api/v1/schedules/${catchupSchedule.id}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(cancelCatchup.status === 200, "catchup schedule cancel failed");
    const cancelDaily = await req(base, `/api/v1/schedules/${dailySchedule.id}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(cancelDaily.status === 200, "daily schedule cancel failed");
    const cancelSkip = await req(base, `/api/v1/schedules/${skipSchedule.id}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(cancelSkip.status === 200, "skip schedule cancel failed");
    const cancelSkipRepeat = await req(base, `/api/v1/schedules/${skipSchedule.id}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(cancelSkipRepeat.status === 200, "repeat schedule cancel should be idempotent");
    expectError(
      await req(base, "/api/v1/schedules/unknown-schedule/cancel", {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      404,
      "SCHEDULE_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/schedules/${skipSchedule.id}/cancel`, {
        method: "POST",
        cookie: staffCookie,
        body: {},
      }),
      403,
      "FORBIDDEN",
    );
    const disabledNextAt = Date.now() - 120_000;
    await inspector.write("UPDATE job_schedule SET next_at = ? WHERE id = ?", [
      disabledNextAt,
      skipSchedule.id,
    ]);
    const jobsBeforeDisabled = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM job"))[0]
        ?.count ?? 0,
    );
    runWorker();
    const jobsAfterDisabled = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM job"))[0]
        ?.count ?? 0,
    );
    const disabledRow = await inspector.query<{
      next_at: number | string;
      enabled: number | boolean;
    }>("SELECT next_at, enabled FROM job_schedule WHERE id = ?", [skipSchedule.id]);
    check(
      jobsAfterDisabled === jobsBeforeDisabled &&
        Number(disabledRow[0]?.next_at) === disabledNextAt &&
        Boolean(disabledRow[0]?.enabled) === false,
      "disabled schedule still materialized or advanced",
    );
    pass(
      `M55-B ${dialect}: schedule cancellation is idempotent, audited and prevents future materialization`,
    );

    // Job cancellation for pending and leased jobs.
    const pendingTrace = "trace-m55b-cancel-pending";
    const pendingJob = await handle.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "health.check",
        dedupeKey: "m55b:cancel:pending",
        dueAt: Date.now() + 60_000,
        payload: {},
        trace: pendingTrace,
        now: Date.now(),
      }),
    );
    const cancelPending = await req(base, `/api/v1/jobs/${pendingJob.job.id}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(cancelPending.status === 200, `pending cancel failed: ${cancelPending.text}`);
    const pendingCancelled = jobCancelResponseSchema.parse(cancelPending.json);
    check(
      pendingCancelled.jobId === pendingJob.job.id &&
        pendingCancelled.state === "cancelled" &&
        pendingCancelled.previousState === "pending",
      "pending cancel response mismatch",
    );
    const cancelAudit = await inspector.query<{ trace: string; change: unknown }>(
      "SELECT trace, change FROM audit WHERE action = 'job.cancelled' AND target_key = ?",
      [`job:${pendingJob.job.id}`],
    );
    check(
      cancelAudit.length === 1 &&
        parseJson(cancelAudit[0]?.change).previousState === "pending" &&
        cancelAudit[0]?.trace !== "",
      "job.cancelled audit mismatch",
    );
    const pendingRow = await inspector.query<{ state: string }>(
      "SELECT state FROM job WHERE id = ?",
      [pendingJob.job.id],
    );
    check(pendingRow[0]?.state === "cancelled", "pending job not cancelled in DB");
    expectError(
      await req(base, `/api/v1/jobs/${pendingJob.job.id}/cancel`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "JOB_NOT_CANCELLABLE",
    );
    const stalePending = await handle.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "health.check",
        dedupeKey: "m55b:cancel:stale",
        dueAt: Date.now() + 60_000,
        payload: {},
        trace: "trace-m55b-cancel-stale",
        now: Date.now(),
      }),
    );
    expectError(
      await req(base, `/api/v1/jobs/${stalePending.job.id}/cancel`, {
        method: "POST",
        cookie: ownerCookie,
        body: { expectedAttempt: 99 },
      }),
      409,
      "STALE_ATTEMPT",
    );
    expectError(
      await req(base, `/api/v1/jobs/${stalePending.job.id}/cancel`, {
        method: "POST",
        cookie: ownerCookie,
        body: { expectedAttempt: 0 },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/jobs/${stalePending.job.id}/cancel`, {
        method: "POST",
        cookie: staffCookie,
        body: {},
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/jobs/unknown-job/cancel", {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      404,
      "JOB_NOT_FOUND",
    );
    const staleCancel = await req(base, `/api/v1/jobs/${stalePending.job.id}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(staleCancel.status === 200, "cleanup cancel failed");
    // Ensure cancelled pending jobs never run when worker processes later.
    const probesBeforeCancelRun = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    runWorker();
    const probesAfterCancelRun = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    check(
      probesAfterCancelRun === probesBeforeCancelRun,
      "cancelled pending jobs produced probe effects",
    );

    // Leased job cancellation: finalization after cancel must be lease_lost with no effect.
    const leaseCancelJob = await handle.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "health.check",
        dedupeKey: "m55b:cancel:leased",
        dueAt: Date.now() - 100,
        payload: {},
        trace: "trace-m55b-cancel-leased",
        now: Date.now(),
      }),
    );
    const leaseNow = Date.now();
    const claimedLease = await handle.transaction(async (tx) =>
      tx.jobs.claimNextDue({ now: leaseNow, leaseMs: 30_000 }),
    );
    check(
      claimedLease?.job.id === leaseCancelJob.job.id && claimedLease.attemptNumber === 1,
      "claim for leased cancel mismatch",
    );
    const cancelLeased = await req(base, `/api/v1/jobs/${leaseCancelJob.job.id}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: { expectedAttempt: 1 },
    });
    check(cancelLeased.status === 200, `leased cancel failed: ${cancelLeased.text}`);
    check(
      jobCancelResponseSchema.parse(cancelLeased.json).previousState === "leased",
      "leased cancel previousState mismatch",
    );
    const leasedAttemptRows = await inspector.query<{
      result: string;
      ended_at: number | string | null;
    }>("SELECT result, ended_at FROM job_attempt WHERE job_id = ?", [leaseCancelJob.job.id]);
    check(
      leasedAttemptRows.length === 1 &&
        leasedAttemptRows[0]?.result === "cancelled" &&
        leasedAttemptRows[0]?.ended_at !== null,
      "leased job attempt not closed as cancelled",
    );
    const probesBeforeLeasedFinalize = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    const silentLogger = createWorkerLogger({ level: "silent" });
    const healthAfterCancel = await checkInstallationHealth(handle, fixedClock(leaseNow + 1_000));
    const staleFinalize = await finalizeHealthSuccess({
      database: handle,
      claimed: claimedLease,
      health: healthAfterCancel,
      workerId: "w-m55b-old",
      mode: "local",
      clock: fixedClock(leaseNow + 1_000),
      logger: silentLogger,
    });
    check(staleFinalize.status === "lease_lost", "cancelled leased job should finalize lease_lost");
    const probesAfterLeasedFinalize = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    check(
      probesAfterLeasedFinalize === probesBeforeLeasedFinalize,
      "cancelled leased job wrote a probe effect",
    );
    pass(
      `M55-B ${dialect}: pending and leased job cancellation is audited, stale-aware, closes attempts and prevents effects`,
    );

    // Timeout: worker clock passes timeout before finalization -> attempt timeout, failure, no effect.
    const timeoutBase = Date.now() + 5_000;
    const timeoutJob = await handle.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "health.check",
        dedupeKey: "m55b:timeout",
        dueAt: timeoutBase - 1000,
        payload: {},
        trace: "trace-m55b-timeout",
        timeoutMs: 100,
        now: timeoutBase - 1000,
      }),
    );
    const probesBeforeTimeout = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    const timeoutSummary = await runDueJobsOnce(handle, {
      workerId: "w-m55b-timeout",
      mode: "local",
      clock: new SteppingClock(timeoutBase, 400),
      leaseMs: 30_000,
      batchSize: 5,
      maxAttempts: 1,
      logger: silentLogger,
    });
    check(
      timeoutSummary.claimed === 1 && timeoutSummary.failed === 1 && timeoutSummary.completed === 0,
      `timeout summary mismatch: ${JSON.stringify(timeoutSummary)}`,
    );
    const timeoutRow = await inspector.query<{ state: string; attempt: number | string }>(
      "SELECT state, attempt FROM job WHERE id = ?",
      [timeoutJob.job.id],
    );
    check(
      timeoutRow[0]?.state === "failed" && Number(timeoutRow[0]?.attempt) === 1,
      "timeout job should fail after max attempts",
    );
    const timeoutAttempt = await inspector.query<{ result: string }>(
      "SELECT result FROM job_attempt WHERE job_id = ? AND number = 1",
      [timeoutJob.job.id],
    );
    check(timeoutAttempt[0]?.result === "timeout", "timeout attempt result mismatch");
    const probesAfterTimeout = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM probe"))[0]
        ?.count ?? 0,
    );
    check(probesAfterTimeout === probesBeforeTimeout, "timed-out job wrote probe effect");
    const timeoutAudit = await inspector.query<{ change: unknown; outcome: string }>(
      "SELECT change, outcome FROM audit WHERE action = 'job.timeout' AND target_key = ?",
      [`job:${timeoutJob.job.id}`],
    );
    check(
      timeoutAudit.length === 1 &&
        timeoutAudit[0]?.outcome === "failure" &&
        parseJson(timeoutAudit[0]?.change).timeoutMs === 100 &&
        parseJson(timeoutAudit[0]?.change).retry === false,
      "job.timeout audit mismatch",
    );
    const timeoutExhausted = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'job.exhausted' AND aggregate_id = ?",
      [timeoutJob.job.id],
    );
    check(
      timeoutExhausted.length === 1 &&
        parseJson(timeoutExhausted[0]?.payload).kind === "health.check",
      "timeout job.exhausted event missing",
    );
    pass(
      `M55-B ${dialect}: timed-out attempt finalized as timeout failure with exhausted event and no business effect`,
    );

    // Concurrency cap: at most one leased job per concurrency key while active.
    const capNow = Date.now() + 20_000;
    for (const index of [1, 2, 3]) {
      await handle.transaction(async (tx) =>
        tx.jobs.enqueue({
          kind: "health.check",
          dedupeKey: `m55b:cap:${index}`,
          dueAt: capNow - 1000,
          payload: {},
          trace: `trace-m55b-cap-${index}`,
          concurrencyKey: "cap-key",
          concurrencyLimit: 1,
          now: capNow - 1000,
        }),
      );
    }
    const capClaim1 = await handle.transaction(async (tx) =>
      tx.jobs.claimNextDue({ now: capNow, leaseMs: 30_000 }),
    );
    check(
      capClaim1 !== null && capClaim1.job.concurrencyKey === "cap-key",
      "first cap job not claimed",
    );
    const capClaim2 = await handle.transaction(async (tx) =>
      tx.jobs.claimNextDue({ now: capNow, leaseMs: 30_000 }),
    );
    check(capClaim2 === null, "concurrency cap allowed a second simultaneous lease");
    const capRows = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM job WHERE concurrency_key = 'cap-key' GROUP BY state ORDER BY state",
    );
    const capState = new Map(capRows.map((row) => [row.state, Number(row.count)]));
    check(
      capState.get("leased") === 1 && capState.get("pending") === 2,
      `concurrency cap state mismatch: ${JSON.stringify(capRows)}`,
    );
    await handle.transaction(async (tx) => {
      const locked = await tx.jobs.lockLeased({
        jobId: capClaim1.job.id,
        fence: capClaim1.job.fence,
        now: capNow,
      });
      check(locked !== null, "cap job lock failed");
      const completed = await tx.jobs.complete({
        jobId: capClaim1.job.id,
        fence: capClaim1.job.fence,
        now: capNow,
      });
      check(completed, "cap job complete failed");
      await tx.attempts.finish({
        jobId: capClaim1.job.id,
        number: capClaim1.attemptNumber,
        now: capNow,
        result: "ok",
      });
    });
    const capClaim3 = await handle.transaction(async (tx) =>
      tx.jobs.claimNextDue({ now: capNow, leaseMs: 30_000 }),
    );
    check(
      capClaim3 !== null && capClaim3.job.id !== capClaim1.job.id,
      "released concurrency slot did not allow next job",
    );
    // Clean up the second leased cap job through the public cancel API.
    const capCancel = await req(base, `/api/v1/jobs/${capClaim3.job.id}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: { expectedAttempt: capClaim3.attemptNumber },
    });
    check(capCancel.status === 200, "cap leased cleanup cancel failed");
    pass(
      `M55-B ${dialect}: concurrency cap blocks a second simultaneous lease and allows the next job after release`,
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
  process.stdout.write("M55.B checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // best effort
    }
  }
  await adminPool.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
  for (const path of cleanupPaths) {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
  }
}
