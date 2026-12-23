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
  connectionSummarySchema,
  connectionTestResponseSchema,
  developerClientListResponseSchema,
  developerClientResponseSchema,
  developerClientSummaryResponseSchema,
  developerOperationsResponseSchema,
  developerTraceResponseSchema,
  extensionListResponseSchema,
  extensionPreviewResponseSchema,
  extensionResponseSchema,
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
  process.env.M60A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const PROVIDER_SECRET = "m60a-provider-secret-token";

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
    .map((v) => v.split(";")[0] ?? "")
    .filter((v) => v.length > 0)
    .join("; ");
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
  const convert = (sqlText: string) => {
    let index = 0;
    return sqlText.replaceAll("?", () => `$${++index}`);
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
      const probe = await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) });
      if (probe.status === 200) {
        live = true;
        break;
      }
    } catch {
      // starting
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
  result: { status: number; json: unknown; response: Response; text: string },
  status: number,
  code: string,
) {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status}: ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
  check(result.response.headers.get("x-trace-id") === parsed.data.traceId, "trace mismatch");
  return parsed.data;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m60a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m60a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m60a", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m60a_${process.pid}`;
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
    workerArgs = ["--dialect=postgres", "--worker-id=w-m60a", "--once"];
    workerEnv = { DATABASE_URL: target };
  }
  const providerPort = await freePort();
  let webhookSecret = "";
  const webhookRequests: Array<{
    eventId: string;
    eventType: string;
    signatureValid: boolean;
    body: Record<string, unknown>;
  }> = [];
  const provider: HttpServer = createHttpServer((request, response) => {
    const url = request.url ?? "";
    if (url === "/scopes" && request.method === "GET") {
      if (request.headers.authorization !== `Bearer ${PROVIDER_SECRET}`) {
        response.writeHead(401);
        response.end("denied");
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ scopes: ["contacts.read"] }));
      return;
    }
    if (url === "/webhook" && request.method === "POST") {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const signature = String(request.headers["x-sbp-signature"] ?? "");
        const expected = `sha256=${createHmac("sha256", webhookSecret).update(rawBody).digest("hex")}`;
        let body: Record<string, unknown> = {};
        try {
          body = JSON.parse(rawBody) as Record<string, unknown>;
        } catch {
          body = {};
        }
        webhookRequests.push({
          eventId: String(request.headers["x-sbp-event-id"] ?? ""),
          eventType: String(request.headers["x-sbp-event-type"] ?? ""),
          signatureValid: signature === expected,
          body,
        });
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ received: true }));
      });
      return;
    }
    response.writeHead(404);
    response.end("not found");
  });
  await new Promise<void>((resolve) => provider.listen(providerPort, "127.0.0.1", () => resolve()));
  const port = await freePort();
  const claimToken = `m60a-claim-token-${dialect}-${process.pid}`;
  const authSecret = `m60a-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: authSecret,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  const runWorker = async () => {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [WORKER_CLI, ...workerArgs], {
        env: { ...process.env, ...workerEnv, BETTER_AUTH_SECRET: authSecret },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on("error", reject);
      child.on("exit", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`worker failed (${code}): ${stderr.slice(0, 400)}`));
      });
    });
  };
  try {
    const devPage = await req(base, "/admin/developer");
    check(
      devPage.status === 200 && devPage.text.includes("Developer tools"),
      "developer admin page missing",
    );
    const ownerEmail = `owner-${dialect}@example.test`;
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

    // Developer clients: explicit intent, idempotency, secret hashed, restricted scope.
    const clientBody = { name: "Restricted Explorer", scopes: ["developer.inspect"] };
    const clientNoIntent = await req(base, "/api/v1/developer/clients", {
      method: "POST",
      cookie: ownerCookie,
      body: clientBody,
    });
    expectError(clientNoIntent, 400, "INVALID_REQUEST");
    const clientKey = `m60a-client-create-${dialect}`;
    const createClient = await req(base, "/api/v1/developer/clients", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.client.create",
        "idempotency-key": clientKey,
      },
      body: clientBody,
    });
    check(createClient.status === 201, `developer client create failed: ${createClient.text}`);
    const createdClient = developerClientResponseSchema.parse(createClient.json);
    check(
      createdClient.client.name === "Restricted Explorer" &&
        createdClient.client.scopes.join(",") === "developer.inspect" &&
        createdClient.client.revokedAt === null &&
        createdClient.secret.startsWith("sbp_dev_") &&
        createdClient.client.secretRef.startsWith("devref_"),
      `developer client response mismatch: ${createClient.text}`,
    );
    const clientSecret = createdClient.secret;
    const clientId = createdClient.client.id;
    const clientRows = await inspector.query<{
      secret_hash: string;
      scopes: unknown;
    }>("SELECT secret_hash, scopes FROM developer_client WHERE id = ?", [clientId]);
    check(
      clientRows.length === 1 &&
        clientRows[0]?.secret_hash.length === 64 &&
        clientRows[0]?.secret_hash !== clientSecret,
      "developer client secret was not hashed",
    );
    const clientAuditRows = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'developer.client_created'",
    );
    check(
      clientAuditRows.length === 1 &&
        !JSON.stringify(clientAuditRows[0]?.change).includes(clientSecret),
      "developer client creation audit leaked or missed",
    );
    const replayClient = await req(base, "/api/v1/developer/clients", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.client.create",
        "idempotency-key": clientKey,
      },
      body: clientBody,
    });
    check(replayClient.status === 201, `client replay failed: ${replayClient.text}`);
    const replayClientBody = developerClientResponseSchema.parse(replayClient.json);
    check(
      replayClientBody.client.id === clientId && replayClientBody.secret === clientSecret,
      "client idempotent replay mismatch",
    );
    const clientReplayAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'developer.client_created'",
    );
    check(Number(clientReplayAudit[0]?.count) === 1, "client replay duplicated audit");
    const clientConflict = await req(base, "/api/v1/developer/clients", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.client.create",
        "idempotency-key": clientKey,
      },
      body: { name: "Different Client", scopes: ["developer.inspect"] },
    });
    expectError(clientConflict, 409, "IDEMPOTENCY_CONFLICT");
    const clientsList = developerClientListResponseSchema.parse(
      (await req(base, "/api/v1/developer/clients", { cookie: ownerCookie })).json,
    );
    check(
      clientsList.clients.length === 1 && clientsList.clients[0]?.id === clientId,
      "developer client list mismatch",
    );
    pass(
      `M60.A ${dialect}: explicit-intent idempotent developer client hashed secret and unique audit verified`,
    );

    // Explorer schema generation and grant filtering for restricted client.
    const ownerOpsResponse = await req(base, "/api/v1/developer/operations", {
      cookie: ownerCookie,
    });
    check(ownerOpsResponse.status === 200, `owner operations failed: ${ownerOpsResponse.text}`);
    const ownerOps = developerOperationsResponseSchema.parse(ownerOpsResponse.json);
    const connectionsCreate = ownerOps.operations.find((op) => op.id === "connections.create");
    check(
      ownerOps.contractVersion === "1.0.0" &&
        ownerOps.apiMajor === 1 &&
        ownerOps.operations.some((op) => op.id === "traces.get") &&
        ownerOps.operations.some((op) => op.id === "extensions.install") &&
        ownerOps.operations.every((op) => op.examples.markedAsExample === true) &&
        connectionsCreate !== undefined &&
        JSON.stringify(connectionsCreate.requestSchema).includes('"secret"'),
      "owner explorer catalog mismatch",
    );
    const restrictedOpsResponse = await req(base, "/api/v1/developer/operations", {
      headers: { authorization: `Bearer ${clientSecret}` },
    });
    check(
      restrictedOpsResponse.status === 200,
      `restricted operations failed: ${restrictedOpsResponse.text}`,
    );
    const restrictedOps = developerOperationsResponseSchema.parse(restrictedOpsResponse.json);
    const restrictedIds = restrictedOps.operations.map((op) => op.id);
    check(
      restrictedIds.includes("traces.get") &&
        !restrictedIds.includes("connections.create") &&
        !restrictedIds.includes("apiDeliveries.get") &&
        !restrictedIds.includes("apiConnections.list") &&
        !restrictedOpsResponse.text.includes('"secret"'),
      `restricted explorer leaked hidden operation/field: ${restrictedIds.join(",")}`,
    );
    const restrictedConnections = await req(
      base,
      "/api/v1/developer/operations/connections.create",
      {
        headers: { authorization: `Bearer ${clientSecret}` },
      },
    );
    expectError(restrictedConnections, 403, "FORBIDDEN");
    const ownerConnectionOp = await req(base, "/api/v1/developer/operations/connections.create", {
      cookie: ownerCookie,
    });
    check(
      ownerConnectionOp.status === 200 &&
        developerOperationsResponseSchema.parse(ownerConnectionOp.json).operations[0]?.id ===
          "connections.create",
      "owner single operation read failed",
    );
    expectError(
      await req(base, "/api/v1/connections", {
        method: "POST",
        headers: { authorization: `Bearer ${clientSecret}` },
        body: { kind: "crm", provider: "internal", label: "Restricted", config: {} },
      }),
      401,
      "UNAUTHENTICATED",
    );
    pass(
      `M60.A ${dialect}: explorer generated from shipping schemas with examples marked and restricted client could not see connections.create secret field`,
    );

    // M60-1 real API operation -> event -> final webhook result trace.
    const connectionResponse = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "crm",
        provider: "test",
        label: "Developer CRM",
        config: { baseUrl: `http://127.0.0.1:${providerPort}` },
        scopes: ["contacts.read"],
        secret: PROVIDER_SECRET,
      },
    });
    check(
      connectionResponse.status === 201,
      `connection create failed: ${connectionResponse.text}`,
    );
    const connection = connectionSummarySchema.parse(connectionResponse.json);
    check(!connectionResponse.text.includes(PROVIDER_SECRET), "connection leaked provider secret");
    const tested = await req(base, `/api/v1/connections/${connection.id}/test`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(
      tested.status === 200 &&
        connectionTestResponseSchema.parse(tested.json).state === "connected" &&
        connectionTestResponseSchema.parse(tested.json).capabilities.includes("contacts.read"),
      "provider test failed",
    );
    const subscription = await req(base, `/api/v1/connections/${connection.id}/subscription`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        url: `http://127.0.0.1:${providerPort}/webhook`,
        eventTypes: ["contact.created"],
      },
    });
    check(subscription.status === 200, `subscription create failed: ${subscription.text}`);
    const subscriptionBody = outboundSubscriptionResponseSchema.parse(subscription.json);
    webhookSecret = subscriptionBody.secret ?? "";
    check(webhookSecret.startsWith("whsec_"), "subscription secret missing");
    const deliveryTrace = `m60a-delivery-trace-${dialect}-${process.pid}`;
    const delivery = await req(base, `/api/v1/connections/${connection.id}/outbound-deliveries`, {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": deliveryTrace },
      body: {
        eventId: "evt-dev-1",
        eventType: "contact.created",
        payload: {
          email: "private@example.test",
          body: "private-webhook-body",
          note: "visible",
        },
      },
    });
    check(delivery.status === 202, `outbound delivery failed: ${delivery.text}`);
    const deliveryJob = outboundDeliveryEnqueueResponseSchema.parse(delivery.json).jobId;
    check(
      delivery.response.headers.get("x-trace-id") === deliveryTrace,
      "delivery trace header mismatch",
    );
    const traceRefs = await inspector.query<{
      trace: string;
      event_id: string;
      delivery_key: string;
    }>("SELECT trace, event_id, delivery_key FROM developer_trace_ref WHERE trace = ?", [
      deliveryTrace,
    ]);
    check(
      traceRefs.length === 1 &&
        traceRefs[0]?.event_id === "evt-dev-1" &&
        traceRefs[0]?.delivery_key === `${connection.id}:evt-dev-1`,
      `trace ref mismatch: ${JSON.stringify(traceRefs)}`,
    );
    await runWorker();
    check(webhookRequests.length === 1, "signed webhook delivery not received");
    check(
      webhookRequests[0]?.signatureValid === true &&
        webhookRequests[0]?.eventId === "evt-dev-1" &&
        webhookRequests[0]?.eventType === "contact.created" &&
        webhookRequests[0]?.body.id === "evt-dev-1",
      `webhook request mismatch: ${JSON.stringify(webhookRequests[0])}`,
    );
    const deliveryRows = await inspector.query<{ status: string; attempt: number | string }>(
      "SELECT status, attempt FROM delivery WHERE connection_id = ? AND event_id = ?",
      [connection.id, "evt-dev-1"],
    );
    check(
      deliveryRows.length === 1 &&
        deliveryRows[0]?.status === "delivered" &&
        Number(deliveryRows[0]?.attempt) === 1,
      `webhook delivery row mismatch: ${JSON.stringify(deliveryRows)}`,
    );
    const webhookEvent = await inspector.query<{ id: string; trace: string }>(
      "SELECT id, trace FROM outbox WHERE event_type = 'integration.webhook.delivered' AND aggregate_id = ?",
      [`${connection.id}:evt-dev-1`],
    );
    check(
      webhookEvent.length === 1 && webhookEvent[0]?.trace === deliveryTrace,
      "webhook delivered outbox event trace mismatch",
    );
    const traceResponse = await req(base, `/api/v1/developer/traces/${deliveryTrace}`, {
      cookie: ownerCookie,
    });
    check(traceResponse.status === 200, `trace read failed: ${traceResponse.text}`);
    const traceBody = developerTraceResponseSchema.parse(traceResponse.json);
    const requestSpan = traceBody.operations.find(
      (op) => op.kind === "request" && op.method === "POST",
    );
    check(
      traceBody.trace === deliveryTrace &&
        requestSpan !== undefined &&
        requestSpan.path?.startsWith(`/api/v1/connections/${connection.id}/outbound-deliveries`) ===
          true &&
        requestSpan.statusCode === 202 &&
        requestSpan.durationMs !== null &&
        traceBody.operations.some(
          (op) => op.kind === "audit" && op.action === "integration.outbound_enqueued",
        ) &&
        traceBody.operations.some(
          (op) => op.kind === "audit" && op.action === "integration.webhook_delivered",
        ) &&
        traceBody.events.some(
          (event) =>
            event.id === webhookEvent[0]?.id &&
            event.eventType === "integration.webhook.delivered" &&
            event.payload.eventId === "evt-dev-1",
        ) &&
        traceBody.deliveries.length === 1 &&
        traceBody.deliveries[0]?.connectionId === connection.id &&
        traceBody.deliveries[0]?.eventId === "evt-dev-1" &&
        traceBody.deliveries[0]?.disposition === "delivered" &&
        traceBody.deliveries[0]?.jobState === "completed" &&
        traceBody.deliveries[0]?.attempts[0]?.status === "delivered",
      `trace contents mismatch: ${JSON.stringify(traceBody)}`,
    );
    check(
      !traceResponse.text.includes(PROVIDER_SECRET) &&
        !traceResponse.text.includes(webhookSecret) &&
        !traceResponse.text.includes("private@example.test") &&
        !traceResponse.text.includes("private-webhook-body") &&
        !traceResponse.text.includes("whsec_"),
      "trace response leaked secret or private payload value",
    );
    expectError(
      await req(base, "/api/v1/developer/traces/missing-trace-id", { cookie: ownerCookie }),
      404,
      "TRACE_NOT_FOUND",
    );
    void deliveryJob;
    pass(
      `M60.A ${dialect}: real authorized operation traced to event id and delivered webhook disposition with secrets and private payload redacted`,
    );

    // Pending job used to prove failed extension install leaves jobs intact.
    const pendingDelivery = await req(
      base,
      `/api/v1/connections/${connection.id}/outbound-deliveries`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: {
          eventId: "evt-dev-pending",
          eventType: "contact.created",
          payload: { note: "pending" },
        },
      },
    );
    check(pendingDelivery.status === 202, "pending delivery enqueue failed");
    const pendingJobId = outboundDeliveryEnqueueResponseSchema.parse(pendingDelivery.json).jobId;
    const pendingJobBefore = await inspector.query<{
      state: string;
      attempt: number | string;
      fence: number | string;
      updated_at: number | string;
    }>("SELECT state, attempt, fence, updated_at FROM job WHERE id = ?", [pendingJobId]);
    check(
      pendingJobBefore[0]?.state === "pending" &&
        Number(pendingJobBefore[0]?.attempt) === 0 &&
        Number(pendingJobBefore[0]?.fence) === 0,
      "pending job initial state mismatch",
    );

    // Extension preview checks compatibility and declared scopes before install.
    const badManifest = {
      apiMajor: 2,
      key: "bad-extension",
      version: "1.0.0",
      displayName: "Bad extension",
      scopes: ["admin.root"],
      permissions: ["root"],
      routes: ["/evil"],
    };
    const badPreview = await req(base, "/api/v1/developer/extensions/preview", {
      method: "POST",
      cookie: ownerCookie,
      body: { manifest: badManifest, trust: "untrusted" },
    });
    check(badPreview.status === 200, `bad preview failed: ${badPreview.text}`);
    const badPreviewBody = extensionPreviewResponseSchema.parse(badPreview.json);
    const badCodes = badPreviewBody.issues.map((issue) => issue.code);
    check(
      badPreviewBody.compatible === false &&
        badCodes.includes("api_major_incompatible") &&
        badCodes.includes("scope_unsupported") &&
        badCodes.includes("untrusted_executable_claims"),
      `bad preview issues mismatch: ${badCodes.join(",")}`,
    );
    const v1Manifest = {
      apiMajor: 1,
      key: "dev-extension",
      version: "1.0.0",
      displayName: "Developer Extension",
      description: "Declarative developer extension",
      scopes: ["content.read"],
      permissions: ["content.read"],
    };
    const goodPreview = await req(base, "/api/v1/developer/extensions/preview", {
      method: "POST",
      cookie: ownerCookie,
      body: { manifest: v1Manifest, trust: "untrusted" },
    });
    check(goodPreview.status === 200, `good preview failed: ${goodPreview.text}`);
    const goodPreviewBody = extensionPreviewResponseSchema.parse(goodPreview.json);
    check(
      goodPreviewBody.compatible === true &&
        goodPreviewBody.issues.length === 0 &&
        goodPreviewBody.requiredScopes.join(",") === "content.read" &&
        goodPreviewBody.requiredPermissions.join(",") === "content.read" &&
        goodPreviewBody.changes.currentVersion === null &&
        goodPreviewBody.changes.nextVersion === "1.0.0" &&
        goodPreviewBody.changes.replaces === false &&
        goodPreviewBody.changes.declarative === true &&
        goodPreviewBody.pendingJobs >= 1,
      `good preview mismatch: ${JSON.stringify(goodPreviewBody)}`,
    );

    // Explicit intent + idempotency required for install.
    const installNoHeaders = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      body: { manifest: v1Manifest, trust: "untrusted" },
    });
    expectError(installNoHeaders, 400, "INVALID_REQUEST");
    const installWrongIntent = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-sbp-intent": "wrong", "idempotency-key": `m60a-wrong-${dialect}` },
      body: { manifest: v1Manifest, trust: "untrusted" },
    });
    expectError(installWrongIntent, 400, "INVALID_REQUEST");
    const installKeyV1 = `m60a-ext-v1-${dialect}`;
    const installV1 = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": installKeyV1,
      },
      body: { manifest: v1Manifest, trust: "untrusted" },
    });
    check(installV1.status === 201, `extension install v1 failed: ${installV1.text}`);
    const extensionV1 = extensionResponseSchema.parse(installV1.json).extension;
    check(
      extensionV1.key === "dev-extension" &&
        extensionV1.version === "1.0.0" &&
        extensionV1.trust === "untrusted" &&
        extensionV1.state === "installed" &&
        extensionV1.revision === 1,
      `extension v1 mismatch: ${JSON.stringify(extensionV1)}`,
    );
    const auditAfterV1 = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'extension.installed'",
    );
    check(
      auditAfterV1.length === 1 &&
        parseJson(auditAfterV1[0]?.change).extensionKey === "dev-extension",
      "extension installed audit mismatch",
    );
    const eventAfterV1 = await inspector.query<{
      event_type: string;
      payload: unknown;
      trace: string;
    }>("SELECT event_type, payload, trace FROM outbox WHERE event_type = 'extension.installed'");
    check(
      eventAfterV1.length === 1 &&
        parseJson(eventAfterV1[0]?.payload).extensionKey === "dev-extension" &&
        parseJson(eventAfterV1[0]?.payload).version === "1.0.0" &&
        eventAfterV1[0]?.trace === installV1.response.headers.get("x-trace-id"),
      "extension installed outbox mismatch",
    );
    const installReplay = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": installKeyV1,
      },
      body: { manifest: v1Manifest, trust: "untrusted" },
    });
    check(
      installReplay.status === 201 &&
        extensionResponseSchema.parse(installReplay.json).extension.revision === 1,
      "extension idempotent replay mismatch",
    );
    const countsAfterReplay = await inspector.query<{
      audits: number | string;
      events: number | string;
      extensions: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM audit WHERE action = 'extension.installed') AS audits, (SELECT COUNT(*) FROM outbox WHERE event_type = 'extension.installed') AS events, (SELECT COUNT(*) FROM extension) AS extensions",
    );
    check(
      Number(countsAfterReplay[0]?.audits) === 1 &&
        Number(countsAfterReplay[0]?.events) === 1 &&
        Number(countsAfterReplay[0]?.extensions) === 1,
      "extension replay duplicated writes",
    );
    const installConflict = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": installKeyV1,
      },
      body: { manifest: { ...v1Manifest, version: "1.0.1" }, trust: "untrusted" },
    });
    expectError(installConflict, 409, "IDEMPOTENCY_CONFLICT");
    const incompatibleInstall = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": `m60a-ext-bad-${dialect}`,
      },
      body: { manifest: badManifest, trust: "untrusted" },
    });
    expectError(incompatibleInstall, 400, "EXTENSION_INCOMPATIBLE");
    pass(
      `M60.A ${dialect}: extension preview validated compatibility/scopes, install enforced intent+idempotency with single audit/event and rejected incompatible manifests`,
    );

    // M60-3 failed replacement leaves prior registry and pending job intact.
    const v2Manifest = { ...v1Manifest, version: "2.0.0", description: "Updated extension" };
    if (dialect === "sqlite") {
      await inspector.write(
        "CREATE TRIGGER fail_extension_update BEFORE UPDATE ON extension WHEN NEW.version = '2.0.0' BEGIN SELECT RAISE(ABORT, 'forced extension failure'); END",
      );
    } else {
      await inspector.write(
        "CREATE OR REPLACE FUNCTION fail_extension_fn() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced extension failure'; END $$",
      );
      await inspector.write(
        "CREATE TRIGGER fail_extension_update BEFORE UPDATE ON extension FOR EACH ROW WHEN (NEW.version = '2.0.0') EXECUTE FUNCTION fail_extension_fn()",
      );
    }
    const installKeyV2 = `m60a-ext-v2-${dialect}`;
    const failedV2 = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": installKeyV2,
      },
      body: { manifest: v2Manifest, trust: "untrusted" },
    });
    expectError(failedV2, 500, "INTERNAL_ERROR");
    const extensionAfterFailure = await inspector.query<{
      key: string;
      version: string;
      revision: number | string;
    }>("SELECT key, version, revision FROM extension WHERE key = 'dev-extension'");
    check(
      extensionAfterFailure.length === 1 &&
        extensionAfterFailure[0]?.version === "1.0.0" &&
        Number(extensionAfterFailure[0]?.revision) === 1,
      "failed extension install changed registry",
    );
    const countsAfterFailure = await inspector.query<{
      audits: number | string;
      events: number | string;
      refs: number | string;
      idem: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM audit WHERE action = 'extension.installed') AS audits, (SELECT COUNT(*) FROM outbox WHERE event_type = 'extension.installed') AS events, (SELECT COUNT(*) FROM developer_trace_ref WHERE delivery_key = 'extension:dev-extension') AS refs, (SELECT COUNT(*) FROM developer_idempotency) AS idem",
    );
    check(
      Number(countsAfterFailure[0]?.audits) === 1 &&
        Number(countsAfterFailure[0]?.events) === 1 &&
        Number(countsAfterFailure[0]?.refs) === 1 &&
        Number(countsAfterFailure[0]?.idem) === 2,
      `failed install left partial writes: ${JSON.stringify(countsAfterFailure[0])}`,
    );
    const pendingJobAfter = await inspector.query<{
      state: string;
      attempt: number | string;
      fence: number | string;
      updated_at: number | string;
    }>("SELECT state, attempt, fence, updated_at FROM job WHERE id = ?", [pendingJobId]);
    check(
      pendingJobAfter[0]?.state === pendingJobBefore[0]?.state &&
        Number(pendingJobAfter[0]?.attempt) === Number(pendingJobBefore[0]?.attempt) &&
        Number(pendingJobAfter[0]?.fence) === Number(pendingJobBefore[0]?.fence) &&
        Number(pendingJobAfter[0]?.updated_at) === Number(pendingJobBefore[0]?.updated_at),
      `failed install altered pending job: ${JSON.stringify(pendingJobAfter[0])}`,
    );
    if (dialect === "sqlite") {
      await inspector.write("DROP TRIGGER fail_extension_update");
    } else {
      await inspector.write("DROP TRIGGER fail_extension_update ON extension");
      await inspector.write("DROP FUNCTION fail_extension_fn()");
    }
    const retryV2 = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": installKeyV2,
      },
      body: { manifest: v2Manifest, trust: "untrusted" },
    });
    check(retryV2.status === 201, `extension v2 retry failed: ${retryV2.text}`);
    const extensionV2 = extensionResponseSchema.parse(retryV2.json).extension;
    check(
      extensionV2.version === "2.0.0" && extensionV2.revision === 2,
      "extension v2 result mismatch",
    );
    const latestEvent = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'extension.installed' ORDER BY occurred_at DESC, id DESC LIMIT 1",
    );
    check(
      parseJson(latestEvent[0]?.payload).version === "2.0.0" &&
        parseJson(latestEvent[0]?.payload).previousVersion === "1.0.0",
      "extension v2 event mismatch",
    );
    const extensionsList = extensionListResponseSchema.parse(
      (await req(base, "/api/v1/developer/extensions", { cookie: ownerCookie })).json,
    );
    check(
      extensionsList.extensions.length === 1 &&
        extensionsList.extensions[0]?.version === "2.0.0" &&
        extensionsList.extensions[0]?.revision === 2,
      "extension list mismatch",
    );
    pass(
      `M60.A ${dialect}: failed extension install rolled back registry/audit/event/trace/idempotency, left pending job intact, retry succeeded at revision 2`,
    );

    // Revoke restricted client immediately and audit without secrets.
    const revokeKey = `m60a-client-revoke-${dialect}`;
    const revoke = await req(base, `/api/v1/developer/clients/${clientId}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.client.revoke",
        "idempotency-key": revokeKey,
      },
      body: {},
    });
    check(revoke.status === 200, `client revoke failed: ${revoke.text}`);
    const revoked = developerClientSummaryResponseSchema.parse(revoke.json).client;
    check(revoked.id === clientId && revoked.revokedAt !== null, "client not revoked");
    check(!revoke.text.includes(clientSecret), "revoke response leaked secret");
    const revokeReplay = await req(base, `/api/v1/developer/clients/${clientId}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.client.revoke",
        "idempotency-key": revokeKey,
      },
      body: {},
    });
    check(
      revokeReplay.status === 200 &&
        developerClientSummaryResponseSchema.parse(revokeReplay.json).client.revokedAt ===
          revoked.revokedAt,
      "revoke idempotent replay mismatch",
    );
    const revokeAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'developer.client_revoked'",
    );
    check(Number(revokeAudit[0]?.count) === 1, "client revoke audit count mismatch");
    expectError(
      await req(base, "/api/v1/developer/operations", {
        headers: { authorization: `Bearer ${clientSecret}` },
      }),
      401,
      "UNAUTHENTICATED",
    );
    const sensitiveAuditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action IN ('developer.client_created', 'developer.client_revoked', 'extension.installed')",
    );
    const sensitiveAuditText = sensitiveAuditRows
      .map((row) => `${row.action}:${JSON.stringify(row.change)}`)
      .join(" ");
    check(
      sensitiveAuditRows.length === 4 &&
        !sensitiveAuditText.includes(clientSecret) &&
        !sensitiveAuditText.includes(PROVIDER_SECRET) &&
        !sensitiveAuditText.includes(webhookSecret) &&
        !sensitiveAuditText.includes("private@example.test"),
      `developer audit leaked sensitive values: ${sensitiveAuditText}`,
    );
    pass(
      `M60.A ${dialect}: revoked client token stopped immediately, revoke audited once, developer audit values redacted`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedExtensions = extensionListResponseSchema.parse(
      (await req(base, "/api/v1/developer/extensions", { cookie: ownerCookie })).json,
    );
    check(
      reloadedExtensions.extensions.length === 1 &&
        reloadedExtensions.extensions[0]?.version === "2.0.0" &&
        reloadedExtensions.extensions[0]?.state === "installed",
      "extension registry did not persist",
    );
    const reloadedClients = developerClientListResponseSchema.parse(
      (await req(base, "/api/v1/developer/clients", { cookie: ownerCookie })).json,
    );
    check(
      reloadedClients.clients.length === 1 && reloadedClients.clients[0]?.revokedAt !== null,
      "revoked client did not persist",
    );
    const reloadedTrace = await req(base, `/api/v1/developer/traces/${deliveryTrace}`, {
      cookie: ownerCookie,
    });
    check(
      reloadedTrace.status === 200 &&
        developerTraceResponseSchema.parse(reloadedTrace.json).deliveries[0]?.disposition ===
          "delivered" &&
        !reloadedTrace.text.includes(webhookSecret) &&
        !reloadedTrace.text.includes(PROVIDER_SECRET),
      "trace inspector did not persist redacted result",
    );
    const jobPersisted = await inspector.query<{ state: string }>(
      "SELECT state FROM job WHERE id = ?",
      [pendingJobId],
    );
    check(jobPersisted[0]?.state === "pending", "pending job did not survive restart");
    pass(
      `M60.A ${dialect}: extension registry, revoked client, redacted trace and pending job persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M60.A checks passed\n");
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
