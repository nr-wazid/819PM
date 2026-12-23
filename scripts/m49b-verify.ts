#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiCredentialListResponseSchema,
  apiCredentialResponseSchema,
  apiCredentialSummaryResponseSchema,
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  connectionListResponseSchema,
  connectionSummarySchema,
  outboundDeliveryDispositionSchema,
  outboundDeliveryEnqueueResponseSchema,
  outboundSubscriptionResponseSchema,
  outboundSubscriptionSecretResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M49B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function setCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
}
function cookieHeader(response: Response): string {
  return setCookies(response)
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => value.length > 0)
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

interface ReceivedHook {
  path: string;
  method: string;
  eventId: string;
  eventType: string;
  signature: string;
  rawBody: string;
  signatureValid: boolean;
  body: Record<string, unknown>;
}
interface HookReceiver {
  url: string;
  expectedSecret: string;
  failRemaining: number;
  requests: ReceivedHook[];
  clear(): void;
  close(): Promise<void>;
}
function hookRequestCount(receiver: HookReceiver): number {
  return receiver.requests.length;
}
async function startHookReceiver(): Promise<HookReceiver> {
  const port = await freePort();
  const state: HookReceiver = {
    url: `http://127.0.0.1:${port}`,
    expectedSecret: "",
    failRemaining: 0,
    requests: [],
    clear() {
      state.requests.length = 0;
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  const server: HttpServer = createHttpServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const signature = String(request.headers["x-sbp-signature"] ?? "");
      let parsedBody: Record<string, unknown> = {};
      try {
        parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        parsedBody = {};
      }
      const expected = `sha256=${createHmac("sha256", state.expectedSecret).update(rawBody).digest("hex")}`;
      const signatureValid = signature === expected;
      state.requests.push({
        path: request.url ?? "",
        method: request.method ?? "",
        eventId: String(request.headers["x-sbp-event-id"] ?? ""),
        eventType: String(request.headers["x-sbp-event-type"] ?? ""),
        signature,
        rawBody,
        signatureValid,
        body: parsedBody,
      });
      if (request.method !== "POST" || request.url !== "/hook") {
        response.writeHead(404);
        response.end("not found");
        return;
      }
      if (signatureValid && state.failRemaining > 0) {
        state.failRemaining -= 1;
        response.writeHead(500, { "content-type": "text/plain" });
        response.end("provider failure body private");
        return;
      }
      response.writeHead(signatureValid ? 200 : 401, { "content-type": "application/json" });
      response.end(JSON.stringify({ received: true }));
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", () => resolve()));
  return state;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m49b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m49b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m49b", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m49b_${process.pid}`;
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
    workerArgs = ["--dialect=postgres", "--worker-id=w-m49b", "--once"];
    workerEnv = { DATABASE_URL: target };
  }
  const workerSecret = `m49b-auth-secret-${dialect}-0123456789abcdef0123456789`;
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
  const port = await freePort();
  const claimToken = `m49b-claim-token-${dialect}-${process.pid}`;
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: workerSecret,
      INSTALL_CLAIM_TOKEN: claimToken,
    },
    port,
  );
  const base = server.baseUrl;
  const receiver = await startHookReceiver();
  try {
    const ownerEmail = `owner-m49b-${dialect}@example.test`;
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
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m49b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    // Scoped API credentials: creation, list, auth, rotation, scope denial and revocation.
    expectError(
      await req(base, "/api/v1/api-credentials", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Expired", scopes: ["connections.read"], expiresAt: Date.now() - 1000 },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/api-credentials", {
        method: "POST",
        cookie: staffCookie,
        body: { name: "Forbidden", scopes: ["connections.read"] },
      }),
      403,
      "FORBIDDEN",
    );
    const createCredential = await req(base, "/api/v1/api-credentials", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "Reporting key", scopes: ["connections.read", "deliveries.read"] },
    });
    check(createCredential.status === 201, `credential create failed: ${createCredential.text}`);
    const createdCredential = apiCredentialResponseSchema.parse(createCredential.json);
    const token1 = createdCredential.token;
    check(
      token1.startsWith("sbp_") &&
        createdCredential.credential.state === "active" &&
        token1.startsWith(createdCredential.credential.keyPrefix),
      "credential creation response mismatch",
    );
    const credentialRows = await inspector.query<{
      id: string;
      token_hash: string;
      key_prefix: string;
      state: string;
      scopes: unknown;
    }>("SELECT id, token_hash, key_prefix, state, scopes FROM api_credential WHERE id = ?", [
      createdCredential.credential.id,
    ]);
    check(
      credentialRows.length === 1 &&
        credentialRows[0]?.token_hash !== token1 &&
        credentialRows[0]?.token_hash.length === 64 &&
        credentialRows[0]?.state === "active" &&
        !JSON.stringify(credentialRows[0]?.scopes).includes(token1),
      "credential token storage must be hashed, not plaintext",
    );
    check(
      !createCredential.text.includes(credentialRows[0]!.token_hash),
      "credential create response leaked token hash",
    );
    const credAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'api_credential.created'",
    );
    check(
      credAudit.length === 1 &&
        !JSON.stringify(credAudit[0]?.change).includes(token1) &&
        !JSON.stringify(credAudit[0]?.change).includes(credentialRows[0]?.token_hash ?? ""),
      "credential audit leaked token",
    );
    const credentialList = apiCredentialListResponseSchema.parse(
      (await req(base, "/api/v1/api-credentials", { cookie: ownerCookie })).json,
    );
    check(
      credentialList.credentials.length === 1 &&
        credentialList.credentials[0]?.id === createdCredential.credential.id,
      "credential list mismatch",
    );
    const listText = (await req(base, "/api/v1/api-credentials", { cookie: ownerCookie })).text;
    check(!listText.includes(token1) && !listText.includes("token_hash"), "list leaked credential");

    expectError(await req(base, "/api/v1/api/connections"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/api/connections", {
        headers: { authorization: "Bearer sbp_not-a-real-token-value-000000000" },
      }),
      401,
      "UNAUTHENTICATED",
    );
    const apiConnections = await req(base, "/api/v1/api/connections", {
      headers: { authorization: `Bearer ${token1}` },
    });
    check(
      apiConnections.status === 200,
      `API credential connections failed: ${apiConnections.text}`,
    );
    connectionListResponseSchema.parse(apiConnections.json);
    const apiConnectionsXKey = await req(base, "/api/v1/api/connections", {
      headers: { "x-api-key": token1 },
    });
    check(apiConnectionsXKey.status === 200, "x-api-key authentication failed");

    const limitedCredential = apiCredentialResponseSchema.parse(
      (
        await req(base, "/api/v1/api-credentials", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Deliveries only", scopes: ["deliveries.read"] },
        })
      ).json,
    );
    expectError(
      await req(base, "/api/v1/api/connections", {
        headers: { authorization: `Bearer ${limitedCredential.token}` },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/api-credentials", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );

    const rotated = await req(
      base,
      `/api/v1/api-credentials/${createdCredential.credential.id}/rotate`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(rotated.status === 200, `credential rotate failed: ${rotated.text}`);
    const rotatedCredential = apiCredentialResponseSchema.parse(rotated.json);
    const token2 = rotatedCredential.token;
    check(
      token2 !== token1 &&
        rotatedCredential.credential.rotatedAt !== null &&
        rotatedCredential.credential.revision === 2,
      "credential rotation response mismatch",
    );
    expectError(
      await req(base, "/api/v1/api/connections", {
        headers: { authorization: `Bearer ${token1}` },
      }),
      401,
      "UNAUTHENTICATED",
    );
    const afterRotateApi = await req(base, "/api/v1/api/connections", {
      headers: { authorization: `Bearer ${token2}` },
    });
    check(afterRotateApi.status === 200, "rotated token should authenticate");
    const rotateAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'api_credential.rotated'",
    );
    check(
      rotateAudit.length === 1 &&
        !JSON.stringify(rotateAudit[0]?.change).includes(token2) &&
        !JSON.stringify(rotateAudit[0]?.change).includes(token1),
      "credential rotation audit leaked token",
    );
    const revokeLimited = await req(
      base,
      `/api/v1/api-credentials/${limitedCredential.credential.id}/revoke`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(revokeLimited.status === 200, "credential revoke failed");
    check(
      apiCredentialSummaryResponseSchema.parse(revokeLimited.json).credential.state === "revoked",
      "revoked credential response state mismatch",
    );
    expectError(
      await req(base, "/api/v1/api/connections", {
        headers: { authorization: `Bearer ${limitedCredential.token}` },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, `/api/v1/api-credentials/${limitedCredential.credential.id}/rotate`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "API_CREDENTIAL_REVOKED",
    );
    expectError(
      await req(base, "/api/v1/api-credentials/missing-id/revoke", {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      404,
      "API_CREDENTIAL_NOT_FOUND",
    );
    pass(
      `M49-B ${dialect}: scoped API credentials authenticate, rotate invalidating old tokens, enforce scopes and revoke`,
    );

    // Connection and signed outbound subscription.
    const connectionCreate = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "webhook",
        provider: "internal",
        label: "Outbound webhook",
        config: {},
        scopes: ["events"],
      },
    });
    check(connectionCreate.status === 201, `connection create failed: ${connectionCreate.text}`);
    const connection = connectionSummarySchema.parse(connectionCreate.json);
    const testConnection = await req(base, `/api/v1/connections/${connection.id}/test`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(testConnection.status === 200, "connection test failed");

    expectError(
      await req(base, `/api/v1/connections/${connection.id}/subscription`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { url: "ftp://example.test/hook", eventTypes: ["policy.changed"] },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/connections/${connection.id}/subscription`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { url: "http://user:pass@example.test/hook", eventTypes: ["policy.changed"] },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/connections/${connection.id}/subscription`, {
        method: "PUT",
        cookie: staffCookie,
        body: { url: `${receiver.url}/hook`, eventTypes: ["policy.changed"] },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/connections/missing-connection/subscription", {
        method: "PUT",
        cookie: ownerCookie,
        body: { url: `${receiver.url}/hook`, eventTypes: ["policy.changed"] },
      }),
      404,
      "CONNECTION_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/connections/${connection.id}/subscription`, {
        cookie: ownerCookie,
      }),
      404,
      "SUBSCRIPTION_NOT_FOUND",
    );

    const subscriptionCreate = await req(
      base,
      `/api/v1/connections/${connection.id}/subscription`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          url: `${receiver.url}/hook`,
          eventTypes: ["integration.checked", "policy.changed"],
        },
      },
    );
    check(
      subscriptionCreate.status === 200,
      `subscription create failed: ${subscriptionCreate.status} ${subscriptionCreate.text}`,
    );
    const subscriptionBody = outboundSubscriptionResponseSchema.parse(subscriptionCreate.json);
    const secret1 = subscriptionBody.secret ?? "";
    check(
      secret1.startsWith("whsec_") &&
        subscriptionBody.subscription.enabled &&
        subscriptionBody.subscription.eventTypes.includes("policy.changed"),
      "subscription create response mismatch",
    );
    const subscriptionSecretRows = await inspector.query<{
      id: string;
      ciphertext: string;
    }>("SELECT s.id, s.ciphertext FROM outbound_subscription_secret s");
    check(
      subscriptionSecretRows.length === 1 &&
        !subscriptionSecretRows[0]?.ciphertext.includes(secret1),
      "subscription secret must be encrypted at rest",
    );
    const subscriptionList = await req(base, `/api/v1/connections/${connection.id}/subscription`, {
      cookie: ownerCookie,
    });
    const subscriptionListText = subscriptionList.text;
    check(
      subscriptionList.status === 200 &&
        !subscriptionListText.includes(secret1) &&
        !subscriptionListText.includes("ciphertext"),
      "subscription read must not return signing secret",
    );
    const subscriptionAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'integration.subscription_saved'",
    );
    check(
      subscriptionAudit.length === 1 &&
        !JSON.stringify(subscriptionAudit[0]?.change).includes(secret1),
      "subscription audit leaked signing secret",
    );

    // Signed outbound delivery with event ID stable across retry and secret rotation.
    receiver.expectedSecret = secret1;
    receiver.failRemaining = 1;
    receiver.clear();
    const deliveryRequest = await req(
      base,
      `/api/v1/connections/${connection.id}/outbound-deliveries`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: {
          eventId: "evt-100",
          eventType: "integration.checked",
          payload: { state: "connected", note: "payload-value" },
        },
      },
    );
    check(deliveryRequest.status === 202, `outbound enqueue failed: ${deliveryRequest.text}`);
    const jobId = outboundDeliveryEnqueueResponseSchema.parse(deliveryRequest.json).jobId;
    const duplicateEnqueue = await req(
      base,
      `/api/v1/connections/${connection.id}/outbound-deliveries`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: {
          eventId: "evt-100",
          eventType: "integration.checked",
          payload: { state: "connected", note: "payload-value" },
        },
      },
    );
    check(
      duplicateEnqueue.status === 202 &&
        outboundDeliveryEnqueueResponseSchema.parse(duplicateEnqueue.json).jobId === jobId,
      "duplicate eventId should reuse the same delivery job",
    );
    expectError(
      await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries`, {
        method: "POST",
        cookie: ownerCookie,
        body: { eventId: "evt-unsubscribed", eventType: "security.alerted", payload: {} },
      }),
      400,
      "EVENT_NOT_SUBSCRIBED",
    );
    const initialDisposition = outboundDeliveryDispositionSchema.parse(
      (
        await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries/evt-100`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      initialDisposition.disposition === "pending" && initialDisposition.jobState === "pending",
      "initial outbound disposition mismatch",
    );

    await runWorker();
    check(hookRequestCount(receiver) === 1, "first signed delivery attempt missing");
    const firstHook = receiver.requests[0]!;
    check(
      firstHook.eventId === "evt-100" &&
        firstHook.eventType === "integration.checked" &&
        firstHook.signatureValid &&
        firstHook.body.id === "evt-100" &&
        firstHook.body.type === "integration.checked" &&
        parseJson(firstHook.body.data).note === "payload-value",
      "first signed delivery request mismatch",
    );
    const afterFirstAttempt = outboundDeliveryDispositionSchema.parse(
      (
        await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries/evt-100`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      afterFirstAttempt.disposition === "retrying" &&
        afterFirstAttempt.jobState === "pending" &&
        afterFirstAttempt.attempts.length === 1 &&
        afterFirstAttempt.attempts[0]?.status === "failed",
      "failed attempt should report retrying disposition",
    );
    const retryAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'integration.webhook_retry'",
    );
    check(
      retryAudit.length === 1 &&
        parseJson(retryAudit[0]?.change).eventId === "evt-100" &&
        parseJson(retryAudit[0]?.change).httpStatus === 500 &&
        !JSON.stringify(retryAudit[0]?.change).includes("provider failure body"),
      "webhook retry audit mismatch or leaked provider body",
    );

    // Rotate signing secret while retry is outstanding; retry must use new secret and keep event ID.
    const rotateSecret = await req(
      base,
      `/api/v1/connections/${connection.id}/subscription/rotate-secret`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(rotateSecret.status === 200, `subscription secret rotate failed: ${rotateSecret.text}`);
    const rotatedSecretBody = outboundSubscriptionSecretResponseSchema.parse(rotateSecret.json);
    const secret2 = rotatedSecretBody.secret;
    check(secret2 !== secret1 && secret2.startsWith("whsec_"), "rotated secret mismatch");
    const secretsAfterRotate = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbound_subscription_secret",
    );
    check(Number(secretsAfterRotate[0]?.count) === 1, "old subscription secret not deleted");
    receiver.expectedSecret = secret2;
    receiver.failRemaining = 0;
    await inspector.write("UPDATE job SET due_at = 0 WHERE id = ?", [jobId]);
    await runWorker();
    check(hookRequestCount(receiver) === 2, "retry signed delivery attempt missing");
    const secondHook = receiver.requests[1]!;
    check(
      secondHook.eventId === "evt-100" &&
        secondHook.signatureValid &&
        secondHook.signature !== firstHook.signature &&
        secondHook.body.id === "evt-100",
      "retry should keep eventId and sign with rotated secret",
    );
    const deliveredDisposition = outboundDeliveryDispositionSchema.parse(
      (
        await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries/evt-100`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      deliveredDisposition.disposition === "delivered" &&
        deliveredDisposition.jobState === "completed" &&
        deliveredDisposition.attempts.length === 2 &&
        deliveredDisposition.attempts[0]?.status === "failed" &&
        deliveredDisposition.attempts[1]?.status === "delivered",
      "delivered disposition mismatch",
    );
    const deliveredEvent = await inspector.query<{ payload: unknown; aggregate_id: string }>(
      "SELECT aggregate_id, payload FROM outbox WHERE event_type = 'integration.webhook.delivered'",
    );
    check(
      deliveredEvent.length === 1 &&
        deliveredEvent[0]?.aggregate_id === `${connection.id}:evt-100` &&
        parseJson(deliveredEvent[0]?.payload).eventId === "evt-100" &&
        parseJson(deliveredEvent[0]?.payload).attempt === 2 &&
        !JSON.stringify(deliveredEvent[0]?.payload).includes("payload-value"),
      "delivered outbox event mismatch or leaked payload",
    );
    const rotatedCredentialDisposition = await req(
      base,
      `/api/v1/api/connections/${connection.id}/outbound-deliveries/evt-100`,
      { headers: { authorization: `Bearer ${token2}` } },
    );
    check(
      rotatedCredentialDisposition.status === 200 &&
        outboundDeliveryDispositionSchema.parse(rotatedCredentialDisposition.json).disposition ===
          "delivered",
      "scoped API credential delivery disposition mismatch",
    );
    expectError(
      await req(base, `/api/v1/api/connections/${connection.id}/outbound-deliveries/evt-100`),
      401,
      "UNAUTHENTICATED",
    );
    pass(
      `M49-B ${dialect}: signed outbound delivery fails once, rotates secret, retries same event ID and reports delivered disposition`,
    );

    // Exhausted disposition after repeated failures preserves event ID every attempt.
    receiver.failRemaining = 10;
    receiver.clear();
    const exhaustRequest = await req(
      base,
      `/api/v1/connections/${connection.id}/outbound-deliveries`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { eventId: "evt-exhaust", eventType: "policy.changed", payload: { revision: 3 } },
      },
    );
    check(exhaustRequest.status === 202, "exhaust enqueue failed");
    const exhaustJobId = outboundDeliveryEnqueueResponseSchema.parse(exhaustRequest.json).jobId;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await runWorker();
      await inspector.write("UPDATE job SET due_at = 0 WHERE id = ? AND state = 'pending'", [
        exhaustJobId,
      ]);
    }
    check(hookRequestCount(receiver) === 3, "exhausted delivery attempt count mismatch");
    check(
      receiver.requests.every(
        (hook) =>
          hook.eventId === "evt-exhaust" &&
          hook.eventType === "policy.changed" &&
          hook.signatureValid &&
          hook.body.id === "evt-exhaust",
      ),
      "retry attempts must preserve event ID and valid signature",
    );
    const exhaustedDisposition = outboundDeliveryDispositionSchema.parse(
      (
        await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries/evt-exhaust`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      exhaustedDisposition.disposition === "exhausted" &&
        exhaustedDisposition.jobState === "failed" &&
        exhaustedDisposition.attempts.length === 3 &&
        exhaustedDisposition.attempts[0]?.status === "failed" &&
        exhaustedDisposition.attempts[1]?.status === "failed" &&
        exhaustedDisposition.attempts[2]?.status === "exhausted",
      "exhausted disposition mismatch",
    );
    const exhaustOutbox = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'job.exhausted' AND aggregate_id = ?",
      [exhaustJobId],
    );
    check(
      exhaustOutbox.length === 1 &&
        parseJson(exhaustOutbox[0]?.payload).jobId === exhaustJobId &&
        parseJson(exhaustOutbox[0]?.payload).kind === "integration.webhook",
      "webhook exhausted job.exhausted event missing",
    );
    const exhaustAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'integration.webhook_exhausted'",
    );
    check(
      exhaustAudit.length === 1 &&
        parseJson(exhaustAudit[0]?.change).retry === false &&
        parseJson(exhaustAudit[0]?.change).eventId === "evt-exhaust",
      "webhook exhausted audit mismatch",
    );
    pass(
      `M49-B ${dialect}: repeated failures exhaust the same event ID and report exhausted final disposition`,
    );

    // Disconnect stops outstanding signed delivery and removes subscription secret.
    receiver.clear();
    receiver.failRemaining = 0;
    const blockedEnqueue = await req(
      base,
      `/api/v1/connections/${connection.id}/outbound-deliveries`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { eventId: "evt-blocked", eventType: "policy.changed", payload: { revision: 4 } },
      },
    );
    check(blockedEnqueue.status === 202, "blocked enqueue failed");
    const disconnect = await req(base, `/api/v1/connections/${connection.id}/disconnect`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(disconnect.status === 200, "connection disconnect failed");
    const secretsAfterDisconnect = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbound_subscription_secret",
    );
    check(
      Number(secretsAfterDisconnect[0]?.count) === 0,
      "disconnect did not delete subscription secret",
    );
    const subAfterDisconnect = await req(
      base,
      `/api/v1/connections/${connection.id}/subscription`,
      { cookie: ownerCookie },
    );
    check(
      outboundSubscriptionResponseSchema.parse(subAfterDisconnect.json).subscription.enabled ===
        false,
      "disconnect did not disable subscription",
    );
    await runWorker();
    check(hookRequestCount(receiver) === 0, "disconnected delivery should not call provider");
    const blockedDisposition = outboundDeliveryDispositionSchema.parse(
      (
        await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries/evt-blocked`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      blockedDisposition.disposition === "blocked" &&
        blockedDisposition.jobState === "completed" &&
        blockedDisposition.attempts[0]?.status === "blocked",
      "blocked disposition mismatch",
    );
    const blockedAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'integration.delivery_blocked' ORDER BY at DESC LIMIT 1",
    );
    check(
      blockedAudit.length === 1 && parseJson(blockedAudit[0]?.change).eventId === "evt-blocked",
      "blocked webhook audit missing",
    );
    expectError(
      await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries`, {
        method: "POST",
        cookie: ownerCookie,
        body: { eventId: "evt-after-disconnect", eventType: "policy.changed", payload: {} },
      }),
      409,
      "CONNECTION_DISCONNECTED",
    );
    pass(
      `M49-B ${dialect}: disconnect removes signing secret and blocks outstanding and future signed deliveries`,
    );
  } finally {
    await receiver.close();
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M49.B checks passed\n");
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
