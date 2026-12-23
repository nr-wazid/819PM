#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  catalogAvailabilityResponseSchema,
  catalogCategoryResponseSchema,
  catalogExtraResponseSchema,
  catalogPublicResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  hoursUpdateResponseSchema,
  locationResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M14B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m14b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m14b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m14b_${process.pid}`;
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
  const claimToken = `m14b-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m14b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const catalogPage = await req(base, "/catalog");
    check(
      catalogPage.status === 200 &&
        catalogPage.text.includes("Catalog") &&
        catalogPage.text.includes("add-ons") &&
        catalogPage.text.includes("availability previews"),
      "public catalog page missing add-on availability text",
    );
    const ownerEmail = `owner-m14b-${dialect}@example.test`;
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

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: `Cafe M14B ${dialect}`,
        locale: "en",
        currency: "USD",
        contact: { phone: "+15550200" },
      },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const branch = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Cafe Downtown",
            zone: "America/Chicago",
            address: { line1: "1 Main St", city: "Metro" },
          },
        })
      ).json,
    ).location;
    const branchB = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Cafe No Hours",
            zone: "America/Chicago",
            address: { line1: "9 Oak Ave", city: "Metro" },
          },
        })
      ).json,
    ).location;
    const week = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "09:00", end: "11:30" }],
    }));
    const hoursSave = await req(base, `/api/v1/locations/${branch.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        week,
        exceptions: [
          { day: "2026-12-25", intervals: [] },
          { day: "2026-12-24", intervals: [{ start: "10:00", end: "11:30" }] },
        ],
        zone: "America/Chicago",
      },
    });
    check(hoursSave.status === 200, `hours save failed: ${hoursSave.text}`);
    hoursUpdateResponseSchema.parse(hoursSave.json);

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
            title: "Color Consultation",
            kind: "service",
            pricing: "fixed",
            durationMin: 45,
            beforeMin: 10,
            afterMin: 5,
            bookable: true,
          },
        })
      ).json,
    ).service;
    const espresso = catalogServiceResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/services", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            categoryId: category.id,
            title: "Espresso",
            kind: "menu_item",
            pricing: "fixed",
            bookable: false,
          },
        })
      ).json,
    ).service;
    const offering = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${branch.id}`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { amount: 5000, currency: "USD", visible: true },
      },
    );
    check(offering.status === 200, `service offering failed: ${offering.text}`);
    const espressoOffering = await req(
      base,
      `/api/v1/catalog/services/${espresso.id}/offerings/${branch.id}`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { amount: 350, currency: "USD", visible: true },
      },
    );
    check(espressoOffering.status === 200, `espresso offering failed: ${espressoOffering.text}`);
    const serviceOfferingB = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${branchB.id}`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { amount: 5000, currency: "USD", visible: true },
      },
    );
    check(serviceOfferingB.status === 200, `branchB offering failed: ${serviceOfferingB.text}`);
    const deepCleanse = catalogExtraResponseSchema.parse(
      (
        await req(base, `/api/v1/catalog/services/${service.id}/extras`, {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Deep cleanse", price: 1500, minutes: 15, limit: 2 },
        })
      ).json,
    ).extra;
    const scalpMassage = catalogExtraResponseSchema.parse(
      (
        await req(base, `/api/v1/catalog/services/${service.id}/extras`, {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Scalp massage", price: 800, minutes: 30, limit: 1 },
        })
      ).json,
    ).extra;
    const publicCatalog = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branch.id}&locale=en`)).json,
    );
    const publicItem = publicCatalog.categories
      .flatMap((entry) => entry.items)
      .find((item) => item.serviceId === service.id);
    check(
      publicItem?.bookingAction === null &&
        publicItem.durationMin === 45 &&
        publicItem.extras.length === 2 &&
        publicItem.extras.some(
          (extra) =>
            extra.id === deepCleanse.id &&
            extra.name === "Deep cleanse" &&
            extra.minutes === 15 &&
            extra.price === 1500 &&
            extra.limit === 2,
        ) &&
        publicItem.extras.some((extra) => extra.id === scalpMassage.id),
      `public catalog extras mismatch: ${JSON.stringify(publicItem)}`,
    );

    // Validation and input rejection.
    const unavailable = (body: unknown) =>
      req(base, "/api/v1/public/catalog/availability", { method: "POST", body });
    expectError(
      await unavailable({ locationId: "missing", serviceId: service.id, date: "2026-12-23" }),
      404,
      "LOCATION_NOT_FOUND",
    );
    expectError(
      await unavailable({ locationId: branch.id, serviceId: "missing", date: "2026-12-23" }),
      404,
      "CATALOG_SERVICE_NOT_FOUND",
    );
    expectError(
      await unavailable({ locationId: branch.id, serviceId: espresso.id, date: "2026-12-23" }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await unavailable({ locationId: branch.id, serviceId: service.id, date: "2026-02-30" }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await unavailable({
        locationId: branch.id,
        serviceId: service.id,
        date: "2026-12-23",
        extras: [{ extraId: "missing-extra", quantity: 1 }],
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await unavailable({
        locationId: branch.id,
        serviceId: service.id,
        date: "2026-12-23",
        extras: [
          { extraId: deepCleanse.id, quantity: 1 },
          { extraId: deepCleanse.id, quantity: 1 },
        ],
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await unavailable({
        locationId: branch.id,
        serviceId: service.id,
        date: "2026-12-23",
        extras: [{ extraId: deepCleanse.id, quantity: 3 }],
      }),
      400,
      "INVALID_REQUEST",
    );
    pass(
      `M14.B ${dialect}: public catalog exposes service attributes/extras without booking controls; availability rejected missing/non-bookable/date/extra inputs`,
    );

    const auditBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit",
    );
    const outboxBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox",
    );

    // Base duration with before/after padding, selected 15-minute extra removes final slot.
    const baseAvailability = catalogAvailabilityResponseSchema.parse(
      (
        await unavailable({
          locationId: branch.id,
          serviceId: service.id,
          date: "2026-12-23",
        })
      ).json,
    );
    check(
      baseAvailability.title === "Color Consultation" &&
        baseAvailability.zone === "America/Chicago" &&
        baseAvailability.hoursConfigured === true &&
        baseAvailability.closure === false &&
        baseAvailability.stepMin === 30 &&
        baseAvailability.durationMin === 45 &&
        baseAvailability.beforeMin === 10 &&
        baseAvailability.afterMin === 5 &&
        baseAvailability.extraMinutes === 0 &&
        baseAvailability.totalDurationMin === 60 &&
        baseAvailability.totalAmount === 5000 &&
        baseAvailability.totalDisplay === "USD 50.00" &&
        baseAvailability.slots.map((slot) => slot.start).join(",") === "09:00,09:30,10:00,10:30" &&
        baseAvailability.slots.at(-1)?.end === "11:30",
      `base availability mismatch: ${JSON.stringify(baseAvailability)}`,
    );
    const withExtra = catalogAvailabilityResponseSchema.parse(
      (
        await unavailable({
          locationId: branch.id,
          serviceId: service.id,
          date: "2026-12-23",
          extras: [{ extraId: deepCleanse.id, quantity: 1 }],
        })
      ).json,
    );
    check(
      withExtra.extraMinutes === 15 &&
        withExtra.totalDurationMin === 75 &&
        withExtra.extras.length === 1 &&
        withExtra.extras[0]?.quantity === 1 &&
        withExtra.extras[0]?.totalMinutes === 15 &&
        withExtra.extras[0]?.totalPrice === 1500 &&
        withExtra.totalAmount === 6500 &&
        withExtra.totalDisplay === "USD 65.00" &&
        withExtra.slots.map((slot) => slot.start).join(",") === "09:00,09:30,10:00" &&
        withExtra.slots.at(-1)?.end === "11:15" &&
        baseAvailability.slots.some((slot) => slot.start === "10:30") &&
        !withExtra.slots.some((slot) => slot.start === "10:30"),
      `extra duration slot removal mismatch: ${JSON.stringify(withExtra)}`,
    );
    const withTwoExtras = catalogAvailabilityResponseSchema.parse(
      (
        await unavailable({
          locationId: branch.id,
          serviceId: service.id,
          date: "2026-12-23",
          extras: [
            { extraId: deepCleanse.id, quantity: 2 },
            { extraId: scalpMassage.id, quantity: 1 },
          ],
          stepMin: 15,
        })
      ).json,
    );
    check(
      withTwoExtras.extraMinutes === 60 &&
        withTwoExtras.totalDurationMin === 120 &&
        withTwoExtras.extras.length === 2 &&
        withTwoExtras.extras.find((extra) => extra.id === deepCleanse.id)?.totalPrice === 3000 &&
        withTwoExtras.extras.find((extra) => extra.id === scalpMassage.id)?.totalMinutes === 30 &&
        withTwoExtras.totalAmount === 8800 &&
        withTwoExtras.stepMin === 15 &&
        withTwoExtras.slots.map((slot) => slot.start).join(",") === "09:00,09:15,09:30",
      `multi-extra or step preview mismatch: ${JSON.stringify(withTwoExtras)}`,
    );

    // Exceptions, closures and unconfigured branch hours.
    const closedDay = catalogAvailabilityResponseSchema.parse(
      (
        await unavailable({
          locationId: branch.id,
          serviceId: service.id,
          date: "2026-12-25",
        })
      ).json,
    );
    check(
      closedDay.hoursConfigured === true &&
        closedDay.closure === true &&
        closedDay.exceptionApplied === true &&
        closedDay.slots.length === 0,
      `closed exception mismatch: ${JSON.stringify(closedDay)}`,
    );
    const specialDay = catalogAvailabilityResponseSchema.parse(
      (
        await unavailable({
          locationId: branch.id,
          serviceId: service.id,
          date: "2026-12-24",
          extras: [{ extraId: deepCleanse.id, quantity: 1 }],
        })
      ).json,
    );
    check(
      specialDay.exceptionApplied === true &&
        specialDay.closure === false &&
        specialDay.slots.map((slot) => slot.start).join(",") === "10:00",
      `special exception mismatch: ${JSON.stringify(specialDay)}`,
    );
    const noHoursBranch = catalogAvailabilityResponseSchema.parse(
      (
        await unavailable({
          locationId: branchB.id,
          serviceId: service.id,
          date: "2026-12-23",
        })
      ).json,
    );
    check(
      noHoursBranch.hoursConfigured === false &&
        noHoursBranch.zone === "America/Chicago" &&
        noHoursBranch.slots.length === 0 &&
        noHoursBranch.totalDurationMin === 60 &&
        noHoursBranch.totalAmount === 5000,
      `unconfigured hours branch mismatch: ${JSON.stringify(noHoursBranch)}`,
    );
    const auditAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit",
    );
    const outboxAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox",
    );
    check(
      Number(auditAfter[0]?.count) === Number(auditBefore[0]?.count) &&
        Number(outboxAfter[0]?.count) === Number(outboxBefore[0]?.count),
      "read-only availability preview wrote audit or outbox rows",
    );
    pass(
      `M14.B ${dialect}: selected 15-minute extra removed 10:30 slot that only fit base duration, multi-extra pricing/step worked and exceptions/closures/unconfigured hours stayed read-only`,
    );

    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 77, "schema level 77 not recorded");
    const dbCounts = await inspector.query<{
      categories: number | string;
      services: number | string;
      offerings: number | string;
      extras: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM catalog_category) AS categories, (SELECT COUNT(*) FROM catalog_service) AS services, (SELECT COUNT(*) FROM catalog_offering) AS offerings, (SELECT COUNT(*) FROM catalog_extra) AS extras",
    );
    check(
      Number(dbCounts[0]?.categories) === 1 &&
        Number(dbCounts[0]?.services) === 2 &&
        Number(dbCounts[0]?.offerings) === 3 &&
        Number(dbCounts[0]?.extras) === 2,
      `catalog DB counts mismatch: ${JSON.stringify(dbCounts)}`,
    );
    pass(
      `M14.B ${dialect}: catalog categories/services/offerings/extras and schema 77 invariants verified with no read-path side effects`,
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedCatalog = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branch.id}&locale=en`)).json,
    );
    const reloadedItem = reloadedCatalog.categories
      .flatMap((entry) => entry.items)
      .find((item) => item.serviceId === service.id);
    const reloadedAvailability = catalogAvailabilityResponseSchema.parse(
      (
        await req(base, "/api/v1/public/catalog/availability", {
          method: "POST",
          body: {
            locationId: branch.id,
            serviceId: service.id,
            date: "2026-12-23",
            extras: [{ extraId: deepCleanse.id, quantity: 1 }],
          },
        })
      ).json,
    );
    check(
      reloadedItem?.extras.length === 2 &&
        reloadedAvailability.totalDurationMin === 75 &&
        reloadedAvailability.totalAmount === 6500 &&
        reloadedAvailability.slots.map((slot) => slot.start).join(",") === "09:00,09:30,10:00",
      "M14.B add-ons/duration availability did not persist after restart",
    );
    pass(
      `M14.B ${dialect}: service attributes, add-ons, pricing and duration-aware slot availability persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M14.B checks passed\n");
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
