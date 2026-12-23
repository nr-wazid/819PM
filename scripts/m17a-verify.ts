#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  bookingConfirmResponseSchema,
  bookingDetailResponseSchema,
  bookingHoldCreateResponseSchema,
  bookingListResponseSchema,
  bookingResponseSchema,
  catalogAvailabilityResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  locationResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M17A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m17a-"));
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
    const path = join(workDir, `m17a-${databaseCounter}.sqlite`);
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
  const name = `svc_m17a_${process.pid}_${databaseCounter}`;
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

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const port = await freePort();
  const env = {
    ...db.env,
    BETTER_AUTH_SECRET: `m17a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m17a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  let server = await startServer(env, port);
  let base = server.baseUrl;
  try {
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: `owner-m17a-${dialect}@example.test`,
        credential: PASSWORD,
        claimProof: env.INSTALL_CLAIM_TOKEN,
      },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: `owner-m17a-${dialect}@example.test`, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const noBookingSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `nobook-m17a-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Booking",
      },
    });
    check(noBookingSignUp.status === 200, `no-booking signup failed: ${noBookingSignUp.text}`);
    const noBookingCookie = cookieHeader(noBookingSignUp.response);

    const ownerRule = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = 'booking.confirm'",
    );
    check(Number(ownerRule[0]?.count) === 1, "owner booking.confirm rule missing");
    const bookingsPage = await req(base, "/admin/bookings");
    check(
      bookingsPage.status === 200 && bookingsPage.text.includes("Bookings"),
      "bookings page missing",
    );
    const bookPage = await req(base, "/book");
    check(
      bookPage.status === 200 && bookPage.text.includes("Book an appointment"),
      "public booking page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/bookings"),
      "bookings nav link missing",
    );
    expectError(await req(base, "/api/v1/bookings"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/bookings", { cookie: noBookingCookie }), 403, "FORBIDDEN");

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Booking Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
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
    async function saveHours(exceptions: Array<{ day: string; intervals: [] }>) {
      const response = await req(base, `/api/v1/locations/${location.id}/hours`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { week, exceptions, zone: "UTC" },
      });
      check(response.status === 200, `hours save failed: ${response.text}`);
    }
    await saveHours([]);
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
    async function saveRoster(
      resourceId: string,
      rules: Array<Record<string, unknown>>,
      blocks?: Array<Record<string, unknown>>,
    ) {
      const response = await req(base, `/api/v1/resources/${resourceId}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { zone: "UTC", rules, ...(blocks !== undefined ? { blocks } : {}) },
      });
      check(response.status === 200, `roster save failed: ${response.text}`);
      resourceRosterResponseSchema.parse(response.json);
    }
    await saveRoster(staffA.id, [baseRule]);
    await saveRoster(roomA.id, [baseRule]);

    const DATE = "2027-03-01";
    const availability = catalogAvailabilityResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/public/booking/availability?locationId=${location.id}&serviceId=${service.id}&date=${DATE}&stepMin=30`,
        )
      ).json,
    );
    check(
      availability.zone === "UTC" &&
        availability.totalDurationMin === 75 &&
        availability.slots.some((slot) => slot.start === "10:00" && slot.end === "11:15"),
      `resource-aware availability mismatch: ${JSON.stringify(availability)}`,
    );
    pass(
      `M17.A-1 ${dialect}: booking authorization, resource-aware time list and public booking pages verified`,
    );

    const serviceStart = (hour: number, minute = 10) => Date.UTC(2027, 2, 1, hour, minute, 0);
    async function createHold(
      idempotencyKey: string,
      start: number,
      email: string,
      display = "Visitor",
    ) {
      return req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": idempotencyKey },
        body: {
          locationId: location.id,
          serviceId: service.id,
          start,
          contact: { display, email },
        },
      });
    }
    const raceSlot = serviceStart(10);
    const [raceA, raceB] = await Promise.all([
      createHold(`race-a-${dialect}`, raceSlot, `race-a-${dialect}@example.test`, "Visitor A"),
      createHold(`race-b-${dialect}`, raceSlot, `race-b-${dialect}@example.test`, "Visitor B"),
    ]);
    const raceResults = [raceA, raceB];
    const winners = raceResults.filter((result) => result.status === 201);
    const losers = raceResults.filter((result) => result.status === 409);
    check(
      winners.length === 1 && losers.length === 1,
      `two visitors race mismatch: ${raceA.status} ${raceA.text} | ${raceB.status} ${raceB.text}`,
    );
    const loserParsed = apiErrorResponseSchema.safeParse(losers[0]?.json);
    check(
      loserParsed.success && loserParsed.data.code === "BOOKING_SLOT_UNAVAILABLE",
      `race loser error mismatch: ${losers[0]?.text}`,
    );
    const winner = bookingHoldCreateResponseSchema.parse(winners[0]?.json);
    const raceHold = winner.hold;
    check(
      raceHold.state === "active" &&
        raceHold.start === raceSlot &&
        raceHold.end === raceSlot + 60 * 60_000 &&
        raceHold.occupiedFrom === raceSlot - 10 * 60_000 &&
        raceHold.occupiedTo === raceSlot + 65 * 60_000 &&
        raceHold.terms.fee.amount === 5000 &&
        raceHold.terms.durationMinutes === 60 &&
        raceHold.allocations.length === 2 &&
        raceHold.allocations.every((allocation) => allocation.status === "active"),
      `winning hold mismatch: ${JSON.stringify(raceHold)}`,
    );
    const confirmPayload = { contactProof: winner.ownerKey, termsVersion: 1 };
    expectError(
      await req(base, `/api/v1/holds/${raceHold.id}/confirm`, {
        method: "POST",
        body: { ...confirmPayload, contactProof: "wrong-proof" },
      }),
      403,
      "BOOKING_PROOF_INVALID",
    );
    expectError(
      await req(base, `/api/v1/holds/${raceHold.id}/confirm`, {
        method: "POST",
        body: { ...confirmPayload, termsVersion: 2 },
      }),
      409,
      "BOOKING_TERMS_MISMATCH",
    );
    const confirm1 = await req(base, `/api/v1/holds/${raceHold.id}/confirm`, {
      method: "POST",
      body: confirmPayload,
    });
    check(confirm1.status === 201, `confirm failed: ${confirm1.text}`);
    const confirmed = bookingConfirmResponseSchema.parse(confirm1.json);
    check(
      confirmed.status === "confirmed" && confirmed.version === 1,
      `confirm response mismatch: ${JSON.stringify(confirmed)}`,
    );
    const replay1 = await req(base, `/api/v1/holds/${raceHold.id}/confirm`, {
      method: "POST",
      body: confirmPayload,
    });
    check(replay1.status === 200, `confirm replay failed: ${replay1.text}`);
    const replayBody = bookingConfirmResponseSchema.parse(replay1.json);
    check(
      replayBody.bookingId === confirmed.bookingId &&
        replayBody.status === "confirmed" &&
        replayBody.version === 1,
      "confirm replay created a different booking",
    );
    const countsAfterConfirm = await db.inspector.query<{
      bookings: number | string;
      histories: number | string;
      events: number | string;
      audits: number | string;
      allocations: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM booking) AS bookings,
        (SELECT COUNT(*) FROM booking_history WHERE booking_id = ?) AS histories,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'booking.confirmed' AND aggregate_id = ?) AS events,
        (SELECT COUNT(*) FROM audit WHERE action = 'booking.confirmed' AND target_key = ?) AS audits,
        (SELECT COUNT(*) FROM booking_allocation WHERE booking_id = ? AND status = 'converted') AS allocations`,
      [
        confirmed.bookingId,
        confirmed.bookingId,
        `booking:${confirmed.bookingId}`,
        confirmed.bookingId,
      ],
    );
    check(
      Number(countsAfterConfirm[0]?.bookings) === 1 &&
        Number(countsAfterConfirm[0]?.histories) === 1 &&
        Number(countsAfterConfirm[0]?.events) === 1 &&
        Number(countsAfterConfirm[0]?.audits) === 1 &&
        Number(countsAfterConfirm[0]?.allocations) === 2,
      `confirmation durable effects mismatch: ${JSON.stringify(countsAfterConfirm)}`,
    );
    const confirmOutbox = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'booking.confirmed'",
    );
    const confirmPayloadOut = parseJson(confirmOutbox[0]?.payload);
    check(
      confirmOutbox.length === 1 &&
        Object.keys(confirmPayloadOut).sort().join(",") === "bookingId,version" &&
        confirmPayloadOut.version === 1,
      "booking.confirmed outbox payload mismatch",
    );
    const staffDetailResponse = await req(base, `/api/v1/bookings/${confirmed.bookingId}`, {
      cookie: ownerCookie,
    });
    check(
      staffDetailResponse.status === 200,
      `staff booking detail failed: ${staffDetailResponse.text}`,
    );
    const staffDetail1 = bookingDetailResponseSchema.parse(staffDetailResponse.json);
    check(
      staffDetail1.booking.status === "confirmed" &&
        staffDetail1.booking.start === raceSlot &&
        staffDetail1.booking.end === raceSlot + 60 * 60_000 &&
        staffDetail1.booking.contactId.length > 0 &&
        staffDetail1.booking.allocations.length === 2 &&
        staffDetail1.booking.allocations.every((allocation) => allocation.status === "converted") &&
        staffDetail1.history.length === 1 &&
        staffDetail1.history[0]?.action === "confirmed",
      `staff booking detail mismatch: ${JSON.stringify(staffDetail1)}`,
    );
    // Restart and replay confirmation; one confirmation persists and staff sees same time.
    await server.stop();
    server = await startServer(env, port);
    base = server.baseUrl;
    const replayAfterRestart = await req(base, `/api/v1/holds/${raceHold.id}/confirm`, {
      method: "POST",
      body: confirmPayload,
    });
    check(
      replayAfterRestart.status === 200,
      `replay after restart failed: ${replayAfterRestart.text}`,
    );
    const replayAfterBody = bookingConfirmResponseSchema.parse(replayAfterRestart.json);
    check(
      replayAfterBody.bookingId === confirmed.bookingId && replayAfterBody.version === 1,
      "confirmation changed after restart",
    );
    const reSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: `owner-m17a-${dialect}@example.test`, password: PASSWORD },
    });
    check(reSignIn.status === 200, "owner sign-in after restart failed");
    const ownerCookieAfter = cookieHeader(reSignIn.response);
    const receptionList = bookingListResponseSchema.parse(
      (await req(base, `/api/v1/bookings?locationId=${location.id}`, { cookie: ownerCookieAfter }))
        .json,
    );
    check(
      receptionList.bookings.length === 1 &&
        receptionList.bookings[0]?.id === confirmed.bookingId &&
        receptionList.bookings[0]?.start === raceSlot &&
        receptionList.bookings[0]?.status === "confirmed",
      `reception list mismatch after restart: ${JSON.stringify(receptionList)}`,
    );
    const bookingCountAfterRestart = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking",
    );
    check(Number(bookingCountAfterRestart[0]?.count) === 1, "restart duplicated confirmation");
    // Refresh cookie variable for subsequent staff calls.
    const staffCookie = ownerCookieAfter;
    pass(
      `M17.A-2 ${dialect}: two visitors raced one seat; one hold won; confirmation replay before/after restart kept one booking and reception saw the same confirmed time`,
    );

    // M17-2: holiday, break, buffer overlap and expired hold reject confirmation.
    const holidayStart = serviceStart(12);
    const holidayHoldResponse = await createHold(
      `holiday-${dialect}`,
      holidayStart,
      `holiday-${dialect}@example.test`,
    );
    check(holidayHoldResponse.status === 201, `holiday hold failed: ${holidayHoldResponse.text}`);
    const holidayHold = bookingHoldCreateResponseSchema.parse(holidayHoldResponse.json);
    await saveHours([{ day: DATE, intervals: [] }]);
    expectError(
      await req(base, `/api/v1/holds/${holidayHold.hold.id}/confirm`, {
        method: "POST",
        body: { contactProof: holidayHold.ownerKey, termsVersion: 1 },
      }),
      409,
      "BOOKING_SLOT_UNAVAILABLE",
    );
    const holidayAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM booking_hold WHERE id = ?",
      [holidayHold.hold.id],
    );
    const holidayBookings = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking WHERE hold_id = ?",
      [holidayHold.hold.id],
    );
    check(
      holidayAfter[0]?.state === "released" && Number(holidayBookings[0]?.count) === 0,
      "holiday rejection did not release hold/no booking",
    );
    await saveHours([]);

    const breakStart = serviceStart(12);
    const breakHoldResponse = await createHold(
      `break-${dialect}`,
      breakStart,
      `break-${dialect}@example.test`,
    );
    check(breakHoldResponse.status === 201, `break hold failed: ${breakHoldResponse.text}`);
    const breakHold = bookingHoldCreateResponseSchema.parse(breakHoldResponse.json);
    await saveRoster(staffA.id, [{ ...baseRule, breaks: [{ start: "12:00", end: "13:00" }] }]);
    expectError(
      await req(base, `/api/v1/holds/${breakHold.hold.id}/confirm`, {
        method: "POST",
        body: { contactProof: breakHold.ownerKey, termsVersion: 1 },
      }),
      409,
      "BOOKING_SLOT_UNAVAILABLE",
    );
    await saveRoster(staffA.id, [baseRule]);
    const breakAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM booking_hold WHERE id = ?",
      [breakHold.hold.id],
    );
    check(breakAfter[0]?.state === "released", "break rejection did not release hold");

    // Buffer overlap: first booking occupies 10:00-11:15 including 5m after buffer.
    const bufferSlot = Date.UTC(2027, 2, 1, 11, 20, 0);
    const bufferHold = await createHold(
      `buffer-${dialect}`,
      bufferSlot,
      `buffer-${dialect}@example.test`,
    );
    expectError(bufferHold, 409, "BOOKING_SLOT_UNAVAILABLE");

    const expiredStart = serviceStart(15);
    const expiredHoldResponse = await createHold(
      `expired-${dialect}`,
      expiredStart,
      `expired-${dialect}@example.test`,
    );
    check(expiredHoldResponse.status === 201, `expired hold failed: ${expiredHoldResponse.text}`);
    const expiredHold = bookingHoldCreateResponseSchema.parse(expiredHoldResponse.json);
    await db.inspector.run("UPDATE booking_hold SET expires_at = ? WHERE id = ?", [
      Date.now() - 1000,
      expiredHold.hold.id,
    ]);
    expectError(
      await req(base, `/api/v1/holds/${expiredHold.hold.id}/confirm`, {
        method: "POST",
        body: { contactProof: expiredHold.ownerKey, termsVersion: 1 },
      }),
      409,
      "BOOKING_HOLD_EXPIRED",
    );
    const expiredAfter = await db.inspector.query<{ state: string }>(
      "SELECT state FROM booking_hold WHERE id = ?",
      [expiredHold.hold.id],
    );
    check(expiredAfter[0]?.state === "expired", "expired hold state not recorded");
    pass(
      `M17.A-3 ${dialect}: holiday exception, staff break, after-buffer overlap and expired hold all rejected confirmation without creating bookings`,
    );

    // M17-3: failed move keeps old slot; successful move swaps atomically; cancellation frees slot.
    const secondStart = serviceStart(12);
    const secondHoldResponse = await createHold(
      `second-${dialect}`,
      secondStart,
      `second-${dialect}@example.test`,
    );
    check(secondHoldResponse.status === 201, `second hold failed: ${secondHoldResponse.text}`);
    const secondHold = bookingHoldCreateResponseSchema.parse(secondHoldResponse.json);
    const secondConfirm = await req(base, `/api/v1/holds/${secondHold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: secondHold.ownerKey, termsVersion: 1 },
    });
    check(secondConfirm.status === 201, `second confirm failed: ${secondConfirm.text}`);
    const secondBooking = bookingConfirmResponseSchema.parse(secondConfirm.json);

    const failedMove = await req(base, `/api/v1/bookings/${confirmed.bookingId}/move`, {
      method: "POST",
      cookie: staffCookie,
      body: { start: secondStart, reason: "collides with second booking" },
    });
    expectError(failedMove, 409, "BOOKING_SLOT_UNAVAILABLE");
    const bookingAfterFailedMove = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${confirmed.bookingId}`, { cookie: staffCookie })).json,
    );
    check(
      bookingAfterFailedMove.booking.start === raceSlot &&
        bookingAfterFailedMove.booking.revision === 1 &&
        bookingAfterFailedMove.booking.allocations.filter(
          (allocation) => allocation.status === "converted",
        ).length === 2 &&
        bookingAfterFailedMove.history.length === 2 &&
        bookingAfterFailedMove.history[0]?.action === "confirmed" &&
        bookingAfterFailedMove.history[1]?.action === "hours_conflict",
      `failed move changed old booking: ${JSON.stringify(bookingAfterFailedMove)}`,
    );
    const newStart = serviceStart(14);
    const moved = await req(base, `/api/v1/bookings/${confirmed.bookingId}/move`, {
      method: "POST",
      cookie: staffCookie,
      body: { start: newStart, reason: "customer request" },
    });
    check(moved.status === 200, `move failed: ${moved.text}`);
    const movedBooking = bookingResponseSchema.parse(moved.json).booking;
    check(
      movedBooking.start === newStart &&
        movedBooking.end === newStart + 60 * 60_000 &&
        movedBooking.occupiedFrom === newStart - 10 * 60_000 &&
        movedBooking.occupiedTo === newStart + 65 * 60_000 &&
        movedBooking.revision === 2 &&
        movedBooking.allocations.filter((allocation) => allocation.status === "converted")
          .length === 2 &&
        movedBooking.allocations.every(
          (allocation) =>
            allocation.status !== "converted" ||
            (allocation.fromUtc === newStart - 10 * 60_000 &&
              allocation.toUtc === newStart + 65 * 60_000),
        ),
      `moved booking mismatch: ${JSON.stringify(movedBooking)}`,
    );
    const movedDetail = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${confirmed.bookingId}`, { cookie: staffCookie })).json,
    );
    check(
      movedDetail.history.length === 3 && movedDetail.history[2]?.action === "moved",
      "move history missing",
    );
    const oldSlotHold = await createHold(
      `old-slot-${dialect}`,
      raceSlot,
      `old-slot-${dialect}@example.test`,
    );
    check(oldSlotHold.status === 201, `old slot not freed after move: ${oldSlotHold.text}`);
    bookingHoldCreateResponseSchema.parse(oldSlotHold.json);

    const cancelResponse = await req(base, `/api/v1/bookings/${secondBooking.bookingId}/cancel`, {
      method: "POST",
      cookie: staffCookie,
      body: { reason: "customer cancelled" },
    });
    check(cancelResponse.status === 200, `cancel failed: ${cancelResponse.text}`);
    const cancelledBooking = bookingResponseSchema.parse(cancelResponse.json).booking;
    check(
      cancelledBooking.status === "cancelled" &&
        cancelledBooking.cancelledAt !== null &&
        cancelledBooking.allocations.every((allocation) => allocation.status === "released"),
      `cancelled booking mismatch: ${JSON.stringify(cancelledBooking)}`,
    );
    const cancelReplay = await req(base, `/api/v1/bookings/${secondBooking.bookingId}/cancel`, {
      method: "POST",
      cookie: staffCookie,
      body: {},
    });
    check(cancelReplay.status === 200, `cancel replay failed: ${cancelReplay.text}`);
    const freedSlotHold = await createHold(
      `freed-slot-${dialect}`,
      secondStart,
      `freed-slot-${dialect}@example.test`,
    );
    check(freedSlotHold.status === 201, `cancelled slot not freed: ${freedSlotHold.text}`);
    bookingHoldCreateResponseSchema.parse(freedSlotHold.json);

    const completeResponse = await req(base, `/api/v1/bookings/${confirmed.bookingId}/status`, {
      method: "POST",
      cookie: staffCookie,
      body: { status: "completed" },
    });
    check(completeResponse.status === 200, `complete failed: ${completeResponse.text}`);
    const completed = bookingResponseSchema.parse(completeResponse.json).booking;
    check(
      completed.status === "completed" &&
        completed.completedAt !== null &&
        completed.allocations.every((allocation) => allocation.status === "released"),
      "completed booking mismatch",
    );
    const completionHold = await createHold(
      `completed-slot-${dialect}`,
      newStart,
      `completed-slot-${dialect}@example.test`,
    );
    check(completionHold.status === 201, `completed slot not freed: ${completionHold.text}`);
    const completionHoldBody = bookingHoldCreateResponseSchema.parse(completionHold.json);
    const noShowConfirm = await req(base, `/api/v1/holds/${completionHoldBody.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: completionHoldBody.ownerKey, termsVersion: 1 },
    });
    check(noShowConfirm.status === 201, `no-show confirm failed: ${noShowConfirm.text}`);
    const noShowBooking = bookingConfirmResponseSchema.parse(noShowConfirm.json);
    const noShowResponse = await req(base, `/api/v1/bookings/${noShowBooking.bookingId}/status`, {
      method: "POST",
      cookie: staffCookie,
      body: { status: "no_show", reason: "did not arrive" },
    });
    check(noShowResponse.status === 200, `no-show failed: ${noShowResponse.text}`);
    const noShow = bookingResponseSchema.parse(noShowResponse.json).booking;
    check(noShow.status === "no_show" && noShow.completedAt !== null, "no-show state mismatch");
    const events = await db.inspector.query<{ event_type: string }>(
      "SELECT event_type FROM outbox WHERE aggregate_type = 'booking' ORDER BY event_type",
    );
    check(
      events.some((row) => row.event_type === "booking.moved") &&
        events.filter((row) => row.event_type === "booking.cancelled").length === 1 &&
        events.some((row) => row.event_type === "booking.status_changed"),
      `booking events mismatch: ${JSON.stringify(events)}`,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 73, "schema level 73 not recorded");
    pass(
      `M17.A-4 ${dialect}: failed move kept old slot, successful move swapped allocations atomically, cancellation/completion/no-show freed slots with separate history/events; schema 73 verified`,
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
  process.stdout.write("M17.A checks passed\n");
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
