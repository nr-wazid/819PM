#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  hoursUpdateResponseSchema,
  locationResponseSchema,
  offeringRequirementsResponseSchema,
  publicStaffResponseSchema,
  resourceAllocationResponseSchema,
  resourceDetailResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
  resourceScheduleResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M15A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const DAY_MS = 24 * 60 * 60 * 1000;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : value;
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
const workDir = mkdtempSync(join(WORK_DIR, "m15a-"));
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
    const path = join(workDir, `m15a-${databaseCounter}.sqlite`);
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
  const name = `svc_m15a_${process.pid}_${databaseCounter}`;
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

const MONDAY = Date.UTC(2027, 0, 11, 0, 0, 0);
const TUESDAY = MONDAY + DAY_MS;
const utc = (day: number, hour: number, minute = 0) => day + hour * 3_600_000 + minute * 60_000;

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const port = await freePort();
  const server = await startServer(
    {
      ...db.env,
      BETTER_AUTH_SECRET: `m15a-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m15a-claim-${dialect}-${process.pid}`,
      ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: `owner-m15a-${dialect}@example.test`,
        credential: PASSWORD,
        claimProof: `m15a-claim-${dialect}-${process.pid}`,
      },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: `owner-m15a-${dialect}@example.test`, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `nostaff-m15a-${dialect}@example.test`, password: PASSWORD, name: "No Staff" },
    });
    check(staffSignUp.status === 200, `staff signup failed: ${staffSignUp.text}`);
    const noStaffUser = (staffSignUp.json as { user?: { id?: string } }).user;
    check(typeof noStaffUser?.id === "string", "staff user id missing");
    const noStaffCookie = cookieHeader(staffSignUp.response);

    const ownerRule = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = 'resources.schedule'",
    );
    check(Number(ownerRule[0]?.count) === 1, "owner resources.schedule rule missing");

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: `Resources M15A ${dialect}`,
        locale: "en",
        currency: "GBP",
        contact: {},
      },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const branchAResponse = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Branch A",
        zone: "Europe/London",
        address: { line1: "1 High St", city: "London" },
      },
    });
    check(branchAResponse.status === 201, `branch A create failed: ${branchAResponse.text}`);
    const branchA = locationResponseSchema.parse(branchAResponse.json).location;
    const branchBResponse = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Branch B",
        zone: "Europe/London",
        address: { line1: "2 Low St", city: "London" },
      },
    });
    check(branchBResponse.status === 201, `branch B create failed: ${branchBResponse.text}`);
    const branchB = locationResponseSchema.parse(branchBResponse.json).location;
    const week = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "09:00", end: "17:00" }],
    }));
    const saveHours = async (exceptions: Array<{ day: string; intervals: [] }>) => {
      const result = await req(base, `/api/v1/locations/${branchA.id}/hours`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { week, exceptions, zone: "Europe/London" },
      });
      check(result.status === 200, `hours save failed: ${result.text}`);
      hoursUpdateResponseSchema.parse(result.json);
    };
    await saveHours([]);

    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Treatments", position: 1 },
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
            title: "Facial",
            kind: "service",
            pricing: "fixed",
            durationMin: 120,
            bookable: true,
          },
        })
      ).json,
    ).service;
    for (const location of [branchA, branchB]) {
      const offering = await req(
        base,
        `/api/v1/catalog/services/${service.id}/offerings/${location.id}`,
        {
          method: "PUT",
          cookie: ownerCookie,
          body: { amount: 9000, currency: "GBP", visible: true },
        },
      );
      check(offering.status === 200, `offering failed: ${offering.text}`);
    }

    const resourcesPage = await req(base, "/admin/resources");
    check(
      resourcesPage.status === 200 && resourcesPage.text.includes("Resources and roster"),
      `resources admin page missing: ${resourcesPage.status}`,
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 &&
        homePage.text.includes("/admin/resources") &&
        homePage.text.includes("/staff"),
      "resources or public staff nav links missing",
    );
    const staffPage = await req(base, "/staff");
    check(
      staffPage.status === 200 && staffPage.text.includes("Staff"),
      "public staff page missing",
    );
    expectError(await req(base, "/api/v1/resources"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/resources", { cookie: noStaffCookie }), 403, "FORBIDDEN");

    async function createResource(body: Record<string, unknown>) {
      const result = await req(base, "/api/v1/resources", {
        method: "POST",
        cookie: ownerCookie,
        body,
      });
      check(result.status === 201, `resource create failed: ${result.text}`);
      return resourceResponseSchema.parse(result.json).resource;
    }
    const staffA = await createResource({
      kind: "staff",
      name: "Alice Stylist",
      locationId: branchA.id,
      staff: {
        userId: noStaffUser.id,
        publicBio: "Senior stylist",
        publicVisible: true,
      },
    });
    const staffB = await createResource({
      kind: "staff",
      name: "Bob Remote",
      locationId: branchB.id,
      staff: { publicBio: "Hidden remote bio", publicVisible: false },
    });
    const staffUnqualified = await createResource({
      kind: "staff",
      name: "Una Unqualified",
      locationId: branchA.id,
      staff: { publicVisible: false },
    });
    const roomA = await createResource({
      kind: "room",
      name: "Room A",
      locationId: branchA.id,
      capacity: 2,
    });
    const roomGroup = await createResource({
      kind: "room",
      name: "Group Room",
      locationId: branchA.id,
      capacity: 4,
    });
    const roomB = await createResource({
      kind: "room",
      name: "Room B",
      locationId: branchB.id,
      capacity: 2,
    });
    const chairA = await createResource({
      kind: "chair",
      name: "Chair A",
      locationId: branchA.id,
      capacity: 1,
    });
    const equipmentA = await createResource({
      kind: "equipment",
      name: "Steamer",
      locationId: branchA.id,
      capacity: 1,
    });
    check(
      staffA.staff?.publicVisible === true &&
        staffA.staff.userId === noStaffUser.id &&
        staffB.staff?.publicVisible === false &&
        roomGroup.capacity === 4,
      "created resource shape mismatch",
    );

    const publicStaff = publicStaffResponseSchema.parse(
      (await req(base, `/api/v1/public/staff?location=${branchA.id}`)).json,
    );
    check(
      publicStaff.staff.length === 1 &&
        publicStaff.staff[0]?.resourceId === staffA.id &&
        publicStaff.staff[0]?.name === "Alice Stylist" &&
        publicStaff.staff[0]?.publicBio === "Senior stylist" &&
        publicStaff.staff[0]?.locationName === "Branch A" &&
        !JSON.stringify(publicStaff).includes("Hidden remote bio") &&
        !JSON.stringify(publicStaff).includes(noStaffUser.id),
      `public staff visibility mismatch: ${JSON.stringify(publicStaff)}`,
    );
    const publicStaffB = publicStaffResponseSchema.parse(
      (await req(base, `/api/v1/public/staff?location=${branchB.id}`)).json,
    );
    check(publicStaffB.staff.length === 0, "non-opt-in staff exposed publicly");

    const qualification = await req(base, `/api/v1/resources/${staffA.id}/qualifications`, {
      method: "POST",
      cookie: ownerCookie,
      body: { serviceId: service.id },
    });
    check(qualification.status === 201, `qualification failed: ${qualification.text}`);
    resourceQualificationResponseSchema.parse(qualification.json);
    const qualificationReplay = await req(base, `/api/v1/resources/${staffA.id}/qualifications`, {
      method: "POST",
      cookie: ownerCookie,
      body: { serviceId: service.id },
    });
    check(
      qualificationReplay.status === 200,
      `qualification replay failed: ${qualificationReplay.text}`,
    );
    const detail = resourceDetailResponseSchema.parse(
      (await req(base, `/api/v1/resources/${staffA.id}`, { cookie: ownerCookie })).json,
    );
    check(
      detail.qualifications.length === 1 &&
        detail.qualifications[0]?.serviceId === service.id &&
        detail.qualifications[0]?.locationId === branchA.id,
      "qualification detail mismatch",
    );
    expectError(
      await req(base, `/api/v1/resources/${roomA.id}/qualifications`, {
        method: "POST",
        cookie: ownerCookie,
        body: { serviceId: service.id },
      }),
      400,
      "INVALID_REQUEST",
    );

    const requirementsA = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${branchA.id}/requirements`,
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
    check(requirementsA.status === 200, `requirements save failed: ${requirementsA.text}`);
    offeringRequirementsResponseSchema.parse(requirementsA.json);
    expectError(
      await req(
        base,
        `/api/v1/catalog/services/${service.id}/offerings/${branchA.id}/requirements`,
        {
          method: "PUT",
          cookie: ownerCookie,
          body: {
            requirements: [
              { kind: "staff", units: 1 },
              { kind: "staff", units: 2 },
            ],
          },
        },
      ),
      400,
      "INVALID_REQUEST",
    );
    const requirementsB = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${branchB.id}/requirements`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { requirements: [{ kind: "staff", units: 1 }] },
      },
    );
    check(requirementsB.status === 200, `branch B requirements save failed: ${requirementsB.text}`);

    async function saveRoster(
      resourceId: string,
      rules: Array<Record<string, unknown>>,
      blocks?: Array<Record<string, unknown>>,
    ) {
      const response = await req(base, `/api/v1/resources/${resourceId}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          zone: "Europe/London",
          rules,
          ...(blocks !== undefined ? { blocks } : {}),
        },
      });
      check(response.status === 200, `roster save failed: ${response.text}`);
      return resourceRosterResponseSchema.parse(response.json);
    }
    const mondayRule = (
      start: string,
      end: string,
      breaks?: Array<{ start: string; end: string }>,
    ) => ({
      weekdays: [1, 2, 3, 4, 5],
      start,
      end,
      effectiveFrom: "2027-01-01",
      effectiveTo: "2027-12-31",
      ...(breaks ? { breaks } : {}),
    });
    const staffBlock = {
      sourceKey: "appointment:holiday",
      start: utc(TUESDAY, 10),
      end: utc(TUESDAY, 11),
    };
    const staffRoster1 = await saveRoster(
      staffA.id,
      [mondayRule("08:00", "13:00", [{ start: "08:00", end: "09:00" }])],
      [staffBlock],
    );
    check(
      staffRoster1.version === 1 &&
        staffRoster1.conflicts.some(
          (conflict) =>
            conflict.sourceKey === "appointment:holiday" &&
            conflict.start === utc(TUESDAY, 10) &&
            conflict.end === utc(TUESDAY, 11),
        ),
      `roster conflict mismatch: ${JSON.stringify(staffRoster1)}`,
    );
    const staffRoster2 = await saveRoster(staffA.id, [
      mondayRule("08:00", "13:00", [{ start: "08:00", end: "09:00" }]),
    ]);
    check(
      staffRoster2.version === 2 &&
        staffRoster2.conflicts.some((conflict) => conflict.sourceKey === "appointment:holiday"),
      `roster update did not preserve/report existing block: ${JSON.stringify(staffRoster2)}`,
    );
    await saveRoster(staffB.id, [mondayRule("09:00", "17:00")]);
    await saveRoster(staffUnqualified.id, [mondayRule("09:00", "17:00")]);
    await saveRoster(roomA.id, [mondayRule("11:00", "15:00")]);
    await saveRoster(roomGroup.id, [mondayRule("11:00", "15:00")]);
    await saveRoster(roomB.id, [mondayRule("11:00", "15:00")]);
    await saveRoster(chairA.id, [mondayRule("11:00", "15:00")]);
    await saveRoster(equipmentA.id, [mondayRule("11:00", "15:00")]);

    // Invalid roster fail closed without version changes.
    expectError(
      await req(base, `/api/v1/resources/${staffA.id}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          zone: "Not/AZone",
          rules: [mondayRule("09:00", "17:00")],
        },
      }),
      400,
      "RESOURCE_ROSTER_INVALID",
    );
    expectError(
      await req(base, `/api/v1/resources/${staffA.id}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          zone: "Europe/London",
          rules: [mondayRule("09:00", "17:00", [{ start: "08:00", end: "10:00" }])],
        },
      }),
      400,
      "RESOURCE_ROSTER_INVALID",
    );

    const rosterEvents = await db.inspector.query<{
      stream_sequence: number | string;
      payload: unknown;
    }>(
      "SELECT stream_sequence, payload FROM outbox WHERE event_type = 'roster.changed' AND aggregate_id = ? ORDER BY stream_sequence",
      [staffA.id],
    );
    check(
      rosterEvents.length === 2 &&
        rosterEvents.every((row, index) => {
          const payload = parseJson(row.payload) as Record<string, unknown>;
          return (
            Number(row.stream_sequence) === index + 1 &&
            payload.resourceId === staffA.id &&
            payload.version === index + 1
          );
        }),
      `roster.changed events mismatch: ${JSON.stringify(rosterEvents)}`,
    );
    pass(
      `M15.A-1 ${dialect}: resource authorization, opt-in public staff, qualifications, requirements, roster conflicts/versioning and stable blocks verified`,
    );

    // M15-1: qualified employee and only matching room overlap for exactly two hours.
    const staffSchedule = resourceScheduleResponseSchema.parse(
      (
        await req(base, `/api/v1/resources/${staffA.id}/schedule?from=2027-01-11&to=2027-01-11`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const roomSchedule = resourceScheduleResponseSchema.parse(
      (
        await req(base, `/api/v1/resources/${roomA.id}/schedule?from=2027-01-11&to=2027-01-11`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const staffInterval = staffSchedule.intervals.find(
      (interval) => interval.start === utc(MONDAY, 9) && interval.end === utc(MONDAY, 13),
    );
    const roomInterval = roomSchedule.intervals.find(
      (interval) => interval.start === utc(MONDAY, 11) && interval.end === utc(MONDAY, 15),
    );
    check(
      staffSchedule.hoursConfigured &&
        staffInterval?.startLocal === "09:00" &&
        staffInterval?.endLocal === "13:00" &&
        roomInterval?.startLocal === "11:00" &&
        roomInterval?.endLocal === "15:00",
      `effective shift/break/hours expansion mismatch: ${JSON.stringify({ staffSchedule, roomSchedule })}`,
    );
    const overlapStart = Math.max(staffInterval.start, roomInterval.start);
    const overlapEnd = Math.min(staffInterval.end, roomInterval.end);
    check(
      overlapEnd - overlapStart === 2 * 60 * 60 * 1000,
      "qualified employee and room overlap is not exactly two hours",
    );

    const allocation = resourceAllocationResponseSchema.parse(
      (
        await req(base, "/api/v1/resources/allocations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            locationId: branchA.id,
            serviceId: service.id,
            start: utc(MONDAY, 11),
            end: utc(MONDAY, 13),
          },
        })
      ).json,
    );
    check(
      allocation.allocated === true &&
        allocation.durationMinutes === 120 &&
        allocation.missingKinds.length === 0 &&
        allocation.allocations.length === 2 &&
        allocation.allocations.some(
          (entry) => entry.kind === "staff" && entry.resource.id === staffA.id,
        ) &&
        allocation.allocations.some(
          (entry) => entry.kind === "room" && entry.resource.id === roomA.id,
        ) &&
        !allocation.allocations.some((entry) => entry.resource.id === staffUnqualified.id),
      `allocation mismatch: ${JSON.stringify(allocation)}`,
    );
    const tooLong = resourceAllocationResponseSchema.parse(
      (
        await req(base, "/api/v1/resources/allocations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            locationId: branchA.id,
            serviceId: service.id,
            start: utc(MONDAY, 11),
            end: utc(MONDAY, 13, 30),
          },
        })
      ).json,
    );
    check(
      tooLong.allocated === false &&
        tooLong.missingKinds.includes("staff") &&
        !tooLong.missingKinds.includes("room"),
      `overlap boundary mismatch: ${JSON.stringify(tooLong)}`,
    );
    expectError(
      await req(base, "/api/v1/resources/allocations", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          locationId: branchA.id,
          serviceId: service.id,
          start: utc(MONDAY, 13),
          end: utc(MONDAY, 11),
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    pass(
      `M15.A-2 ${dialect}: qualified employee and matching room overlap exactly two hours; breaks and business hours applied; 2h30m allocation fails`,
    );

    // M15-2: person at another location cannot satisfy requirement.
    const branchBAllocation = resourceAllocationResponseSchema.parse(
      (
        await req(base, "/api/v1/resources/allocations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            locationId: branchB.id,
            serviceId: service.id,
            start: utc(MONDAY, 11),
            end: utc(MONDAY, 13),
          },
        })
      ).json,
    );
    const branchBRequirements = offeringRequirementsResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/catalog/services/${service.id}/offerings/${branchB.id}/requirements`,
          { cookie: ownerCookie },
        )
      ).json,
    );
    check(
      branchBRequirements.requirements.length === 1 &&
        branchBRequirements.requirements[0]?.kind === "staff" &&
        branchBAllocation.allocated === false &&
        branchBAllocation.missingKinds.includes("staff") &&
        !branchBAllocation.allocations.some(
          (entry) => entry.resource.id === staffA.id || entry.resource.id === roomA.id,
        ),
      `other-location staff satisfied branch B requirement: ${JSON.stringify(branchBAllocation)}`,
    );
    check(roomB.id !== roomA.id && staffB.id !== staffA.id, "fixture branch resources collided");
    pass(
      `M15.A-3 ${dialect}: staff at another location or unqualified staff cannot satisfy branch B offering requirement`,
    );

    // M15-3: holiday removes future availability without deleting appointments.
    const blockCountBefore = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM resource_block WHERE resource_id = ?",
      [staffA.id],
    );
    await saveHours([{ day: "2027-01-12", intervals: [] }]);
    const holidaySchedule = resourceScheduleResponseSchema.parse(
      (
        await req(base, `/api/v1/resources/${staffA.id}/schedule?from=2027-01-12&to=2027-01-12`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const mondayAfterHoliday = resourceScheduleResponseSchema.parse(
      (
        await req(base, `/api/v1/resources/${staffA.id}/schedule?from=2027-01-11&to=2027-01-11`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const blockCountAfter = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM resource_block WHERE resource_id = ?",
      [staffA.id],
    );
    check(
      holidaySchedule.intervals.length === 0 &&
        holidaySchedule.blocks.some((block) => block.sourceKey === "appointment:holiday") &&
        mondayAfterHoliday.intervals.length === 1 &&
        Number(blockCountBefore[0]?.count) === 1 &&
        Number(blockCountAfter[0]?.count) === 1,
      `holiday appointment preservation mismatch: ${JSON.stringify({ holidaySchedule, mondayAfterHoliday })}`,
    );
    pass(
      `M15.A-4 ${dialect}: holiday exception removes availability without deleting the existing appointment block`,
    );

    // M15.B: rooms, chairs, shared equipment, group capacity and full room rejection.
    const groupRequirements = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${branchA.id}/requirements`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          requirements: [
            { kind: "staff", units: 1 },
            { kind: "room", units: 4 },
            { kind: "chair", units: 1 },
            { kind: "equipment", units: 1 },
          ],
        },
      },
    );
    check(groupRequirements.status === 200, `group requirements failed: ${groupRequirements.text}`);
    const groupAllocation = resourceAllocationResponseSchema.parse(
      (
        await req(base, "/api/v1/resources/allocations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            locationId: branchA.id,
            serviceId: service.id,
            start: utc(MONDAY, 11),
            end: utc(MONDAY, 13),
          },
        })
      ).json,
    );
    check(
      groupAllocation.allocated === true &&
        groupAllocation.allocations.length === 4 &&
        groupAllocation.allocations.some(
          (entry) =>
            entry.kind === "room" &&
            entry.resource.id === roomGroup.id &&
            entry.resource.capacity === 4,
        ) &&
        groupAllocation.allocations.some(
          (entry) => entry.kind === "chair" && entry.resource.id === chairA.id,
        ) &&
        groupAllocation.allocations.some(
          (entry) => entry.kind === "equipment" && entry.resource.id === equipmentA.id,
        ),
      `group/equipment allocation mismatch: ${JSON.stringify(groupAllocation)}`,
    );
    const fullRoomRoster = await saveRoster(
      roomGroup.id,
      [mondayRule("11:00", "15:00")],
      [
        {
          sourceKey: "booking:group-room:1",
          start: utc(MONDAY, 11),
          end: utc(MONDAY, 12),
        },
      ],
    );
    check(fullRoomRoster.version === 2, "full room roster version mismatch");
    const blockedAllocation = resourceAllocationResponseSchema.parse(
      (
        await req(base, "/api/v1/resources/allocations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            locationId: branchA.id,
            serviceId: service.id,
            start: utc(MONDAY, 11),
            end: utc(MONDAY, 13),
          },
        })
      ).json,
    );
    check(
      blockedAllocation.allocated === false &&
        blockedAllocation.missingKinds.includes("room") &&
        !blockedAllocation.missingKinds.includes("staff"),
      `full room did not prevent allocation despite free staff: ${JSON.stringify(blockedAllocation)}`,
    );
    const tooSmallRequirement = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${branchA.id}/requirements`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          requirements: [
            { kind: "staff", units: 1 },
            { kind: "room", units: 5 },
          ],
        },
      },
    );
    check(tooSmallRequirement.status === 200, "capacity requirement save failed");
    const capacityAllocation = resourceAllocationResponseSchema.parse(
      (
        await req(base, "/api/v1/resources/allocations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            locationId: branchA.id,
            serviceId: service.id,
            start: utc(MONDAY, 11),
            end: utc(MONDAY, 13),
          },
        })
      ).json,
    );
    check(
      capacityAllocation.allocated === false &&
        capacityAllocation.missingKinds.includes("room") &&
        !capacityAllocation.missingKinds.includes("staff"),
      "capacity overflow was not rejected",
    );
    pass(
      `M15.B-1 ${dialect}: capacity-4 room, chair and shared equipment allocated; full room blocks allocation despite free staff; over-capacity requirement rejected`,
    );

    const rosterAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'resource.roster_changed' AND target_key = ?",
      [`resource:${staffA.id}`],
    );
    check(
      rosterAudit.length === 2 &&
        rosterAudit.every((row) => {
          const change = parseJson(row.change) as Record<string, unknown>;
          return (
            change.resourceId === staffA.id &&
            typeof change.version === "number" &&
            typeof change.conflictCount === "number" &&
            change.name === undefined
          );
        }),
      "resource roster audit mismatch",
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 79, "schema level 79 not recorded");
    pass(
      `M15.B-2 ${dialect}: resource/roster audit counts-only, public staff opt-in isolation and schema level 79 verified`,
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
  process.stdout.write("M15.A/M15.B checks passed\n");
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
