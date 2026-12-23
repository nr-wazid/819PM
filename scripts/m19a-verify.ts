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
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  locationResponseSchema,
  portalAppointmentListResponseSchema,
  portalAppointmentResponseSchema,
  portalInviteCreateResponseSchema,
  portalInviteRevokeResponseSchema,
  portalLinkClaimResponseSchema,
  portalLinkRevokeResponseSchema,
  portalMoveAvailabilityResponseSchema,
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
  process.env.M19A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m19a-"));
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
    const path = join(workDir, `m19a-${databaseCounter}.sqlite`);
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
  const name = `svc_m19a_${process.pid}_${databaseCounter}`;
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
    BETTER_AUTH_SECRET: `m19a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m19a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m19a-${dialect}@example.test`;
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

    const customerEmailA = `cust-a-${dialect}@example.test`;
    const customerEmailB = `cust-b-${dialect}@example.test`;
    const signUpA = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: customerEmailA, password: PASSWORD, name: "Customer A" },
    });
    check(signUpA.status === 200, `customer A sign-up failed: ${signUpA.text}`);
    const customerAId = (signUpA.json as { user?: { id?: string } }).user?.id;
    check(typeof customerAId === "string", "customer A id missing");
    const cookieA = cookieHeader(signUpA.response);
    const signUpB = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: customerEmailB, password: PASSWORD, name: "Customer B" },
    });
    check(signUpB.status === 200, `customer B sign-up failed: ${signUpB.text}`);
    const customerBId = (signUpB.json as { user?: { id?: string } }).user?.id;
    check(typeof customerBId === "string", "customer B id missing");
    const cookieB = cookieHeader(signUpB.response);

    const portalPage = await req(base, "/portal");
    check(
      portalPage.status === 200 && portalPage.text.includes("Customer portal"),
      "portal page missing",
    );
    const portalAdminPage = await req(base, "/admin/portal");
    check(
      portalAdminPage.status === 200 && portalAdminPage.text.includes("Customer portal links"),
      "admin portal page missing",
    );
    const homePage = await req(base, "/");
    check(homePage.status === 200 && homePage.text.includes("/portal"), "portal nav link missing");
    expectError(await req(base, "/api/v1/portal/appointments"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/portal/appointments", { cookie: cookieA }),
      403,
      "FORBIDDEN",
    );
    for (const [userId, label] of [
      [customerAId, "A"],
      [customerBId, "B"],
    ] as const) {
      const grant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId, scopeKey: "self", enabled: true },
      });
      check(grant.status === 200, `portal role grant ${label} failed: ${grant.text}`);
    }
    expectError(
      await req(base, "/api/v1/portal/appointments", { cookie: cookieA }),
      403,
      "PORTAL_LINK_REQUIRED",
    );

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Portal Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const locationResponse = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "Portal Studio", zone: "UTC", address: { line1: "1 Main", city: "Metro" } },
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

    async function createConfirmedBooking(
      start: number,
      email: string,
      display: string,
      key: string,
    ) {
      const holdResponse = await req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `m19a-${key}-${dialect}` },
        body: {
          locationId: location.id,
          serviceId: service.id,
          start,
          contact: { display, email },
        },
      });
      check(holdResponse.status === 201, `${key} hold failed: ${holdResponse.text}`);
      const hold = bookingHoldCreateResponseSchema.parse(holdResponse.json);
      const confirmResponse = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
        method: "POST",
        body: { contactProof: hold.ownerKey, termsVersion: 1 },
      });
      check(confirmResponse.status === 201, `${key} confirm failed: ${confirmResponse.text}`);
      const booking = bookingConfirmResponseSchema.parse(confirmResponse.json);
      const detail = bookingDetailResponseSchema.parse(
        (
          await req(base, `/api/v1/bookings/${booking.bookingId}`, {
            cookie: ownerCookie,
          })
        ).json,
      );
      return { bookingId: booking.bookingId, contactId: detail.booking.contactId };
    }
    const bookingStartA = Date.UTC(2027, 2, 5, 10, 0, 0);
    const bookingStartB = Date.UTC(2027, 2, 5, 13, 0, 0);
    const bookingA = await createConfirmedBooking(
      bookingStartA,
      customerEmailA,
      "Customer A",
      "booking-a",
    );
    const bookingB = await createConfirmedBooking(
      bookingStartB,
      customerEmailB,
      "Customer B",
      "booking-b",
    );

    async function invitePortal(contactId: string) {
      const response = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
      });
      check(response.status === 201, `portal invite failed: ${response.text}`);
      return portalInviteCreateResponseSchema.parse(response.json);
    }
    async function claimPortal(actionToken: string, cookie: string) {
      return req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie,
        body: { actionToken },
      });
    }

    // Invite and claim A; reuse fails.
    const inviteA = await invitePortal(bookingA.contactId);
    check(
      inviteA.contactId === bookingA.contactId &&
        inviteA.actionToken.length >= 32 &&
        inviteA.expiresAt > Date.now(),
      `invite A mismatch: ${JSON.stringify(inviteA)}`,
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
      [inviteA.grantId],
    );
    const inviteActions = grantRows[0]?.actions;
    const inviteActionsParsed =
      typeof inviteActions === "string" ? JSON.parse(inviteActions) : inviteActions;
    check(
      grantRows.length === 1 &&
        grantRows[0]?.subject === `contact:${bookingA.contactId}` &&
        grantRows[0]?.resource_key === `contact:${bookingA.contactId}` &&
        Array.isArray(inviteActionsParsed) &&
        inviteActionsParsed.length === 1 &&
        inviteActionsParsed[0] === "portal.link" &&
        grantRows[0]?.token_hash !== inviteA.actionToken &&
        String(grantRows[0]?.token_hash ?? "").length === 64 &&
        grantRows[0]?.used_at === null &&
        grantRows[0]?.revoked_at === null,
      `portal invite persistence mismatch: ${JSON.stringify(grantRows)}`,
    );
    const wrongClaim = await claimPortal(inviteA.actionToken, cookieB);
    expectError(wrongClaim, 403, "PORTAL_EMAIL_MISMATCH");
    const grantStillUnused = await db.inspector.query<{ used_at: number | string | null }>(
      "SELECT used_at FROM portal_access_grant WHERE id = ?",
      [inviteA.grantId],
    );
    check(grantStillUnused[0]?.used_at === null, "wrong-email claim consumed the action token");
    const claimAResponse = await claimPortal(inviteA.actionToken, cookieA);
    check(claimAResponse.status === 201, `claim A failed: ${claimAResponse.text}`);
    const claimA = portalLinkClaimResponseSchema.parse(claimAResponse.json);
    const linkA = claimA.link;
    check(
      linkA.userId === customerAId &&
        linkA.contactId === bookingA.contactId &&
        linkA.verifiedAt > 0 &&
        linkA.revokedAt === null &&
        claimA.grantId === inviteA.grantId,
      `link A mismatch: ${JSON.stringify(claimA)}`,
    );
    const reuseClaim = await claimPortal(inviteA.actionToken, cookieA);
    expectError(reuseClaim, 401, "PORTAL_GRANT_USED");
    const auditRows = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action IN ('portal.invite_created','portal.linked') ORDER BY at, id",
    );
    const auditText = JSON.stringify(auditRows.map((row) => parseJson(row.change)));
    check(
      !auditText.includes(inviteA.actionToken) &&
        !auditText.includes(String(grantRows[0]?.token_hash ?? "")) &&
        !auditText.includes(customerEmailA),
      `portal audit leaked token/hash/email: ${auditText}`,
    );
    const linkedEvents = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'portal.linked'",
    );
    const linkedPayload = parseJson<Record<string, unknown>>(linkedEvents[0]?.payload);
    check(
      linkedEvents.length === 1 &&
        Object.keys(linkedPayload).sort().join(",") === "linkId" &&
        linkedPayload.linkId === linkA.id,
      `portal.linked outbox mismatch: ${JSON.stringify(linkedEvents)}`,
    );
    const verifiedChannels = await db.inspector.query<{
      verified_at: number | string | null;
    }>(
      "SELECT verified_at FROM crm_channel WHERE contact_id = ? AND kind = 'email' AND normalized = ?",
      [bookingA.contactId, customerEmailA],
    );
    check(
      verifiedChannels.length === 1 && verifiedChannels[0]?.verified_at !== null,
      "claim did not mark CRM email channel verified",
    );
    pass(
      `M19.A-1 ${dialect}: portal invite stored hashed single-use grant, wrong email rejected without consuming, claim created verified link+CRM verification+portal.linked event, reuse failed, audit redacted`,
    );

    // Revoked and expired invites fail and cannot be reused.
    const inviteBRevoke = await invitePortal(bookingB.contactId);
    const revokeInviteResponse = await req(
      base,
      `/api/v1/portal/links/invites/${inviteBRevoke.grantId}/revoke`,
      { method: "POST", cookie: ownerCookie },
    );
    check(
      revokeInviteResponse.status === 200,
      `revoke invite failed: ${revokeInviteResponse.text}`,
    );
    const revokedInvite = portalInviteRevokeResponseSchema.parse(revokeInviteResponse.json);
    check(
      revokedInvite.grantId === inviteBRevoke.grantId && revokedInvite.revokedAt > 0,
      "revoked invite response mismatch",
    );
    expectError(await claimPortal(inviteBRevoke.actionToken, cookieB), 401, "PORTAL_GRANT_REVOKED");
    const inviteBExpired = await invitePortal(bookingB.contactId);
    await db.inspector.run("UPDATE portal_access_grant SET expires_at = ? WHERE id = ?", [
      Date.now() - 1000,
      inviteBExpired.grantId,
    ]);
    expectError(
      await claimPortal(inviteBExpired.actionToken, cookieB),
      401,
      "PORTAL_GRANT_EXPIRED",
    );
    const inviteB = await invitePortal(bookingB.contactId);
    expectError(await claimPortal(inviteB.actionToken, cookieA), 403, "PORTAL_EMAIL_MISMATCH");
    const claimBResponse = await claimPortal(inviteB.actionToken, cookieB);
    check(claimBResponse.status === 201, `claim B failed: ${claimBResponse.text}`);
    const linkB = portalLinkClaimResponseSchema.parse(claimBResponse.json).link;
    check(
      linkB.userId === customerBId &&
        linkB.contactId === bookingB.contactId &&
        linkB.revokedAt === null,
      `link B mismatch: ${JSON.stringify(linkB)}`,
    );

    // M19-2: another customer cannot list, download or infer visit A.
    const listAResponse = await req(base, "/api/v1/portal/appointments", { cookie: cookieA });
    check(listAResponse.status === 200, `list A failed: ${listAResponse.text}`);
    check(
      listAResponse.response.headers.get("cache-control") === "private, no-store",
      "portal list cache header missing",
    );
    const listA = portalAppointmentListResponseSchema.parse(listAResponse.json);
    check(
      listA.items.length === 1 &&
        listA.items[0]?.id === bookingA.bookingId &&
        listA.items[0]?.upcoming === true &&
        listA.items[0]?.canMove === true &&
        listA.items[0]?.canCancel === true &&
        listA.items[0]?.zone === "UTC" &&
        listA.items[0]?.serviceTitle === "Consultation" &&
        listA.items[0]?.locationName === "Portal Studio" &&
        listA.items[0]?.cancellationConsequences.includes("cancellation") &&
        listA.items[0]?.allocations.filter((allocation) => allocation.status === "converted")
          .length === 2 &&
        listA.items[0]?.history.length === 1 &&
        listA.items[0]?.history[0]?.action === "confirmed",
      `portal list A mismatch: ${JSON.stringify(listA)}`,
    );
    const listBResponse = await req(base, "/api/v1/portal/appointments", { cookie: cookieB });
    check(listBResponse.status === 200, `list B failed: ${listBResponse.text}`);
    const listB = portalAppointmentListResponseSchema.parse(listBResponse.json);
    check(
      listB.items.length === 1 &&
        listB.items[0]?.id === bookingB.bookingId &&
        !listBResponse.text.includes(bookingA.bookingId),
      `customer B list leaked or omitted appointments: ${listBResponse.text}`,
    );
    const detailOtherResponse = await req(
      base,
      `/api/v1/portal/appointments/${bookingA.bookingId}`,
      { cookie: cookieB },
    );
    expectError(detailOtherResponse, 404, "PORTAL_APPOINTMENT_NOT_FOUND");
    const missingDetailResponse = await req(
      base,
      "/api/v1/portal/appointments/00000000-0000-0000-0000-000000000000",
      { cookie: cookieB },
    );
    expectError(missingDetailResponse, 404, "PORTAL_APPOINTMENT_NOT_FOUND");
    const moveOtherResponse = await req(
      base,
      `/api/v1/portal/appointments/${bookingA.bookingId}/move`,
      {
        method: "POST",
        cookie: cookieB,
        body: { start: Date.UTC(2027, 2, 6, 10, 10, 0) },
      },
    );
    expectError(moveOtherResponse, 404, "PORTAL_APPOINTMENT_NOT_FOUND");
    const cancelOtherResponse = await req(
      base,
      `/api/v1/portal/appointments/${bookingA.bookingId}/cancel`,
      { method: "POST", cookie: cookieB, body: {} },
    );
    expectError(cancelOtherResponse, 404, "PORTAL_APPOINTMENT_NOT_FOUND");
    const staffAfterOtherAttempts = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${bookingA.bookingId}`, { cookie: ownerCookie })).json,
    );
    check(
      staffAfterOtherAttempts.booking.status === "confirmed" &&
        staffAfterOtherAttempts.booking.start === bookingStartA &&
        staffAfterOtherAttempts.booking.revision === 1 &&
        staffAfterOtherAttempts.history.length === 1,
      "customer B attempt changed booking A",
    );
    pass(
      `M19.A-2 ${dialect}: customer B could not list/detail/move/cancel customer A's visit and received the same not-found response as a missing id; private cache headers verified`,
    );

    // M19-1: authenticated portal availability/move updates customer itinerary and staff calendar; cancel frees slot.
    const movesResponse = await req(
      base,
      `/api/v1/portal/appointments/${bookingA.bookingId}/moves?date=2027-03-06&stepMin=30`,
      { cookie: cookieA },
    );
    check(movesResponse.status === 200, `portal moves failed: ${movesResponse.text}`);
    const moves = portalMoveAvailabilityResponseSchema.parse(movesResponse.json);
    check(
      moves.appointmentId === bookingA.bookingId &&
        moves.zone === "UTC" &&
        moves.totalDurationMin === 75 &&
        moves.slots.length > 0 &&
        moves.slots.every((slot) => slot.end - slot.start === 60 * 60_000),
      `portal move availability mismatch: ${JSON.stringify(moves)}`,
    );
    const targetSlot = moves.slots[0];
    check(targetSlot !== undefined, "no move slots available");
    const failedPortalMove = await req(
      base,
      `/api/v1/portal/appointments/${bookingA.bookingId}/move`,
      {
        method: "POST",
        cookie: cookieA,
        body: { start: bookingStartB, reason: "conflicts with booking B" },
      },
    );
    expectError(failedPortalMove, 409, "BOOKING_SLOT_UNAVAILABLE");
    const detailAfterFailedMove = portalAppointmentResponseSchema.parse(
      (
        await req(base, `/api/v1/portal/appointments/${bookingA.bookingId}`, {
          cookie: cookieA,
        })
      ).json,
    );
    check(
      detailAfterFailedMove.appointment.start === bookingStartA &&
        detailAfterFailedMove.appointment.revision === 1 &&
        detailAfterFailedMove.appointment.history.length === 1,
      "failed portal move changed appointment",
    );
    const portalMoveResponse = await req(
      base,
      `/api/v1/portal/appointments/${bookingA.bookingId}/move`,
      {
        method: "POST",
        cookie: cookieA,
        body: { start: targetSlot.start, reason: "portal reschedule" },
      },
    );
    check(portalMoveResponse.status === 200, `portal move failed: ${portalMoveResponse.text}`);
    check(
      portalMoveResponse.response.headers.get("cache-control") === "private, no-store",
      "portal move cache header missing",
    );
    const movedPortal = portalAppointmentResponseSchema.parse(portalMoveResponse.json).appointment;
    check(
      movedPortal.id === bookingA.bookingId &&
        movedPortal.start === targetSlot.start &&
        movedPortal.end === targetSlot.start + 60 * 60_000 &&
        movedPortal.occupiedFrom === targetSlot.start - 10 * 60_000 &&
        movedPortal.occupiedTo === targetSlot.start + 65 * 60_000 &&
        movedPortal.revision === 2 &&
        movedPortal.history.length === 2 &&
        movedPortal.history[1]?.action === "moved" &&
        movedPortal.upcoming === true,
      `portal moved appointment mismatch: ${JSON.stringify(movedPortal)}`,
    );
    const staffAfterPortalMove = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${bookingA.bookingId}`, { cookie: ownerCookie })).json,
    );
    check(
      staffAfterPortalMove.booking.start === targetSlot.start &&
        staffAfterPortalMove.booking.end === targetSlot.start + 60 * 60_000 &&
        staffAfterPortalMove.booking.revision === 2 &&
        staffAfterPortalMove.history.length === 2 &&
        staffAfterPortalMove.history[1]?.action === "moved" &&
        staffAfterPortalMove.booking.allocations
          .filter((allocation) => allocation.status === "converted")
          .every(
            (allocation) =>
              allocation.fromUtc === targetSlot.start - 10 * 60_000 &&
              allocation.toUtc === targetSlot.start + 65 * 60_000,
          ),
      `staff calendar mismatch after portal move: ${JSON.stringify(staffAfterPortalMove)}`,
    );
    const moveAudits = await db.inspector.query<{ actor_key: string }>(
      "SELECT actor_key FROM audit WHERE action = 'booking.moved' AND target_key = ?",
      [`booking:${bookingA.bookingId}`],
    );
    const moveEvents = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'booking.moved' AND aggregate_id = ?",
      [bookingA.bookingId],
    );
    check(
      moveAudits.length === 1 &&
        moveAudits[0]?.actor_key === `user:${customerAId}` &&
        Number(moveEvents[0]?.count) === 1,
      `portal move audit/outbox mismatch: ${JSON.stringify({ moveAudits, moveEvents })}`,
    );
    const portalCancelResponse = await req(
      base,
      `/api/v1/portal/appointments/${bookingA.bookingId}/cancel`,
      {
        method: "POST",
        cookie: cookieA,
        body: { reason: "portal cancellation" },
      },
    );
    check(
      portalCancelResponse.status === 200,
      `portal cancel failed: ${portalCancelResponse.text}`,
    );
    const cancelledPortal = portalAppointmentResponseSchema.parse(
      portalCancelResponse.json,
    ).appointment;
    check(
      cancelledPortal.status === "cancelled" &&
        cancelledPortal.canMove === false &&
        cancelledPortal.canCancel === false &&
        cancelledPortal.upcoming === false &&
        cancelledPortal.revision === 3 &&
        cancelledPortal.history.length === 3 &&
        cancelledPortal.history[2]?.action === "cancelled",
      `portal cancelled appointment mismatch: ${JSON.stringify(cancelledPortal)}`,
    );
    const staffAfterPortalCancel = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${bookingA.bookingId}`, { cookie: ownerCookie })).json,
    );
    check(
      staffAfterPortalCancel.booking.status === "cancelled" &&
        staffAfterPortalCancel.booking.cancelledAt !== null,
      "staff booking not cancelled after portal cancellation",
    );
    const freedSlotHold = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `m19a-freed-${dialect}` },
      body: {
        locationId: location.id,
        serviceId: service.id,
        start: targetSlot.start,
        contact: { display: "Freed Guest", email: `freed-${dialect}@example.test` },
      },
    });
    check(
      freedSlotHold.status === 201,
      `portal cancellation did not free slot: ${freedSlotHold.text}`,
    );
    bookingHoldCreateResponseSchema.parse(freedSlotHold.json);
    pass(
      `M19.A-3 ${dialect}: portal availability and failed move preserved old slot; authenticated move updated customer itinerary and staff calendar with allocation swap, history, audit and event; portal cancellation freed the slot`,
    );

    // M19-3: revoke link -> safe reauth; changed channel -> reverification; customer B unaffected.
    const revokeLinkResponse = await req(base, `/api/v1/portal/links/${linkA.id}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(revokeLinkResponse.status === 200, `revoke link failed: ${revokeLinkResponse.text}`);
    const revokedLink = portalLinkRevokeResponseSchema.parse(revokeLinkResponse.json).link;
    check(
      revokedLink.id === linkA.id && revokedLink.revokedAt !== null && revokedLink.revokedAt > 0,
      "portal link was not revoked",
    );
    expectError(
      await req(base, "/api/v1/portal/appointments", { cookie: cookieA }),
      401,
      "PORTAL_LINK_REVOKED",
    );
    const revokeReplay = await req(base, `/api/v1/portal/links/${linkA.id}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(revokeReplay.status === 200, `revoke link replay failed: ${revokeReplay.text}`);
    const linkRevokeAudits = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'portal.link_revoked'",
    );
    check(Number(linkRevokeAudits[0]?.count) === 1, "revoke replay duplicated audit");
    const bStillWorks = portalAppointmentListResponseSchema.parse(
      (await req(base, "/api/v1/portal/appointments", { cookie: cookieB })).json,
    );
    check(
      bStillWorks.items.length === 1 && bStillWorks.items[0]?.id === bookingB.bookingId,
      "customer B access was affected by customer A revocation",
    );
    const originalBEmail = `cust-b-${dialect}@example.test`;
    await db.inspector.run(
      "UPDATE crm_channel SET normalized = ? WHERE contact_id = ? AND kind = 'email' AND normalized = ?",
      [`changed-b-${dialect}@example.test`, bookingB.contactId, originalBEmail],
    );
    expectError(
      await req(base, "/api/v1/portal/appointments", { cookie: cookieB }),
      401,
      "PORTAL_REVERIFICATION_REQUIRED",
    );
    await db.inspector.run(
      "UPDATE crm_channel SET normalized = ? WHERE contact_id = ? AND kind = 'email' AND normalized = ?",
      [originalBEmail, bookingB.contactId, `changed-b-${dialect}@example.test`],
    );
    const bRecovered = portalAppointmentListResponseSchema.parse(
      (await req(base, "/api/v1/portal/appointments", { cookie: cookieB })).json,
    );
    check(bRecovered.items.length === 1, "customer B did not recover after channel restored");
    const portalAuditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'portal.%'",
    );
    const portalAuditSerialized = JSON.stringify(
      portalAuditRows.map((row) => ({ action: row.action, change: parseJson(row.change) })),
    );
    check(
      [
        "portal.linked",
        "portal.invite_created",
        "portal.grant_revoked",
        "portal.link_revoked",
      ].every((action) => portalAuditRows.some((row) => row.action === action)) &&
        !portalAuditSerialized.includes("actionToken") &&
        !portalAuditSerialized.includes("tokenHash") &&
        !portalAuditSerialized.includes("cust-a-") &&
        !portalAuditSerialized.includes("cust-b-"),
      `portal audit actions/redaction mismatch: ${portalAuditSerialized}`,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 63, "schema level 63 not recorded");
    const linkRows = await db.inspector.query<{
      user_id: string;
      contact_id: string;
      revoked_at: number | string | null;
    }>("SELECT user_id, contact_id, revoked_at FROM portal_link ORDER BY created_at, id");
    check(
      linkRows.length === 2 &&
        linkRows.some(
          (row) =>
            row.user_id === customerAId &&
            row.contact_id === bookingA.contactId &&
            row.revoked_at !== null,
        ) &&
        linkRows.some(
          (row) =>
            row.user_id === customerBId &&
            row.contact_id === bookingB.contactId &&
            row.revoked_at === null,
        ),
      `portal link rows mismatch: ${JSON.stringify(linkRows)}`,
    );
    pass(
      `M19.A-4 ${dialect}: revoked portal link stopped access with safe reauthentication code, channel change forced reverification, customer B remained isolated, audit actions redacted and schema 63 verified`,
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
  process.stdout.write("M19.A checks passed\n");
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
