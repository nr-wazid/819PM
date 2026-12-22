#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  preferencesListResponseSchema,
  preferenceUpdateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M52_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function setCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
}
function cookieHeader(response: Response, name: string): string {
  for (const raw of setCookies(response)) {
    const pair = raw.split(";")[0] ?? "";
    if (pair.startsWith(`${name}=`)) return pair;
  }
  return "";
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
const workDir = mkdtempSync(join(WORK_DIR, "m52-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m52.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    handle = openSqliteDatabase(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m52", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m52_${process.pid}`;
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
    workerArgs = ["--dialect=postgres", "--worker-id=w-m52", "--once"];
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
      BETTER_AUTH_SECRET: `m52-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m52-claim-token-${dialect}-${process.pid}`,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const page = await req(base, "/preferences");
    check(
      page.status === 200 && page.text.includes("Privacy preferences"),
      "preferences page missing",
    );
    const initial = await req(base, "/api/v1/preferences");
    check(initial.status === 200, "preferences GET failed");
    const cookie = cookieHeader(initial.response, "pref_subject");
    check(cookie.length > 0, "preferences should set pref_subject cookie");
    const subjectToken = decodeURIComponent(cookie.slice("pref_subject=".length));
    const subject = subjectToken.slice(0, subjectToken.lastIndexOf("."));
    check(subject.startsWith("visitor:"), "subject cookie format mismatch");
    const initialData = preferencesListResponseSchema.parse(initial.json);
    check(
      initialData.policies.length === 3 &&
        initialData.preferences.every((pref) => pref.effective === "denied" && pref.at === null),
      "default preferences should be denied",
    );

    // M52-1 reject analytics, reload, verify no collection effect.
    const rejectAnalytics = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie,
      body: { channel: "web", choice: "denied", policyVersion: 1 },
    });
    check(rejectAnalytics.status === 200, `reject analytics failed: ${rejectAnalytics.text}`);
    const rejected = preferenceUpdateResponseSchema.parse(rejectAnalytics.json);
    check(rejected.effective === "denied" && rejected.at > 0, "reject response mismatch");
    const rejectTrace = rejectAnalytics.response.headers.get("x-trace-id");
    const consentRows = await inspector.query<{
      id: string;
      choice: string;
      version: number | string;
      source: string;
    }>(
      "SELECT id, choice, version, source FROM consent WHERE subject = ? AND purpose = 'analytics' AND channel = 'web'",
      [subject],
    );
    check(
      consentRows.length === 1 &&
        consentRows[0]?.choice === "denied" &&
        Number(consentRows[0]?.version) === 1,
      "consent row mismatch",
    );
    const prefRow = await inspector.query<{ decision_id: string }>(
      "SELECT decision_id FROM preference WHERE subject = ? AND purpose = 'analytics' AND channel = 'web'",
      [subject],
    );
    check(prefRow[0]?.decision_id === consentRows[0]?.id, "preference pointer mismatch");
    const auditRow = await inspector.query<{ trace: string; action: string }>(
      "SELECT trace, action FROM audit WHERE action = 'consent.changed' AND trace = ?",
      [rejectTrace],
    );
    check(auditRow.length === 1, "consent audit trace missing");
    const outboxRow = await inspector.query<{ payload: unknown; trace: string }>(
      "SELECT payload, trace FROM outbox WHERE event_type = 'consent.changed' AND aggregate_id = ?",
      [consentRows[0]?.id ?? ""],
    );
    check(
      outboxRow.length === 1 &&
        outboxRow[0]?.trace === rejectTrace &&
        parseJson(outboxRow[0]?.payload).purpose === "analytics" &&
        parseJson(outboxRow[0]?.payload).decisionId === consentRows[0]?.id,
      "consent.changed outbox mismatch",
    );
    const reloaded = preferencesListResponseSchema.parse(
      (await req(base, "/api/v1/preferences", { cookie })).json,
    );
    const analyticsPref = reloaded.preferences.find(
      (pref) => pref.purpose === "analytics" && pref.channel === "web",
    );
    check(
      analyticsPref?.effective === "denied" && analyticsPref.at === rejected.at,
      "reload did not retain rejection",
    );
    const analyticsJob = await handle.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "delivery",
        dedupeKey: `m52:analytics:${dialect}`,
        dueAt: Date.now() - 1000,
        payload: { subject, purpose: "analytics", channel: "web" },
        trace: "trace-m52-analytics",
        now: Date.now() - 1000,
      }),
    );
    runWorker();
    const analyticsJobRow = await inspector.query<{ state: string }>(
      "SELECT state FROM job WHERE id = ?",
      [analyticsJob.job.id],
    );
    const analyticsAttempt = await inspector.query<{ result: string }>(
      "SELECT result FROM job_attempt WHERE job_id = ?",
      [analyticsJob.job.id],
    );
    check(
      analyticsJobRow[0]?.state === "completed" && analyticsAttempt[0]?.result === "suppressed",
      "analytics delivery should be suppressed",
    );
    const suppressedAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'delivery.suppressed' AND trace = 'trace-m52-analytics'",
    );
    const deliveredForAnalytics = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'delivery.delivered' AND aggregate_id = ?",
      [analyticsJob.job.id],
    );
    check(
      Number(suppressedAudit[0]?.count) === 1 && Number(deliveredForAnalytics[0]?.count) === 0,
      "analytics collection effect was not suppressed",
    );
    pass(
      `M52-1 ${dialect}: rejected analytics persisted through reload and suppressed optional collection effect`,
    );

    // M52-2 stale policy cannot silently grant.
    const grantAnalytics = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie,
      body: { channel: "web", choice: "granted", policyVersion: 1 },
    });
    check(
      grantAnalytics.status === 200 &&
        preferenceUpdateResponseSchema.parse(grantAnalytics.json).effective === "granted",
      "analytics grant failed",
    );
    await inspector.write(
      "INSERT INTO privacy_policy (purpose, version, text_ref) VALUES ('analytics', 2, 'privacy-policy:analytics:v2')",
    );
    const afterPolicyBump = preferencesListResponseSchema.parse(
      (await req(base, "/api/v1/preferences", { cookie })).json,
    );
    const bumpedPolicy = afterPolicyBump.policies.find((policy) => policy.purpose === "analytics");
    const bumpedPref = afterPolicyBump.preferences.find(
      (pref) => pref.purpose === "analytics" && pref.channel === "web",
    );
    check(
      bumpedPolicy?.version === 2 && bumpedPref?.effective === "denied",
      "old consent must not apply to newer policy version",
    );
    const consentCountBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM consent WHERE subject = ? AND purpose = 'analytics'",
      [subject],
    );
    expectError(
      await req(base, "/api/v1/preferences/analytics", {
        method: "PUT",
        cookie,
        body: { channel: "web", choice: "granted", policyVersion: 1 },
      }),
      409,
      "STALE_POLICY",
    );
    const consentCountAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM consent WHERE subject = ? AND purpose = 'analytics'",
      [subject],
    );
    check(
      Number(consentCountBefore[0]?.count) === Number(consentCountAfter[0]?.count),
      "stale policy wrote consent",
    );
    expectError(
      await req(base, "/api/v1/preferences/analytics", {
        method: "PUT",
        cookie,
        body: { channel: "web", choice: "granted", policyVersion: 2 },
      }).then(async (r) => {
        check(r.status === 200, "current policy consent failed");
        return req(base, "/api/v1/preferences/advertising", {
          method: "PUT",
          cookie,
          body: { channel: "web", choice: "granted", policyVersion: 1 },
        });
      }),
      404,
      "UNKNOWN_PURPOSE",
    );
    pass(
      `M52-2 ${dialect}: stale policy version rejected without write and old consent stopped applying to newer policy`,
    );

    // M52-3 withdrawal before scheduled send suppresses only affected purpose.
    for (const [purpose, channel] of [
      ["marketing_email", "email"],
      ["appointment_updates", "sms"],
    ] as const) {
      const response = await req(base, `/api/v1/preferences/${purpose}`, {
        method: "PUT",
        cookie,
        body: { channel, choice: "granted", policyVersion: 1 },
      });
      check(
        response.status === 200 &&
          preferenceUpdateResponseSchema.parse(response.json).effective === "granted",
        `${purpose} grant failed`,
      );
    }
    const marketingJob = await handle.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "delivery",
        dedupeKey: `m52:marketing:${dialect}`,
        dueAt: Date.now() - 1000,
        payload: { subject, purpose: "marketing_email", channel: "email" },
        trace: "trace-m52-marketing",
        now: Date.now() - 1000,
      }),
    );
    const appointmentJob = await handle.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "delivery",
        dedupeKey: `m52:appointment:${dialect}`,
        dueAt: Date.now() - 1000,
        payload: { subject, purpose: "appointment_updates", channel: "sms" },
        trace: "trace-m52-appointment",
        now: Date.now() - 1000,
      }),
    );
    const withdraw = await req(base, "/api/v1/preferences/marketing_email", {
      method: "PUT",
      cookie,
      body: { channel: "email", choice: "denied", policyVersion: 1 },
    });
    check(
      withdraw.status === 200 &&
        preferenceUpdateResponseSchema.parse(withdraw.json).effective === "denied",
      "withdraw marketing failed",
    );
    runWorker();
    const marketingAttempt = await inspector.query<{ result: string }>(
      "SELECT a.result FROM job_attempt a WHERE a.job_id = ?",
      [marketingJob.job.id],
    );
    const appointmentAttempt = await inspector.query<{ result: string }>(
      "SELECT a.result FROM job_attempt a WHERE a.job_id = ?",
      [appointmentJob.job.id],
    );
    check(
      marketingAttempt[0]?.result === "suppressed",
      "marketing scheduled send should be suppressed",
    );
    check(appointmentAttempt[0]?.result === "ok", "appointment scheduled send should be delivered");
    const deliveredRows = await inspector.query<{ aggregate_id: string; payload: unknown }>(
      "SELECT aggregate_id, payload FROM outbox WHERE event_type = 'delivery.delivered'",
    );
    check(
      deliveredRows.length === 1 &&
        deliveredRows[0]?.aggregate_id === appointmentJob.job.id &&
        parseJson(deliveredRows[0]?.payload).purpose === "appointment_updates" &&
        parseJson(deliveredRows[0]?.payload).channel === "sms",
      "only appointment_updates delivery should be delivered",
    );
    const marketingSuppressed = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'delivery.suppressed' AND trace = 'trace-m52-marketing'",
    );
    check(Number(marketingSuppressed[0]?.count) === 1, "marketing suppression audit missing");
    const appointmentSuppressed = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'delivery.suppressed' AND trace = 'trace-m52-appointment'",
    );
    check(
      Number(appointmentSuppressed[0]?.count) === 0,
      "appointment purpose should not be suppressed",
    );
    const finalPrefs = preferencesListResponseSchema.parse(
      (await req(base, "/api/v1/preferences", { cookie })).json,
    );
    const marketingPref = finalPrefs.preferences.find(
      (p) => p.purpose === "marketing_email" && p.channel === "email",
    );
    const appointmentPref = finalPrefs.preferences.find(
      (p) => p.purpose === "appointment_updates" && p.channel === "sms",
    );
    check(
      marketingPref?.effective === "denied" && appointmentPref?.effective === "granted",
      "final preference pointers mismatch",
    );
    pass(
      `M52-3 ${dialect}: withdrawal before scheduled send suppressed marketing only and delivered appointment_updates`,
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
  process.stdout.write("M52 checks passed\n");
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
