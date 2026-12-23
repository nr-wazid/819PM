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
  departmentResponseSchema,
  locationDepartmentsResponseSchema,
  locationResponseSchema,
  publicBusinessResponseSchema,
  publicLocationHoursResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M13B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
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
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => value.length > 0)
    .join("; ");
}
function parseJson(value: unknown): Record<string, unknown> {
  if (typeof value === "string") return JSON.parse(value) as Record<string, unknown>;
  return (value ?? {}) as Record<string, unknown>;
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
  options: { method?: string; body?: unknown; cookie?: string } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl };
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
const workDir = mkdtempSync(join(WORK_DIR, "m13b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m13b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m13b_${process.pid}`;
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
  const claimToken = `m13b-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m13b-auth-secret-${dialect}-0123456789abcdef0123456789`,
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
    const ownerEmail = `owner-m13b-${dialect}@example.test`;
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
      body: { email: `staff-m13b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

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
    businessProfileResponseSchema.parse(businessSave.json);

    const locA = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Downtown",
            zone: "America/Chicago",
            address: { line1: "1 Main St", city: "Springfield", country: "US" },
            contact: { phone: "+1 555 0200" },
          },
        })
      ).json,
    ).location;
    check(
      locA.contact.phone === "+1 555 0200" &&
        locA.contact.email === undefined &&
        locA.effectiveContact.email === "hello@acme.test" &&
        locA.effectiveContact.phone === "+1 555 0200" &&
        locA.effectiveContact.website === "https://acme.test",
      "location contact override/effective resolution mismatch",
    );
    const locB = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Westside",
            zone: "America/New_York",
            address: { line1: "9 West Rd", city: "Springfield", country: "US" },
            contact: { email: "branchb@acme.test" },
          },
        })
      ).json,
    ).location;
    check(locB.effectiveContact.email === "branchb@acme.test", "location B override mismatch");

    // Departments auth, validation and duplicate protection.
    expectError(
      await req(base, `/api/v1/locations/${locA.id}/departments`),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, `/api/v1/locations/${locA.id}/departments`, { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, `/api/v1/locations/${locA.id}/departments`, {
        method: "POST",
        cookie: staffCookie,
        body: { name: "Staff Dept" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, `/api/v1/locations/${locA.id}/departments`, {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Bad Contact", contact: { email: "not-an-email" } },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/locations/missing-location/departments", { cookie: ownerCookie }),
      404,
      "LOCATION_NOT_FOUND",
    );

    const serviceDeptCreated = await req(base, `/api/v1/locations/${locA.id}/departments`, {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "Service Desk", contact: { email: "desk@acme.test" } },
    });
    check(
      serviceDeptCreated.status === 201,
      `service dept create failed: ${serviceDeptCreated.text}`,
    );
    const serviceDept = departmentResponseSchema.parse(serviceDeptCreated.json).department;
    check(
      serviceDept.name === "Service Desk" &&
        serviceDept.contact.email === "desk@acme.test" &&
        serviceDept.effectiveContact.email === "desk@acme.test" &&
        serviceDept.effectiveContact.phone === "+1 555 0200" &&
        serviceDept.effectiveContact.website === "https://acme.test" &&
        serviceDept.revision === 1,
      "service department effective contact precedence mismatch",
    );
    const billingDept = departmentResponseSchema.parse(
      (
        await req(base, `/api/v1/locations/${locA.id}/departments`, {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Billing", contact: { website: "https://billing.acme.test" } },
        })
      ).json,
    ).department;
    check(
      billingDept.effectiveContact.email === "hello@acme.test" &&
        billingDept.effectiveContact.phone === "+1 555 0200" &&
        billingDept.effectiveContact.website === "https://billing.acme.test",
      "billing department override mismatch",
    );
    expectError(
      await req(base, `/api/v1/locations/${locA.id}/departments`, {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Service Desk" },
      }),
      409,
      "DEPARTMENT_NAME_CONFLICT",
    );
    const deptCountAfterDuplicate = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM department WHERE location_id = ?",
      [locA.id],
    );
    check(
      Number(deptCountAfterDuplicate[0]?.count) === 2,
      "duplicate department create changed row count",
    );

    // Update department, rename conflict, and clearing contact override.
    const serviceUpdated = await req(base, `/api/v1/departments/${serviceDept.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: "Service Desk Team",
        contact: { email: "team@acme.test", website: "https://desk.acme.test" },
      },
    });
    check(serviceUpdated.status === 200, `service dept update failed: ${serviceUpdated.text}`);
    const serviceDeptUpdated = departmentResponseSchema.parse(serviceUpdated.json).department;
    check(
      serviceDeptUpdated.name === "Service Desk Team" &&
        serviceDeptUpdated.effectiveContact.email === "team@acme.test" &&
        serviceDeptUpdated.effectiveContact.phone === "+1 555 0200" &&
        serviceDeptUpdated.effectiveContact.website === "https://desk.acme.test" &&
        serviceDeptUpdated.revision === 2,
      "service department update mismatch",
    );
    expectError(
      await req(base, `/api/v1/departments/${billingDept.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { name: "Service Desk Team" },
      }),
      409,
      "DEPARTMENT_NAME_CONFLICT",
    );
    const billingCleared = departmentResponseSchema.parse(
      (
        await req(base, `/api/v1/departments/${billingDept.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { contact: {} },
        })
      ).json,
    ).department;
    check(
      Object.keys(billingCleared.contact).length === 0 &&
        billingCleared.effectiveContact.email === "hello@acme.test" &&
        billingCleared.effectiveContact.phone === "+1 555 0200" &&
        billingCleared.effectiveContact.website === "https://acme.test" &&
        billingCleared.revision === 2,
      "clearing department override did not fall back to location contact",
    );
    expectError(
      await req(base, "/api/v1/departments/missing-department", {
        method: "PUT",
        cookie: ownerCookie,
        body: { name: "Nope" },
      }),
      404,
      "DEPARTMENT_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/departments/${billingDept.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: {},
      }),
      400,
      "INVALID_REQUEST",
    );
    const listA = locationDepartmentsResponseSchema.parse(
      (await req(base, `/api/v1/locations/${locA.id}/departments`, { cookie: ownerCookie })).json,
    );
    check(
      listA.departments.length === 2 &&
        listA.departments.some((department) => department.id === serviceDept.id) &&
        listA.location.effectiveContact.phone === "+1 555 0200",
      "department list mismatch",
    );

    // Scoped contact precedence via public business projection.
    const publicBusiness = publicBusinessResponseSchema.parse(
      (await req(base, "/api/v1/public/business")).json,
    );
    const publicA = publicBusiness.locations.find((location) => location.id === locA.id);
    check(
      publicBusiness.business?.contact.email === "hello@acme.test" &&
        publicA?.effectiveContact.email === "hello@acme.test" &&
        publicA?.effectiveContact.phone === "+1 555 0200" &&
        publicA?.effectiveContact.website === "https://acme.test",
      "public business location contact mismatch",
    );
    const publicService = publicA?.departments.find(
      (department) => department.id === serviceDept.id,
    );
    const publicBilling = publicA?.departments.find(
      (department) => department.id === billingDept.id,
    );
    check(
      publicService?.effectiveContact.email === "team@acme.test" &&
        publicService?.effectiveContact.phone === "+1 555 0200" &&
        publicService?.effectiveContact.website === "https://desk.acme.test" &&
        publicBilling?.effectiveContact.phone === "+1 555 0200" &&
        publicBilling?.effectiveContact.website === "https://acme.test",
      "public business department effective contact mismatch",
    );
    pass(
      `M13-B ${dialect}: department > location > business contact precedence with fallback and public projection`,
    );

    // Clear location override: department channel still wins, other channels fall back to business.
    const clearLocation = await req(base, `/api/v1/locations/${locA.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { contact: {} },
    });
    check(clearLocation.status === 200, `location contact clear failed: ${clearLocation.text}`);
    const clearedLocA = locationResponseSchema.parse(clearLocation.json).location;
    check(
      Object.keys(clearedLocA.contact).length === 0 &&
        clearedLocA.effectiveContact.email === "hello@acme.test" &&
        clearedLocA.effectiveContact.phone === "+1 555 0100" &&
        clearedLocA.effectiveContact.website === "https://acme.test",
      "clearing location override did not fall back to business contact",
    );
    const listAAfterClear = locationDepartmentsResponseSchema.parse(
      (await req(base, `/api/v1/locations/${locA.id}/departments`, { cookie: ownerCookie })).json,
    );
    const serviceAfterClear = listAAfterClear.departments.find(
      (department) => department.id === serviceDept.id,
    );
    check(
      serviceAfterClear?.effectiveContact.email === "team@acme.test" &&
        serviceAfterClear?.effectiveContact.phone === "+1 555 0100" &&
        serviceAfterClear?.effectiveContact.website === "https://desk.acme.test",
      "department override did not survive clearing location override",
    );
    pass(
      `M13-B ${dialect}: clearing a scope override restores inherited channels while deeper overrides remain`,
    );

    // Audit privacy across business/location/department changes.
    const auditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action IN ('business.updated','location.created','location.updated','department.created','department.updated')",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const sensitiveMarkers = [
      "hello@acme.test",
      "desk@acme.test",
      "team@acme.test",
      "branchb@acme.test",
      "+1 555 0100",
      "+1 555 0200",
      "https://acme.test",
      "https://desk.acme.test",
      "https://billing.acme.test",
      "1 Main St",
      "9 West Rd",
    ];
    for (const marker of sensitiveMarkers) {
      check(!auditText.includes(marker), `audit leaked sensitive value ${marker}`);
    }
    const departmentAuditActions = new Set(auditRows.map((row) => row.action));
    check(
      departmentAuditActions.has("department.created") &&
        departmentAuditActions.has("department.updated") &&
        auditRows.some(
          (row) =>
            row.action === "location.updated" &&
            JSON.stringify(parseJson(row.change)).includes('"contact"') &&
            JSON.stringify(parseJson(row.change)).includes('"fieldsChanged"'),
        ) &&
        auditRows.some(
          (row) =>
            row.action === "department.updated" &&
            JSON.stringify(parseJson(row.change)).includes('"channelCount"'),
        ),
      "department/contact audit rows missing expected safe fields",
    );
    pass(
      `M13-B ${dialect}: audit records department/contact changes with safe counts and no channel values or addresses`,
    );

    // Departments on branch B, then archive preserving historical readability.
    const frontDesk = departmentResponseSchema.parse(
      (
        await req(base, `/api/v1/locations/${locB.id}/departments`, {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Front Desk", contact: { phone: "+1 555 0300" } },
        })
      ).json,
    ).department;
    check(
      frontDesk.effectiveContact.email === "branchb@acme.test" &&
        frontDesk.effectiveContact.phone === "+1 555 0300" &&
        frontDesk.effectiveContact.website === "https://acme.test",
      "branch B department effective contact mismatch",
    );
    const archiveB = await req(base, `/api/v1/locations/${locB.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { active: false },
    });
    check(archiveB.status === 200, `archive B failed: ${archiveB.text}`);
    const archivedB = locationResponseSchema.parse(archiveB.json).location;
    check(
      !archivedB.active &&
        archivedB.contact.email === "branchb@acme.test" &&
        archivedB.effectiveContact.email === "branchb@acme.test",
      "archived location lost contact overrides",
    );
    expectError(
      await req(base, `/api/v1/locations/${locB.id}/departments`, {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Blocked Dept" },
      }),
      409,
      "LOCATION_ARCHIVED",
    );
    expectError(
      await req(base, `/api/v1/departments/${frontDesk.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { name: "Blocked Rename" },
      }),
      409,
      "LOCATION_ARCHIVED",
    );
    const archivedList = locationDepartmentsResponseSchema.parse(
      (await req(base, `/api/v1/locations/${locB.id}/departments`, { cookie: ownerCookie })).json,
    );
    check(
      archivedList.location.active === false &&
        archivedList.departments.length === 1 &&
        archivedList.departments[0]?.name === "Front Desk" &&
        archivedList.departments[0]?.contact.phone === "+1 555 0300" &&
        archivedList.departments[0]?.effectiveContact.email === "branchb@acme.test" &&
        archivedList.departments[0]?.effectiveContact.phone === "+1 555 0300",
      "archived branch departments/history not readable",
    );
    const adminProfileAfterArchive = businessProfileResponseSchema.parse(
      (await req(base, "/api/v1/business", { cookie: ownerCookie })).json,
    );
    const archivedAdminLocation = adminProfileAfterArchive.locations.find(
      (location) => location.id === locB.id,
    );
    check(
      adminProfileAfterArchive.locations.length === 2 &&
        archivedAdminLocation?.active === false &&
        archivedAdminLocation?.contact.email === "branchb@acme.test",
      "admin profile lost archived branch history",
    );
    const publicAfterArchive = publicBusinessResponseSchema.parse(
      (await req(base, "/api/v1/public/business")).json,
    );
    check(
      publicAfterArchive.locations.length === 1 &&
        publicAfterArchive.locations[0]?.id === locA.id &&
        !publicAfterArchive.locations.some((location) => location.id === locB.id),
      "public business must exclude archived branch",
    );
    const archivedPublicHours = publicLocationHoursResponseSchema.parse(
      (await req(base, `/api/v1/public/locations/${locB.id}/hours?days=1`)).json,
    );
    check(
      archivedPublicHours.location.active === false &&
        archivedPublicHours.location.effectiveContact.email === "branchb@acme.test",
      "archived branch public hours/contact history not readable",
    );
    const archivedHoursContact = parseJson(archivedB.contact);
    check(archivedHoursContact.email === "branchb@acme.test", "contact object mismatch");
    pass(
      `M13-B ${dialect}: archived branch preserves readable departments/contact overrides; mutations refused and public listing excludes it`,
    );

    // Restart server and verify persistence + direct database rows.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedList = locationDepartmentsResponseSchema.parse(
      (await req(base, `/api/v1/locations/${locB.id}/departments`, { cookie: ownerCookie })).json,
    );
    check(
      reloadedList.location.active === false &&
        reloadedList.departments.length === 1 &&
        reloadedList.departments[0]?.name === "Front Desk" &&
        reloadedList.departments[0]?.effectiveContact.email === "branchb@acme.test" &&
        reloadedList.departments[0]?.effectiveContact.phone === "+1 555 0300",
      "department/contact history did not persist after reload",
    );
    const reloadedA = locationDepartmentsResponseSchema.parse(
      (await req(base, `/api/v1/locations/${locA.id}/departments`, { cookie: ownerCookie })).json,
    );
    const reloadedService = reloadedA.departments.find(
      (department) => department.id === serviceDept.id,
    );
    check(
      reloadedService?.name === "Service Desk Team" &&
        reloadedService?.effectiveContact.email === "team@acme.test" &&
        reloadedService?.effectiveContact.website === "https://desk.acme.test" &&
        reloadedService?.effectiveContact.phone === "+1 555 0100",
      "department override did not persist after reload",
    );
    const publicReloaded = publicBusinessResponseSchema.parse(
      (await req(base, "/api/v1/public/business")).json,
    );
    check(
      publicReloaded.locations.length === 1 && publicReloaded.locations[0]?.id === locA.id,
      "public business projection changed after reload",
    );
    const dbDeptB = await inspector.query<{ contact: unknown }>(
      "SELECT contact FROM department WHERE location_id = ?",
      [locB.id],
    );
    const dbLocB = await inspector.query<{ contact: unknown }>(
      "SELECT contact FROM location WHERE id = ?",
      [locB.id],
    );
    const dbDeptCountB = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM department WHERE location_id = ?",
      [locB.id],
    );
    check(
      dbDeptB.length === 1 &&
        parseJson(dbDeptB[0]?.contact).phone === "+1 555 0300" &&
        parseJson(dbLocB[0]?.contact).email === "branchb@acme.test" &&
        Number(dbDeptCountB[0]?.count) === 1,
      "persisted department/contact rows mismatch",
    );
    pass(
      `M13-B ${dialect}: archived branch history and scoped contact overrides persisted after server reload`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M13.B checks passed\n");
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
