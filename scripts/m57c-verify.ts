#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  diagnosticsExportResponseSchema,
  outboundDeliveryEnqueueResponseSchema,
  outboundSubscriptionResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M57C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const PROVIDER_SECRET = "ext-provider-secret-marker";
const CONFIG_MARKER = "config-secret-marker";
const PAYLOAD_MARKER = "payload-secret-marker";
const URL_MARKER = "webhook-url-address-marker";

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
async function startWebServer(env: Record<string, string>, port: number): Promise<Server> {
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m57c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m57c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m57c", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m57c_${process.pid}`;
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
    workerArgs = ["--dialect=postgres", "--worker-id=w-m57c", "--once"];
    workerEnv = { DATABASE_URL: target };
  }
  const workerSecret = `m57c-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const runWorker = async () => {
    const child = spawn(process.execPath, [WORKER_CLI, ...workerArgs], {
      env: { ...process.env, ...workerEnv, BETTER_AUTH_SECRET: workerSecret },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    const code = await new Promise<number | null>((resolve) => {
      child.once("exit", (exitCode) => resolve(exitCode));
    });
    clearTimeout(timer);
    check(code === 0, `worker failed: ${stderr || stdout}`);
  };

  const providerPort = await freePort();
  const providerUrl = `http://127.0.0.1:${providerPort}`;
  const provider = createHttpServer((request, response) => {
    if (request.url !== "/scopes") {
      response.writeHead(404);
      response.end();
      return;
    }
    if (request.headers.authorization !== `Bearer ${PROVIDER_SECRET}`) {
      response.writeHead(401);
      response.end("denied");
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ scopes: ["events.write"] }));
  });
  await new Promise<void>((resolve) => provider.listen(providerPort, "127.0.0.1", () => resolve()));

  const hookPort = await freePort();
  let hookSecret = "";
  const hookRequests: Array<{ eventId: string; valid: boolean }> = [];
  const hook = createHttpServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const expected = `sha256=${createHmac("sha256", hookSecret).update(raw).digest("hex")}`;
      const valid = request.headers["x-sbp-signature"] === expected;
      hookRequests.push({ eventId: String(request.headers["x-sbp-event-id"] ?? ""), valid });
      response.writeHead(valid ? 200 : 401, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: valid }));
    });
  });
  await new Promise<void>((resolve) => hook.listen(hookPort, "127.0.0.1", () => resolve()));

  const port = await freePort();
  const claimToken = `m57c-claim-token-${dialect}-${process.pid}`;
  const server = await startWebServer(
    {
      ...env,
      BETTER_AUTH_SECRET: workerSecret,
      INSTALL_CLAIM_TOKEN: claimToken,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m57c-${dialect}@example.test`;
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
    check(signIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(signIn.response);
    const staffEmail = `staff-m57c-${dialect}@example.test`;
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: staffEmail, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    const connectionCreate = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "webhook",
        provider: "test",
        label: "Correlated provider",
        config: { baseUrl: providerUrl, note: CONFIG_MARKER },
        scopes: ["events"],
        secret: PROVIDER_SECRET,
      },
    });
    check(connectionCreate.status === 201, `connection create failed: ${connectionCreate.text}`);
    const connectionId = (connectionCreate.json as { id: string }).id;
    check(!connectionCreate.text.includes(PROVIDER_SECRET), "connection response leaked secret");

    const providerTrace = `trace-m57c-provider-test-${dialect}`;
    const providerTest = await req(base, `/api/v1/connections/${connectionId}/test`, {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": providerTrace },
      body: {},
    });
    check(providerTest.status === 200, `provider test failed: ${providerTest.text}`);
    check(
      providerTest.response.headers.get("x-trace-id") === providerTrace,
      "provider test response did not propagate trace id",
    );

    const subscription = await req(base, `/api/v1/connections/${connectionId}/subscription`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        url: `http://127.0.0.1:${hookPort}/hook?token=${URL_MARKER}`,
        eventTypes: ["policy.changed"],
      },
    });
    check(subscription.status === 200, `subscription create failed: ${subscription.text}`);
    hookSecret = outboundSubscriptionResponseSchema.parse(subscription.json).secret ?? "";
    check(hookSecret.startsWith("whsec_"), "subscription signing secret missing");

    const e2eTrace = `trace-m57c-e2e-${dialect}`;
    const delivery = await req(base, `/api/v1/connections/${connectionId}/outbound-deliveries`, {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": e2eTrace },
      body: {
        eventId: "evt-m57c",
        eventType: "policy.changed",
        payload: { marker: PAYLOAD_MARKER, amount: 42 },
      },
    });
    check(delivery.status === 202, `outbound delivery enqueue failed: ${delivery.text}`);
    check(
      delivery.response.headers.get("x-trace-id") === e2eTrace,
      "outbound request did not propagate trace id",
    );
    outboundDeliveryEnqueueResponseSchema.parse(delivery.json);

    await runWorker();
    check(
      hookRequests.length === 1 &&
        hookRequests[0]?.valid === true &&
        hookRequests[0]?.eventId === "evt-m57c",
      "signed webhook delivery did not complete for correlation test",
    );

    const e2eSpans = await inspector.query<{
      trace: string;
      kind: string;
      name: string;
      started_at: number | string;
      duration_ms: number | string;
      outcome: string;
      attributes: unknown;
    }>(
      "SELECT trace, kind, name, started_at, duration_ms, outcome, attributes FROM timing_span WHERE trace = ? ORDER BY started_at ASC",
      [e2eTrace],
    );
    const e2eKinds = new Set(e2eSpans.map((span) => span.kind));
    check(
      e2eKinds.has("request") && e2eKinds.has("job") && e2eKinds.has("provider"),
      `end-to-end trace missing span kinds: ${JSON.stringify(e2eSpans)}`,
    );
    const requestSpan = e2eSpans.find((span) => span.kind === "request");
    const jobSpan = e2eSpans.find((span) => span.kind === "job");
    const providerSpan = e2eSpans.find((span) => span.kind === "provider");
    check(
      requestSpan?.name === "POST /api/v1/connections/" + connectionId + "/outbound-deliveries" &&
        parseJson(requestSpan.attributes).statusCode === 202 &&
        parseJson(requestSpan.attributes).method === "POST",
      "request span mismatch",
    );
    check(
      jobSpan?.name === "integration.webhook" &&
        parseJson(jobSpan.attributes).jobId !== undefined &&
        parseJson(jobSpan.attributes).attempt === 1,
      "job span mismatch",
    );
    check(
      providerSpan?.name === "test" &&
        parseJson(providerSpan.attributes).provider === "test" &&
        parseJson(providerSpan.attributes).eventType === "policy.changed" &&
        providerSpan.outcome === "success",
      "provider span mismatch",
    );
    check(
      e2eSpans.every((span) => Number(span.duration_ms) >= 0 && Number(span.started_at) > 0),
      "span duration/startedAt invalid",
    );
    const providerTestSpans = await inspector.query<{ kind: string; name: string }>(
      "SELECT kind, name FROM timing_span WHERE trace = ? ORDER BY started_at ASC",
      [providerTrace],
    );
    check(
      providerTestSpans.some((span) => span.kind === "request") &&
        providerTestSpans.some((span) => span.kind === "provider" && span.name === "test"),
      "provider test trace should correlate request and provider spans",
    );
    const rawSpanAttributes = await inspector.query<{ attributes: unknown }>(
      "SELECT attributes FROM timing_span WHERE kind IN ('request', 'job', 'provider')",
    );
    const rawText = JSON.stringify(rawSpanAttributes.map((row) => row.attributes));
    for (const secret of [
      PROVIDER_SECRET,
      CONFIG_MARKER,
      PAYLOAD_MARKER,
      URL_MARKER,
      hookSecret,
      "127.0.0.1",
    ]) {
      check(!rawText.includes(secret), `stored timing span attributes leaked ${secret}`);
    }
    pass(
      `M57-C ${dialect}: request, job and provider timings correlate by trace id without storing addresses or secrets`,
    );

    // Tamper with a span row to verify export-time allowlisting/scrubbing too.
    const tamperTrace = `trace-m57c-tampered-${dialect}`;
    const tamperedAttributes = JSON.stringify({
      provider: "http://127.0.0.1:9999/private",
      eventType: "private@example.test",
      attempt: "Bearer secret-token-value",
      method: "127.0.0.1",
    });
    const tamperId = `span-tamper-${dialect}`;
    const tamperNow = Date.now();
    const insertSql =
      dialect === "sqlite"
        ? "INSERT INTO timing_span (id, trace, kind, name, started_at, duration_ms, outcome, attributes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
        : "INSERT INTO timing_span (id, trace, kind, name, started_at, duration_ms, outcome, attributes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)";
    await inspector.write(insertSql, [
      tamperId,
      tamperTrace,
      "provider",
      "provider",
      tamperNow,
      5,
      "success",
      tamperedAttributes,
      tamperNow,
    ]);

    expectError(await req(base, "/api/v1/health/diagnostics"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/health/diagnostics", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/health/diagnostics?limit=999", { cookie: ownerCookie }),
      400,
      "INVALID_REQUEST",
    );
    const exportResult = await req(base, "/api/v1/health/diagnostics", {
      cookie: ownerCookie,
    });
    check(
      exportResult.status === 200,
      `diagnostic export failed: ${exportResult.status} ${exportResult.text}`,
    );
    check(
      (exportResult.response.headers.get("content-disposition") ?? "").includes(
        "diagnostic-export.json",
      ),
      "diagnostic export should be an attachment",
    );
    const exported = diagnosticsExportResponseSchema.parse(exportResult.json);
    const e2eExport = exported.traces.find((trace) => trace.trace === e2eTrace);
    check(e2eExport !== undefined, "end-to-end trace missing from diagnostic export");
    const exportKinds = new Set(e2eExport.spans.map((span) => span.kind));
    check(
      exportKinds.has("request") && exportKinds.has("job") && exportKinds.has("provider"),
      "diagnostic export missing correlated request/job/provider spans",
    );
    const exportRequest = e2eExport.spans.find((span) => span.kind === "request");
    const exportJob = e2eExport.spans.find((span) => span.kind === "job");
    const exportProvider = e2eExport.spans.find((span) => span.kind === "provider");
    check(
      exportRequest?.attributes.method === "POST" &&
        exportRequest.attributes.statusCode === 202 &&
        Object.keys(exportRequest.attributes).sort().join(",") === "method,statusCode",
      "exported request span attributes mismatch",
    );
    check(
      exportJob?.name === "integration.webhook" &&
        typeof exportJob.attributes.jobId === "string" &&
        Object.keys(exportJob.attributes).sort().join(",") === "attempt,jobId,mode",
      "exported job span attributes mismatch",
    );
    check(
      exportProvider?.name === "test" &&
        exportProvider.attributes.provider === "test" &&
        Object.keys(exportProvider.attributes).sort().join(",") === "attempt,eventType,provider",
      "exported provider span attributes mismatch",
    );
    const tamperedExport = exported.traces.find((trace) => trace.trace === tamperTrace);
    check(tamperedExport !== undefined, "tampered span trace missing from export");
    const tamperedSpan = tamperedExport.spans[0];
    check(
      tamperedSpan !== undefined &&
        tamperedSpan.attributes.provider === "[omitted]" &&
        tamperedSpan.attributes.eventType === "[omitted]" &&
        tamperedSpan.attributes.attempt === "[omitted]" &&
        !("method" in tamperedSpan.attributes),
      "export did not scrub tampered attributes",
    );
    check(
      exported.summary.providerCount >= 2 &&
        exported.summary.jobCount >= 1 &&
        exported.summary.requestCount >= 2 &&
        exported.summary.traceCount >= 3,
      "export summary counts mismatch",
    );
    const allowedAttributeKeys: Record<string, string[]> = {
      request: ["method", "statusCode"],
      job: ["attempt", "jobId", "mode"],
      provider: ["attempt", "eventType", "provider"],
    };
    for (const trace of exported.traces) {
      for (const span of trace.spans) {
        for (const key of Object.keys(span.attributes)) {
          check(
            allowedAttributeKeys[span.kind]?.includes(key) === true,
            `export contained disallowed attribute ${span.kind}.${key}`,
          );
        }
      }
    }
    for (const forbidden of [
      ownerEmail,
      staffEmail,
      PASSWORD,
      claimToken,
      PROVIDER_SECRET,
      CONFIG_MARKER,
      PAYLOAD_MARKER,
      URL_MARKER,
      hookSecret,
      "127.0.0.1",
      "http://",
      "https://",
      "private@example.test",
      "secret-token-value",
      "@",
    ]) {
      check(
        !exportResult.text.includes(forbidden),
        `diagnostic export leaked forbidden value: ${forbidden}`,
      );
    }
    pass(
      `M57-C ${dialect}: diagnostic export requires health.inspect and omits addresses, config/credentials and payload secrets`,
    );
  } finally {
    await new Promise<void>((resolve) => hook.close(() => resolve()));
    await new Promise<void>((resolve) => provider.close(() => resolve()));
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M57.C checks passed\n");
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
