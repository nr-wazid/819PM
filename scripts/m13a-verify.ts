#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  businessProfileResponseSchema,
  claimOwnerResponseSchema,
  hoursConfigResponseSchema,
  hoursUpdateResponseSchema,
  locationResponseSchema,
  publicBusinessResponseSchema,
  publicHoursPreviewResponseSchema,
  publicLocationHoursResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M13A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function min(weekday: number, start: string, end: string) {
  return { weekday, intervals: [{ start, end }] };
}
function emptyWeek() {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    intervals: [] as Array<{ start: string; end: string }>,
  }));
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
  return {
    async query<T>(s: string, p: unknown[] = []) {
      let index = 0;
      const converted = s.replaceAll("?", () => `$${++index}`);
      return (await pool.query(converted, p)).rows as T[];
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m13a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m13a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m13a_${process.pid}`;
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
  }
  const port = await freePort();
  const claimToken = `m13a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m13a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const adminPage = await req(base, "/admin/business");
    check(
      adminPage.status === 200 && adminPage.text.includes("Business profile and hours"),
      "business admin page missing",
    );
    const publicPage = await req(base, "/business");
    check(
      publicPage.status === 200 && publicPage.text.includes("Business profile"),
      "public business page missing",
    );
    const ownerEmail = `owner-m13a-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m13a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/business"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/business", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/business", {
        method: "PUT",
        cookie: staffCookie,
        body: { name: "Nope", locale: "en-US", currency: "USD", contact: {} },
      }),
      403,
      "FORBIDDEN",
    );
    const publicEmpty = await req(base, "/api/v1/public/business");
    check(
      publicEmpty.status === 200 &&
        publicBusinessResponseSchema.parse(publicEmpty.json).business === null,
      "public business should be unconfigured initially",
    );

    // Business profile persistence and safe audit.
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: "Acme Services",
        locale: "en-US",
        currency: "USD",
        contact: {
          email: "hello@acme.test",
          phone: "+1 555 0100",
          website: "https://acme.test",
        },
      },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const savedProfile = businessProfileResponseSchema.parse(businessSave.json);
    check(
      savedProfile.business?.name === "Acme Services" &&
        savedProfile.business.contact.email === "hello@acme.test" &&
        savedProfile.business.revision === 1,
      "business profile response mismatch",
    );
    const businessAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'business.updated'",
    );
    const businessAuditText = JSON.stringify(businessAudit.map((row) => row.change));
    check(
      businessAudit.length === 1 &&
        !businessAuditText.includes("hello@acme.test") &&
        !businessAuditText.includes("+1 555 0100") &&
        !businessAuditText.includes("https://acme.test"),
      "business audit leaked contact channel values",
    );
    const businessCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM business",
    );
    check(Number(businessCount[0]?.count) === 1, "business singleton count mismatch");

    // Locations and named zone validation.
    expectError(
      await req(base, "/api/v1/locations", {
        method: "POST",
        cookie: staffCookie,
        body: { name: "Nope", zone: "UTC", address: { line1: "1", city: "X" } },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/locations", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Bad zone", zone: "Mars/Olympus", address: { line1: "1", city: "X" } },
      }),
      400,
      "INVALID_REQUEST",
    );
    const branchA = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Downtown",
            zone: "America/Chicago",
            address: {
              line1: "1 Main St",
              city: "Springfield",
              region: "IL",
              postalCode: "62701",
              country: "US",
              directions: "Corner of Main and First",
            },
          },
        })
      ).json,
    ).location;
    check(
      branchA.name === "Downtown" &&
        branchA.zone === "America/Chicago" &&
        branchA.hoursVersion === 0,
      "branch A location response mismatch",
    );
    const branchB = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Westside",
            zone: "America/New_York",
            address: { line1: "9 West Rd", city: "Springfield", country: "US" },
          },
        })
      ).json,
    ).location;
    const locationAuditText = (
      await inspector.query<{ change: unknown }>(
        "SELECT change FROM audit WHERE action = 'location.created'",
      )
    )
      .map((row) => JSON.stringify(row.change))
      .join(" ");
    check(
      !locationAuditText.includes("1 Main St") && !locationAuditText.includes("9 West Rd"),
      "location audit leaked address values",
    );
    const profileWithLocations = businessProfileResponseSchema.parse(
      (await req(base, "/api/v1/business", { cookie: ownerCookie })).json,
    );
    check(
      profileWithLocations.locations.length === 2 &&
        profileWithLocations.locations.some((location) => location.id === branchA.id),
      "business profile locations mismatch",
    );

    // Weekly hours save, audit, outbox, and overlap rejection preserving saved data.
    const monday = 1;
    const weekOpen = emptyWeek();
    weekOpen[monday] = min(monday, "09:00", "17:00");
    const hoursSave = await req(base, `/api/v1/locations/${branchA.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      headers: { "x-trace-id": `m13a-hours-save-${dialect}` },
      body: { week: weekOpen, exceptions: [], zone: "America/Chicago" },
    });
    check(hoursSave.status === 200, `hours save failed: ${hoursSave.text}`);
    const savedHours = hoursUpdateResponseSchema.parse(hoursSave.json);
    check(
      savedHours.version === 1 && savedHours.conflicts.length === 0,
      "hours save response mismatch",
    );
    const hoursTrace = hoursSave.response.headers.get("x-trace-id");
    check(hoursTrace === `m13a-hours-save-${dialect}`, "hours response trace mismatch");
    const hoursAudit = await inspector.query<{ trace: string; change: unknown }>(
      "SELECT trace, change FROM audit WHERE action = 'hours.changed'",
    );
    const parsedHoursAudit =
      typeof hoursAudit[0]?.change === "string"
        ? (JSON.parse(hoursAudit[0].change) as Record<string, unknown>)
        : ((hoursAudit[0]?.change ?? {}) as Record<string, unknown>);
    check(
      hoursAudit.length === 1 &&
        hoursAudit[0]?.trace === hoursTrace &&
        parsedHoursAudit.version === 1 &&
        parsedHoursAudit.locationId === branchA.id,
      "hours.changed audit mismatch",
    );
    const hoursOutbox = await inspector.query<{
      event_type: string;
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT event_type, payload, trace, stream_sequence FROM outbox WHERE event_type = 'hours.changed'",
    );
    const outboxPayload =
      typeof hoursOutbox[0]?.payload === "string"
        ? (JSON.parse(hoursOutbox[0].payload as string) as Record<string, unknown>)
        : ((hoursOutbox[0]?.payload ?? {}) as Record<string, unknown>);
    check(
      hoursOutbox.length === 1 &&
        hoursOutbox[0]?.trace === hoursTrace &&
        Number(hoursOutbox[0]?.stream_sequence) === 1 &&
        outboxPayload.locationId === branchA.id &&
        outboxPayload.version === 1,
      "hours.changed outbox mismatch",
    );
    const hoursConfig = hoursConfigResponseSchema.parse(
      (await req(base, `/api/v1/locations/${branchA.id}/hours`, { cookie: ownerCookie })).json,
    );
    check(
      hoursConfig.version === 1 &&
        hoursConfig.week.find((day) => day.weekday === monday)?.intervals[0]?.start === "09:00",
      "saved hours config mismatch",
    );
    expectError(
      await req(base, `/api/v1/locations/${branchA.id}/hours`, {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          week: [
            ...emptyWeek().filter((day) => day.weekday !== monday),
            {
              weekday: monday,
              intervals: [
                { start: "09:00", end: "12:00" },
                { start: "11:00", end: "13:00" },
              ],
            },
          ],
          exceptions: [],
          zone: "America/Chicago",
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    const hoursRowsAfterReject = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM business_hours WHERE location_id = ?",
      [branchA.id],
    );
    const versionsAfterReject = await inspector.query<{ hours_version: number | string }>(
      "SELECT hours_version FROM location WHERE id = ?",
      [branchA.id],
    );
    const outboxAfterReject = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'hours.changed'",
    );
    check(
      Number(hoursRowsAfterReject[0]?.count) === 1 &&
        Number(versionsAfterReject[0]?.hours_version) === 1 &&
        Number(outboxAfterReject[0]?.count) === 1,
      "rejected overlapping intervals changed saved hours/version/outbox",
    );
    const previewAfterReject = publicHoursPreviewResponseSchema.parse(
      (await req(base, `/api/v1/public/locations/${branchA.id}/preview?date=2027-01-04&time=10:00`))
        .json,
    );
    check(
      previewAfterReject.status === "open" && previewAfterReject.intervals[0]?.start === "09:00",
      "saved hours preview changed after rejected overlap",
    );
    const notConfigured = publicHoursPreviewResponseSchema.parse(
      (await req(base, `/api/v1/public/locations/${branchB.id}/preview?date=2027-01-04&time=10:00`))
        .json,
    );
    check(
      notConfigured.status === "not_configured" && notConfigured.reason === "hours_not_configured",
      "unconfigured location should report not_configured",
    );
    pass(
      `M13-A ${dialect}: weekly hours save, outbox/audit and overlap rejection preserved saved hours and explained not configured`,
    );

    // Branch B Monday hours so holiday override can prove branch isolation.
    const weekB = emptyWeek();
    weekB[monday] = min(monday, "09:00", "17:00");
    const hoursB = await req(base, `/api/v1/locations/${branchB.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week: weekB, exceptions: [], zone: "America/New_York" },
    });
    check(hoursB.status === 200, "branch B hours save failed");

    // M13-1: holiday exception closes branch A Monday only; branch B stays open.
    const holidayDate = "2027-01-04";
    const nextMonday = "2027-01-11";
    const holidaySave = await req(base, `/api/v1/locations/${branchA.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        week: weekOpen,
        exceptions: [{ day: holidayDate, intervals: [] }],
        zone: "America/Chicago",
      },
    });
    check(holidaySave.status === 200, `holiday hours save failed: ${holidaySave.text}`);
    check(
      hoursUpdateResponseSchema.parse(holidaySave.json).version === 2,
      "holiday version mismatch",
    );
    const branchAHoliday = publicHoursPreviewResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/public/locations/${branchA.id}/preview?date=${holidayDate}&time=10:00`,
        )
      ).json,
    );
    check(
      branchAHoliday.status === "closed" &&
        branchAHoliday.reason === "exception_closure" &&
        branchAHoliday.exceptionApplied === true &&
        branchAHoliday.intervals.length === 0,
      "holiday exception should close branch A Monday",
    );
    const branchBHoliday = publicHoursPreviewResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/public/locations/${branchB.id}/preview?date=${holidayDate}&time=10:00`,
        )
      ).json,
    );
    check(
      branchBHoliday.status === "open" &&
        branchBHoliday.reason === "within_hours" &&
        branchBHoliday.intervals[0]?.start === "09:00" &&
        branchBHoliday.intervals[0]?.end === "17:00",
      "holiday exception should not affect branch B",
    );
    const branchANextMonday = publicHoursPreviewResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/public/locations/${branchA.id}/preview?date=${nextMonday}&time=10:00`,
        )
      ).json,
    );
    check(
      branchANextMonday.status === "open" && !branchANextMonday.exceptionApplied,
      "holiday exception should override only the selected date",
    );
    const branchASunday = publicHoursPreviewResponseSchema.parse(
      (await req(base, `/api/v1/public/locations/${branchA.id}/preview?date=2027-01-05&time=10:00`))
        .json,
    );
    check(
      branchASunday.status === "closed" && branchASunday.reason === "day_closed",
      "weekly closed weekday should explain day_closed",
    );
    const branchARange = publicLocationHoursResponseSchema.parse(
      (await req(base, `/api/v1/public/locations/${branchA.id}/hours?from=${holidayDate}&days=2`))
        .json,
    );
    check(
      branchARange.days[0]?.exceptionApplied === true &&
        branchARange.days[0]?.closure === true &&
        branchARange.days[0]?.intervals.length === 0 &&
        branchARange.days[1]?.intervals.length === 0,
      "public hours range should reflect holiday closure",
    );
    pass(
      `M13-1 ${dialect}: Monday holiday exception replaced branch A hours only; branch B and other weeks stayed open`,
    );

    // M13-3: midnight crossover splits across both local dates and survives server reload.
    const overnightWeek = emptyWeek();
    overnightWeek[monday] = { weekday: monday, intervals: [{ start: "22:00", end: "02:00" }] };
    const overnightSave = await req(base, `/api/v1/locations/${branchA.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week: overnightWeek, exceptions: [], zone: "America/Chicago" },
    });
    check(overnightSave.status === 200, `overnight hours save failed: ${overnightSave.text}`);
    check(
      hoursUpdateResponseSchema.parse(overnightSave.json).version === 3,
      "overnight version mismatch",
    );
    const overnightRange = publicLocationHoursResponseSchema.parse(
      (await req(base, `/api/v1/public/locations/${branchA.id}/hours?from=${holidayDate}&days=2`))
        .json,
    );
    check(
      overnightRange.days[0]?.intervals.length === 1 &&
        overnightRange.days[0]?.intervals[0]?.start === "22:00" &&
        overnightRange.days[0]?.intervals[0]?.end === "24:00" &&
        overnightRange.days[1]?.intervals.length === 1 &&
        overnightRange.days[1]?.intervals[0]?.start === "00:00" &&
        overnightRange.days[1]?.intervals[0]?.end === "02:00",
      "overnight hours should split across Monday and Tuesday",
    );
    const openMondayNight = publicHoursPreviewResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/public/locations/${branchA.id}/preview?date=${holidayDate}&time=23:00`,
        )
      ).json,
    );
    const openTuesdayEarly = publicHoursPreviewResponseSchema.parse(
      (await req(base, `/api/v1/public/locations/${branchA.id}/preview?date=2027-01-05&time=01:00`))
        .json,
    );
    const closedTuesdayLate = publicHoursPreviewResponseSchema.parse(
      (await req(base, `/api/v1/public/locations/${branchA.id}/preview?date=2027-01-05&time=03:00`))
        .json,
    );
    check(
      openMondayNight.status === "open" &&
        openMondayNight.intervals[0]?.end === "24:00" &&
        openTuesdayEarly.status === "open" &&
        openTuesdayEarly.intervals[0]?.start === "00:00" &&
        closedTuesdayLate.status === "closed" &&
        closedTuesdayLate.reason === "outside_hours",
      "overnight preview status mismatch on split dates",
    );

    // Archive branch B while referenced by hours; history remains readable, public list excludes it.
    const archiveB = await req(base, `/api/v1/locations/${branchB.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { active: false },
    });
    check(archiveB.status === 200, "archive branch B failed");
    check(
      locationResponseSchema.parse(archiveB.json).location.active === false,
      "archive flag mismatch",
    );
    const publicBusiness = publicBusinessResponseSchema.parse(
      (await req(base, "/api/v1/public/business")).json,
    );
    check(
      publicBusiness.business?.name === "Acme Services" &&
        publicBusiness.locations.length === 1 &&
        publicBusiness.locations[0]?.id === branchA.id,
      "public business should exclude archived branch B",
    );
    const archivedHours = publicLocationHoursResponseSchema.parse(
      (await req(base, `/api/v1/public/locations/${branchB.id}/hours?from=${holidayDate}&days=1`))
        .json,
    );
    check(
      archivedHours.location.active === false &&
        archivedHours.version === 1 &&
        archivedHours.days[0]?.intervals[0]?.start === "09:00",
      "archived branch history/hours should remain readable",
    );

    // Restart the production server and verify persisted profile/hours projection after reload.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedRange = publicLocationHoursResponseSchema.parse(
      (await req(base, `/api/v1/public/locations/${branchA.id}/hours?from=${holidayDate}&days=2`))
        .json,
    );
    check(
      reloadedRange.version === 3 &&
        reloadedRange.days[0]?.intervals[0]?.start === "22:00" &&
        reloadedRange.days[0]?.intervals[0]?.end === "24:00" &&
        reloadedRange.days[1]?.intervals[0]?.start === "00:00" &&
        reloadedRange.days[1]?.intervals[0]?.end === "02:00",
      "overnight hours did not persist after reload",
    );
    const reloadedConfig = hoursConfigResponseSchema.parse(
      (await req(base, `/api/v1/locations/${branchA.id}/hours`, { cookie: ownerCookie })).json,
    );
    check(
      reloadedConfig.version === 3 && reloadedConfig.zone === "America/Chicago",
      "saved hours config did not persist after reload",
    );
    const reloadedBusiness = businessProfileResponseSchema.parse(
      (await req(base, "/api/v1/business", { cookie: ownerCookie })).json,
    );
    check(
      reloadedBusiness.business?.name === "Acme Services" &&
        reloadedBusiness.locations.length === 2,
      "business/location data did not persist after reload",
    );
    pass(
      `M13-3 ${dialect}: midnight crossover rendered 22:00-24:00 Monday and 00:00-02:00 Tuesday after server reload`,
    );
    const expectedOutbox = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'hours.changed'",
    );
    check(Number(expectedOutbox[0]?.count) === 4, "hours.changed outbox event count mismatch");
    expectError(
      await req(base, "/api/v1/locations/missing-location/hours", { cookie: ownerCookie }),
      404,
      "LOCATION_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/public/locations/missing-location/preview"),
      404,
      "LOCATION_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/public/locations/${branchA.id}/preview?date=not-a-date`),
      400,
      "INVALID_REQUEST",
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M13.A checks passed\n");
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
