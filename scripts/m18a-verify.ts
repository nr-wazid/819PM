#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  bookingConfirmResponseSchema,
  bookingDetailResponseSchema,
  bookingHoldCreateResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  locationResponseSchema,
  noticeListResponseSchema,
  queueCallNextResponseSchema,
  queueInvitationAcceptResponseSchema,
  queueInvitationResponseSchema,
  queuePublicDisplayResponseSchema,
  queueSnapshotResponseSchema,
  queueTicketCreateResponseSchema,
  queueTicketStateResponseSchema,
  queueVacancyResponseSchema,
  queueWaitEntryCreateResponseSchema,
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
  process.env.M18A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m18a-"));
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
    const path = join(workDir, `m18a-${databaseCounter}.sqlite`);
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
  const name = `svc_m18a_${process.pid}_${databaseCounter}`;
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
    BETTER_AUTH_SECRET: `m18a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m18a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
    ...STORAGE_ENV,
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  const runWorker = () => {
    const result = spawnSync(process.execPath, [WORKER_CLI, ...db.workerArgs], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: { ...process.env, ...db.workerEnv },
      encoding: "utf8",
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  try {
    const ownerEmail = `owner-m18a-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: ownerEmail,
        credential: PASSWORD,
        claimProof: env.INSTALL_CLAIM_TOKEN,
      },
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
      body: {
        email: `noqueue-m18a-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Queue",
      },
    });
    check(noQueueSignUp.status === 200, `no-queue signup failed: ${noQueueSignUp.text}`);
    const noQueueCookie = cookieHeader(noQueueSignUp.response);

    const ownerRule = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = 'queue.operate'",
    );
    check(Number(ownerRule[0]?.count) === 1, "owner queue.operate rule missing");
    const adminPage = await req(base, "/admin/queue");
    check(adminPage.status === 200 && adminPage.text.includes("Queue"), "admin queue page missing");
    const displayPage = await req(base, "/queue");
    check(
      displayPage.status === 200 && displayPage.text.includes("Queue display"),
      "public queue display page missing",
    );
    const waitlistPage = await req(base, "/waitlist");
    check(
      waitlistPage.status === 200 && waitlistPage.text.includes("Waitlist"),
      "waitlist page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/queue"),
      "queue nav link missing on home page",
    );
    expectError(await req(base, "/api/v1/locations/missing/queue"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/locations/missing/queue", { cookie: noQueueCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/locations/missing/call-next", {
        method: "POST",
        body: { queueVersion: 0 },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/locations/missing/call-next", {
        method: "POST",
        cookie: noQueueCookie,
        body: { queueVersion: 0 },
      }),
      403,
      "FORBIDDEN",
    );

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Queue Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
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
    for (const [resourceId, rules] of [
      [staffA.id, [baseRule]],
      [roomA.id, [baseRule]],
    ] as const) {
      const roster = await req(base, `/api/v1/resources/${resourceId}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { zone: "UTC", rules },
      });
      check(roster.status === 200, `roster save failed: ${roster.text}`);
      resourceRosterResponseSchema.parse(roster.json);
    }

    // Advance booking fixture for M18-1.
    const bookingStart = Date.UTC(2027, 2, 2, 10, 0, 0);
    const holdResponse = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `m18a-advance-${dialect}` },
      body: {
        locationId: location.id,
        serviceId: service.id,
        start: bookingStart,
        contact: {
          display: "Advance Guest",
          email: `advance-${dialect}@example.test`,
        },
      },
    });
    check(holdResponse.status === 201, `advance hold failed: ${holdResponse.text}`);
    const advanceHold = bookingHoldCreateResponseSchema.parse(holdResponse.json);
    const holdConfirm = await req(base, `/api/v1/holds/${advanceHold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: advanceHold.ownerKey, termsVersion: 1 },
    });
    check(holdConfirm.status === 201, `advance confirm failed: ${holdConfirm.text}`);
    const advanceBooking = bookingConfirmResponseSchema.parse(holdConfirm.json);
    const advanceDetail = bookingDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/bookings/${advanceBooking.bookingId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );

    // M18-1: walk-in and advance-booked arrivals receive distinct ordered numbers.
    const checkIn = async (body: Record<string, unknown>) =>
      req(base, `/api/v1/locations/${location.id}/tickets`, {
        method: "POST",
        cookie: ownerCookie,
        body,
      });
    const walkInResponse = await checkIn({
      contact: { display: "Walk-in One", email: `walkin-${dialect}@example.test` },
    });
    check(walkInResponse.status === 201, `walk-in check-in failed: ${walkInResponse.text}`);
    const walkInTicket = queueTicketCreateResponseSchema.parse(walkInResponse.json);
    check(
      walkInTicket.ticket.number === 1 &&
        walkInTicket.ticket.state === "waiting" &&
        walkInTicket.ticket.bookingId === null &&
        walkInTicket.ticket.contactId !== null &&
        walkInTicket.ticket.urgency === 0,
      `walk-in ticket mismatch: ${JSON.stringify(walkInTicket)}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 8));
    const advanceArrival = await checkIn({ bookingId: advanceBooking.bookingId });
    check(advanceArrival.status === 201, `advance check-in failed: ${advanceArrival.text}`);
    const advanceTicket = queueTicketCreateResponseSchema.parse(advanceArrival.json);
    check(
      advanceTicket.ticket.number === 2 &&
        advanceTicket.ticket.bookingId === advanceBooking.bookingId &&
        advanceTicket.ticket.contactId === advanceDetail.booking.contactId &&
        advanceTicket.ticket.state === "waiting",
      `advance arrival ticket mismatch: ${JSON.stringify(advanceTicket)}`,
    );
    const duplicateArrival = await checkIn({ bookingId: advanceBooking.bookingId });
    check(duplicateArrival.status === 200, `duplicate check-in failed: ${duplicateArrival.text}`);
    const duplicateTicket = queueTicketCreateResponseSchema.parse(duplicateArrival.json);
    check(
      duplicateTicket.ticket.id === advanceTicket.ticket.id &&
        duplicateTicket.ticket.number === 2 &&
        duplicateTicket.version === advanceTicket.version,
      "duplicate booking check-in opened another ticket",
    );
    const ticketCountAfterCheckIn = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM queue_ticket",
    );
    check(Number(ticketCountAfterCheckIn[0]?.count) === 2, "duplicate booking check-in persisted");
    await new Promise((resolve) => setTimeout(resolve, 8));
    const urgentResponse = await checkIn({
      contact: {
        display: "Urgent Walk-in",
        phone: dialect === "sqlite" ? "+15550100011" : "+15550100022",
      },
      urgency: 10,
    });
    check(urgentResponse.status === 201, `urgent check-in failed: ${urgentResponse.text}`);
    const urgentTicket = queueTicketCreateResponseSchema.parse(urgentResponse.json);
    check(
      urgentTicket.ticket.number === 3 &&
        urgentTicket.ticket.urgency === 10 &&
        urgentTicket.ticket.contactId !== null,
      `urgent ticket mismatch: ${JSON.stringify(urgentTicket)}`,
    );
    const publicDisplayResponse = await req(base, `/api/v1/public/queue/${location.id}`);
    check(
      publicDisplayResponse.status === 200,
      `public display failed: ${publicDisplayResponse.text}`,
    );
    const publicDisplay = queuePublicDisplayResponseSchema.parse(publicDisplayResponse.json);
    check(
      publicDisplay.tickets.map((ticket) => ticket.number).join(",") === "1,2,3" &&
        publicDisplay.tickets.every((ticket) => ticket.state === "waiting") &&
        publicDisplayResponse.response.headers.get("cache-control") === "no-store" &&
        !publicDisplayResponse.text.includes("Walk-in") &&
        !publicDisplayResponse.text.includes("example.test") &&
        !publicDisplayResponse.text.includes("contactId") &&
        !publicDisplayResponse.text.includes("bookingId"),
      `public display mismatch/leak: ${publicDisplayResponse.text}`,
    );
    const initialSnapshotResponse = await req(base, `/api/v1/locations/${location.id}/queue`, {
      cookie: ownerCookie,
    });
    check(
      initialSnapshotResponse.status === 200,
      `snapshot failed: ${initialSnapshotResponse.text}`,
    );
    const initialSnapshot = queueSnapshotResponseSchema.parse(initialSnapshotResponse.json);
    check(
      initialSnapshot.tickets.length === 3 &&
        initialSnapshot.tickets.map((ticket) => ticket.number).join(",") === "1,2,3",
      `snapshot tickets mismatch: ${JSON.stringify(initialSnapshot)}`,
    );
    pass(
      `M18.A-1 ${dialect}: walk-in #1 and advance-booking #2 received distinct ordered numbers, duplicate check-in reused #2, urgent #3 followed, public display showed numbers/states only`,
    );

    // M18-2: two desks call the same head concurrently; one wins and the other refreshes.
    const raceVersion = initialSnapshot.version;
    const callBody = { queueVersion: raceVersion };
    const [callA, callB] = await Promise.all([
      req(base, `/api/v1/locations/${location.id}/call-next`, {
        method: "POST",
        cookie: ownerCookie,
        body: callBody,
      }),
      req(base, `/api/v1/locations/${location.id}/call-next`, {
        method: "POST",
        cookie: ownerCookie,
        body: callBody,
      }),
    ]);
    const callWins = [callA, callB].filter((result) => result.status === 200);
    const callLosers = [callA, callB].filter((result) => result.status === 409);
    check(
      callWins.length === 1 && callLosers.length === 1,
      `concurrent call-next mismatch: ${callA.status} ${callA.text} | ${callB.status} ${callB.text}`,
    );
    const called = queueCallNextResponseSchema.parse(callWins[0]?.json);
    check(
      called.ticketId === urgentTicket.ticket.id &&
        called.number === 3 &&
        called.version === raceVersion + 1,
      `call-next did not pick priority head: ${JSON.stringify(called)}`,
    );
    expectError(
      callLosers[0] as NonNullable<(typeof callLosers)[0]>,
      409,
      "QUEUE_VERSION_CONFLICT",
    );
    const callEvents = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'queue.called'",
    );
    check(callEvents.length === 1, `queue.called outbox count mismatch: ${callEvents.length}`);
    const callEventPayload = parseJson<Record<string, unknown>>(callEvents[0]?.payload);
    check(
      Object.keys(callEventPayload).sort().join(",") === "locationId,ticketId" &&
        callEventPayload.ticketId === urgentTicket.ticket.id &&
        callEventPayload.locationId === location.id,
      `queue.called payload mismatch: ${JSON.stringify(callEventPayload)}`,
    );
    const callAuditCount = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'queue.called'",
    );
    check(Number(callAuditCount[0]?.count) === 1, "duplicate queue.called audit");
    const staleRetry = await req(base, `/api/v1/locations/${location.id}/call-next`, {
      method: "POST",
      cookie: ownerCookie,
      body: callBody,
    });
    expectError(staleRetry, 409, "QUEUE_VERSION_CONFLICT");
    const refreshedResponse = await req(base, `/api/v1/locations/${location.id}/queue`, {
      cookie: ownerCookie,
    });
    const refreshed = queueSnapshotResponseSchema.parse(refreshedResponse.json);
    const refreshedHead = refreshed.tickets.find((ticket) => ticket.number === 3);
    check(
      refreshed.version === raceVersion + 1 &&
        refreshedHead?.state === "called" &&
        refreshedHead?.calledAt !== null &&
        refreshedHead?.calledAt !== undefined,
      `loser refresh did not show called head: ${JSON.stringify(refreshed)}`,
    );
    const secondCallResponse = await req(base, `/api/v1/locations/${location.id}/call-next`, {
      method: "POST",
      cookie: ownerCookie,
      body: { queueVersion: refreshed.version },
    });
    check(secondCallResponse.status === 200, `second call-next failed: ${secondCallResponse.text}`);
    const secondCall = queueCallNextResponseSchema.parse(secondCallResponse.json);
    check(
      secondCall.ticketId === walkInTicket.ticket.id &&
        secondCall.number === 1 &&
        secondCall.version === refreshed.version + 1,
      `next head after refresh mismatch: ${JSON.stringify(secondCall)}`,
    );
    const thirdCallResponse = await req(base, `/api/v1/locations/${location.id}/call-next`, {
      method: "POST",
      cookie: ownerCookie,
      body: { queueVersion: secondCall.version },
    });
    check(thirdCallResponse.status === 200, `third call-next failed: ${thirdCallResponse.text}`);
    const thirdCall = queueCallNextResponseSchema.parse(thirdCallResponse.json);
    check(
      thirdCall.ticketId === advanceTicket.ticket.id &&
        thirdCall.number === 2 &&
        thirdCall.version === secondCall.version + 1,
      `third head mismatch: ${JSON.stringify(thirdCall)}`,
    );
    // Distinct states and audited overrides.
    const servingResponse = await req(base, `/api/v1/tickets/${urgentTicket.ticket.id}/state`, {
      method: "POST",
      cookie: ownerCookie,
      body: { state: "serving", queueVersion: thirdCall.version },
    });
    check(servingResponse.status === 200, `serving transition failed: ${servingResponse.text}`);
    const serving = queueTicketStateResponseSchema.parse(servingResponse.json);
    check(serving.ticket.state === "serving", "ticket did not enter serving");
    const completedResponse = await req(base, `/api/v1/tickets/${urgentTicket.ticket.id}/state`, {
      method: "POST",
      cookie: ownerCookie,
      body: { state: "completed", queueVersion: serving.version },
    });
    check(
      completedResponse.status === 200,
      `completed transition failed: ${completedResponse.text}`,
    );
    const completedUrgent = queueTicketStateResponseSchema.parse(completedResponse.json);
    check(
      completedUrgent.ticket.state === "completed" && completedUrgent.ticket.completedAt !== null,
      "completed ticket mismatch",
    );
    const invalidTransition = await req(base, `/api/v1/tickets/${urgentTicket.ticket.id}/state`, {
      method: "POST",
      cookie: ownerCookie,
      body: { state: "serving", queueVersion: completedUrgent.version },
    });
    expectError(invalidTransition, 409, "QUEUE_STATE_CONFLICT");
    const skippedResponse = await req(base, `/api/v1/tickets/${advanceTicket.ticket.id}/state`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        state: "skipped",
        queueVersion: completedUrgent.version,
        reason: "did not answer call",
      },
    });
    check(skippedResponse.status === 200, `skipped transition failed: ${skippedResponse.text}`);
    const skipped = queueTicketStateResponseSchema.parse(skippedResponse.json);
    check(
      skipped.ticket.state === "skipped" && skipped.ticket.completedAt !== null,
      "skipped ticket mismatch",
    );
    const completedWalkInResponse = await req(
      base,
      `/api/v1/tickets/${walkInTicket.ticket.id}/state`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { state: "completed", queueVersion: skipped.version },
      },
    );
    check(
      completedWalkInResponse.status === 200,
      `walk-in completed transition failed: ${completedWalkInResponse.text}`,
    );
    const completedWalkIn = queueTicketStateResponseSchema.parse(completedWalkInResponse.json);
    check(completedWalkIn.ticket.state === "completed", "walk-in not completed");
    const stateAudits = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'queue.ticket_state_changed' ORDER BY at, id",
    );
    const stateChanges = stateAudits.map((row) => parseJson<Record<string, unknown>>(row.change));
    const skipAudit = stateChanges.find((change) => change.toState === "skipped");
    check(
      stateChanges.length === 4 &&
        stateChanges.every((change) => change.override === true) &&
        skipAudit?.hasReason === true &&
        !JSON.stringify(skipAudit).includes("did not answer call"),
      `override audit mismatch: ${JSON.stringify(stateChanges)}`,
    );
    const emptyDisplayResponse = await req(base, `/api/v1/public/queue/${location.id}`);
    const emptyDisplay = queuePublicDisplayResponseSchema.parse(emptyDisplayResponse.json);
    check(emptyDisplay.tickets.length === 0, "completed/skipped tickets still on public display");
    pass(
      `M18.A-2 ${dialect}: two desks calling head #3 concurrently yielded one call and one version conflict; refreshes called #1 then #2; serving/completed/skipped states and audit overrides verified`,
    );

    // M18-3: vacancy offers a real expiring hold; expired invitation releases hold before next offer.
    const waitSlotStart = Date.UTC(2027, 2, 3, 10, 0, 0);
    const waitSlotEnd = waitSlotStart + 60 * 60_000;
    const waitWindow = {
      start: Date.UTC(2027, 2, 3, 9, 0, 0),
      end: Date.UTC(2027, 2, 3, 17, 0, 0),
    };
    const joinWaitlist = async (
      display: string,
      email: string,
      window: { start: number; end: number } = waitWindow,
    ) => {
      const response = await req(base, "/api/v1/public/waitlist", {
        method: "POST",
        body: {
          locationId: location.id,
          serviceId: service.id,
          contact: { display, email },
          window,
        },
      });
      check(response.status === 201, `waitlist join failed: ${response.text}`);
      const parsed = queueWaitEntryCreateResponseSchema.parse(response.json);
      check(
        parsed.entry.state === "waiting" &&
          parsed.entry.contactId.length > 0 &&
          parsed.entry.window.start === window.start &&
          parsed.entry.window.end === window.end,
        `wait entry mismatch: ${JSON.stringify(parsed)}`,
      );
      return parsed.entry;
    };
    const entryA = await joinWaitlist("Wait A", `wait-a-${dialect}@example.test`);
    await new Promise((resolve) => setTimeout(resolve, 8));
    const entryB = await joinWaitlist("Wait B", `wait-b-${dialect}@example.test`);
    const offerVacancy = async (start: number, end: number) =>
      req(base, `/api/v1/locations/${location.id}/vacancy`, {
        method: "POST",
        cookie: ownerCookie,
        body: { serviceId: service.id, start, end },
      });
    const offer1Response = await offerVacancy(waitSlotStart, waitSlotEnd);
    check(offer1Response.status === 200, `vacancy offer failed: ${offer1Response.text}`);
    const offer1 = queueVacancyResponseSchema.parse(offer1Response.json);
    check(
      offer1.expired === 0 &&
        offer1.invitation !== null &&
        offer1.invitation.entryId === entryA.id &&
        offer1.invitation.state === "offered" &&
        offer1.invitation.untilAt > Date.now(),
      `first invitation mismatch: ${JSON.stringify(offer1)}`,
    );
    const invitationA = offer1.invitation;
    const holdA = await db.inspector.query<{ state: string; expires_at: number | string }>(
      "SELECT state, expires_at FROM booking_hold WHERE id = ?",
      [invitationA.holdId],
    );
    const allocationsA = await db.inspector.query<{ status: string; count: number | string }>(
      "SELECT status, COUNT(*) AS count FROM booking_allocation WHERE hold_id = ? GROUP BY status",
      [invitationA.holdId],
    );
    const entryARow = await db.inspector.query<{ state: string }>(
      "SELECT state FROM queue_wait_entry WHERE id = ?",
      [entryA.id],
    );
    const noticeJobs = await db.inspector.query<{ dedupe_key: string; payload: unknown }>(
      "SELECT dedupe_key, payload FROM job WHERE kind = 'notice.event' ORDER BY created_at",
    );
    check(
      holdA[0]?.state === "active" &&
        Number(holdA[0]?.expires_at) === invitationA.untilAt &&
        allocationsA.length === 1 &&
        allocationsA[0]?.status === "active" &&
        Number(allocationsA[0]?.count) === 2 &&
        entryARow[0]?.state === "invited" &&
        noticeJobs.some(
          (job) => job.dedupe_key === `notice.event:queue.invitation:${invitationA.id}`,
        ),
      `first waitlist hold mismatch: ${JSON.stringify({ holdA, allocationsA, entryARow, noticeJobs })}`,
    );
    const consumedHold = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `m18a-blocked-${dialect}` },
      body: {
        locationId: location.id,
        serviceId: service.id,
        start: waitSlotStart,
        contact: { display: "Other Guest", email: `other-${dialect}@example.test` },
      },
    });
    expectError(consumedHold, 409, "BOOKING_SLOT_UNAVAILABLE");
    // Expire A's invitation and hold, then offer again: A must be released before B is offered.
    const expiredAt = Date.now() - 1000;
    await db.inspector.run("UPDATE queue_wait_invitation SET until_at = ? WHERE id = ?", [
      expiredAt,
      invitationA.id,
    ]);
    await db.inspector.run("UPDATE booking_hold SET expires_at = ? WHERE id = ?", [
      expiredAt,
      invitationA.holdId,
    ]);
    const offer2Response = await offerVacancy(waitSlotStart, waitSlotEnd);
    check(offer2Response.status === 200, `second vacancy offer failed: ${offer2Response.text}`);
    const offer2 = queueVacancyResponseSchema.parse(offer2Response.json);
    check(
      offer2.expired === 1 &&
        offer2.invitation !== null &&
        offer2.invitation.entryId === entryB.id &&
        offer2.invitation.holdId !== invitationA.holdId &&
        offer2.invitation.state === "offered",
      `second invitation mismatch: ${JSON.stringify(offer2)}`,
    );
    const invitationB = offer2.invitation;
    const oldHoldAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM booking_hold WHERE id = ?",
      [invitationA.holdId],
    );
    const oldAllocationsAfter = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking_allocation WHERE hold_id = ? AND status != 'released'",
      [invitationA.holdId],
    );
    const oldInvitationAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM queue_wait_invitation WHERE id = ?",
      [invitationA.id],
    );
    const oldEntryAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM queue_wait_entry WHERE id = ?",
      [entryA.id],
    );
    const newHoldAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM booking_hold WHERE id = ?",
      [invitationB.holdId],
    );
    const newAllocationsAfter = await db.inspector.query<{
      status: string;
      count: number | string;
    }>(
      "SELECT status, COUNT(*) AS count FROM booking_allocation WHERE hold_id = ? GROUP BY status",
      [invitationB.holdId],
    );
    const expiredAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'queue.invitation_expired'",
    );
    check(
      oldHoldAfter[0]?.state === "expired" &&
        Number(oldAllocationsAfter[0]?.count) === 0 &&
        oldInvitationAfter[0]?.state === "expired" &&
        oldEntryAfter[0]?.state === "expired" &&
        newHoldAfter[0]?.state === "active" &&
        newAllocationsAfter.length === 1 &&
        Number(newAllocationsAfter[0]?.count) === 2 &&
        Number(expiredAudit[0]?.count) === 1,
      `expired invitation release mismatch: ${JSON.stringify({ oldHoldAfter, oldAllocationsAfter, oldInvitationAfter, oldEntryAfter, newHoldAfter, newAllocationsAfter, expiredAudit })}`,
    );
    const offeredOutbox = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'queue.invitation_offered'",
    );
    check(Number(offeredOutbox[0]?.count) === 2, "queue.invitation_offered events mismatch");
    const expiredAccept = await req(base, `/api/v1/waitlist/invitations/${invitationA.id}/accept`, {
      method: "POST",
      body: { contactProof: invitationA.ownerKey, termsVersion: 1 },
    });
    expectError(expiredAccept, 409, "QUEUE_INVITATION_EXPIRED");
    // Run worker to prove staff notices fan out for queue invitations and remain permission-scoped.
    runWorker();
    runWorker();
    const ownerNotices = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=queue.invitation", { cookie: ownerCookie })).json,
    );
    const noQueueNotices = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=queue.invitation", { cookie: noQueueCookie })).json,
    );
    check(
      ownerNotices.notices.filter(
        (notice) =>
          notice.sourceKey === `queue.invitation:${invitationA.id}` ||
          notice.sourceKey === `queue.invitation:${invitationB.id}`,
      ).length === 2 &&
        ownerNotices.notices.every((notice) => notice.target === "/admin/queue") &&
        noQueueNotices.notices.length === 0,
      `queue invitation notices mismatch: ${JSON.stringify({ ownerNotices, noQueueNotices })}`,
    );
    pass(
      `M18.A-3 ${dialect}: vacancy offered a real expiring staff+room hold; expired invitation released hold/allocations before offering next entry; staff notices fanned out while unauthorized user saw none`,
    );

    // Accept B, replay, then decline another invitation and prove slot release.
    const acceptResponse = await req(
      base,
      `/api/v1/waitlist/invitations/${invitationB.id}/accept`,
      {
        method: "POST",
        body: { contactProof: invitationB.ownerKey, termsVersion: 1 },
      },
    );
    check(acceptResponse.status === 201, `invitation accept failed: ${acceptResponse.text}`);
    const accepted = queueInvitationAcceptResponseSchema.parse(acceptResponse.json);
    check(
      accepted.invitation.state === "accepted" &&
        accepted.status === "confirmed" &&
        accepted.version === 1,
      `accept result mismatch: ${JSON.stringify(accepted)}`,
    );
    const acceptReplay = await req(base, `/api/v1/waitlist/invitations/${invitationB.id}/accept`, {
      method: "POST",
      body: { contactProof: invitationB.ownerKey, termsVersion: 1 },
    });
    check(acceptReplay.status === 200, `accept replay failed: ${acceptReplay.text}`);
    const acceptedReplay = queueInvitationAcceptResponseSchema.parse(acceptReplay.json);
    check(
      acceptedReplay.bookingId === accepted.bookingId &&
        acceptedReplay.version === 1 &&
        acceptedReplay.invitation.state === "accepted",
      "accept replay created a different booking",
    );
    const bookingFromInvite = await db.inspector.query<{
      id: string;
      hold_id: string;
      contact_id: string;
      status: string;
      start_at: number | string;
      end_at: number | string;
    }>("SELECT id, hold_id, contact_id, status, start_at, end_at FROM booking WHERE id = ?", [
      accepted.bookingId,
    ]);
    const holdB = await db.inspector.query<{ state: string }>(
      "SELECT state FROM booking_hold WHERE id = ?",
      [invitationB.holdId],
    );
    const entryBAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM queue_wait_entry WHERE id = ?",
      [entryB.id],
    );
    const convertedB = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking_allocation WHERE booking_id = ? AND status = 'converted'",
      [accepted.bookingId],
    );
    const acceptAudits = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'queue.invitation_accepted'",
    );
    const acceptEvents = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'queue.invitation_accepted'",
    );
    const bookingConfirmEvents = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'booking.confirmed' AND aggregate_id = ?",
      [accepted.bookingId],
    );
    check(
      bookingFromInvite.length === 1 &&
        bookingFromInvite[0]?.hold_id === invitationB.holdId &&
        bookingFromInvite[0]?.contact_id === entryB.contactId &&
        bookingFromInvite[0]?.status === "confirmed" &&
        Number(bookingFromInvite[0]?.start_at) === waitSlotStart &&
        Number(bookingFromInvite[0]?.end_at) === waitSlotEnd &&
        holdB[0]?.state === "converted" &&
        entryBAfter[0]?.state === "accepted" &&
        Number(convertedB[0]?.count) === 2 &&
        Number(acceptAudits[0]?.count) === 1 &&
        Number(acceptEvents[0]?.count) === 1 &&
        Number(bookingConfirmEvents[0]?.count) === 1,
      `accepted invitation persistence mismatch: ${JSON.stringify({ bookingFromInvite, holdB, entryBAfter, convertedB, acceptAudits, acceptEvents, bookingConfirmEvents, expectedContactId: entryB.contactId })}`,
    );
    const acceptedDetail = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${accepted.bookingId}`, { cookie: ownerCookie })).json,
    );
    check(
      acceptedDetail.booking.start === waitSlotStart &&
        acceptedDetail.booking.allocations.filter((allocation) => allocation.status === "converted")
          .length === 2 &&
        acceptedDetail.history.some((entry) => entry.action === "confirmed"),
      `staff calendar view mismatch after waitlist accept: ${JSON.stringify(acceptedDetail)}`,
    );
    const consumedAfterAccept = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `m18a-consumed-${dialect}` },
      body: {
        locationId: location.id,
        serviceId: service.id,
        start: waitSlotStart,
        contact: { display: "Blocked Guest", email: `blocked-${dialect}@example.test` },
      },
    });
    expectError(consumedAfterAccept, 409, "BOOKING_SLOT_UNAVAILABLE");

    const declineSlotStart = Date.UTC(2027, 2, 3, 13, 0, 0);
    const declineSlotEnd = declineSlotStart + 60 * 60_000;
    const entryC = await joinWaitlist("Wait C", `wait-c-${dialect}@example.test`, {
      start: Date.UTC(2027, 2, 3, 12, 0, 0),
      end: Date.UTC(2027, 2, 3, 17, 0, 0),
    });
    const offerCResponse = await offerVacancy(declineSlotStart, declineSlotEnd);
    check(offerCResponse.status === 200, `third vacancy offer failed: ${offerCResponse.text}`);
    const offerC = queueVacancyResponseSchema.parse(offerCResponse.json);
    check(
      offerC.invitation !== null && offerC.invitation.entryId === entryC.id,
      `third invitation mismatch: ${JSON.stringify(offerC)}`,
    );
    const invitationC = offerC.invitation;
    const badDecline = await req(base, `/api/v1/waitlist/invitations/${invitationC.id}/decline`, {
      method: "POST",
      body: { contactProof: "wrong-proof" },
    });
    expectError(badDecline, 409, "QUEUE_INVITATION_CONFLICT");
    const declineResponse = await req(
      base,
      `/api/v1/waitlist/invitations/${invitationC.id}/decline`,
      {
        method: "POST",
        body: { contactProof: invitationC.ownerKey },
      },
    );
    check(declineResponse.status === 200, `decline failed: ${declineResponse.text}`);
    const declined = queueInvitationResponseSchema.parse(declineResponse.json);
    check(declined.invitation.state === "declined", "invitation not declined");
    const holdCAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM booking_hold WHERE id = ?",
      [invitationC.holdId],
    );
    const allocationsCAfter = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking_allocation WHERE hold_id = ? AND status != 'released'",
      [invitationC.holdId],
    );
    const entryCAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM queue_wait_entry WHERE id = ?",
      [entryC.id],
    );
    const declineAudits = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'queue.invitation_declined'",
    );
    check(
      holdCAfter[0]?.state === "released" &&
        Number(allocationsCAfter[0]?.count) === 0 &&
        entryCAfter[0]?.state === "declined" &&
        Number(declineAudits[0]?.count) === 1,
      `decline release mismatch: ${JSON.stringify({ holdCAfter, allocationsCAfter, entryCAfter, declineAudits })}`,
    );
    const freedAfterDecline = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `m18a-freed-${dialect}` },
      body: {
        locationId: location.id,
        serviceId: service.id,
        start: declineSlotStart,
        contact: { display: "Freed Guest", email: `freed-${dialect}@example.test` },
      },
    });
    check(freedAfterDecline.status === 201, `declined slot not freed: ${freedAfterDecline.text}`);
    bookingHoldCreateResponseSchema.parse(freedAfterDecline.json);

    // Booking cancellation consumes the freed slot for waitlist matching in the same transaction.
    const cancelSlotStart = Date.UTC(2027, 2, 4, 10, 0, 0);
    const _cancelSlotEnd = cancelSlotStart + 60 * 60_000;
    const cancelHoldResponse = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `m18a-cancel-match-${dialect}` },
      body: {
        locationId: location.id,
        serviceId: service.id,
        start: cancelSlotStart,
        contact: {
          display: "Cancel Match Guest",
          email: `cancel-match-${dialect}@example.test`,
        },
      },
    });
    check(
      cancelHoldResponse.status === 201,
      `cancel-match hold failed: ${cancelHoldResponse.text}`,
    );
    const cancelHold = bookingHoldCreateResponseSchema.parse(cancelHoldResponse.json);
    const cancelHoldConfirm = await req(base, `/api/v1/holds/${cancelHold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: cancelHold.ownerKey, termsVersion: 1 },
    });
    check(
      cancelHoldConfirm.status === 201,
      `cancel-match confirm failed: ${cancelHoldConfirm.text}`,
    );
    const cancelBooking = bookingConfirmResponseSchema.parse(cancelHoldConfirm.json);
    const entryD = await joinWaitlist("Wait D", `wait-d-${dialect}@example.test`, {
      start: Date.UTC(2027, 2, 4, 9, 0, 0),
      end: Date.UTC(2027, 2, 4, 17, 0, 0),
    });
    const cancelMatchResponse = await req(
      base,
      `/api/v1/bookings/${cancelBooking.bookingId}/cancel`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { reason: "freed for waitlist" },
      },
    );
    check(
      cancelMatchResponse.status === 200,
      `cancel with waitlist match failed: ${cancelMatchResponse.text}`,
    );
    const snapshotAfterCancel = queueSnapshotResponseSchema.parse(
      (
        await req(base, `/api/v1/locations/${location.id}/queue`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const invitationD = snapshotAfterCancel.invitations.find(
      (invitation) => invitation.entryId === entryD.id,
    );
    check(
      invitationD?.state === "offered" && invitationD.untilAt > Date.now(),
      `cancellation did not offer waitlist entry: ${JSON.stringify(snapshotAfterCancel.invitations)}`,
    );
    const holdDAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM booking_hold WHERE id = ?",
      [invitationD.holdId],
    );
    const entryDAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM queue_wait_entry WHERE id = ?",
      [entryD.id],
    );
    const cancelOfferedAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'queue.invitation_offered' AND target_key = ?",
      [`queue_invitation:${invitationD.id}`],
    );
    check(
      holdDAfter[0]?.state === "active" &&
        entryDAfter[0]?.state === "invited" &&
        Number(cancelOfferedAudit[0]?.count) === 1,
      `cancellation waitlist match persistence mismatch: ${JSON.stringify({ holdDAfter, entryDAfter, cancelOfferedAudit })}`,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 88, "schema level 88 not recorded");
    pass(
      `M18.A-4 ${dialect}: waitlist accept created exactly one confirmed booking with converted allocations and replay was idempotent; decline released hold/slot; booking cancellation offered the freed slot to waitlist; schema 88 verified`,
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
  process.stdout.write("M18.A checks passed\n");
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
