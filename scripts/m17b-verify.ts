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
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  locationResponseSchema,
  recurringBookingCommitResponseSchema,
  recurringBookingPreviewResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
} from "@sbp/contracts";
import { zonedDateTimeToUtc } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M17B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m17b-"));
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
    const path = join(workDir, `m17b-${databaseCounter}.sqlite`);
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
  const name = `svc_m17b_${process.pid}_${databaseCounter}`;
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
    BETTER_AUTH_SECRET: `m17b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m17b-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m17b-${dialect}@example.test`;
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
    const noBookingSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `nobook-m17b-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Booking",
      },
    });
    check(noBookingSignUp.status === 200, `no-booking signup failed: ${noBookingSignUp.text}`);
    const noBookingCookie = cookieHeader(noBookingSignUp.response);

    const bookingsPage = await req(base, "/admin/bookings");
    check(
      bookingsPage.status === 200 && bookingsPage.text.includes("Bookings"),
      "bookings admin page missing",
    );
    const bookPage = await req(base, "/book");
    check(
      bookPage.status === 200 && bookPage.text.includes("Book an appointment"),
      "public booking page missing",
    );
    expectError(
      await req(base, "/api/v1/bookings/recurring/preview", {
        method: "POST",
        body: { serviceId: "x", locationId: "y", rule: {} },
      }),
      400,
      "INVALID_REQUEST",
    );

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Series Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const locationResponse = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "DST Studio",
        zone: "America/New_York",
        address: { line1: "1 Main", city: "Metro" },
      },
    });
    check(locationResponse.status === 201, `location create failed: ${locationResponse.text}`);
    const location = locationResponseSchema.parse(locationResponse.json).location;
    const week = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "00:00", end: "23:59" }],
    }));
    const hoursResponse = await req(base, `/api/v1/locations/${location.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week, exceptions: [], zone: "America/New_York" },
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
            title: "Group consult",
            kind: "service",
            pricing: "fixed",
            durationMin: 30,
            beforeMin: 5,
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
        body: { kind, name, locationId: location.id, capacity: 2 },
      });
      check(response.status === 201, `resource ${name} failed: ${response.text}`);
      return resourceResponseSchema.parse(response.json).resource;
    }
    const staffA = await createResource("staff", "Group Practitioner");
    const roomA = await createResource("room", "Group Room");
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
      start: "00:00",
      end: "23:59",
      effectiveFrom: "2027-01-01",
      effectiveTo: "2027-12-31",
    };
    for (const resourceId of [staffA.id, roomA.id]) {
      const roster = await req(base, `/api/v1/resources/${resourceId}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { zone: "America/New_York", rules: [baseRule] },
      });
      check(roster.status === 200, `roster save failed: ${roster.text}`);
      resourceRosterResponseSchema.parse(roster.json);
    }

    // M17.B-1: group seats consume resource capacity and idempotency hashes seats.
    async function hold(start: number, seats: number, key: string, display: string, email: string) {
      return req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `m17b-${key}-${dialect}` },
        body: {
          locationId: location.id,
          serviceId: service.id,
          start,
          seats,
          contact: { display, email },
        },
      });
    }
    const slot1 = zonedDateTimeToUtc(2027, 3, 10, 10, 0, "America/New_York");
    const slot2 = zonedDateTimeToUtc(2027, 3, 11, 10, 0, "America/New_York");
    const hold1Response = await hold(
      slot1,
      1,
      "seats-one-a",
      "Guest One",
      `seat-one-a-${dialect}@example.test`,
    );
    check(hold1Response.status === 201, `seat hold 1 failed: ${hold1Response.text}`);
    const hold1 = bookingHoldCreateResponseSchema.parse(hold1Response.json);
    check(
      hold1.hold.seats === 1 &&
        hold1.hold.terms.seats === 1 &&
        hold1.hold.allocations.length === 2 &&
        hold1.hold.allocations.every((allocation) => allocation.units === 1),
      `seat hold 1 mismatch: ${JSON.stringify(hold1.hold)}`,
    );
    const hold2Response = await hold(
      slot1,
      1,
      "seats-one-b",
      "Guest Two",
      `seat-one-b-${dialect}@example.test`,
    );
    check(hold2Response.status === 201, `second seat hold failed: ${hold2Response.text}`);
    const hold2 = bookingHoldCreateResponseSchema.parse(hold2Response.json);
    check(
      hold2.hold.seats === 1 &&
        hold2.hold.allocations.every((allocation) => allocation.units === 1),
      "second seat hold mismatch",
    );
    const hold3Response = await hold(
      slot1,
      1,
      "seats-one-c",
      "Guest Three",
      `seat-one-c-${dialect}@example.test`,
    );
    expectError(hold3Response, 409, "BOOKING_SLOT_UNAVAILABLE");
    const replayHold1 = await hold(
      slot1,
      1,
      "seats-one-a",
      "Guest One",
      `seat-one-a-${dialect}@example.test`,
    );
    check(replayHold1.status === 200, `seat hold replay failed: ${replayHold1.text}`);
    const replayHold1Body = bookingHoldCreateResponseSchema.parse(replayHold1.json);
    check(replayHold1Body.hold.id === hold1.hold.id, "seat hold replay created another hold");
    const conflictHoldKey = await hold(
      slot1,
      2,
      "seats-one-a",
      "Guest One",
      `seat-one-a-${dialect}@example.test`,
    );
    expectError(conflictHoldKey, 409, "BOOKING_IDEMPOTENCY_CONFLICT");
    const groupHoldResponse = await hold(
      slot2,
      2,
      "seats-two",
      "Group Guest",
      `seat-two-${dialect}@example.test`,
    );
    check(groupHoldResponse.status === 201, `group hold failed: ${groupHoldResponse.text}`);
    const groupHold = bookingHoldCreateResponseSchema.parse(groupHoldResponse.json);
    check(
      groupHold.hold.seats === 2 &&
        groupHold.hold.terms.seats === 2 &&
        groupHold.hold.allocations.length === 2 &&
        groupHold.hold.allocations.every((allocation) => allocation.units === 2),
      `group hold mismatch: ${JSON.stringify(groupHold.hold)}`,
    );
    const extraGroupResponse = await hold(
      slot2,
      1,
      "seats-two-extra",
      "Extra",
      `seat-two-extra-${dialect}@example.test`,
    );
    expectError(extraGroupResponse, 409, "BOOKING_SLOT_UNAVAILABLE");
    const holdAllocationRows = await db.inspector.query<{ total: number | string | null }>(
      "SELECT SUM(units) AS total FROM booking_allocation WHERE status = 'active'",
    );
    check(
      Number(holdAllocationRows[0]?.total) === 8,
      `seat allocation units mismatch: ${JSON.stringify(holdAllocationRows)}`,
    );
    const groupConfirm = await req(base, `/api/v1/holds/${groupHold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: groupHold.ownerKey, termsVersion: 1 },
    });
    check(groupConfirm.status === 201, `group hold confirm failed: ${groupConfirm.text}`);
    const groupBooking = bookingConfirmResponseSchema.parse(groupConfirm.json);
    const groupDetail = bookingDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/bookings/${groupBooking.bookingId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      groupDetail.booking.status === "confirmed" &&
        groupDetail.booking.seats === 2 &&
        groupDetail.booking.policy.seats === 2 &&
        groupDetail.booking.allocations.length === 2 &&
        groupDetail.booking.allocations.every(
          (allocation) => allocation.status === "converted" && allocation.units === 2,
        ),
      `confirmed group booking mismatch: ${JSON.stringify(groupDetail)}`,
    );
    pass(
      `M17.B-1 ${dialect}: group seats persisted in holds/terms/allocations; two single-seat holds filled capacity 2, third failed; seats=2 group hold consumed 2 units per resource and blocked extra; idempotency replay matched and seat-different replay conflicted`,
    );

    // M17.B-2: DST-safe finite recurrence preview is transient.
    const previewSpringRule = {
      frequency: "daily",
      interval: 1,
      anchorDate: "2027-03-13",
      localTime: "02:30",
      count: 3,
    };
    const previewRequest = (rule: Record<string, unknown>, seats = 1) =>
      req(base, "/api/v1/bookings/recurring/preview", {
        method: "POST",
        cookie: ownerCookie,
        body: { serviceId: service.id, locationId: location.id, seats, rule },
      });
    const springResponse = await previewRequest(previewSpringRule);
    check(springResponse.status === 200, `spring preview failed: ${springResponse.text}`);
    const springPreview = recurringBookingPreviewResponseSchema.parse(springResponse.json);
    check(
      springPreview.zone === "America/New_York" &&
        springPreview.seats === 1 &&
        springPreview.occurrences.length === 2 &&
        springPreview.skipped.length === 1 &&
        springPreview.skipped[0]?.localDate === "2027-03-14" &&
        springPreview.skipped[0]?.localTime === "02:30" &&
        springPreview.skipped[0]?.reason === "nonexistent_local_time" &&
        springPreview.occurrences[0]?.localDate === "2027-03-13" &&
        springPreview.occurrences[0]?.offsetLabel === "-05:00" &&
        springPreview.occurrences[0]?.start === Date.UTC(2027, 2, 13, 7, 30) &&
        springPreview.occurrences[1]?.localDate === "2027-03-15" &&
        springPreview.occurrences[1]?.offsetLabel === "-04:00" &&
        springPreview.occurrences[1]?.start === Date.UTC(2027, 2, 15, 6, 30) &&
        springPreview.availableCount === 2 &&
        springPreview.conflictCount === 0,
      `spring-forward preview mismatch: ${JSON.stringify(springPreview)}`,
    );
    const fallPreviewRule = {
      frequency: "daily",
      interval: 1,
      anchorDate: "2027-11-06",
      localTime: "01:30",
      count: 2,
    };
    const fallResponse = await previewRequest(fallPreviewRule);
    check(fallResponse.status === 200, `fall preview failed: ${fallResponse.text}`);
    const fallPreview = recurringBookingPreviewResponseSchema.parse(fallResponse.json);
    const nov7 = fallPreview.occurrences.filter(
      (occurrence) => occurrence.localDate === "2027-11-07",
    );
    check(
      fallPreview.occurrences.length === 3 &&
        fallPreview.skipped.length === 0 &&
        nov7.length === 2 &&
        nov7[0]?.offsetLabel === "-04:00" &&
        nov7[0]?.start === Date.UTC(2027, 10, 7, 5, 30) &&
        nov7[0]?.ambiguous === true &&
        nov7[1]?.offsetLabel === "-05:00" &&
        nov7[1]?.start === Date.UTC(2027, 10, 7, 6, 30) &&
        nov7[1]?.ambiguous === true &&
        fallPreview.availableCount === 3 &&
        fallPreview.conflictCount === 0,
      `fall-back repeated hour mismatch: ${JSON.stringify(fallPreview)}`,
    );
    const weeklyPreview = recurringBookingPreviewResponseSchema.parse(
      (
        await previewRequest({
          frequency: "weekly",
          interval: 1,
          weekdays: [1, 3],
          anchorDate: "2027-03-15",
          localTime: "10:00",
          count: 4,
        })
      ).json,
    );
    check(
      weeklyPreview.occurrences.length === 4 &&
        weeklyPreview.occurrences.every((occurrence) => {
          const date = new Date(`${occurrence.localDate}T00:00:00Z`);
          return date.getUTCDay() === 1 || date.getUTCDay() === 3;
        }),
      `weekly recurrence mismatch: ${JSON.stringify(weeklyPreview)}`,
    );
    expectError(
      await previewRequest({
        frequency: "daily",
        interval: 1,
        anchorDate: "2027-03-13",
        localTime: "02:30",
      }),
      400,
      "BOOKING_SERIES_INVALID_RULE",
    );
    expectError(
      await previewRequest({
        frequency: "weekly",
        interval: 1,
        anchorDate: "2027-03-13",
        localTime: "02:30",
        count: 2,
      }),
      400,
      "BOOKING_SERIES_INVALID_RULE",
    );
    expectError(
      await req(base, "/api/v1/bookings/recurring/preview", {
        method: "POST",
        cookie: noBookingCookie,
        body: { serviceId: service.id, locationId: location.id, rule: previewSpringRule },
      }),
      403,
      "FORBIDDEN",
    );
    const previewCounts = await db.inspector.query<{
      series: number | string;
      bookings: number | string;
      series_audits: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM booking_series) AS series,
        (SELECT COUNT(*) FROM booking) AS bookings,
        (SELECT COUNT(*) FROM audit WHERE action = 'booking.series_committed') AS series_audits`,
    );
    check(
      Number(previewCounts[0]?.series) === 0 &&
        Number(previewCounts[0]?.bookings) === 1 &&
        Number(previewCounts[0]?.series_audits) === 0,
      `recurring preview wrote state: ${JSON.stringify(previewCounts)}`,
    );
    pass(
      `M17.B-2 ${dialect}: spring-forward nonexistent time skipped and valid occurrences kept EST/EDT offsets; fall-back repeated hour produced two distinct instants with -04:00/-05:00; weekly finite preview worked; invalid rules rejected and preview wrote zero series/bookings/audits`,
    );

    // M17.B-3: commit only explicit reviewed set; conflicts reject atomically; new reviewed set accepted.
    const commitBody = (overrides: Record<string, unknown> = {}) => ({
      serviceId: service.id,
      locationId: location.id,
      seats: 1,
      rule: previewSpringRule,
      previewDigest: springPreview.previewDigest,
      selectedKeys: springPreview.occurrences.map((occurrence) => occurrence.key),
      contact: {
        display: "Series Guest",
        email: `series-${dialect}@example.test`,
      },
      ...overrides,
    });
    expectError(
      await req(base, "/api/v1/bookings/recurring", {
        method: "POST",
        cookie: ownerCookie,
        body: commitBody({ selectedKeys: [springPreview.occurrences[0]?.key] }),
      }),
      409,
      "BOOKING_SERIES_INCOMPLETE_SET",
    );
    expectError(
      await req(base, "/api/v1/bookings/recurring", {
        method: "POST",
        cookie: ownerCookie,
        body: commitBody({ previewDigest: "0".repeat(64) }),
      }),
      409,
      "BOOKING_SERIES_STALE",
    );
    const commitResponse = await req(base, "/api/v1/bookings/recurring", {
      method: "POST",
      cookie: ownerCookie,
      body: commitBody(),
    });
    check(commitResponse.status === 201, `series commit failed: ${commitResponse.text}`);
    const committed = recurringBookingCommitResponseSchema.parse(commitResponse.json);
    check(
      committed.series.zone === "America/New_York" &&
        committed.series.until === "2027-03-15" &&
        committed.bookings.length === 2 &&
        committed.bookingIds.length === 2 &&
        committed.bookings.every(
          (booking) =>
            booking.seriesId === committed.series.id &&
            booking.status === "confirmed" &&
            booking.seats === 1 &&
            booking.policy.seats === 1 &&
            booking.allocations.length === 2 &&
            booking.allocations.every((allocation) => allocation.status === "converted"),
        ) &&
        committed.bookings[0]?.start === Date.UTC(2027, 2, 13, 7, 30) &&
        committed.bookings[1]?.start === Date.UTC(2027, 2, 15, 6, 30),
      `committed series mismatch: ${JSON.stringify(committed)}`,
    );
    const seriesId = committed.series.id;
    const persisted = await db.inspector.query<{
      series: number | string;
      bookings: number | string;
      holds: number | string;
      allocations: number | string;
      histories: number | string;
      confirmed_audits: number | string;
      series_audits: number | string;
      contacts: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM booking_series) AS series,
        (SELECT COUNT(*) FROM booking WHERE series_id = ?) AS bookings,
        (SELECT COUNT(*) FROM booking_hold WHERE state = 'converted') AS holds,
        (SELECT COUNT(*) FROM booking_allocation WHERE status = 'converted') AS allocations,
        (SELECT COUNT(*) FROM booking_history WHERE action = 'confirmed') AS histories,
        (SELECT COUNT(*) FROM audit WHERE action = 'booking.confirmed') AS confirmed_audits,
        (SELECT COUNT(*) FROM audit WHERE action = 'booking.series_committed') AS series_audits,
        (SELECT COUNT(*) FROM crm_activity WHERE source_key = ?) AS contacts`,
      [seriesId, `booking-series:${seriesId}`],
    );
    check(
      Number(persisted[0]?.series) === 1 &&
        Number(persisted[0]?.bookings) === 2 &&
        Number(persisted[0]?.holds) === 3 &&
        Number(persisted[0]?.allocations) === 6 &&
        Number(persisted[0]?.histories) === 3 &&
        Number(persisted[0]?.confirmed_audits) === 3 &&
        Number(persisted[0]?.series_audits) === 1 &&
        Number(persisted[0]?.contacts) === 1,
      `series persistence mismatch: ${JSON.stringify(persisted)}`,
    );
    const seriesAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'booking.series_committed'",
    );
    const seriesAuditText = JSON.stringify(parseJson(seriesAudit[0]?.change));
    check(
      !seriesAuditText.includes("Series Guest") &&
        !seriesAuditText.includes(`series-${dialect}@example.test`) &&
        seriesAuditText.includes(seriesId),
      `series audit leaked contact data: ${seriesAuditText}`,
    );
    const confirmedEvents = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'booking.confirmed' ORDER BY aggregate_id",
    );
    const seriesEvents = await db.inspector.query<{ payload: unknown; aggregate_type: string }>(
      "SELECT payload, aggregate_type FROM outbox WHERE event_type = 'booking.series_committed'",
    );
    const seriesEventPayload = parseJson<Record<string, unknown>>(seriesEvents[0]?.payload);
    check(
      confirmedEvents.length === 3 &&
        confirmedEvents.every((event) => {
          const payload = parseJson<Record<string, unknown>>(event.payload);
          return Object.keys(payload).sort().join(",") === "bookingId,version";
        }) &&
        seriesEvents.length === 1 &&
        seriesEvents[0]?.aggregate_type === "booking_series" &&
        Object.keys(seriesEventPayload).sort().join(",") === "bookingIds,seriesId" &&
        seriesEventPayload.seriesId === seriesId &&
        Array.isArray(seriesEventPayload.bookingIds) &&
        seriesEventPayload.bookingIds.length === 2,
      `series outbox mismatch: ${JSON.stringify({ confirmedEvents, seriesEvents })}`,
    );
    const listBookings = bookingListResponseSchema.parse(
      (await req(base, "/api/v1/bookings", { cookie: ownerCookie })).json,
    );
    const seriesBookings = listBookings.bookings.filter((booking) => booking.seriesId === seriesId);
    check(
      listBookings.bookings.length === 3 &&
        seriesBookings.length === 2 &&
        listBookings.bookings.some(
          (booking) =>
            booking.id === groupBooking.bookingId &&
            booking.seriesId === null &&
            booking.seats === 2,
        ),
      `bookings list mismatch after series commit: ${JSON.stringify(listBookings)}`,
    );

    // Capacity conflict: seats=2 preview against one-seat bookings is conflicting and commit fails atomically.
    const conflictPreviewResponse = await previewRequest(previewSpringRule, 2);
    check(
      conflictPreviewResponse.status === 200,
      `conflict preview failed: ${conflictPreviewResponse.text}`,
    );
    const conflictPreview = recurringBookingPreviewResponseSchema.parse(
      conflictPreviewResponse.json,
    );
    check(
      conflictPreview.occurrences.length === 2 &&
        conflictPreview.conflictCount === 2 &&
        conflictPreview.availableCount === 0 &&
        conflictPreview.occurrences.every(
          (occurrence) =>
            occurrence.status === "conflict" &&
            occurrence.reason !== null &&
            occurrence.reason.includes("No available resources"),
        ),
      `conflict preview mismatch: ${JSON.stringify(conflictPreview)}`,
    );
    expectError(
      await req(base, "/api/v1/bookings/recurring", {
        method: "POST",
        cookie: ownerCookie,
        body: commitBody({
          seats: 2,
          previewDigest: conflictPreview.previewDigest,
          selectedKeys: conflictPreview.occurrences.map((occurrence) => occurrence.key),
        }),
      }),
      409,
      "BOOKING_SERIES_CONFLICT",
    );
    const afterConflict = await db.inspector.query<{
      series: number | string;
      bookings: number | string;
    }>(
      `SELECT (SELECT COUNT(*) FROM booking_series) AS series, (SELECT COUNT(*) FROM booking) AS bookings`,
    );
    check(
      Number(afterConflict[0]?.series) === 1 && Number(afterConflict[0]?.bookings) === 3,
      "conflicting series commit wrote partial state",
    );
    // Partial acceptance requires a new reviewed finite set: preview count=1 on Mar 13 fits remaining capacity.
    const reducedRule = { ...previewSpringRule, count: 1 };
    const reducedPreview = recurringBookingPreviewResponseSchema.parse(
      (await previewRequest(reducedRule, 1)).json,
    );
    check(
      reducedPreview.occurrences.length === 1 &&
        reducedPreview.availableCount === 1 &&
        reducedPreview.conflictCount === 0 &&
        reducedPreview.occurrences[0]?.localDate === "2027-03-13",
      `reduced finite preview mismatch: ${JSON.stringify(reducedPreview)}`,
    );
    const reducedCommitResponse = await req(base, "/api/v1/bookings/recurring", {
      method: "POST",
      cookie: ownerCookie,
      body: commitBody({
        rule: reducedRule,
        previewDigest: reducedPreview.previewDigest,
        selectedKeys: reducedPreview.occurrences.map((occurrence) => occurrence.key),
      }),
    });
    check(
      reducedCommitResponse.status === 201,
      `reduced series commit failed: ${reducedCommitResponse.text}`,
    );
    const reducedCommitted = recurringBookingCommitResponseSchema.parse(reducedCommitResponse.json);
    check(
      reducedCommitted.series.id !== seriesId &&
        reducedCommitted.bookings.length === 1 &&
        reducedCommitted.bookings[0]?.start === Date.UTC(2027, 2, 13, 7, 30),
      `reduced series mismatch: ${JSON.stringify(reducedCommitted)}`,
    );
    const finalCounts = await db.inspector.query<{
      series: number | string;
      bookings: number | string;
    }>(
      `SELECT (SELECT COUNT(*) FROM booking_series) AS series, (SELECT COUNT(*) FROM booking) AS bookings`,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(
      Number(finalCounts[0]?.series) === 2 &&
        Number(finalCounts[0]?.bookings) === 4 &&
        Number(schemaRow[0]?.schema_level) === 70,
      `final counts/schema mismatch: ${JSON.stringify({ finalCounts, schemaRow })}`,
    );
    pass(
      `M17.B-3 ${dialect}: partial selected set/stale digest/conflicting seats=2 commits rejected atomically; full reviewed set created series, 2 bookings/holds/allocations/history/audits/outbox and one contact activity with redacted audit; newly previewed reduced finite set committed one more booking; schema 70 preserved`,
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
  process.stdout.write("M17.B checks passed\n");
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
