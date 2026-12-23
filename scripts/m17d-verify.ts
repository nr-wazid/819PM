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
  bookingEmbedCreateResponseSchema,
  bookingEmbedListResponseSchema,
  bookingEmbedRevokeResponseSchema,
  bookingHoldCreateResponseSchema,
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
  process.env.M17D_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m17d-"));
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
    const path = join(workDir, `m17d-${databaseCounter}.sqlite`);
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
  const name = `svc_m17d_${process.pid}_${databaseCounter}`;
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
    BETTER_AUTH_SECRET: `m17d-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m17d-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m17d-${dialect}@example.test`;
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
        email: `nobook-m17d-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Booking",
      },
    });
    check(noBookingSignUp.status === 200, `no-booking signup failed: ${noBookingSignUp.text}`);
    const noBookingCookie = cookieHeader(noBookingSignUp.response);
    const adminPage = await req(base, "/admin/bookings");
    check(
      adminPage.status === 200 && adminPage.text.includes("Bookings"),
      "bookings admin page missing",
    );
    expectError(
      await req(base, "/api/v1/bookings/embeds", {
        method: "POST",
        body: { name: "Unauth", origin: "https://partner.example" },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/bookings/embeds", {
        method: "POST",
        cookie: noBookingCookie,
        body: { name: "No access", origin: "https://partner.example" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(await req(base, "/api/v1/bookings/embeds"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/bookings/embeds", { cookie: noBookingCookie }),
      403,
      "FORBIDDEN",
    );

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Embed Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const locationResponse = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "Embed Studio", zone: "UTC", address: { line1: "1 Main", city: "Metro" } },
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

    // M17.D-1 embed creation, origin validation and hashed key storage.
    for (const badOrigin of [
      "javascript:alert(1)",
      "https://partner.example/path",
      "https://user:pass@partner.example",
      "https://partner.example?x=1",
    ]) {
      expectError(
        await req(base, "/api/v1/bookings/embeds", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Bad", origin: badOrigin },
        }),
        400,
        "INVALID_REQUEST",
      );
    }
    expectError(
      await req(base, "/api/v1/bookings/embeds", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Missing loc", origin: "https://partner.example", locationId: "missing" },
      }),
      404,
      "LOCATION_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/bookings/embeds", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Missing svc", origin: "https://partner.example", serviceId: "missing" },
      }),
      404,
      "CATALOG_SERVICE_NOT_FOUND",
    );
    const createEmbedResponse = await req(base, "/api/v1/bookings/embeds", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Partner Site",
        origin: "https://partner.example/",
        locationId: location.id,
        serviceId: service.id,
      },
    });
    check(createEmbedResponse.status === 201, `embed create failed: ${createEmbedResponse.text}`);
    const createdEmbed = bookingEmbedCreateResponseSchema.parse(createEmbedResponse.json);
    const embed = createdEmbed.embed;
    const embedKey = createdEmbed.embedKey;
    check(
      embed.origin === "https://partner.example" &&
        embed.locationId === location.id &&
        embed.serviceId === service.id &&
        embed.revokedAt === null &&
        embedKey.length >= 32,
      `created embed mismatch: ${JSON.stringify(createdEmbed)}`,
    );
    const embedRows = await db.inspector.query<{
      token_hash: string;
      allowed_origin: string;
      revoked_at: number | string | null;
    }>("SELECT token_hash, allowed_origin, revoked_at FROM booking_embed WHERE id = ?", [embed.id]);
    check(
      embedRows.length === 1 &&
        embedRows[0]?.token_hash !== embedKey &&
        String(embedRows[0]?.token_hash ?? "").length === 64 &&
        embedRows[0]?.allowed_origin === "https://partner.example" &&
        embedRows[0]?.revoked_at === null,
      `embed persistence mismatch: ${JSON.stringify(embedRows)}`,
    );
    const embedAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'booking.embed_created'",
    );
    const embedAuditText = JSON.stringify(parseJson(embedAudit[0]?.change));
    check(
      embedAudit.length === 1 &&
        !embedAuditText.includes(embedKey) &&
        !embedAuditText.includes(String(embedRows[0]?.token_hash ?? "")) &&
        embedAuditText.includes(embed.id),
      `embed audit redaction mismatch: ${embedAuditText}`,
    );
    const embedList = bookingEmbedListResponseSchema.parse(
      (await req(base, "/api/v1/bookings/embeds", { cookie: ownerCookie })).json,
    );
    check(
      embedList.embeds.length === 1 &&
        embedList.embeds[0]?.id === embed.id &&
        !JSON.stringify(embedList).includes(embedKey),
      `embed list mismatch: ${JSON.stringify(embedList)}`,
    );
    pass(
      `M17.D-1 ${dialect}: auth/origin validation, location/service existence checks, hashed embed key persistence, redacted audit and key-free embed list verified`,
    );

    // M17.D-2 origin/scope enforcement on availability and holds.
    const availabilityQuery = `locationId=${location.id}&serviceId=${service.id}&date=2027-03-05&stepMin=30&embedKey=${encodeURIComponent(embedKey)}`;
    const embeddedAvailability = await req(
      base,
      `/api/v1/public/booking/availability?${availabilityQuery}`,
      { headers: { origin: "https://partner.example" } },
    );
    check(
      embeddedAvailability.status === 200,
      `embedded availability failed: ${embeddedAvailability.text}`,
    );
    const availability = catalogAvailabilityResponseSchema.parse(embeddedAvailability.json);
    check(availability.slots.length > 0, "embedded availability had no slots");
    expectError(
      await req(base, `/api/v1/public/booking/availability?${availabilityQuery}`, {
        headers: { origin: "https://evil.example" },
      }),
      403,
      "BOOKING_EMBED_ORIGIN_REJECTED",
    );
    expectError(
      await req(base, `/api/v1/public/booking/availability?${availabilityQuery}`, {
        headers: { origin: "" },
      }),
      403,
      "BOOKING_EMBED_ORIGIN_REJECTED",
    );
    expectError(
      await req(
        base,
        `/api/v1/public/booking/availability?locationId=other-location&serviceId=${service.id}&date=2027-03-05&embedKey=${encodeURIComponent(embedKey)}`,
        { headers: { origin: "https://partner.example" } },
      ),
      403,
      "BOOKING_EMBED_SCOPE_VIOLATION",
    );
    expectError(
      await req(
        base,
        `/api/v1/public/booking/availability?locationId=${location.id}&serviceId=other-service&date=2027-03-05&embedKey=${encodeURIComponent(embedKey)}`,
        { headers: { origin: "https://partner.example" } },
      ),
      403,
      "BOOKING_EMBED_SCOPE_VIOLATION",
    );
    const slot1 = Date.UTC(2027, 2, 5, 10, 0, 0);
    const slot2 = Date.UTC(2027, 2, 5, 13, 0, 0);
    async function hold(
      start: number,
      key: string,
      options: { embedKey?: string; origin?: string; locationId?: string; serviceId?: string } = {},
    ) {
      return req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: {
          "idempotency-key": `m17d-${key}-${dialect}`,
          ...(options.origin !== undefined ? { origin: options.origin } : {}),
        },
        body: {
          locationId: options.locationId ?? location.id,
          serviceId: options.serviceId ?? service.id,
          start,
          ...(options.embedKey !== undefined ? { embedKey: options.embedKey } : {}),
          contact: { display: `Guest ${key}`, email: `guest-${key}-${dialect}@example.test` },
        },
      });
    }
    expectError(
      await hold(slot1, "evil-origin", { embedKey, origin: "https://evil.example" }),
      403,
      "BOOKING_EMBED_ORIGIN_REJECTED",
    );
    expectError(
      await hold(slot1, "missing-origin", { embedKey, origin: "" }),
      403,
      "BOOKING_EMBED_ORIGIN_REJECTED",
    );
    expectError(
      await hold(slot1, "invalid-key", {
        embedKey: "invalid-embed-key-0123456789abcdef",
        origin: "https://partner.example",
      }),
      403,
      "BOOKING_EMBED_INVALID",
    );
    expectError(
      await hold(slot1, "wrong-location", {
        embedKey,
        origin: "https://partner.example",
        locationId: "other-location",
      }),
      403,
      "BOOKING_EMBED_SCOPE_VIOLATION",
    );
    expectError(
      await hold(slot1, "wrong-service", {
        embedKey,
        origin: "https://partner.example",
        serviceId: "other-service",
      }),
      403,
      "BOOKING_EMBED_SCOPE_VIOLATION",
    );
    const holdsBefore = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking_hold",
    );
    check(Number(holdsBefore[0]?.count) === 0, "rejected embed requests wrote holds");
    const embeddedHoldResponse = await hold(slot1, "embedded-valid", {
      embedKey,
      origin: "https://partner.example",
    });
    check(
      embeddedHoldResponse.status === 201,
      `embedded valid hold failed: ${embeddedHoldResponse.text}`,
    );
    const embeddedHold = bookingHoldCreateResponseSchema.parse(embeddedHoldResponse.json);
    check(
      embeddedHold.hold.start === slot1 &&
        embeddedHold.hold.state === "active" &&
        embeddedHold.hold.allocations.length === 2,
      `embedded hold mismatch: ${JSON.stringify(embeddedHold.hold)}`,
    );
    const replayEmbedded = await hold(slot1, "embedded-valid", {
      embedKey,
      origin: "https://partner.example",
    });
    check(replayEmbedded.status === 200, `embedded replay failed: ${replayEmbedded.text}`);
    const replayEmbeddedBody = bookingHoldCreateResponseSchema.parse(replayEmbedded.json);
    check(
      replayEmbeddedBody.hold.id === embeddedHold.hold.id,
      "embedded replay created another hold",
    );
    const normalHoldResponse = await hold(slot2, "normal-valid");
    check(normalHoldResponse.status === 201, `normal hold failed: ${normalHoldResponse.text}`);
    bookingHoldCreateResponseSchema.parse(normalHoldResponse.json);
    const holdsAfter = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking_hold",
    );
    check(
      Number(holdsAfter[0]?.count) === 2,
      "hold count mismatch after valid embedded/normal holds",
    );
    const holdAudits = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'booking.hold_created'",
    );
    check(
      holdAudits.length === 2 &&
        !JSON.stringify(holdAudits.map((row) => parseJson(row.change))).includes(embedKey),
      "hold audit leaked embed key",
    );
    pass(
      `M17.D-2 ${dialect}: scoped origin/key checks enforced on availability and hold starts; wrong origin, missing origin, invalid key and location/service scope mismatch all 403 with zero hold writes; valid embedded hold and normal hold succeeded once`,
    );

    // M17.D-3 revocation blocks new holds/availability but not existing holds; audit replay idempotent.
    const revokeResponse = await req(base, `/api/v1/bookings/embeds/${embed.id}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(revokeResponse.status === 200, `embed revoke failed: ${revokeResponse.text}`);
    const revoked = bookingEmbedRevokeResponseSchema.parse(revokeResponse.json).embed;
    check(revoked.revokedAt !== null && revoked.revokedAt > 0, "embed not marked revoked");
    const revokeReplay = await req(base, `/api/v1/bookings/embeds/${embed.id}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(revokeReplay.status === 200, `embed revoke replay failed: ${revokeReplay.text}`);
    const revokeAudits = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'booking.embed_revoked'",
    );
    check(Number(revokeAudits[0]?.count) === 1, "embed revoke replay duplicated audit");
    expectError(
      await hold(slot1, "revoked-new", { embedKey, origin: "https://partner.example" }),
      403,
      "BOOKING_EMBED_REVOKED",
    );
    expectError(
      await req(base, `/api/v1/public/booking/availability?${availabilityQuery}`, {
        headers: { origin: "https://partner.example" },
      }),
      403,
      "BOOKING_EMBED_REVOKED",
    );
    const holdsAfterRevoke = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking_hold",
    );
    const holdAuditsAfterRevoke = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'booking.hold_created'",
    );
    check(
      Number(holdsAfterRevoke[0]?.count) === 2 && Number(holdAuditsAfterRevoke[0]?.count) === 2,
      "revoked embed created a hold or audit",
    );
    const confirmExisting = await req(base, `/api/v1/holds/${embeddedHold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: embeddedHold.ownerKey, termsVersion: 1 },
    });
    check(
      confirmExisting.status === 201,
      `existing embedded hold confirm failed: ${confirmExisting.text}`,
    );
    const confirmedBooking = bookingConfirmResponseSchema.parse(confirmExisting.json);
    const confirmedDetail = bookingDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/bookings/${confirmedBooking.bookingId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      confirmedDetail.booking.status === "confirmed" &&
        confirmedDetail.booking.start === slot1 &&
        confirmedDetail.booking.allocations.length === 2,
      `existing embedded hold did not confirm cleanly: ${JSON.stringify(confirmedDetail)}`,
    );
    const finalList = bookingEmbedListResponseSchema.parse(
      (await req(base, "/api/v1/bookings/embeds", { cookie: ownerCookie })).json,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(
      finalList.embeds[0]?.revokedAt !== null && Number(schemaRow[0]?.schema_level) === 68,
      `embed revoke list or schema 68 mismatch: ${JSON.stringify({ finalList, schemaRow })}`,
    );
    pass(
      `M17.D-3 ${dialect}: revoked embed blocked new holds and availability without extra rows/audits; revoke replay idempotent; existing embedded hold still confirmed into a booking; schema 68 verified`,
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
  process.stdout.write("M17.D checks passed\n");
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
