#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiCredentialResponseSchema,
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  connectionSummarySchema,
  developerClientResponseSchema,
  developerClientSummaryResponseSchema,
  developerOperationsResponseSchema,
  outboundDeliveryDispositionSchema,
  outboundDeliveryEnqueueResponseSchema,
  outboundDeliveryRetryResponseSchema,
  outboundSubscriptionDisableResponseSchema,
  outboundSubscriptionResponseSchema,
  outboundSubscriptionSecretResponseSchema,
} from "@sbp/contracts";
import { fixedClock } from "@sbp/core";
import { bootstrapInstallation, type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";
import { createWorkerLogger } from "../apps/worker/src/logger";
import { runDueJobsOnce } from "../apps/worker/src/runtime";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M60B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const silentLogger = createWorkerLogger({ level: "silent" });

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
function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const values =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  return values
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => value.length > 0)
    .join("; ");
}
interface Inspector {
  query<T>(sqlText: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const read = new Database(path, { readonly: true });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return read.query(sqlText).all(...params) as T[];
    },
    async close() {
      read.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  const convert = (sqlText: string) => {
    let index = 0;
    return sqlText.replaceAll("?", () => `$${++index}`);
  };
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return (await pool.query(convert(sqlText), params)).rows as T[];
    },
    async close() {
      await pool.end();
    },
  };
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
) {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status}: ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
  return parsed.data;
}
interface ReceivedHook {
  eventId: string;
  eventType: string;
  signatureValid: boolean;
  status: number;
}
interface HookReceiver {
  url: string;
  expectedSecret: string;
  failRemaining: number;
  requests: ReceivedHook[];
}
function hookCount(receiver: HookReceiver): number {
  return receiver.requests.length;
}
async function startHookReceiver(): Promise<HookReceiver> {
  const port = await freePort();
  const state: HookReceiver = {
    url: `http://127.0.0.1:${port}`,
    expectedSecret: "",
    failRemaining: 0,
    requests: [],
  };
  const server: HttpServer = createHttpServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const signature = String(request.headers["x-sbp-signature"] ?? "");
      const expected = `sha256=${createHmac("sha256", state.expectedSecret).update(rawBody).digest("hex")}`;
      const valid = signature === expected;
      let status = 401;
      if (request.method === "POST" && request.url === "/hook" && valid) {
        if (state.failRemaining > 0) {
          state.failRemaining -= 1;
          status = 500;
        } else {
          status = 200;
        }
      }
      state.requests.push({
        eventId: String(request.headers["x-sbp-event-id"] ?? ""),
        eventType: String(request.headers["x-sbp-event-type"] ?? ""),
        signatureValid: valid,
        status,
      });
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify({ status }));
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", () => resolve()));
  (state as HookReceiver & { server?: HttpServer }).server = server;
  return state;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m60b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerHandle: DatabaseHandle;
  if (dialect === "sqlite") {
    const path = join(workDir, "m60b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    workerHandle = openSqliteDatabase(path);
  } else {
    const name = `svc_m60b_${process.pid}`;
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
    workerHandle = openPostgresDatabase(target);
  }
  const authSecret = `m60b-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const claimToken = `m60b-claim-token-${dialect}-${process.pid}`;
  const port = await freePort();
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: authSecret,
      INSTALL_CLAIM_TOKEN: claimToken,
    },
    port,
  );
  const base = server.baseUrl;
  const receiver = await startHookReceiver();
  const receiverServer = (receiver as HookReceiver & { server?: HttpServer }).server;
  const runWorkerAt = async (when: number) =>
    runDueJobsOnce(workerHandle, {
      workerId: `w-m60b-${dialect}-${when}`,
      mode: "separate",
      leaseMs: 60_000,
      batchSize: 100,
      clock: fixedClock(when),
      betterAuthSecret: authSecret,
      logger: silentLogger,
    });
  try {
    const page = await req(base, "/admin/developer");
    check(
      page.status === 200 &&
        page.text.includes("Developer tools") &&
        page.text.includes("Scoped keys, subscriptions and failed delivery retry"),
      `developer admin page missing scoped key panel: ${page.status}`,
    );
    const ownerEmail = `owner-m60b-${dialect}@example.test`;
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
      body: { email: `staff-m60b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff signup failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/api-credentials"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/api-credentials", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/api-credentials", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Bad scope", scopes: ["root.write"] },
      }),
      400,
      "INVALID_REQUEST",
    );
    const connection = connectionSummarySchema.parse(
      (
        await req(base, "/api/v1/connections", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            kind: "webhook",
            provider: "internal",
            label: "M60.B webhook",
            config: {},
            scopes: ["events"],
          },
        })
      ).json,
    );
    const tested = await req(base, `/api/v1/connections/${connection.id}/test`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(
      tested.status === 200 && (tested.json as { state?: string }).state === "connected",
      "connection test failed",
    );

    async function createCredential(name: string, scopes: string[]) {
      const result = await req(base, "/api/v1/api-credentials", {
        method: "POST",
        cookie: ownerCookie,
        body: { name, scopes },
      });
      check(result.status === 201, `credential ${name} create failed: ${result.text}`);
      return apiCredentialResponseSchema.parse(result.json);
    }
    const opsKey = await createCredential("Ops key", [
      "connections.read",
      "deliveries.read",
      "subscriptions.read",
      "subscriptions.manage",
      "deliveries.retry",
    ]);
    const readKey = await createCredential("Subscription reader", ["subscriptions.read"]);
    const retryKey = await createCredential("Delivery retrier", ["deliveries.retry"]);
    const manageKey = await createCredential("Subscription manager", ["subscriptions.manage"]);
    const revokeKey = await createCredential("Revocable manager", [
      "subscriptions.manage",
      "deliveries.retry",
    ]);
    const tokens = [opsKey.token, readKey.token, retryKey.token, manageKey.token, revokeKey.token];
    const credentialRows = await inspector.query<{
      id: string;
      token_hash: string;
      scopes: unknown;
      state: string;
    }>("SELECT id, token_hash, scopes, state FROM api_credential");
    check(
      credentialRows.length === 5 &&
        credentialRows.every(
          (row) =>
            row.token_hash.length === 64 &&
            row.token_hash !== row.id &&
            !JSON.stringify(row.scopes).includes("sbp_") &&
            row.state === "active",
        ) &&
        credentialRows.every((row) => !tokens.some((token) => row.token_hash.includes(token))),
      "credential token storage mismatch",
    );

    const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
    const missingSubscription = await req(
      base,
      `/api/v1/api/connections/${connection.id}/subscription`,
      { headers: bearer(opsKey.token) },
    );
    expectError(missingSubscription, 404, "SUBSCRIPTION_NOT_FOUND");
    expectError(
      await req(base, "/api/v1/api/connections", {
        headers: bearer("sbp_bad-token-value-0000000000"),
      }),
      401,
      "UNAUTHENTICATED",
    );
    const connectionsApi = await req(base, "/api/v1/api/connections", {
      headers: bearer(opsKey.token),
    });
    check(
      connectionsApi.status === 200 &&
        Array.isArray((connectionsApi.json as { connections?: unknown[] }).connections) &&
        (connectionsApi.json as { connections?: unknown[] }).connections?.length === 1,
      "scoped operations key could not list connections",
    );
    expectError(
      await req(base, `/api/v1/api/connections/${connection.id}/subscription`, {
        method: "PUT",
        headers: bearer(readKey.token),
        body: { url: `${receiver.url}/hook`, eventTypes: ["integration.checked"] },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, `/api/v1/api/connections/${connection.id}/subscription`, {
        method: "PUT",
        headers: bearer(retryKey.token),
        body: { url: `${receiver.url}/hook`, eventTypes: ["integration.checked"] },
      }),
      403,
      "FORBIDDEN",
    );
    const createSubscription = await req(
      base,
      `/api/v1/api/connections/${connection.id}/subscription`,
      {
        method: "PUT",
        headers: bearer(manageKey.token),
        body: { url: `${receiver.url}/hook`, eventTypes: ["integration.checked"] },
      },
    );
    check(
      createSubscription.status === 200,
      `API subscription create failed: ${createSubscription.text}`,
    );
    const createdSub = outboundSubscriptionResponseSchema.parse(createSubscription.json);
    const secret1 = createdSub.secret ?? "";
    check(
      secret1.startsWith("whsec_") &&
        secret1.length >= 16 &&
        createdSub.subscription.enabled &&
        createdSub.subscription.eventTypes.join(",") === "integration.checked",
      "API subscription create response mismatch",
    );
    const listAfterSub = await req(base, `/api/v1/api/connections/${connection.id}/subscription`, {
      headers: bearer(readKey.token),
    });
    check(
      listAfterSub.status === 200 &&
        !listAfterSub.text.includes(secret1) &&
        !("secret" in (listAfterSub.json as Record<string, unknown>)),
      "subscription read leaked signing secret",
    );
    expectError(
      await req(base, `/api/v1/api/connections/${connection.id}/subscription`, {
        headers: bearer(manageKey.token),
      }),
      403,
      "FORBIDDEN",
    );
    const updateSubscription = await req(
      base,
      `/api/v1/api/connections/${connection.id}/subscription`,
      {
        method: "PUT",
        headers: bearer(opsKey.token),
        body: {
          url: `${receiver.url}/hook`,
          eventTypes: ["integration.checked", "policy.changed"],
        },
      },
    );
    check(
      updateSubscription.status === 200,
      `API subscription update failed: ${updateSubscription.text}`,
    );
    const updatedSub = outboundSubscriptionResponseSchema.parse(updateSubscription.json);
    check(
      updatedSub.subscription.eventTypes.includes("policy.changed") &&
        updatedSub.secret === undefined &&
        !updateSubscription.text.includes(secret1),
      "subscription update should preserve secret without returning it",
    );
    const subscriptionAudit = await inspector.query<{
      actor_key: string;
      change: unknown;
    }>(
      "SELECT actor_key, change FROM audit WHERE action = 'integration.subscription_saved' ORDER BY at, id",
    );
    check(
      subscriptionAudit.length === 2 &&
        subscriptionAudit[0]?.actor_key === `api_credential:${manageKey.credential.id}` &&
        subscriptionAudit[1]?.actor_key === `api_credential:${opsKey.credential.id}` &&
        !JSON.stringify(subscriptionAudit).includes(secret1) &&
        parseJson(subscriptionAudit[0]?.change).caller === "scoped_key",
      "API subscription audit mismatch or secret leak",
    );
    const secretRows1 = await inspector.query<{ ciphertext: string }>(
      "SELECT ciphertext FROM outbound_subscription_secret",
    );
    check(
      secretRows1.length === 1 && !secretRows1[0]?.ciphertext.includes(secret1),
      "subscription secret stored in plaintext",
    );

    expectError(
      await req(base, `/api/v1/api/connections/${connection.id}/subscription/rotate-secret`, {
        method: "POST",
        headers: bearer(retryKey.token),
        body: {},
      }),
      403,
      "FORBIDDEN",
    );
    const rotated = await req(
      base,
      `/api/v1/api/connections/${connection.id}/subscription/rotate-secret`,
      { method: "POST", headers: bearer(opsKey.token), body: {} },
    );
    check(rotated.status === 200, `API subscription rotate failed: ${rotated.text}`);
    const rotatedBody = outboundSubscriptionSecretResponseSchema.parse(rotated.json);
    const secret2 = rotatedBody.secret;
    check(
      secret2.startsWith("whsec_") &&
        secret2 !== secret1 &&
        rotatedBody.subscription.revision > updatedSub.subscription.revision &&
        !rotated.text.includes(secret1),
      "API subscription rotation mismatch",
    );
    const secretRows2 = await inspector.query<{ ciphertext: string }>(
      "SELECT ciphertext FROM outbound_subscription_secret",
    );
    check(
      secretRows2.length === 1 &&
        !secretRows2[0]?.ciphertext.includes(secret2) &&
        !secretRows2[0]?.ciphertext.includes(secret1),
      "rotated subscription secret storage mismatch",
    );
    const disable = await req(base, `/api/v1/api/connections/${connection.id}/subscription`, {
      method: "DELETE",
      headers: bearer(opsKey.token),
    });
    check(disable.status === 200, `API subscription disable failed: ${disable.text}`);
    const disabledBody = outboundSubscriptionDisableResponseSchema.parse(disable.json);
    check(
      disabledBody.subscription.enabled === false &&
        (
          await inspector.query<{ count: number | string }>(
            "SELECT COUNT(*) AS count FROM outbound_subscription_secret",
          )
        ).map((row) => Number(row.count))[0] === 0,
      "API subscription disable did not remove signing secret",
    );
    const reEnabled = await req(base, `/api/v1/api/connections/${connection.id}/subscription`, {
      method: "PUT",
      headers: bearer(opsKey.token),
      body: { url: `${receiver.url}/hook`, eventTypes: ["integration.checked"] },
    });
    check(reEnabled.status === 200, `API subscription re-enable failed: ${reEnabled.text}`);
    const reEnabledBody = outboundSubscriptionResponseSchema.parse(reEnabled.json);
    const secret3 = reEnabledBody.secret ?? "";
    check(
      secret3.startsWith("whsec_") && secret3 !== secret2 && reEnabledBody.subscription.enabled,
      "API subscription re-enable secret mismatch",
    );
    receiver.expectedSecret = secret3;
    pass(
      `M60.B ${dialect}: scoped subscriptions.read/manage keys list, create, update, rotate and disable subscriptions with hash-only key storage and no secret leakage`,
    );

    // Revoked API key stops immediately.
    const revokeUpdate = await req(base, `/api/v1/api/connections/${connection.id}/subscription`, {
      method: "PUT",
      headers: bearer(revokeKey.token),
      body: { url: `${receiver.url}/hook`, eventTypes: ["integration.checked"] },
    });
    check(revokeUpdate.status === 200, "revocable key subscription update failed");
    const beforeRevokeSub = outboundSubscriptionResponseSchema.parse(
      revokeUpdate.json,
    ).subscription;
    const savedAuditBeforeRevoke = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'integration.subscription_saved'",
    );
    const revoke = await req(base, `/api/v1/api-credentials/${revokeKey.credential.id}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(revoke.status === 200, `API key revoke failed: ${revoke.text}`);
    expectError(
      await req(base, `/api/v1/api/connections/${connection.id}/subscription`, {
        method: "PUT",
        headers: bearer(revokeKey.token),
        body: { url: `${receiver.url}/hook`, eventTypes: ["integration.checked"] },
      }),
      401,
      "UNAUTHENTICATED",
    );
    const afterRevokeSub = outboundSubscriptionResponseSchema.parse(
      (
        await req(base, `/api/v1/api/connections/${connection.id}/subscription`, {
          headers: bearer(opsKey.token),
        })
      ).json,
    ).subscription;
    const savedAuditAfterRevoke = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'integration.subscription_saved'",
    );
    check(
      afterRevokeSub.revision === beforeRevokeSub.revision &&
        Number(savedAuditAfterRevoke[0]?.count) === Number(savedAuditBeforeRevoke[0]?.count),
      "revoked API key changed subscription state",
    );
    pass(
      `M60.B ${dialect}: revoked API key stopped immediately without changing subscription state or audit`,
    );

    // Developer client scopes include new API operations and revoke immediately.
    const devClientKey = `m60b-dev-client-${dialect}`;
    const devClientCreate = await req(base, "/api/v1/developer/clients", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.client.create",
        "idempotency-key": devClientKey,
      },
      body: {
        name: "Scoped developer client",
        scopes: ["developer.inspect", "subscriptions.manage", "deliveries.retry"],
      },
    });
    check(
      devClientCreate.status === 201,
      `developer client create failed: ${devClientCreate.text}`,
    );
    const devClient = developerClientResponseSchema.parse(devClientCreate.json);
    const devOps = await req(base, "/api/v1/developer/operations", {
      headers: bearer(devClient.secret),
    });
    check(devOps.status === 200, `developer client operations failed: ${devOps.text}`);
    const parsedDevOps = developerOperationsResponseSchema.parse(devOps.json);
    const devOpIds = parsedDevOps.operations.map((operation) => operation.id);
    check(
      devOpIds.includes("apiSubscriptions.upsert") &&
        devOpIds.includes("apiSubscriptions.rotateSecret") &&
        devOpIds.includes("apiSubscriptions.disable") &&
        devOpIds.includes("apiDeliveries.retry") &&
        !devOpIds.includes("apiSubscriptions.get") &&
        !devOpIds.includes("apiConnections.list") &&
        !devOpIds.includes("connections.create"),
      `developer client scoped operations mismatch: ${devOpIds.join(",")}`,
    );
    const devRevoke = await req(base, `/api/v1/developer/clients/${devClient.client.id}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.client.revoke",
        "idempotency-key": `${devClientKey}-revoke`,
      },
      body: {},
    });
    check(devRevoke.status === 200, `developer client revoke failed: ${devRevoke.text}`);
    check(
      developerClientSummaryResponseSchema.parse(devRevoke.json).client.revokedAt !== null,
      "developer client revoke state mismatch",
    );
    expectError(
      await req(base, "/api/v1/developer/operations", {
        headers: bearer(devClient.secret),
      }),
      401,
      "UNAUTHENTICATED",
    );
    pass(
      `M60.B ${dialect}: developer client scopes surfaced new API operations and revoked client stopped immediately`,
    );

    // Exhaust a failed signed delivery, explicitly retry via scoped key, and confirm one delivered attempt on the same job.
    const eventId1 = `evt-retry-${dialect}`;
    const enqueued1 = await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        eventId: eventId1,
        eventType: "integration.checked",
        payload: { note: "private webhook payload" },
      },
    });
    check(enqueued1.status === 202, `delivery enqueue failed: ${enqueued1.text}`);
    const jobId1 = outboundDeliveryEnqueueResponseSchema.parse(enqueued1.json).jobId;
    receiver.failRemaining = 3;
    const baseTime = Date.now() + 60_000;
    await runWorkerAt(baseTime);
    await runWorkerAt(baseTime + 2_000);
    await runWorkerAt(baseTime + 5_000);
    check(
      hookCount(receiver) === 3 &&
        receiver.requests.every(
          (entry) => entry.signatureValid && entry.eventId === eventId1 && entry.status === 500,
        ),
      `failed delivery attempts mismatch: ${JSON.stringify(receiver.requests)}`,
    );
    const exhausted = outboundDeliveryDispositionSchema.parse(
      (
        await req(
          base,
          `/api/v1/api/connections/${connection.id}/outbound-deliveries/${eventId1}`,
          {
            headers: bearer(opsKey.token),
          },
        )
      ).json,
    );
    check(
      exhausted.disposition === "exhausted" &&
        exhausted.jobState === "failed" &&
        exhausted.attempts.map((attempt) => attempt.status).join(",") === "failed,failed,exhausted",
      `exhausted disposition mismatch: ${JSON.stringify(exhausted)}`,
    );
    expectError(
      await req(
        base,
        `/api/v1/api/connections/${connection.id}/outbound-deliveries/${eventId1}/retry`,
        {
          method: "POST",
          headers: bearer(readKey.token),
          body: {},
        },
      ),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(
        base,
        `/api/v1/api/connections/${connection.id}/outbound-deliveries/missing-event/retry`,
        {
          method: "POST",
          headers: bearer(retryKey.token),
          body: {},
        },
      ),
      404,
      "DELIVERY_NOT_FOUND",
    );
    expectError(
      await req(
        base,
        `/api/v1/api/connections/missing-connection/outbound-deliveries/${eventId1}/retry`,
        {
          method: "POST",
          headers: bearer(retryKey.token),
          body: {},
        },
      ),
      404,
      "CONNECTION_NOT_FOUND",
    );
    receiver.failRemaining = 0;
    const retry = await req(
      base,
      `/api/v1/api/connections/${connection.id}/outbound-deliveries/${eventId1}/retry`,
      { method: "POST", headers: bearer(retryKey.token), body: {} },
    );
    check(retry.status === 202, `explicit retry failed: ${retry.text}`);
    const retryBody = outboundDeliveryRetryResponseSchema.parse(retry.json);
    check(
      retryBody.jobId === jobId1 && retryBody.state === "pending",
      "explicit retry response mismatch",
    );
    const pendingDisposition = outboundDeliveryDispositionSchema.parse(
      (
        await req(
          base,
          `/api/v1/api/connections/${connection.id}/outbound-deliveries/${eventId1}`,
          {
            headers: bearer(opsKey.token),
          },
        )
      ).json,
    );
    check(
      pendingDisposition.disposition === "retrying" &&
        pendingDisposition.jobState === "pending" &&
        pendingDisposition.attempts.length === 3,
      `pending retry disposition mismatch: ${JSON.stringify(pendingDisposition)}`,
    );
    const retryAudit = await inspector.query<{ actor_key: string; change: unknown }>(
      "SELECT actor_key, change FROM audit WHERE action = 'integration.delivery_retry_requested'",
    );
    check(
      retryAudit.length === 1 &&
        retryAudit[0]?.actor_key === `api_credential:${retryKey.credential.id}` &&
        parseJson(retryAudit[0]?.change).jobId === jobId1 &&
        parseJson(retryAudit[0]?.change).previousAttempt === 3 &&
        !JSON.stringify(retryAudit[0]?.change).includes("private webhook payload"),
      "explicit retry audit mismatch",
    );
    expectError(
      await req(
        base,
        `/api/v1/api/connections/${connection.id}/outbound-deliveries/${eventId1}/retry`,
        {
          method: "POST",
          headers: bearer(retryKey.token),
          body: {},
        },
      ),
      409,
      "DELIVERY_NOT_RETRYABLE",
    );
    expectError(
      await req(
        base,
        `/api/v1/connections/${connection.id}/outbound-deliveries/${eventId1}/retry`,
        {
          method: "POST",
          cookie: ownerCookie,
          body: {},
        },
      ),
      409,
      "DELIVERY_NOT_RETRYABLE",
    );
    await runWorkerAt(baseTime + 10_000);
    check(
      hookCount(receiver) === 4 &&
        receiver.requests[3]?.signatureValid === true &&
        receiver.requests[3]?.eventId === eventId1 &&
        receiver.requests[3]?.status === 200,
      `retried delivery did not succeed: ${JSON.stringify(receiver.requests)}`,
    );
    const delivered = outboundDeliveryDispositionSchema.parse(
      (
        await req(
          base,
          `/api/v1/api/connections/${connection.id}/outbound-deliveries/${eventId1}`,
          {
            headers: bearer(opsKey.token),
          },
        )
      ).json,
    );
    check(
      delivered.disposition === "delivered" &&
        delivered.jobState === "completed" &&
        delivered.attempts.map((attempt) => attempt.status).join(",") ===
          "failed,failed,exhausted,delivered",
      `delivered disposition mismatch: ${JSON.stringify(delivered)}`,
    );
    expectError(
      await req(
        base,
        `/api/v1/api/connections/${connection.id}/outbound-deliveries/${eventId1}/retry`,
        {
          method: "POST",
          headers: bearer(retryKey.token),
          body: {},
        },
      ),
      409,
      "DELIVERY_NOT_RETRYABLE",
    );
    const revokedRetryKey = await req(
      base,
      `/api/v1/api-credentials/${retryKey.credential.id}/revoke`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(revokedRetryKey.status === 200, "retry key revoke failed");
    expectError(
      await req(
        base,
        `/api/v1/api/connections/${connection.id}/outbound-deliveries/${eventId1}/retry`,
        {
          method: "POST",
          headers: bearer(retryKey.token),
          body: {},
        },
      ),
      401,
      "UNAUTHENTICATED",
    );
    pass(
      `M60.B ${dialect}: exhausted signed delivery was explicitly retried on the same job using deliveries.retry and delivered once with the rotated secret`,
    );

    // Session retry path works for a permanently failed delivery.
    const eventId2 = `evt-session-${dialect}`;
    const enqueued2 = await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries`, {
      method: "POST",
      cookie: ownerCookie,
      body: { eventId: eventId2, eventType: "integration.checked", payload: {} },
    });
    check(enqueued2.status === 202, "second delivery enqueue failed");
    const jobId2 = outboundDeliveryEnqueueResponseSchema.parse(enqueued2.json).jobId;
    receiver.failRemaining = 3;
    await runWorkerAt(baseTime + 20_000);
    await runWorkerAt(baseTime + 22_000);
    await runWorkerAt(baseTime + 25_000);
    const sessionRetry = await req(
      base,
      `/api/v1/connections/${connection.id}/outbound-deliveries/${eventId2}/retry`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(sessionRetry.status === 202, `session retry failed: ${sessionRetry.text}`);
    check(
      outboundDeliveryRetryResponseSchema.parse(sessionRetry.json).jobId === jobId2,
      "session retry job id mismatch",
    );
    await runWorkerAt(baseTime + 30_000);
    const delivered2 = outboundDeliveryDispositionSchema.parse(
      (
        await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries/${eventId2}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      delivered2.disposition === "delivered" &&
        delivered2.jobState === "completed" &&
        hookCount(receiver) === 8,
      "session retry delivery mismatch",
    );
    const sessionRetryAudit = await inspector.query<{ actor_key: string }>(
      "SELECT actor_key FROM audit WHERE action = 'integration.delivery_retry_requested' ORDER BY at, id",
    );
    check(
      sessionRetryAudit.length === 2 && sessionRetryAudit[1]?.actor_key.startsWith("user:"),
      "session retry audit actor mismatch",
    );
    pass(`M60.B ${dialect}: session retry path reused the failed job and delivered once`);

    // Final DB/audit/outbox invariants and redaction.
    const subscriptionSecretRows = await inspector.query<{ ciphertext: string }>(
      "SELECT ciphertext FROM outbound_subscription_secret",
    );
    check(subscriptionSecretRows.length === 1, "final subscription secret count mismatch");
    const stateRows = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM api_credential GROUP BY state ORDER BY state",
    );
    const stateMap = new Map(stateRows.map((row) => [row.state, Number(row.count)]));
    check(
      stateMap.get("active") === 3 && stateMap.get("revoked") === 2,
      `final credential states mismatch: ${JSON.stringify(stateRows)}`,
    );
    const auditCounts = await inspector.query<{ action: string; count: number | string }>(
      "SELECT action, COUNT(*) AS count FROM audit WHERE action IN ('integration.subscription_saved','integration.subscription_secret_rotated','integration.subscription_disabled','integration.delivery_retry_requested','integration.webhook_retry','integration.webhook_exhausted','integration.webhook_delivered') GROUP BY action ORDER BY action",
    );
    const auditMap = new Map(auditCounts.map((row) => [row.action, Number(row.count)]));
    check(
      auditMap.get("integration.subscription_saved") === 4 &&
        auditMap.get("integration.subscription_secret_rotated") === 1 &&
        auditMap.get("integration.subscription_disabled") === 1 &&
        auditMap.get("integration.delivery_retry_requested") === 2 &&
        auditMap.get("integration.webhook_retry") === 4 &&
        auditMap.get("integration.webhook_exhausted") === 2 &&
        auditMap.get("integration.webhook_delivered") === 2,
      `M60.B audit counts mismatch: ${JSON.stringify(auditCounts)}`,
    );
    const outboxDelivered = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'integration.webhook.delivered' ORDER BY occurred_at, id",
    );
    check(
      outboxDelivered.length === 2 &&
        outboxDelivered
          .map((row) => parseJson(row.payload).eventId)
          .sort()
          .join(",") === [eventId1, eventId2].sort().join(","),
      "webhook delivered outbox count mismatch",
    );
    const outboxExhausted = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'job.exhausted'",
    );
    check(Number(outboxExhausted[0]?.count) === 2, "job.exhausted outbox mismatch");
    const sensitiveRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action IN ('api_credential.created','integration.subscription_saved','integration.subscription_secret_rotated','integration.subscription_disabled','integration.delivery_retry_requested')",
    );
    const auditText = sensitiveRows
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      tokens.every((token) => !auditText.includes(token)) &&
        !auditText.includes(secret1) &&
        !auditText.includes(secret2) &&
        !auditText.includes(secret3) &&
        !auditText.includes("private webhook payload") &&
        !JSON.stringify(outboxDelivered).includes("private webhook payload"),
      "M60.B audit/outbox leaked token, signing secret or payload",
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 83, "schema level 83 not recorded");
    pass(
      `M60.B ${dialect}: scoped key states, subscription/retry audit counts, delivered/exhausted outbox and redaction verified`,
    );
  } finally {
    await server.stop();
    await workerHandle.close();
    await inspector.close();
    if (receiverServer) {
      await new Promise<void>((resolve) => receiverServer.close(() => resolve()));
    }
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M60.B checks passed\n");
} catch (error) {
  const message =
    error instanceof Error
      ? `${error.stack ?? error.message} ${JSON.stringify((error as { issues?: unknown }).issues ?? null)}`
      : String(error);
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
