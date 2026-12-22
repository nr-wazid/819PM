#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  connectionDisconnectResponseSchema,
  connectionListResponseSchema,
  connectionSummarySchema,
  connectionTestResponseSchema,
  inboundResponseSchema,
  integrationDeliveryResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M49_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const PROVIDER_SECRET = "m49-provider-secret-token";
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
interface Inspector {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path, { readonly: true });
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return db.query(s).all(...p) as T[];
    },
    async close() {
      db.close();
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
  options: {
    method?: string;
    body?: unknown;
    rawBody?: string;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
  if (options.body !== undefined || options.rawBody !== undefined)
    headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body:
      options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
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
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m49-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m49.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m49", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m49_${process.pid}`;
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
    workerArgs = ["--dialect=postgres", "--worker-id=w-m49", "--once"];
    workerEnv = { DATABASE_URL: target };
  }
  const providerPort = await freePort();
  const provider = createHttpServer((request, response) => {
    if (request.url !== "/scopes") {
      response.writeHead(404);
      response.end("not found");
      return;
    }
    if (request.headers.authorization !== `Bearer ${PROVIDER_SECRET}`) {
      response.writeHead(401);
      response.end("denied");
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ scopes: ["contacts.read", "calendar.write"] }));
  });
  await new Promise<void>((resolve) => provider.listen(providerPort, "127.0.0.1", () => resolve()));
  const port = await freePort();
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m49-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m49-claim-token-${dialect}-${process.pid}`,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-${dialect}@example.test`;
    const claimToken = `m49-claim-token-${dialect}-${process.pid}`;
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
    const cookie = cookieHeader(signIn.response);
    const providerUrl = `http://127.0.0.1:${providerPort}`;

    // M49-1 configured test provider reports actual scopes.
    const created = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie,
      body: {
        kind: "crm",
        provider: "test",
        label: "Test CRM",
        config: { baseUrl: providerUrl },
        scopes: ["contacts.read"],
        secret: PROVIDER_SECRET,
      },
    });
    check(created.status === 201, `connection create failed: ${created.text}`);
    const summary = connectionSummarySchema.parse(created.json);
    check(
      summary.state === "configured" && summary.provider === "test",
      "created connection summary mismatch",
    );
    check(!created.text.includes(PROVIDER_SECRET), "connection response leaked secret");
    const connId = summary.id;
    const secrets = await inspector.query<{ ciphertext: string }>(
      "SELECT ciphertext FROM connection_secret WHERE id = (SELECT secret_ref FROM connection WHERE id = ?)",
      [connId],
    );
    check(
      secrets.length === 1 && !secrets[0]?.ciphertext.includes(PROVIDER_SECRET),
      "secret must be encrypted separately",
    );
    const tested = await req(base, `/api/v1/connections/${connId}/test`, {
      method: "POST",
      cookie,
      body: {},
    });
    check(tested.status === 200, `test failed: ${tested.text}`);
    const testResult = connectionTestResponseSchema.parse(tested.json);
    check(
      testResult.state === "connected" &&
        testResult.capabilities.length === 2 &&
        testResult.capabilities.includes("contacts.read") &&
        testResult.capabilities.includes("calendar.write") &&
        testResult.checkedAt > 0,
      "provider actual scopes not reported",
    );
    const testTrace = tested.response.headers.get("x-trace-id");
    const auditTest = await inspector.query<{ trace: string }>(
      "SELECT trace FROM audit WHERE action = 'integration.tested' AND target_key = ?",
      [`connection:${connId}`],
    );
    check(
      auditTest.length === 1 && auditTest[0]?.trace === testTrace,
      "integration.tested audit missing",
    );
    const eventChecked = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'integration.checked' AND aggregate_id = ?",
      [connId],
    );
    check(eventChecked.length === 1, "integration.checked outbox missing");
    const probe = await inspector.query<{ state: string }>(
      "SELECT state FROM probe WHERE key = ?",
      [`integration:${connId}`],
    );
    check(probe[0]?.state === "ok", "connection probe not recorded");
    const list = connectionListResponseSchema.parse(
      (await req(base, "/api/v1/connections", { cookie })).json,
    );
    check(
      list.connections.length === 1 && !JSON.stringify(list).includes(PROVIDER_SECRET),
      "connections list mismatch",
    );
    pass(
      `M49-1 ${dialect}: configured test provider tested with encrypted credential and reported actual scopes`,
    );

    // M49-2 invalid inbound proof creates no business effect.
    const raw = JSON.stringify({ providerId: "provider-evt-1" });
    const badInbound = await req(base, `/api/v1/integrations/inbound/${connId}`, {
      method: "POST",
      rawBody: raw,
      headers: { "x-provider-signature": "invalid-signature" },
    });
    expectError(badInbound, 401, "INVALID_SIGNATURE");
    const inboundBadCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM inbound",
    );
    const receivedBadCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'integration.received'",
    );
    check(
      Number(inboundBadCount[0]?.count) === 0 && Number(receivedBadCount[0]?.count) === 0,
      "invalid proof created inbound record or business effect",
    );
    pass(
      `M49-2 ${dialect}: invalid inbound proof created no inbound record and no business effect`,
    );

    // M49-3 replay provider ID and disconnected queued calls.
    const signature = createHmac("sha256", PROVIDER_SECRET).update(raw).digest("hex");
    const first = await req(base, `/api/v1/integrations/inbound/${connId}`, {
      method: "POST",
      rawBody: raw,
      headers: { "x-provider-signature": signature },
    });
    check(
      first.status === 200 && inboundResponseSchema.parse(first.json).status === "accepted",
      "valid inbound not accepted",
    );
    const replay = await req(base, `/api/v1/integrations/inbound/${connId}`, {
      method: "POST",
      rawBody: raw,
      headers: { "x-provider-signature": signature },
    });
    check(
      replay.status === 200 && inboundResponseSchema.parse(replay.json).status === "duplicate",
      "replayed provider ID not deduplicated",
    );
    const inboundCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM inbound",
    );
    const receivedCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'integration.received'",
    );
    check(
      Number(inboundCount[0]?.count) === 1 && Number(receivedCount[0]?.count) === 1,
      "replay created duplicate inbound/effect",
    );

    const delivery1 = await req(base, `/api/v1/connections/${connId}/deliveries`, {
      method: "POST",
      cookie,
      body: { eventId: "event-1" },
    });
    check(delivery1.status === 202, "delivery enqueue failed");
    const jobId = integrationDeliveryResponseSchema.parse(delivery1.json).jobId;
    const deliveryDuplicateQueue = await req(base, `/api/v1/connections/${connId}/deliveries`, {
      method: "POST",
      cookie,
      body: { eventId: "event-1" },
    });
    check(
      integrationDeliveryResponseSchema.parse(deliveryDuplicateQueue.json).jobId === jobId,
      "duplicate delivery queue should reuse job",
    );
    const disconnected = await req(base, `/api/v1/connections/${connId}/disconnect`, {
      method: "POST",
      cookie,
      body: {},
    });
    check(
      disconnected.status === 200 &&
        connectionDisconnectResponseSchema.parse(disconnected.json).state === "disconnected",
      "disconnect failed",
    );
    const secretAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM connection_secret",
    );
    check(Number(secretAfter[0]?.count) === 0, "disconnect did not delete secret");
    const worker = spawnSync(process.execPath, [WORKER_CLI, ...workerArgs], {
      env: { ...process.env, ...workerEnv },
      encoding: "utf8",
      timeout: 30_000,
    });
    check(worker.status === 0, `worker failed: ${worker.stderr || worker.stdout}`);
    const deliveryRows = await inspector.query<{ status: string }>(
      "SELECT status FROM delivery WHERE connection_id = ?",
      [connId],
    );
    const deliveredEvent = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'integration.delivered'",
    );
    check(
      deliveryRows.length === 1 &&
        deliveryRows[0]?.status === "blocked" &&
        Number(deliveredEvent[0]?.count) === 0,
      "disconnected queued call produced delivery",
    );
    const blockedAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'integration.delivery_blocked'",
    );
    check(Number(blockedAudit[0]?.count) === 1, "blocked delivery audit missing");
    check(
      (await inspector.query<{ state: string }>("SELECT state FROM job WHERE id = ?", [jobId]))[0]
        ?.state === "completed",
      "blocked delivery job should complete without action",
    );
    expectError(
      await req(base, `/api/v1/connections/${connId}/test`, { method: "POST", cookie, body: {} }),
      409,
      "CONNECTION_DISCONNECTED",
    );
    pass(
      `M49-3 ${dialect}: replayed provider ID deduplicated and disconnected queued call was blocked without duplicate delivery`,
    );
  } finally {
    await server.stop();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M49 checks passed\n");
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
