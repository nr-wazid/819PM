#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  healthDetailResponseSchema,
  notReadyResponseSchema,
  readyResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M57_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
interface Inspector {
  query<T>(sqlText: string, params?: unknown[]): Promise<T[]>;
  write(sqlText: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const read = new Database(path, { readonly: true });
  const writeDb = new Database(path);
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return read.query(sqlText).all(...params) as T[];
    },
    async write(sqlText: string, params: unknown[] = []) {
      writeDb.query(sqlText).run(...params);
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
    async query<T>(sqlText: string, params: unknown[] = []) {
      return (await pool.query(convert(sqlText), params)).rows as T[];
    },
    async write(sqlText: string, params: unknown[] = []) {
      await pool.query(convert(sqlText), params);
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
      : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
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
const workDir = mkdtempSync(join(WORK_DIR, "m57-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  let handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m57.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    handle = openSqliteDatabase(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m57", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m57_${process.pid}`;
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
    workerArgs = ["--dialect=postgres", "--worker-id=w-m57", "--once"];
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
  const port = await freePort();
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m57-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m57-claim-token-${dialect}-${process.pid}`,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const live = await req(base, "/live");
    check(
      live.status === 200 && JSON.stringify(live.json) === JSON.stringify({ status: "ok" }),
      "live must contain status only",
    );
    const ready = await req(base, "/ready");
    check(
      ready.status === 200 && readyResponseSchema.safeParse(ready.json).success,
      "ready should be ready on healthy DB",
    );
    check(
      Object.keys(ready.json as object).join(",") === "status",
      "ready must expose status only",
    );
    const healthPage = await req(base, "/admin/health");
    check(
      healthPage.status === 200 && healthPage.text.includes("System health"),
      "health page missing",
    );

    const ownerEmail = `owner-${dialect}@example.test`;
    const claimToken = `m57-claim-token-${dialect}-${process.pid}`;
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
    expectError(await req(base, "/api/v1/health/detail"), 401, "UNAUTHENTICATED");
    const staff = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    const staffCookie = cookieHeader(staff.response);
    expectError(
      await req(base, "/api/v1/health/detail", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );

    // M57-1: aged due job with stopped worker opens incident.
    const dueAt = Date.now() - 60_000;
    const dueJob = await handle.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "health.check",
        dedupeKey: `m57:aged:${dialect}`,
        dueAt,
        payload: {},
        trace: "trace-m57-aged",
        now: Date.now(),
      }),
    );
    const detailAged = await req(base, "/api/v1/health/detail", { cookie: ownerCookie });
    check(detailAged.status === 200, `health detail failed: ${detailAged.text}`);
    const aged = healthDetailResponseSchema.parse(detailAged.json);
    const scheduled = aged.checks.find((item) => item.key === "scheduled_work");
    check(
      scheduled?.state === "failed" && scheduled.detailCode === "worker_backlog",
      "aged due job should fail scheduled_work check",
    );
    check(
      scheduled.oldestDueJob?.id === dueJob.job.id && (scheduled.oldestDueJob.ageMs ?? 0) >= 60_000,
      "oldest due job age missing",
    );
    check(
      scheduled.incident?.worst === "failed" &&
        scheduled.incident.restoredAt === null &&
        scheduled.incident.durationMs === null,
      "scheduled_work incident should be open",
    );
    const openedAt = scheduled.incident?.openedAt ?? 0;
    check(
      aged.checks.find((item) => item.key === "storage")?.state === "ok",
      "storage check should be ok",
    );
    check(
      aged.checks.find((item) => item.key === "schema")?.state === "ok",
      "schema check should be ok",
    );
    const readyDuringOutage = await req(base, "/ready");
    check(
      readyDuringOutage.status === 200 &&
        readyResponseSchema.safeParse(readyDuringOutage.json).success,
      "page readiness should remain ready with stalled scheduled work",
    );
    pass(
      `M57-1 ${dialect}: stopped worker aged due job, opened scheduled_work incident, public ready status unchanged`,
    );

    // M57-3 recovery closes same incident with duration.
    runWorker();
    const detailRecovered = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const scheduledRecovered = detailRecovered.checks.find((item) => item.key === "scheduled_work");
    check(
      scheduledRecovered?.state === "ok" &&
        scheduledRecovered.oldestDueJob === null &&
        scheduledRecovered.incident?.openedAt === openedAt &&
        scheduledRecovered.incident.restoredAt !== null &&
        (scheduledRecovered.incident.durationMs ?? -1) >= 0,
      "recovery should close same scheduled_work incident with duration",
    );
    const incidents = await inspector.query<{
      key: string;
      opened: number | string;
      restored: number | string | null;
      worst: string;
    }>("SELECT key, opened, restored, worst FROM incident WHERE key = 'scheduled_work'");
    check(
      incidents.length === 1 &&
        Number(incidents[0]?.opened) === openedAt &&
        incidents[0]?.restored !== null,
      "scheduled_work incident row mismatch",
    );
    const probeRow = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM probe",
    );
    check(Number(probeRow[0]?.count) === 1, "worker should have written one health probe");
    pass(
      `M57-3 ${dialect}: worker recovery closed same incident with duration ${scheduledRecovered.incident.durationMs}ms`,
    );

    // M57-2 optional provider outage leaves page delivery ready; stale probe reads unknown.
    const now = Date.now();
    await inspector.write(
      "INSERT INTO probe (id, key, observed_at, latency_ms, state, detail_code) VALUES (?, ?, ?, ?, ?, ?)",
      [`probe-email-${dialect}`, "provider.email", now, 500, "failed", "smtp_timeout"],
    );
    const detailEmail = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const emailCheck = detailEmail.checks.find((item) => item.key === "provider.email");
    check(
      emailCheck?.state === "failed" &&
        emailCheck.essential === false &&
        emailCheck.incident?.worst === "failed" &&
        emailCheck.incident.restoredAt === null,
      "optional email outage check/incident mismatch",
    );
    const readyEmail = await req(base, "/ready");
    check(
      readyEmail.status === 200 && readyResponseSchema.safeParse(readyEmail.json).success,
      "email outage should not make page delivery unready",
    );
    check(
      !readyEmail.text.includes("email") && !readyEmail.text.includes("failed"),
      "ready response leaked diagnostics",
    );
    await inspector.write(
      "INSERT INTO probe (id, key, observed_at, latency_ms, state, detail_code) VALUES (?, ?, ?, ?, ?, ?)",
      [`probe-email-ok-${dialect}`, "provider.email", now + 1000, 40, "ok", "ok"],
    );
    const detailEmailRecovered = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const emailRecovered = detailEmailRecovered.checks.find(
      (item) => item.key === "provider.email",
    );
    check(
      emailRecovered?.state === "ok" &&
        emailRecovered.incident?.restoredAt !== null &&
        (emailRecovered.incident?.durationMs ?? -1) >= 0,
      "optional email recovery should close its incident",
    );
    await inspector.write(
      "INSERT INTO probe (id, key, observed_at, latency_ms, state, detail_code) VALUES (?, ?, ?, ?, ?, ?)",
      [`probe-stale-${dialect}`, "provider.stale", now - 10 * 60 * 1000, 20, "ok", "ok"],
    );
    const detailStale = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const staleCheck = detailStale.checks.find((item) => item.key === "provider.stale");
    check(
      staleCheck?.state === "unknown" &&
        staleCheck.stale === true &&
        staleCheck.detailCode === "stale_probe",
      "stale probe should read unknown/stale",
    );
    const readyStale = await req(base, "/ready");
    check(readyStale.status === 200, "stale optional probe should not fail ready");
    pass(
      `M57-2 ${dialect}: optional email outage left /ready status ready and stale probe read unknown/stale`,
    );

    // unexpected DB failure on ready? not tested here; ready schema not_ready exists for essential failures.
    check(
      notReadyResponseSchema.safeParse({ status: "not_ready" }).success,
      "not_ready schema mismatch",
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
  process.stdout.write("M57 checks passed\n");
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
