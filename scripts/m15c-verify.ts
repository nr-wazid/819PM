#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  calendarSyncConnectRequestSchema,
  calendarSyncDeleteResponseSchema,
  calendarSyncListResponseSchema,
  calendarSyncResponseSchema,
  calendarSyncResultSchema,
  claimOwnerResponseSchema,
  connectionSummarySchema,
  locationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M15C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson<T = Record<string, unknown>>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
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
  const convert = (s: string) => {
    let i = 0;
    return s.replaceAll("?", () => `$${++i}`);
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
function setCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
}
function cookieHeader(response: Response): string {
  return setCookies(response)
    .map((raw) => raw.split(";")[0] ?? "")
    .filter((pair) => pair.length > 0)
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
const workDir = mkdtempSync(join(WORK_DIR, "m15c-"));
const cleanupPaths: string[] = [];
let databaseCounter = 0;

interface DbFixture {
  env: Record<string, string>;
  inspector: Inspector;
  handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
}
async function createDb(dialect: "sqlite" | "postgres"): Promise<DbFixture> {
  databaseCounter += 1;
  if (dialect === "sqlite") {
    const path = join(workDir, `m15c-${databaseCounter}.sqlite`);
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: sqliteInspector(path),
      handle: openSqliteDatabase(path),
    };
  }
  const name = `svc_m15c_${process.pid}_${databaseCounter}`;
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
  return {
    env: { DB_DIALECT: "postgres", DATABASE_URL: target },
    inspector: pgInspector(target),
    handle: openPostgresDatabase(target),
  };
}

interface ProviderState {
  googleItems: Array<Record<string, unknown>>;
  outlookItems: Array<Record<string, unknown>>;
  failGoogle: boolean;
  failOutlook: boolean;
  authHeaders: Array<{
    path: string;
    authorization: string | undefined;
    prefer: string | undefined;
  }>;
}
async function startFakeProviders(): Promise<{
  url: string;
  state: ProviderState;
  stop(): Promise<void>;
}> {
  const state: ProviderState = {
    googleItems: [],
    outlookItems: [],
    failGoogle: false,
    failOutlook: false,
    authHeaders: [],
  };
  const server: HttpServer = createHttpServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    state.authHeaders.push({
      path: url.pathname,
      authorization: request.headers.authorization,
      prefer: typeof request.headers.prefer === "string" ? request.headers.prefer : undefined,
    });
    const json = (status: number, body: unknown) => {
      response.statusCode = status;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(body));
    };
    if (!request.headers.authorization?.startsWith("Bearer ")) {
      json(401, { error: "unauthorized" });
      return;
    }
    if (url.pathname === "/calendar/v3/calendars/primary") {
      json(200, { id: "primary" });
      return;
    }
    if (url.pathname === "/calendar/v3/calendars/primary/events") {
      if (state.failGoogle) {
        json(503, { error: "unavailable" });
        return;
      }
      json(200, { items: state.googleItems });
      return;
    }
    if (url.pathname === "/v1.0/me/calendars") {
      json(200, { value: [{ id: "primary" }] });
      return;
    }
    if (url.pathname === "/v1.0/me/calendars/primary/calendarView") {
      if (state.failOutlook) {
        json(503, { error: "unavailable" });
        return;
      }
      json(200, { value: state.outlookItems });
      return;
    }
    json(404, { error: "not_found" });
  });
  const port = await freePort();
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", () => resolve()));
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    async stop() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const providers = await startFakeProviders();
  const port = await freePort();
  const server = await startServer(
    {
      ...db.env,
      BETTER_AUTH_SECRET: `m15c-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m15c-claim-${dialect}-${process.pid}`,
      ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: `owner-m15c-${dialect}@example.test`,
        credential: PASSWORD,
        claimProof: `m15c-claim-${dialect}-${process.pid}`,
      },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: `owner-m15c-${dialect}@example.test`, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    const noAccessSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `noaccess-m15c-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Access",
      },
    });
    check(noAccessSignUp.status === 200, `no-access signup failed: ${noAccessSignUp.text}`);
    const noAccessCookie = cookieHeader(noAccessSignUp.response);

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Calendar Biz ${dialect}`, locale: "en", currency: "GBP", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const locationResponse = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "Main", zone: "UTC", address: { line1: "1 Street", city: "London" } },
    });
    check(locationResponse.status === 201, `location create failed: ${locationResponse.text}`);
    const location = locationResponseSchema.parse(locationResponse.json).location;
    const resourceResponse = await req(base, "/api/v1/resources", {
      method: "POST",
      cookie: ownerCookie,
      body: { kind: "staff", name: "Calendar Staff", locationId: location.id },
    });
    check(resourceResponse.status === 201, `resource create failed: ${resourceResponse.text}`);
    const resource = resourceResponseSchema.parse(resourceResponse.json).resource;

    async function createCalendarConnection(
      provider: "google" | "outlook",
      secret: string,
    ): Promise<{ id: string; token: string }> {
      const response = await req(base, "/api/v1/connections", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          kind: "calendar",
          provider,
          label: `${provider} calendar`,
          config: { baseUrl: providers.url },
          scopes: ["calendar.read"],
          secret,
        },
      });
      check(response.status === 201, `${provider} connection failed: ${response.text}`);
      const connection = connectionSummarySchema.parse(response.json);
      const testResponse = await req(base, `/api/v1/connections/${connection.id}/test`, {
        method: "POST",
        cookie: ownerCookie,
        headers: {
          "x-sbp-intent": "integration.test",
          "idempotency-key": `m15c-${provider}-${dialect}`,
        },
        body: {},
      });
      check(
        testResponse.status === 200,
        `${provider} connection test failed: ${testResponse.text}`,
      );
      const tested = testResponse.json as { state?: string; capabilities?: string[] };
      check(
        tested.state === "connected" && tested.capabilities?.includes("calendar.read") === true,
        `provider test mismatch: ${testResponse.text}`,
      );
      return { id: connection.id, token: secret };
    }
    const googleConnection = await createCalendarConnection("google", "google-token");
    const outlookConnection = await createCalendarConnection("outlook", "outlook-token");
    check(googleConnection.token === "google-token", "token fixture");

    const manualStart = Date.UTC(2027, 1, 1, 8, 0, 0);
    const roster = await req(base, `/api/v1/resources/${resource.id}/shifts`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        zone: "UTC",
        rules: [
          {
            weekdays: [0, 1, 2, 3, 4, 5, 6],
            start: "00:00",
            end: "23:59",
            effectiveFrom: "2027-01-01",
          },
        ],
        blocks: [
          {
            sourceKey: "manual:visit-1",
            start: manualStart,
            end: manualStart + 30 * 60_000,
          },
        ],
      },
    });
    check(roster.status === 200, `manual roster failed: ${roster.text}`);
    resourceRosterResponseSchema.parse(roster.json);

    expectError(
      await req(base, `/api/v1/resources/${resource.id}/calendars`),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, `/api/v1/resources/${resource.id}/calendars`, { cookie: noAccessCookie }),
      403,
      "FORBIDDEN",
    );
    const googleConnectBody = calendarSyncConnectRequestSchema.parse({
      connectionId: googleConnection.id,
      provider: "google",
      calendarId: "primary",
    });
    const googleConnect = await req(base, `/api/v1/resources/${resource.id}/calendars`, {
      method: "POST",
      cookie: ownerCookie,
      body: googleConnectBody,
    });
    check(googleConnect.status === 201, `google connect failed: ${googleConnect.text}`);
    const googleLink = calendarSyncResponseSchema.parse(googleConnect.json).calendar;
    check(
      googleLink.state === "stale" && googleLink.stale === true,
      "new calendar link should be stale",
    );
    const outlookConnect = await req(base, `/api/v1/resources/${resource.id}/calendars`, {
      method: "POST",
      cookie: ownerCookie,
      body: { connectionId: outlookConnection.id, provider: "outlook", calendarId: "primary" },
    });
    check(outlookConnect.status === 201, `outlook connect failed: ${outlookConnect.text}`);
    const outlookLink = calendarSyncResponseSchema.parse(outlookConnect.json).calendar;
    const listBefore = calendarSyncListResponseSchema.parse(
      (await req(base, `/api/v1/resources/${resource.id}/calendars`, { cookie: ownerCookie })).json,
    );
    check(
      listBefore.calendars.length === 2 && listBefore.calendars.every((entry) => entry.stale),
      "calendar list before sync mismatch",
    );
    pass(
      `M15.C-1 ${dialect}: Google/Outlook provider connections tested and calendar links created with stale initial state and authorization`,
    );

    const event1Start = Date.UTC(2027, 1, 1, 9, 0, 0);
    const event2Start = Date.UTC(2027, 1, 1, 11, 0, 0);
    const googleEvent1 = {
      id: "g-1",
      status: "confirmed",
      start: { dateTime: new Date(event1Start).toISOString() },
      end: { dateTime: new Date(event1Start + 3_600_000).toISOString() },
    };
    const googleEvent2 = {
      id: "g-2",
      status: "confirmed",
      start: { dateTime: new Date(event2Start).toISOString() },
      end: { dateTime: new Date(event2Start + 3_600_000).toISOString() },
    };
    providers.state.googleItems = [
      googleEvent1,
      { ...googleEvent1 },
      googleEvent2,
      {
        id: "g-cancelled",
        status: "cancelled",
        start: { dateTime: new Date(event1Start).toISOString() },
        end: { dateTime: new Date(event1Start + 3_600_000).toISOString() },
      },
      {
        id: "g-transparent",
        transparency: "transparent",
        start: { dateTime: new Date(event1Start).toISOString() },
        end: { dateTime: new Date(event1Start + 3_600_000).toISOString() },
      },
    ];
    const outlookEvent = {
      id: "o-1",
      showAs: "busy",
      start: { dateTime: new Date(Date.UTC(2027, 1, 1, 10, 0, 0)).toISOString(), timeZone: "UTC" },
      end: { dateTime: new Date(Date.UTC(2027, 1, 1, 11, 0, 0)).toISOString(), timeZone: "UTC" },
    };
    providers.state.outlookItems = [
      outlookEvent,
      { ...outlookEvent },
      {
        id: "o-free",
        showAs: "free",
        start: { dateTime: new Date(Date.UTC(2027, 1, 1, 12, 0, 0)).toISOString() },
        end: { dateTime: new Date(Date.UTC(2027, 1, 1, 13, 0, 0)).toISOString() },
      },
    ];
    const googlePrefix = `calendar:${googleConnection.id}:primary:`;
    const outlookPrefix = `calendar:${outlookConnection.id}:primary:`;

    async function syncCalendar(resourceId: string, linkId: string) {
      return req(base, `/api/v1/resources/${resourceId}/calendars/${linkId}/sync`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      });
    }
    async function blockSourceKeys(): Promise<string[]> {
      const rows = await db.inspector.query<{ source_key: string }>(
        "SELECT source_key FROM resource_block WHERE resource_id = ? ORDER BY source_key",
        [resource.id],
      );
      return rows.map((row) => row.source_key);
    }

    const syncGoogle1 = await syncCalendar(resource.id, googleLink.id);
    check(syncGoogle1.status === 200, `google sync failed: ${syncGoogle1.text}`);
    const googleResult1 = calendarSyncResultSchema.parse(syncGoogle1.json);
    check(
      googleResult1.blocks.upserted === 2 &&
        googleResult1.blocks.removed === 0 &&
        googleResult1.blocks.total === 2 &&
        googleResult1.calendar.state === "active" &&
        googleResult1.calendar.stale === false &&
        googleResult1.calendar.lastSyncAt !== null &&
        googleResult1.calendar.lastErrorCode === null,
      `google sync result mismatch: ${JSON.stringify(googleResult1)}`,
    );
    const keysAfterGoogle1 = await blockSourceKeys();
    check(
      keysAfterGoogle1.filter((key) => key.startsWith(googlePrefix)).length === 2 &&
        keysAfterGoogle1.includes("manual:visit-1") &&
        keysAfterGoogle1.includes(`${googlePrefix}g-1:${event1Start}`) &&
        keysAfterGoogle1.includes(`${googlePrefix}g-2:${event2Start}`),
      `google duplicate occurrence not blocked once: ${JSON.stringify(keysAfterGoogle1)}`,
    );
    const syncGoogle2 = await syncCalendar(resource.id, googleLink.id);
    check(syncGoogle2.status === 200, `google repeated sync failed: ${syncGoogle2.text}`);
    const googleResult2 = calendarSyncResultSchema.parse(syncGoogle2.json);
    check(
      googleResult2.blocks.upserted === 2 &&
        googleResult2.blocks.removed === 0 &&
        (await blockSourceKeys()).filter((key) => key.startsWith(googlePrefix)).length === 2,
      "repeated sync duplicated blocks",
    );
    providers.state.googleItems = [googleEvent2];
    const syncGoogle3 = await syncCalendar(resource.id, googleLink.id);
    check(syncGoogle3.status === 200, `google deletion sync failed: ${syncGoogle3.text}`);
    const googleResult3 = calendarSyncResultSchema.parse(syncGoogle3.json);
    const keysAfterGoogleDelete = await blockSourceKeys();
    check(
      googleResult3.blocks.upserted === 1 &&
        googleResult3.blocks.removed === 1 &&
        googleResult3.blocks.total === 1 &&
        keysAfterGoogleDelete.filter((key) => key.startsWith(googlePrefix)).length === 1 &&
        !keysAfterGoogleDelete.includes(`${googlePrefix}g-1:${event1Start}`) &&
        keysAfterGoogleDelete.includes(`${googlePrefix}g-2:${event2Start}`) &&
        keysAfterGoogleDelete.includes("manual:visit-1"),
      `deleted occurrence did not release only its own block: ${JSON.stringify(keysAfterGoogleDelete)}`,
    );
    const syncOutlook = await syncCalendar(resource.id, outlookLink.id);
    check(syncOutlook.status === 200, `outlook sync failed: ${syncOutlook.text}`);
    const outlookResult = calendarSyncResultSchema.parse(syncOutlook.json);
    const keysAfterOutlook = await blockSourceKeys();
    check(
      outlookResult.blocks.upserted === 1 &&
        outlookResult.blocks.removed === 0 &&
        outlookResult.blocks.total === 1 &&
        keysAfterOutlook.includes(`${outlookPrefix}o-1:${Date.UTC(2027, 1, 1, 10, 0, 0)}`) &&
        keysAfterOutlook.includes(`${googlePrefix}g-2:${event2Start}`) &&
        keysAfterOutlook.includes("manual:visit-1"),
      `outlook sync/block isolation mismatch: ${JSON.stringify(keysAfterOutlook)}`,
    );
    const googleAuth = providers.state.authHeaders.filter((entry) =>
      entry.path.includes("/calendar/v3/"),
    );
    const outlookAuth = providers.state.authHeaders.filter((entry) =>
      entry.path.includes("/v1.0/me/"),
    );
    check(
      googleAuth.some((entry) => entry.authorization === "Bearer google-token") &&
        outlookAuth.some((entry) => entry.authorization === "Bearer outlook-token") &&
        outlookAuth.some((entry) => entry.prefer?.includes("UTC") === true),
      "provider bearer credentials/timezone preference not sent",
    );
    pass(
      `M15.C-2 ${dialect}: duplicate busy occurrences blocked once, repeated sync idempotent, deleted occurrence released only its own block; Outlook blocks coexist with Google and manual blocks`,
    );

    providers.state.failGoogle = true;
    const syncFailure = await syncCalendar(resource.id, googleLink.id);
    expectError(syncFailure, 502, "CALENDAR_PROVIDER_FAILED");
    const listAfterFailure = calendarSyncListResponseSchema.parse(
      (await req(base, `/api/v1/resources/${resource.id}/calendars`, { cookie: ownerCookie })).json,
    );
    const googleAfterFailure = listAfterFailure.calendars.find(
      (entry) => entry.id === googleLink.id,
    );
    check(
      googleAfterFailure?.state === "stale" &&
        googleAfterFailure.stale === true &&
        googleAfterFailure.lastErrorCode === "provider_http_error",
      `failed sync stale state mismatch: ${JSON.stringify(listAfterFailure)}`,
    );
    const keysAfterFailure = await blockSourceKeys();
    check(
      keysAfterFailure.includes(`${googlePrefix}g-2:${event2Start}`) &&
        keysAfterFailure.includes(`${outlookPrefix}o-1:${Date.UTC(2027, 1, 1, 10, 0, 0)}`) &&
        keysAfterFailure.includes("manual:visit-1"),
      "failed sync changed existing blocks",
    );
    providers.state.failGoogle = false;
    const syncRecovery = await syncCalendar(resource.id, googleLink.id);
    check(syncRecovery.status === 200, `sync recovery failed: ${syncRecovery.text}`);
    const googleRecovered = calendarSyncResultSchema.parse(syncRecovery.json);
    check(
      googleRecovered.calendar.state === "active" &&
        googleRecovered.calendar.stale === false &&
        googleRecovered.calendar.lastErrorCode === null,
      "sync recovery state mismatch",
    );
    const disconnect = await req(
      base,
      `/api/v1/resources/${resource.id}/calendars/${outlookLink.id}`,
      { method: "DELETE", cookie: ownerCookie },
    );
    check(disconnect.status === 200, `disconnect failed: ${disconnect.text}`);
    const disconnectBody = calendarSyncDeleteResponseSchema.parse(disconnect.json);
    const keysAfterDisconnect = await blockSourceKeys();
    check(
      disconnectBody.removedBlocks === 1 &&
        !keysAfterDisconnect.some((key) => key.startsWith(outlookPrefix)) &&
        keysAfterDisconnect.includes(`${googlePrefix}g-2:${event2Start}`) &&
        keysAfterDisconnect.includes("manual:visit-1"),
      `disconnect block release mismatch: ${JSON.stringify(keysAfterDisconnect)}`,
    );
    const listAfterDisconnect = calendarSyncListResponseSchema.parse(
      (await req(base, `/api/v1/resources/${resource.id}/calendars`, { cookie: ownerCookie })).json,
    );
    check(listAfterDisconnect.calendars.length === 1, "disconnected calendar remained listed");
    const failureAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'resource.calendar_sync_failed'",
    );
    const syncedAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'resource.calendar_synced'",
    );
    const connectedAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'resource.calendar_connected'",
    );
    const disconnectedAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'resource.calendar_disconnected'",
    );
    check(
      Number(failureAudit[0]?.count) === 1 &&
        Number(syncedAudit[0]?.count) === 5 &&
        Number(connectedAudit[0]?.count) === 2 &&
        Number(disconnectedAudit[0]?.count) === 1,
      "calendar audit counts mismatch",
    );
    const calendarOutbox = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'calendar.synced'",
    );
    check(
      calendarOutbox.length === 5 &&
        calendarOutbox.every((row) => {
          const payload = parseJson(row.payload);
          return (
            Object.keys(payload).sort().join(",") ===
              "calendarLinkId,removed,resourceId,upserted" && payload.resourceId === resource.id
          );
        }),
      `calendar.synced outbox mismatch: ${JSON.stringify(calendarOutbox)}`,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 73, "schema level 73 not recorded");
    pass(
      `M15.C-3 ${dialect}: failed provider sync marked stale with error and preserved blocks; recovery succeeded; disconnect released only its own blocks; audit/outbox/schema 73 verified`,
    );
  } finally {
    await server.stop();
    await providers.stop();
    await db.handle.close();
    await db.inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M15.C checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  const issues =
    error !== null && typeof error === "object" && "issues" in error
      ? JSON.stringify((error as { issues: unknown }).issues)
      : "";
  process.stderr.write(`FAIL: ${message} ${issues}\n`);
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
