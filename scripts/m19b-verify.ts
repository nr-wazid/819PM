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
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalProfileCorrectionRequestResponseSchema,
  portalProfileCorrectionVerifyResponseSchema,
  portalProfileResponseSchema,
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
  process.env.M19B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const MAILPIT_URL = process.env.M19B_MAILPIT_URL ?? "http://localhost:8025";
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
const workDir = mkdtempSync(join(WORK_DIR, "m19b-"));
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
    const path = join(workDir, `m19b-${databaseCounter}.sqlite`);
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
  const name = `svc_m19b_${process.pid}_${databaseCounter}`;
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
    BETTER_AUTH_SECRET: `m19b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m19b-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
    SMTP_HOST: "localhost",
    SMTP_PORT: "1025",
    SMTP_FROM: "no-reply@sbp.test",
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  const suffix = `${dialect}-${process.pid}`;
  const seenMailUrls = new Set<string>();
  async function waitForMailUrl(
    recipient: string,
    subject: string,
    urlPart: string,
  ): Promise<string> {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const list = (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=200`).then((response) =>
        response.json(),
      )) as {
        messages?: Array<{
          ID: string;
          Subject: string;
          To?: Array<{ Address?: string } | string>;
        }>;
      };
      for (const message of list.messages ?? []) {
        if (message.Subject !== subject) continue;
        const recipients = (message.To ?? []).map((entry) =>
          typeof entry === "string" ? entry : (entry.Address ?? ""),
        );
        if (!recipients.some((entry) => entry.includes(recipient))) continue;
        const detail = (await fetch(`${MAILPIT_URL}/api/v1/message/${message.ID}`).then(
          (response) => response.json(),
        )) as { Text?: string; HTML?: string };
        const body = `${detail.Text ?? ""}\n${detail.HTML ?? ""}`;
        const urls = body.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
        for (const rawUrl of urls) {
          const url = rawUrl.replaceAll("&amp;", "&");
          if (!url.includes(urlPart) || seenMailUrls.has(url)) continue;
          seenMailUrls.add(url);
          return url;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`mail for ${recipient} with ${urlPart} not found`);
  }
  function parseProfileVerifyUrl(rawUrl: string): { correctionId: string; token: string } {
    const url = new URL(rawUrl);
    const correctionId = url.searchParams.get("correction") ?? "";
    const token = url.searchParams.get("token") ?? "";
    check(
      correctionId.length > 0 && token.length >= 16,
      `invalid profile verification url: ${rawUrl}`,
    );
    return { correctionId, token };
  }
  try {
    const ownerEmail = `owner-m19b-${suffix}@example.test`;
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

    async function createUser(label: string, email: string) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await req(base, "/api/auth/sign-up/email", {
          method: "POST",
          body: { email, password: PASSWORD, name: label },
        });
        if (response.status === 429 && attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 10_500));
          continue;
        }
        check(response.status === 200, `${label} sign-up failed: ${response.text}`);
        const id = (response.json as { user?: { id?: string } }).user?.id;
        check(typeof id === "string", `${label} user id missing`);
        return { id, cookie: cookieHeader(response.response) };
      }
      throw new Error(`${label} sign-up failed after retry`);
    }
    const emailA = `cust-a-${suffix}@example.test`;
    const emailB = `cust-b-${suffix}@example.test`;
    const unconfirmedEmail = `outsider-${suffix}@example.test`;
    const verifiedNewEmail = `verified-new-${suffix}@example.test`;
    const customerA = await createUser("Customer A", emailA);
    const customerB = await createUser("Customer B", emailB);
    const customerC = await createUser("Customer C", unconfirmedEmail);
    for (const [userId, label] of [
      [customerA.id, "A"],
      [customerB.id, "B"],
      [customerC.id, "C"],
    ] as const) {
      const grant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId, scopeKey: "self", enabled: true },
      });
      check(grant.status === 200, `portal role grant ${label} failed: ${grant.text}`);
    }

    const signInPage = await req(base, "/sign-in");
    check(
      signInPage.status === 200 &&
        signInPage.text.includes("Passwordless sign-in") &&
        signInPage.text.includes("Email me a passwordless link"),
      "sign-in page missing passwordless entry",
    );

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Portal Profile Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const locationResponse = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Portal Profile Studio",
        zone: "UTC",
        address: { line1: "1 Main", city: "Metro" },
      },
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
    async function createBookingAndLink(
      start: number,
      email: string,
      display: string,
      key: string,
      cookie: string,
    ) {
      const holdResponse = await req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `m19b-${key}-${suffix}` },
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
      const inviteResponse = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId: detail.booking.contactId, expiresInMinutes: 60 },
      });
      check(inviteResponse.status === 201, `${key} portal invite failed: ${inviteResponse.text}`);
      const invite = portalInviteCreateResponseSchema.parse(inviteResponse.json);
      const claimResponse = await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie,
        body: { actionToken: invite.actionToken },
      });
      check(claimResponse.status === 201, `${key} portal claim failed: ${claimResponse.text}`);
      return {
        bookingId: booking.bookingId,
        contactId: detail.booking.contactId,
        link: portalLinkClaimResponseSchema.parse(claimResponse.json).link,
      };
    }
    const bookingA = await createBookingAndLink(
      Date.UTC(2027, 2, 5, 10, 0, 0),
      emailA,
      "Customer A",
      "booking-a",
      customerA.cookie,
    );
    const _bookingB = await createBookingAndLink(
      Date.UTC(2027, 2, 5, 13, 0, 0),
      emailB,
      "Customer B",
      "booking-b",
      customerB.cookie,
    );

    // M19.B-1: passwordless portal entry via Mailpit magic link.
    const magicRequest = await req(base, "/api/auth/sign-in/magic-link", {
      method: "POST",
      body: { email: emailA, callbackURL: "/portal" },
    });
    check(magicRequest.status === 200, `magic link request failed: ${magicRequest.text}`);
    const magicUrl = await waitForMailUrl(
      emailA,
      "Sign in to Service Business Platform",
      "/api/auth/magic-link/verify",
    );
    const magicVerify = await fetch(magicUrl, { redirect: "manual" });
    check(
      magicVerify.status >= 300 && magicVerify.status < 400,
      `magic verify status ${magicVerify.status}`,
    );
    const magicCookie = cookieHeader(magicVerify);
    check(magicCookie.includes("better-auth"), "magic link did not issue a portal session");
    const magicSession = await req(base, "/api/auth/get-session", { cookie: magicCookie });
    check(
      (magicSession.json as { user?: { email?: string } } | null)?.user?.email === emailA,
      "magic link session wrong customer",
    );
    const magicPortalList = portalAppointmentListResponseSchema.parse(
      (await req(base, "/api/v1/portal/appointments", { cookie: magicCookie })).json,
    );
    check(
      magicPortalList.items.length === 1 && magicPortalList.items[0]?.id === bookingA.bookingId,
      `magic-link portal list mismatch: ${JSON.stringify(magicPortalList)}`,
    );
    const sessionCountBeforeReplay = Number(
      (
        await db.inspector.query<{ count: number | string }>(
          'SELECT COUNT(*) AS count FROM "session"',
        )
      )[0]?.count,
    );
    const magicReplay = await fetch(magicUrl, { redirect: "manual" });
    check(!cookieHeader(magicReplay).includes("better-auth"), "reused magic link issued a session");
    const sessionCountAfterReplay = Number(
      (
        await db.inspector.query<{ count: number | string }>(
          'SELECT COUNT(*) AS count FROM "session"',
        )
      )[0]?.count,
    );
    check(
      sessionCountAfterReplay === sessionCountBeforeReplay,
      "reused magic link created a session",
    );
    customerA.cookie = magicCookie;
    pass(
      `M19.B-1 ${dialect}: passwordless sign-in page present; Mailpit magic link signed in the portal customer once and opened only their appointment; reused link failed`,
    );

    // Profile view and unconfirmed correction cannot transfer access.
    const profileResponse = await req(base, "/api/v1/portal/profile", { cookie: customerA.cookie });
    check(profileResponse.status === 200, `profile failed: ${profileResponse.text}`);
    check(
      profileResponse.response.headers.get("cache-control") === "private, no-store",
      "profile cache header missing",
    );
    const initialProfile = portalProfileResponseSchema.parse(profileResponse.json).profile;
    check(
      initialProfile.linkId === bookingA.link.id &&
        initialProfile.contactId === bookingA.contactId &&
        initialProfile.display === "Customer A" &&
        initialProfile.email === emailA &&
        initialProfile.phone === null &&
        initialProfile.pendingCorrection === null,
      `initial profile mismatch: ${JSON.stringify(initialProfile)}`,
    );
    expectError(await req(base, "/api/v1/portal/profile"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/portal/profile", { cookie: customerC.cookie }),
      403,
      "PORTAL_LINK_REQUIRED",
    );
    const unconfirmedRequest = await req(base, "/api/v1/portal/profile/corrections", {
      method: "POST",
      cookie: customerA.cookie,
      body: { email: unconfirmedEmail },
    });
    check(
      unconfirmedRequest.status === 201,
      `unconfirmed profile correction request failed: ${unconfirmedRequest.text}`,
    );
    const unconfirmedResponse = portalProfileCorrectionRequestResponseSchema.parse(
      unconfirmedRequest.json,
    );
    check(
      unconfirmedResponse.correction.state === "pending" &&
        unconfirmedResponse.correction.fields.join(",") === "email" &&
        unconfirmedResponse.correction.expiresAt > Date.now() &&
        unconfirmedResponse.sentTo.includes("***") &&
        !unconfirmedRequest.text.includes("token"),
      `unconfirmed correction response mismatch: ${unconfirmedRequest.text}`,
    );
    const unconfirmedMailUrl = await waitForMailUrl(
      unconfirmedEmail,
      "Verify your profile change",
      "/portal?correction=",
    );
    const unconfirmedMail = parseProfileVerifyUrl(unconfirmedMailUrl);
    check(
      unconfirmedMail.correctionId === unconfirmedResponse.correction.id,
      "verification email correction mismatch",
    );
    const beforeVerify = await db.inspector.query<{
      display: string;
      auth_email: string;
    }>(
      `SELECT
        (SELECT display FROM crm_contact WHERE id = ?) AS display,
        (SELECT email FROM "user" WHERE id = ?) AS auth_email`,
      [bookingA.contactId, customerA.id],
    );
    const beforeVerifyChannels = await db.inspector.query<{ normalized: string }>(
      "SELECT normalized FROM crm_channel WHERE contact_id = ? AND kind = 'email' ORDER BY normalized",
      [bookingA.contactId],
    );
    check(
      beforeVerify[0]?.display === "Customer A" &&
        beforeVerify[0]?.auth_email === emailA &&
        beforeVerifyChannels.length === 1 &&
        beforeVerifyChannels[0]?.normalized === emailA,
      `pending correction changed contact/auth early: ${JSON.stringify({ beforeVerify, beforeVerifyChannels })}`,
    );
    const profilePending = portalProfileResponseSchema.parse(
      (await req(base, "/api/v1/portal/profile", { cookie: customerA.cookie })).json,
    ).profile;
    check(
      profilePending.email === emailA &&
        profilePending.pendingCorrection?.id === unconfirmedResponse.correction.id &&
        profilePending.pendingCorrection.state === "pending",
      `pending profile view mismatch: ${JSON.stringify(profilePending)}`,
    );
    const listStillWorks = portalAppointmentListResponseSchema.parse(
      (await req(base, "/api/v1/portal/appointments", { cookie: customerA.cookie })).json,
    );
    check(
      listStillWorks.items.length === 1 && listStillWorks.items[0]?.id === bookingA.bookingId,
      "pending correction disrupted existing portal access",
    );
    // Outsider C with the requested new email still cannot claim contact A or verify the request.
    const inviteUnconfirmed = portalInviteCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/portal/links/invites", {
          method: "POST",
          cookie: ownerCookie,
          body: { contactId: bookingA.contactId, expiresInMinutes: 60 },
        })
      ).json,
    );
    expectError(
      await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie: customerC.cookie,
        body: { actionToken: inviteUnconfirmed.actionToken },
      }),
      403,
      "PORTAL_EMAIL_MISMATCH",
    );
    expectError(
      await req(base, "/api/v1/portal/appointments", { cookie: customerC.cookie }),
      403,
      "PORTAL_LINK_REQUIRED",
    );
    expectError(
      await req(
        base,
        `/api/v1/portal/profile/corrections/${unconfirmedResponse.correction.id}/verify`,
        {
          method: "POST",
          cookie: customerC.cookie,
          body: { token: unconfirmedMail.token },
        },
      ),
      403,
      "PORTAL_LINK_REQUIRED",
    );
    expectError(
      await req(
        base,
        `/api/v1/portal/profile/corrections/${unconfirmedResponse.correction.id}/verify`,
        {
          method: "POST",
          cookie: customerA.cookie,
          body: { token: "wrong-token-0123456789abcdef" },
        },
      ),
      401,
      "PORTAL_PROFILE_TOKEN_INVALID",
    );
    const unaffectedA = portalProfileResponseSchema.parse(
      (await req(base, "/api/v1/portal/profile", { cookie: customerA.cookie })).json,
    ).profile;
    check(
      unaffectedA.email === emailA && unaffectedA.display === "Customer A",
      "wrong-token attempt changed profile",
    );
    pass(
      `M19.B-2 ${dialect}: profile view/pending state verified; emailed token went to the new address; unconfirmed correction left contact/auth/channels/link untouched and outsider C could not claim, verify or access the visit`,
    );

    // Verified correction supersedes pending; applies display/email/phone, updates channels and auth email.
    const phoneNew = dialect === "sqlite" ? "+15550100044" : "+15550100055";
    const verifiedRequest = await req(base, "/api/v1/portal/profile/corrections", {
      method: "POST",
      cookie: customerA.cookie,
      body: { display: "Mira Updated", email: verifiedNewEmail, phone: phoneNew },
    });
    check(
      verifiedRequest.status === 201,
      `verified correction request failed: ${verifiedRequest.text}`,
    );
    const verifiedResponse = portalProfileCorrectionRequestResponseSchema.parse(
      verifiedRequest.json,
    );
    check(
      verifiedResponse.correction.id !== unconfirmedResponse.correction.id &&
        verifiedResponse.correction.fields.join(",") === "display,email,phone" &&
        verifiedResponse.sentTo.includes("***"),
      `verified correction request mismatch: ${JSON.stringify(verifiedResponse)}`,
    );
    const superseded = await db.inspector.query<{ state: string }>(
      "SELECT state FROM portal_profile_correction WHERE id = ?",
      [unconfirmedResponse.correction.id],
    );
    check(superseded[0]?.state === "cancelled", "new correction request did not supersede pending");
    const verifiedMailUrl = await waitForMailUrl(
      verifiedNewEmail,
      "Verify your profile change",
      "/portal?correction=",
    );
    const verifiedMail = parseProfileVerifyUrl(verifiedMailUrl);
    check(
      verifiedMail.correctionId === verifiedResponse.correction.id,
      "verified correction mail mismatch",
    );
    expectError(
      await req(
        base,
        `/api/v1/portal/profile/corrections/${verifiedResponse.correction.id}/verify`,
        {
          method: "POST",
          cookie: customerB.cookie,
          body: { token: verifiedMail.token },
        },
      ),
      404,
      "PORTAL_PROFILE_CORRECTION_NOT_FOUND",
    );
    const verifyResponse = await req(
      base,
      `/api/v1/portal/profile/corrections/${verifiedResponse.correction.id}/verify`,
      {
        method: "POST",
        cookie: customerA.cookie,
        body: { token: verifiedMail.token },
      },
    );
    check(verifyResponse.status === 200, `profile verify failed: ${verifyResponse.text}`);
    const verified = portalProfileCorrectionVerifyResponseSchema.parse(verifyResponse.json);
    const expectedPhone = phoneNew.replaceAll("-", "");
    check(
      verified.correction.state === "applied" &&
        verified.correction.verifiedAt !== null &&
        verified.correction.appliedAt !== null &&
        verified.profile.display === "Mira Updated" &&
        verified.profile.email === verifiedNewEmail &&
        verified.profile.phone !== null &&
        verified.profile.pendingCorrection === null,
      `verified profile response mismatch: ${JSON.stringify(verified)} expected phone ${expectedPhone}`,
    );
    const appliedRows = await db.inspector.query<{
      display: string;
      auth_email: string;
    }>(
      `SELECT
        (SELECT display FROM crm_contact WHERE id = ?) AS display,
        (SELECT email FROM "user" WHERE id = ?) AS auth_email`,
      [bookingA.contactId, customerA.id],
    );
    const appliedChannels = await db.inspector.query<{
      kind: string;
      normalized: string;
      verified_at: number | string | null;
    }>(
      "SELECT kind, normalized, verified_at FROM crm_channel WHERE contact_id = ? ORDER BY kind, normalized",
      [bookingA.contactId],
    );
    check(
      appliedRows[0]?.display === "Mira Updated" &&
        appliedRows[0]?.auth_email === verifiedNewEmail &&
        appliedChannels.some(
          (channel) =>
            channel.kind === "email" &&
            channel.normalized === verifiedNewEmail &&
            channel.verified_at !== null,
        ) &&
        appliedChannels.some(
          (channel) =>
            channel.kind === "phone" &&
            channel.normalized === verified.profile.phone &&
            channel.verified_at !== null,
        ) &&
        !appliedChannels.some(
          (channel) => channel.kind === "email" && channel.normalized === emailA,
        ),
      `verified profile persistence mismatch: ${JSON.stringify({ appliedRows, appliedChannels })}`,
    );
    const aStillWorks = portalAppointmentListResponseSchema.parse(
      (await req(base, "/api/v1/portal/appointments", { cookie: customerA.cookie })).json,
    );
    check(
      aStillWorks.items.length === 1 && aStillWorks.items[0]?.id === bookingA.bookingId,
      "verified email change lost existing portal session access",
    );
    const reuseVerify = await req(
      base,
      `/api/v1/portal/profile/corrections/${verifiedResponse.correction.id}/verify`,
      {
        method: "POST",
        cookie: customerA.cookie,
        body: { token: verifiedMail.token },
      },
    );
    expectError(reuseVerify, 409, "PORTAL_PROFILE_CORRECTION_USED");
    const conflictRequest = await req(base, "/api/v1/portal/profile/corrections", {
      method: "POST",
      cookie: customerA.cookie,
      body: { email: emailB },
    });
    expectError(conflictRequest, 409, "PORTAL_CHANNEL_CONFLICT");
    const conflictCorrectionRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM portal_profile_correction WHERE contact_id = ?",
      [bookingA.contactId],
    );
    check(
      Number(conflictCorrectionRows[0]?.count) === 2,
      "channel conflict created a correction row",
    );
    const correctionAudits = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'portal.profile_correction%' ORDER BY at, id",
    );
    const correctionAuditText = JSON.stringify(
      correctionAudits.map((row) => parseJson(row.change)),
    );
    check(
      ["portal.profile_correction_requested", "portal.profile_correction_applied"].every((action) =>
        correctionAudits.some((row) => row.action === action),
      ) &&
        !correctionAuditText.includes(verifiedNewEmail) &&
        !correctionAuditText.includes(emailA) &&
        !correctionAuditText.includes(unconfirmedEmail) &&
        !correctionAuditText.includes(verifiedMail.token) &&
        !correctionAuditText.includes(phoneNew) &&
        !correctionAuditText.includes("Mira Updated"),
      `profile correction audit redaction mismatch: ${correctionAuditText}`,
    );
    const profileEvents = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'portal.profile_corrected'",
    );
    const profileEventPayload = parseJson<Record<string, unknown>>(profileEvents[0]?.payload);
    check(
      profileEvents.length === 1 &&
        Object.keys(profileEventPayload).sort().join(",") === "contactId,correctionId,linkId" &&
        profileEventPayload.correctionId === verifiedResponse.correction.id &&
        profileEventPayload.linkId === bookingA.link.id &&
        profileEventPayload.contactId === bookingA.contactId,
      `profile corrected event mismatch: ${JSON.stringify(profileEvents)}`,
    );
    pass(
      `M19.B-3 ${dialect}: new correction superseded pending; verification applied display/email/phone, replaced verified channels and updated auth email; token reuse/channel conflict failed; audit redacted and profile event emitted`,
    );

    // Expired correction fails; passwordless entry works with the corrected email.
    const expiredRequest = await req(base, "/api/v1/portal/profile/corrections", {
      method: "POST",
      cookie: customerA.cookie,
      body: { display: "Mira Expired" },
    });
    check(
      expiredRequest.status === 201,
      `expired correction request failed: ${expiredRequest.text}`,
    );
    const expiredResponse = portalProfileCorrectionRequestResponseSchema.parse(expiredRequest.json);
    const expiredMailUrl = await waitForMailUrl(
      verifiedNewEmail,
      "Verify your profile change",
      "/portal?correction=",
    );
    const expiredMail = parseProfileVerifyUrl(expiredMailUrl);
    await db.inspector.run("UPDATE portal_profile_correction SET expires_at = ? WHERE id = ?", [
      Date.now() - 1000,
      expiredResponse.correction.id,
    ]);
    const expiredVerify = await req(
      base,
      `/api/v1/portal/profile/corrections/${expiredResponse.correction.id}/verify`,
      {
        method: "POST",
        cookie: customerA.cookie,
        body: { token: expiredMail.token },
      },
    );
    expectError(expiredVerify, 409, "PORTAL_PROFILE_CORRECTION_EXPIRED");
    const expiredState = await db.inspector.query<{ state: string }>(
      "SELECT state FROM portal_profile_correction WHERE id = ?",
      [expiredResponse.correction.id],
    );
    const displayAfterExpired = await db.inspector.query<{ display: string }>(
      "SELECT display FROM crm_contact WHERE id = ?",
      [bookingA.contactId],
    );
    check(
      expiredState[0]?.state === "expired" && displayAfterExpired[0]?.display === "Mira Updated",
      "expired correction applied or did not mark expired",
    );
    const magicRequestNew = await req(base, "/api/auth/sign-in/magic-link", {
      method: "POST",
      body: { email: verifiedNewEmail, callbackURL: "/portal" },
    });
    check(
      magicRequestNew.status === 200,
      `new-email magic request failed: ${magicRequestNew.text}`,
    );
    const magicUrlNew = await waitForMailUrl(
      verifiedNewEmail,
      "Sign in to Service Business Platform",
      "/api/auth/magic-link/verify",
    );
    const magicVerifyNew = await fetch(magicUrlNew, { redirect: "manual" });
    const magicCookieNew = cookieHeader(magicVerifyNew);
    check(magicCookieNew.includes("better-auth"), "magic link to corrected email failed");
    const magicSessionNew = await req(base, "/api/auth/get-session", { cookie: magicCookieNew });
    check(
      (magicSessionNew.json as { user?: { email?: string } } | null)?.user?.email ===
        verifiedNewEmail,
      "magic link to corrected email signed in wrong user",
    );
    const portalNewEmail = portalAppointmentListResponseSchema.parse(
      (await req(base, "/api/v1/portal/appointments", { cookie: magicCookieNew })).json,
    );
    check(
      portalNewEmail.items.length === 1 && portalNewEmail.items[0]?.id === bookingA.bookingId,
      "passwordless entry with corrected email did not reach same portal itinerary",
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    const correctionStates = await db.inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM portal_profile_correction GROUP BY state ORDER BY state",
    );
    check(
      Number(schemaRow[0]?.schema_level) === 91 &&
        correctionStates.some((row) => row.state === "cancelled" && Number(row.count) === 1) &&
        correctionStates.some((row) => row.state === "applied" && Number(row.count) === 1) &&
        correctionStates.some((row) => row.state === "expired" && Number(row.count) === 1),
      `schema 91 or correction states mismatch: ${JSON.stringify(correctionStates)}`,
    );
    pass(
      `M19.B-4 ${dialect}: expired correction rejected without applying; passwordless magic link to the verified corrected email signed in the same customer and opened their itinerary; schema 91 verified`,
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
  process.stdout.write("M19.B checks passed\n");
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
