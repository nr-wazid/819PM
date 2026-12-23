#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  bookingConfirmResponseSchema,
  bookingHoldCreateResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  locationResponseSchema,
  queueBranchDisplayResponseSchema,
  queueCallNextResponseSchema,
  queueCheckinLinkCreateResponseSchema,
  queueSnapshotResponseSchema,
  queueTicketCreateResponseSchema,
  queueTicketStateResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M18B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};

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
  run(sqlText: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path);
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return db.query(sqlText).all(...params) as T[];
    },
    async run(sqlText: string, params: unknown[] = []) {
      db.query(sqlText).run(...params);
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
    async query<T>(sqlText: string, params: unknown[] = []) {
      return (await pool.query(convert(sqlText), params)).rows as T[];
    },
    async run(sqlText: string, params: unknown[] = []) {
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
const workDir = mkdtempSync(join(WORK_DIR, "m18b-"));
const cleanupPaths: string[] = [];
let databaseCounter = 0;

interface DbFixture {
  env: Record<string, string>;
  inspector: Inspector;
  handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
  workerArgs: string[];
  workerEnv: Record<string, string>;
}
async function createDb(dialect: "sqlite" | "postgres"): Promise<DbFixture> {
  databaseCounter += 1;
  if (dialect === "sqlite") {
    const path = join(workDir, `m18b-${databaseCounter}.sqlite`);
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: sqliteInspector(path),
      handle: openSqliteDatabase(path),
      workerArgs: ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m18a", "--once"],
      workerEnv: { ...STORAGE_ENV },
    };
  }
  const name = `svc_m18b_${process.pid}_${databaseCounter}`;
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
    workerArgs: ["--dialect=postgres", "--worker-id=w-m18a", "--once"],
    workerEnv: { DATABASE_URL: target, ...STORAGE_ENV },
  };
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const port = await freePort();
  const env = {
    ...db.env,
    BETTER_AUTH_SECRET: `m18b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m18b-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m18b-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: env.INSTALL_CLAIM_TOKEN },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const noQueueSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `noqueue-m18b-${dialect}@example.test`, password: PASSWORD, name: "No Queue" },
    });
    check(noQueueSignUp.status === 200, `no-queue signup failed: ${noQueueSignUp.text}`);
    const noQueueCookie = cookieHeader(noQueueSignUp.response);

    const signInCheckinPage = await req(base, "/check-in");
    check(
      signInCheckinPage.status === 200 && signInCheckinPage.text.includes("Self check-in"),
      "self check-in page missing",
    );
    const displayPage = await req(base, "/queue");
    check(
      displayPage.status === 200 &&
        displayPage.text.includes("Queue display") &&
        displayPage.text.toLowerCase().includes("branch display"),
      "branch queue display page missing",
    );
    const adminPage = await req(base, "/admin/queue");
    check(adminPage.status === 200 && adminPage.text.includes("Queue"), "admin queue page missing");
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/check-in"),
      "self check-in nav link missing",
    );

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Queue Branch Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const locationResponse = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "Main Studio", zone: "UTC", address: { line1: "1 Main", city: "Metro" } },
    });
    check(locationResponse.status === 201, `location create failed: ${locationResponse.text}`);
    const location = locationResponseSchema.parse(locationResponse.json).location;
    const week = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "09:00", end: "17:00" }],
    }));
    const hoursResponse = await req(base, `/api/v1/locations/${location.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week, exceptions: [], zone: "UTC" },
    });
    check(hoursResponse.status === 200, `hours save failed: ${hoursResponse.text}`);
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Consults", position: 1 },
        })
      ).json,
    ).category;
    const service = catalogServiceResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/services", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            categoryId: category.id,
            title: "Consultation",
            kind: "service",
            pricing: "fixed",
            durationMin: 60,
            beforeMin: 10,
            afterMin: 5,
            bookable: true,
          },
        })
      ).json,
    ).service;
    const offeringResponse = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${location.id}`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { amount: 5000, currency: "USD", visible: true },
      },
    );
    check(offeringResponse.status === 200, `offering failed: ${offeringResponse.text}`);
    async function createResource(kind: "staff" | "room", name: string) {
      const response = await req(base, "/api/v1/resources", {
        method: "POST",
        cookie: ownerCookie,
        body: { kind, name, locationId: location.id, capacity: 1 },
      });
      check(response.status === 201, `resource ${name} failed: ${response.text}`);
      return resourceResponseSchema.parse(response.json).resource;
    }
    const staffA = await createResource("staff", "Practitioner A");
    const roomA = await createResource("room", "Room A");
    const qualification = await req(base, `/api/v1/resources/${staffA.id}/qualifications`, {
      method: "POST",
      cookie: ownerCookie,
      body: { serviceId: service.id },
    });
    check(qualification.status === 201, `qualification failed: ${qualification.text}`);
    resourceQualificationResponseSchema.parse(qualification.json);
    const requirements = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${location.id}/requirements`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          requirements: [
            { kind: "staff", units: 1 },
            { kind: "room", units: 1 },
          ],
        },
      },
    );
    check(requirements.status === 200, `requirements failed: ${requirements.text}`);
    const baseRule = {
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      start: "09:00",
      end: "17:00",
      effectiveFrom: "2027-01-01",
      effectiveTo: "2027-12-31",
    };
    for (const resourceId of [staffA.id, roomA.id]) {
      const roster = await req(base, `/api/v1/resources/${resourceId}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { zone: "UTC", rules: [baseRule] },
      });
      check(roster.status === 200, `roster save failed: ${roster.text}`);
      resourceRosterResponseSchema.parse(roster.json);
    }
    async function createConfirmedBooking(start: number, email: string, key: string) {
      const holdResponse = await req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `m18b-${key}-${dialect}` },
        body: {
          locationId: location.id,
          serviceId: service.id,
          start,
          contact: { display: `Guest ${key}`, email },
        },
      });
      check(holdResponse.status === 201, `${key} hold failed: ${holdResponse.text}`);
      const hold = bookingHoldCreateResponseSchema.parse(holdResponse.json);
      const confirmResponse = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
        method: "POST",
        body: { contactProof: hold.ownerKey, termsVersion: 1 },
      });
      check(confirmResponse.status === 201, `${key} confirm failed: ${confirmResponse.text}`);
      return bookingConfirmResponseSchema.parse(confirmResponse.json);
    }
    const bookingA = await createConfirmedBooking(
      Date.UTC(2027, 2, 5, 10, 0, 0),
      `guest-a-m18b-${dialect}@example.test`,
      "booking-a",
    );
    const bookingB = await createConfirmedBooking(
      Date.UTC(2027, 2, 5, 13, 0, 0),
      `guest-b-m18b-${dialect}@example.test`,
      "booking-b",
    );

    async function createCheckinLink(bookingId: string) {
      return req(base, `/api/v1/bookings/${bookingId}/checkin-link`, {
        method: "POST",
        cookie: ownerCookie,
        body: { expiresInMinutes: 60 },
      });
    }
    async function publicCheckin(actionToken: string) {
      return req(base, "/api/v1/public/queue/check-in", {
        method: "POST",
        body: { actionToken },
      });
    }
    expectError(
      await req(base, `/api/v1/bookings/${bookingA.bookingId}/checkin-link`, {
        method: "POST",
        body: {},
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, `/api/v1/bookings/${bookingA.bookingId}/checkin-link`, {
        method: "POST",
        cookie: noQueueCookie,
        body: {},
      }),
      403,
      "FORBIDDEN",
    );

    // Expired, cancelled and revoked/invalid links cannot create tickets.
    const expiredLinkResponse = await createCheckinLink(bookingB.bookingId);
    check(
      expiredLinkResponse.status === 201,
      `expired link create failed: ${expiredLinkResponse.text}`,
    );
    const expiredLink = queueCheckinLinkCreateResponseSchema.parse(expiredLinkResponse.json);
    await db.inspector.run("UPDATE portal_access_grant SET expires_at = ? WHERE id = ?", [
      Date.now() - 1000,
      expiredLink.grantId,
    ]);
    expectError(await publicCheckin(expiredLink.actionToken), 409, "QUEUE_CHECKIN_EXPIRED");
    const cancelledLinkResponse = await createCheckinLink(bookingB.bookingId);
    check(
      cancelledLinkResponse.status === 201,
      `cancelled link create failed: ${cancelledLinkResponse.text}`,
    );
    const cancelledLink = queueCheckinLinkCreateResponseSchema.parse(cancelledLinkResponse.json);
    const cancelB = await req(base, `/api/v1/bookings/${bookingB.bookingId}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: { reason: "self check-in cancelled test" },
    });
    check(cancelB.status === 200, `cancel B failed: ${cancelB.text}`);
    expectError(await publicCheckin(cancelledLink.actionToken), 409, "QUEUE_STATE_CONFLICT");
    expectError(
      await req(base, `/api/v1/bookings/${bookingB.bookingId}/checkin-link`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "BOOKING_STATE_CONFLICT",
    );
    expectError(
      await publicCheckin("not-a-real-checkin-token-0123456789"),
      403,
      "QUEUE_CHECKIN_INVALID",
    );

    // Valid single-use self check-in creates one ticket and marks grant used.
    const linkAResponse = await createCheckinLink(bookingA.bookingId);
    check(linkAResponse.status === 201, `link A create failed: ${linkAResponse.text}`);
    const linkA = queueCheckinLinkCreateResponseSchema.parse(linkAResponse.json);
    check(
      linkA.bookingId === bookingA.bookingId &&
        linkA.actionToken.length >= 32 &&
        linkA.expiresAt > Date.now(),
      `link A mismatch: ${JSON.stringify(linkA)}`,
    );
    const grantRows = await db.inspector.query<{
      subject: string;
      resource_key: string;
      actions: unknown;
      token_hash: string;
      used_at: number | string | null;
      revoked_at: number | string | null;
    }>(
      "SELECT subject, resource_key, actions, token_hash, used_at, revoked_at FROM portal_access_grant WHERE id = ?",
      [linkA.grantId],
    );
    const grantActions = grantRows[0]?.actions;
    const grantActionsParsed =
      typeof grantActions === "string" ? JSON.parse(grantActions) : grantActions;
    check(
      grantRows[0]?.subject === `booking:${bookingA.bookingId}` &&
        grantRows[0]?.resource_key === `booking:${bookingA.bookingId}` &&
        Array.isArray(grantActionsParsed) &&
        grantActionsParsed.join(",") === "queue.checkin" &&
        grantRows[0]?.token_hash !== linkA.actionToken &&
        String(grantRows[0]?.token_hash ?? "").length === 64 &&
        grantRows[0]?.used_at === null,
      `check-in grant persistence mismatch: ${JSON.stringify(grantRows)}`,
    );
    const checkinAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'queue.checkin_link_created' AND target_key = ?",
      [`portal_access_grant:${linkA.grantId}`],
    );
    check(
      checkinAudit.length === 1 &&
        !JSON.stringify(parseJson(checkinAudit[0]?.change)).includes(linkA.actionToken) &&
        !JSON.stringify(parseJson(checkinAudit[0]?.change)).includes(
          String(grantRows[0]?.token_hash ?? ""),
        ),
      "check-in link audit leaked token/hash",
    );
    const selfCheckin = await publicCheckin(linkA.actionToken);
    check(selfCheckin.status === 201, `self check-in failed: ${selfCheckin.text}`);
    const selfTicket = queueTicketCreateResponseSchema.parse(selfCheckin.json);
    check(
      selfTicket.ticket.number === 1 &&
        selfTicket.ticket.bookingId === bookingA.bookingId &&
        selfTicket.ticket.state === "waiting" &&
        selfTicket.ticket.contactId !== null,
      `self check-in ticket mismatch: ${JSON.stringify(selfTicket)}`,
    );
    const usedGrant = await db.inspector.query<{ used_at: number | string | null }>(
      "SELECT used_at FROM portal_access_grant WHERE id = ?",
      [linkA.grantId],
    );
    check(usedGrant[0]?.used_at !== null, "self check-in did not mark grant used");
    expectError(await publicCheckin(linkA.actionToken), 409, "QUEUE_CHECKIN_USED");
    const ticketCountOne = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM queue_ticket",
    );
    const ticketCreatedAudits = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'queue.ticket_created'",
    );
    check(
      Number(ticketCountOne[0]?.count) === 1 && Number(ticketCreatedAudits[0]?.count) === 1,
      "reused check-in link created another ticket",
    );
    const revokedLinkResponse = await createCheckinLink(bookingA.bookingId);
    check(
      revokedLinkResponse.status === 201,
      `revoked link create failed: ${revokedLinkResponse.text}`,
    );
    const revokedLink = queueCheckinLinkCreateResponseSchema.parse(revokedLinkResponse.json);
    const revokeGrant = await req(
      base,
      `/api/v1/portal/links/invites/${revokedLink.grantId}/revoke`,
      { method: "POST", cookie: ownerCookie },
    );
    check(revokeGrant.status === 200, `revoke check-in grant failed: ${revokeGrant.text}`);
    expectError(await publicCheckin(revokedLink.actionToken), 403, "QUEUE_CHECKIN_REVOKED");
    const existingLinkResponse = await createCheckinLink(bookingA.bookingId);
    check(
      existingLinkResponse.status === 201,
      `existing link create failed: ${existingLinkResponse.text}`,
    );
    const existingLink = queueCheckinLinkCreateResponseSchema.parse(existingLinkResponse.json);
    const existingCheckin = await publicCheckin(existingLink.actionToken);
    check(
      existingCheckin.status === 200,
      `existing ticket self check-in failed: ${existingCheckin.text}`,
    );
    const existingTicket = queueTicketCreateResponseSchema.parse(existingCheckin.json);
    check(
      existingTicket.ticket.id === selfTicket.ticket.id &&
        existingTicket.ticket.number === 1 &&
        existingTicket.ticket.bookingId === bookingA.bookingId,
      "new link opened a second ticket for an already checked-in booking",
    );
    const ticketCountAfterExisting = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM queue_ticket",
    );
    check(
      Number(ticketCountAfterExisting[0]?.count) === 1,
      "existing-booking check-in duplicated ticket",
    );
    const selfCheckinAudits = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'queue.self_checkin_used'",
    );
    check(Number(selfCheckinAudits[0]?.count) === 2, "self check-in used audit count mismatch");
    pass(
      `M18.B-1 ${dialect}: hashed single-use check-in grants enforced expiry/revocation/cancellation/invalid guards; valid self check-in created one ticket; reuse failed; new link returned existing ticket without duplicating`,
    );

    // Recall called and skipped tickets; stale versions fail and call-next reuses same number.
    const snapshotResponse = await req(base, `/api/v1/locations/${location.id}/queue`, {
      cookie: ownerCookie,
    });
    check(snapshotResponse.status === 200, `snapshot failed: ${snapshotResponse.text}`);
    const snapshot = queueSnapshotResponseSchema.parse(snapshotResponse.json);
    check(
      snapshot.tickets.length === 1 && snapshot.tickets[0]?.number === 1,
      `queue snapshot mismatch: ${JSON.stringify(snapshot)}`,
    );
    const callResponse = await req(base, `/api/v1/locations/${location.id}/call-next`, {
      method: "POST",
      cookie: ownerCookie,
      body: { queueVersion: snapshot.version },
    });
    check(callResponse.status === 200, `call-next failed: ${callResponse.text}`);
    const called = queueCallNextResponseSchema.parse(callResponse.json);
    check(
      called.ticketId === selfTicket.ticket.id && called.number === 1,
      `call-next recipient mismatch: ${JSON.stringify(called)}`,
    );
    const staleRecall = await req(base, `/api/v1/tickets/${selfTicket.ticket.id}/recall`, {
      method: "POST",
      cookie: ownerCookie,
      body: { queueVersion: snapshot.version, reason: "stale" },
    });
    expectError(staleRecall, 409, "QUEUE_VERSION_CONFLICT");
    const detailBeforeRecall = await db.inspector.query<{
      called_at: number | string | null;
      revision: number | string;
    }>("SELECT called_at, revision FROM queue_ticket WHERE id = ?", [selfTicket.ticket.id]);
    const recallCalled = await req(base, `/api/v1/tickets/${selfTicket.ticket.id}/recall`, {
      method: "POST",
      cookie: ownerCookie,
      body: { queueVersion: called.version, reason: "name not heard" },
    });
    check(recallCalled.status === 200, `recall called failed: ${recallCalled.text}`);
    const recalledCalled = queueTicketStateResponseSchema.parse(recallCalled.json);
    check(
      recalledCalled.ticket.state === "called" &&
        recalledCalled.ticket.calledAt !== null &&
        Number(recalledCalled.ticket.revision) > Number(detailBeforeRecall[0]?.revision) &&
        recalledCalled.version === called.version + 1,
      `called recall mismatch: ${JSON.stringify(recalledCalled)}`,
    );
    const skipResponse = await req(base, `/api/v1/tickets/${selfTicket.ticket.id}/state`, {
      method: "POST",
      cookie: ownerCookie,
      body: { state: "skipped", queueVersion: recalledCalled.version, reason: "step away" },
    });
    check(skipResponse.status === 200, `skip failed: ${skipResponse.text}`);
    const skipped = queueTicketStateResponseSchema.parse(skipResponse.json);
    check(
      skipped.ticket.state === "skipped" && skipped.ticket.completedAt !== null,
      "skip state mismatch",
    );
    const recallSkipped = await req(base, `/api/v1/tickets/${selfTicket.ticket.id}/recall`, {
      method: "POST",
      cookie: ownerCookie,
      body: { queueVersion: skipped.version, reason: "returned to waiting area" },
    });
    check(recallSkipped.status === 200, `recall skipped failed: ${recallSkipped.text}`);
    const recalledSkipped = queueTicketStateResponseSchema.parse(recallSkipped.json);
    check(
      recalledSkipped.ticket.state === "waiting" &&
        recalledSkipped.ticket.calledAt === null &&
        recalledSkipped.ticket.completedAt === null &&
        recalledSkipped.version === skipped.version + 1,
      `skipped recall mismatch: ${JSON.stringify(recalledSkipped)}`,
    );
    const recallAudits = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'queue.recalled' ORDER BY at, id",
    );
    const recallChanges = recallAudits.map((row) => parseJson<Record<string, unknown>>(row.change));
    check(
      recallChanges.length === 2 &&
        recallChanges.every((change) => change.override === true && change.hasReason === true) &&
        recallChanges[0]?.fromState === "called" &&
        recallChanges[0]?.toState === "called" &&
        recallChanges[1]?.fromState === "skipped" &&
        recallChanges[1]?.toState === "waiting" &&
        !JSON.stringify(recallChanges).includes("name not heard") &&
        !JSON.stringify(recallChanges).includes("returned to waiting area"),
      `recall audit mismatch: ${JSON.stringify(recallChanges)}`,
    );
    const recallEvents = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'queue.recalled' ORDER BY stream_sequence",
    );
    const recallPayload = parseJson<Record<string, unknown>>(recallEvents[0]?.payload);
    check(
      recallEvents.length === 2 &&
        Object.keys(recallPayload).sort().join(",") === "locationId,ticketId" &&
        recallPayload.ticketId === selfTicket.ticket.id &&
        recallPayload.locationId === location.id,
      `recall outbox mismatch: ${JSON.stringify(recallEvents)}`,
    );
    const finalCallResponse = await req(base, `/api/v1/locations/${location.id}/call-next`, {
      method: "POST",
      cookie: ownerCookie,
      body: { queueVersion: recalledSkipped.version },
    });
    check(finalCallResponse.status === 200, `final call-next failed: ${finalCallResponse.text}`);
    const finalCall = queueCallNextResponseSchema.parse(finalCallResponse.json);
    check(
      finalCall.ticketId === selfTicket.ticket.id && finalCall.number === 1,
      `recalled ticket was not called with same number: ${JSON.stringify(finalCall)}`,
    );
    const ticketCountAfterRecall = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM queue_ticket",
    );
    check(Number(ticketCountAfterRecall[0]?.count) === 1, "recall created a duplicate ticket");
    pass(
      `M18.B-2 ${dialect}: stale recall rejected; called recall updated call time, skipped recall returned to waiting, audits redacted, outbox emitted and call-next reused the same ticket/number`,
    );

    // Branch display with multiple locations, numbers only.
    const branchLocationResponse = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Branch Two",
        zone: "America/Chicago",
        address: { line1: "2 Branch", city: "Metro" },
      },
    });
    check(
      branchLocationResponse.status === 201,
      `branch location create failed: ${branchLocationResponse.text}`,
    );
    const branchLocation = locationResponseSchema.parse(branchLocationResponse.json).location;
    const branchTicketResponse = await req(base, `/api/v1/locations/${branchLocation.id}/tickets`, {
      method: "POST",
      cookie: ownerCookie,
      body: { contact: { display: "Branch Visitor", phone: "+15550100066" } },
    });
    check(
      branchTicketResponse.status === 201,
      `branch check-in failed: ${branchTicketResponse.text}`,
    );
    const branchTicket = queueTicketCreateResponseSchema.parse(branchTicketResponse.json);
    check(
      branchTicket.ticket.number === 1 && branchTicket.ticket.state === "waiting",
      `branch ticket mismatch: ${JSON.stringify(branchTicket)}`,
    );
    const branchDisplayResponse = await req(
      base,
      `/api/v1/public/queue-branch?locationIds=${location.id},${branchLocation.id}`,
    );
    check(
      branchDisplayResponse.status === 200,
      `branch display failed: ${branchDisplayResponse.text}`,
    );
    const branchDisplay = queueBranchDisplayResponseSchema.parse(branchDisplayResponse.json);
    check(
      branchDisplayResponse.response.headers.get("cache-control") === "no-store" &&
        branchDisplay.locations.length === 2 &&
        branchDisplay.locations[0]?.locationId === location.id &&
        branchDisplay.locations[0]?.locationName === "Main Studio" &&
        branchDisplay.locations[0]?.tickets.some(
          (ticket) => ticket.number === 1 && ticket.state === "called",
        ) &&
        branchDisplay.locations[1]?.locationId === branchLocation.id &&
        branchDisplay.locations[1]?.locationName === "Branch Two" &&
        branchDisplay.locations[1]?.tickets.length === 1 &&
        branchDisplay.locations[1]?.tickets[0]?.number === 1 &&
        !branchDisplayResponse.text.includes("Branch Visitor") &&
        !branchDisplayResponse.text.includes("+15550100066") &&
        !branchDisplayResponse.text.includes(bookingA.bookingId) &&
        !branchDisplayResponse.text.includes("contactId") &&
        !branchDisplayResponse.text.includes("bookingId"),
      `branch display mismatch/leak: ${branchDisplayResponse.text}`,
    );
    expectError(
      await req(base, "/api/v1/public/queue-branch?locationIds=missing-location"),
      404,
      "LOCATION_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/public/queue-branch?locationIds=${location.id},${location.id}`),
      400,
      "INVALID_REQUEST",
    );
    expectError(await req(base, "/api/v1/public/queue-branch"), 400, "INVALID_REQUEST");
    expectError(
      await req(base, `/api/v1/public/queue-branch?locationIds=${location.id}&day=bad-date`),
      400,
      "INVALID_REQUEST",
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 62, "schema level 62 not recorded");
    pass(
      `M18.B-3 ${dialect}: branch display returned active ticket numbers/states for two locations with no-store/no personal data and rejected missing/duplicate/invalid requests; schema 62 preserved`,
    );
  } finally {
    await server.stop();
    await db.handle.close();
    await db.inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M18.B checks passed\n");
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
