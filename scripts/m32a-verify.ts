#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  bookingConfirmResponseSchema,
  bookingHoldCreateResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  connectionSummarySchema,
  connectionTestResponseSchema,
  crmIntakeResponseSchema,
  inboundResponseSchema,
  locationResponseSchema,
  membershipListResponseSchema,
  membershipPlanListResponseSchema,
  membershipPlanResponseSchema,
  membershipResponseSchema,
  membershipUsageResponseSchema,
  paymentCreateResponseSchema,
  paymentResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};
const PG_ADMIN_URL =
  process.env.M32A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m32a-"));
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
    const path = join(workDir, `m32a-${databaseCounter}.sqlite`);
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
  const name = `svc_m32a_${process.pid}_${databaseCounter}`;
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
  const provider = createHttpServer((request, response) => {
    if (request.url === "/scopes") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ scopes: ["payments.charge", "payments.refund"] }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", () => resolve()));
  const providerAddress = provider.address();
  const providerPort =
    typeof providerAddress === "object" && providerAddress ? providerAddress.port : 0;
  const providerSecret = "whsec_m32a_provider_secret_0123456789";
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m32a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m32a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m32a-${dialect}@example.test`;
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
    const ownerCookie = cookieHeader(ownerSignIn.response);
    async function makeUser(label: string) {
      const email = `${label}-m32a-${dialect}@example.test`;
      const response = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M32 ${label}` },
      });
      check(response.status === 200, `${label} signup failed: ${response.text}`);
      const user = (response.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} id missing`);
      return { id: user.id, email, cookie: cookieHeader(response.response) };
    }
    const staff = await makeUser("staff");
    const customerA = await makeUser("member-a");
    const customerB = await makeUser("member-b");
    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "membership_ops",
        rules: [{ ability: "memberships.reserve", scope: "installation" }],
      },
    });
    check(role.status === 200, `membership role failed: ${role.text}`);
    const grant = await req(base, "/api/v1/roles/membership_ops/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staff.id, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `membership grant failed: ${grant.text}`);
    for (const user of [customerA, customerB]) {
      const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: user.id, scopeKey: "self", enabled: true },
      });
      check(portalGrant.status === 200, `portal grant failed: ${portalGrant.text}`);
    }
    async function createContact(label: string, user: { email: string }) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Member ${label} ${dialect}`,
          verifiedSubject: user.email,
          channels: [{ kind: "email", value: user.email }],
          source: "reception",
          activity: { sourceKey: `m32a-contact-${label}-${dialect}`, kind: "phone_enquiry" },
        },
      });
      check(response.status === 201, `contact ${label} failed: ${response.text}`);
      return crmIntakeResponseSchema.parse(response.json).contact;
    }
    async function linkPortal(contactId: string, customer: { cookie: string }) {
      const inviteRes = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
      });
      check(inviteRes.status === 201, `portal invite failed: ${inviteRes.text}`);
      const invite = portalInviteCreateResponseSchema.parse(inviteRes.json);
      const claimRes = await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie: customer.cookie,
        body: { actionToken: invite.actionToken },
      });
      check(claimRes.status === 201, `portal claim failed: ${claimRes.text}`);
      portalLinkClaimResponseSchema.parse(claimRes.json);
    }
    const contactA = await createContact("A", customerA);
    const contactB = await createContact("B", customerB);
    await linkPortal(contactA.id, customerA);
    await linkPortal(contactB.id, customerB);

    expectError(await req(base, "/api/v1/memberships/plans"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/memberships/plans", { cookie: customerA.cookie }),
      403,
      "FORBIDDEN",
    );
    const adminPage = await req(base, "/admin/memberships");
    const portalPage = await req(base, "/portal/memberships");
    check(
      adminPage.status === 200 &&
        adminPage.text.includes("Memberships") &&
        portalPage.status === 200 &&
        portalPage.text.includes("Membership visits") &&
        (await req(base, "/")).text.includes("/admin/memberships") &&
        (await req(base, "/portal")).text.includes("/portal/memberships"),
      "membership pages or navigation missing",
    );

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Membership Studio ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business failed: ${businessSave.text}`);
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Membership Studio",
            zone: "UTC",
            address: { line1: "1 Main", city: "Metro" },
          },
        })
      ).json,
    ).location;
    const week = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "09:00", end: "17:00" }],
    }));
    const hours = await req(base, `/api/v1/locations/${location.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week, exceptions: [], zone: "UTC" },
    });
    check(hours.status === 200, `hours failed: ${hours.text}`);
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Membership Services", position: 1 },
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
            title: "Membership Session",
            kind: "service",
            pricing: "fixed",
            durationMin: 60,
            beforeMin: 0,
            afterMin: 0,
            bookable: true,
          },
        })
      ).json,
    ).service;
    const offering = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${location.id}`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { amount: 5000, currency: "USD", visible: true },
      },
    );
    check(offering.status === 200, `offering failed: ${offering.text}`);
    async function createResource(kind: "staff" | "room", name: string) {
      const response = await req(base, "/api/v1/resources", {
        method: "POST",
        cookie: ownerCookie,
        body: { kind, name, locationId: location.id, capacity: 1 },
      });
      check(response.status === 201, `resource failed: ${response.text}`);
      return resourceResponseSchema.parse(response.json).resource;
    }
    const staffResource = await createResource("staff", "Membership Practitioner");
    const roomResource = await createResource("room", "Membership Room");
    const qualification = await req(base, `/api/v1/resources/${staffResource.id}/qualifications`, {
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
    const rule = {
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      start: "09:00",
      end: "17:00",
      effectiveFrom: "2027-01-01",
      effectiveTo: "2027-12-31",
    };
    for (const resourceId of [staffResource.id, roomResource.id]) {
      const roster = await req(base, `/api/v1/resources/${resourceId}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { zone: "UTC", rules: [rule] },
      });
      check(roster.status === 200, `roster failed: ${roster.text}`);
      resourceRosterResponseSchema.parse(roster.json);
    }

    const planRes = await req(base, "/api/v1/memberships/plans", {
      method: "POST",
      cookie: staff.cookie,
      body: {
        key: "five-pack",
        version: 1,
        serviceIds: [service.id],
        units: 5,
        period: { kind: "one_time", validityDays: 365 },
        priceMinor: 5000,
        currency: "USD",
      },
    });
    check(planRes.status === 201, `plan create failed: ${planRes.text}`);
    const plan = membershipPlanResponseSchema.parse(planRes.json).plan;
    check(
      plan.key === "five-pack" &&
        plan.version === 1 &&
        plan.billingMode === "one_time" &&
        plan.units === 5 &&
        plan.period.validityDays === 365 &&
        plan.priceMinor === 5000 &&
        plan.currency === "USD" &&
        plan.serviceIds.length === 1 &&
        plan.serviceIds[0] === service.id,
      `plan mismatch: ${JSON.stringify(plan)}`,
    );
    expectError(
      await req(base, "/api/v1/memberships/plans", {
        method: "POST",
        cookie: staff.cookie,
        body: {
          key: "five-pack",
          version: 1,
          serviceIds: [service.id],
          units: 5,
          period: { kind: "one_time", validityDays: 365 },
          priceMinor: 5000,
          currency: "USD",
        },
      }),
      409,
      "MEMBERSHIP_PLAN_VERSION_EXISTS",
    );
    expectError(
      await req(base, "/api/v1/memberships/plans", {
        method: "POST",
        cookie: staff.cookie,
        body: {
          key: "bad-service",
          version: 1,
          serviceIds: ["svc_missing"],
          units: 5,
          period: { kind: "one_time", validityDays: 365 },
          priceMinor: 5000,
          currency: "USD",
        },
      }),
      404,
      "MEMBERSHIP_PLAN_SERVICE_NOT_FOUND",
    );
    const planList = membershipPlanListResponseSchema.parse(
      (await req(base, "/api/v1/memberships/plans", { cookie: staff.cookie })).json,
    ).plans;
    check(planList.length === 1 && planList[0]?.id === plan.id, "plan list mismatch");

    const connectionRes = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "payments",
        provider: "test",
        label: "Membership test payments",
        config: { baseUrl: `http://127.0.0.1:${providerPort}`, paymentAccount: "acct_members" },
        secret: providerSecret,
        scopes: ["payments.charge", "payments.refund"],
      },
    });
    check(connectionRes.status === 201, `connection create failed: ${connectionRes.text}`);
    const connection = connectionSummarySchema.parse(connectionRes.json);
    const testConnection = await req(base, `/api/v1/connections/${connection.id}/test`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(testConnection.status === 200, `connection test failed: ${testConnection.text}`);
    check(
      connectionTestResponseSchema.parse(testConnection.json).state === "connected",
      "connection not connected",
    );

    async function signedInbound(event: Record<string, unknown>) {
      const raw = JSON.stringify(event);
      const signature = createHmac("sha256", providerSecret).update(raw).digest("hex");
      const response = await fetch(`${base}/api/v1/integrations/inbound/${connection.id}`, {
        method: "POST",
        headers: {
          origin: base,
          "content-type": "application/json",
          "x-provider-signature": signature,
        },
        body: raw,
      });
      const text = await response.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        // ignore
      }
      return { status: response.status, json, text };
    }
    async function purchaseMembership(contact: { id: string; display: string }, key: string) {
      expectError(
        await req(base, "/api/v1/payments", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            sourceKey: `m32a-bad-${key}-${dialect}`,
            purpose: `membership:${plan.id}:${contact.id}`,
            pricingVersion: "membership:9999:USD",
          },
        }),
        409,
        "PAYMENT_PRICING_MISMATCH",
      );
      const paymentRes = await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey: `m32a-payment-${key}-${dialect}`,
          purpose: `membership:${plan.id}:${contact.id}`,
          pricingVersion: "membership:5000:USD",
        },
      });
      check(paymentRes.status === 201, `membership payment ${key} failed: ${paymentRes.text}`);
      const created = paymentCreateResponseSchema.parse(paymentRes.json);
      const attempts = await db.inspector.query<{ provider_ref: string }>(
        "SELECT provider_ref FROM payment_attempt_ref WHERE payment_id = ?",
        [created.paymentId],
      );
      const providerRef = attempts[0]?.provider_ref ?? "";
      check(providerRef.length > 0, `membership payment ${key} ref missing`);
      const settlement = await signedInbound({
        providerId: `membership-paid-${key}-${dialect}`,
        type: "payment.settled",
        paymentId: created.paymentId,
        providerRef,
        amountMinor: 5000,
        currency: "USD",
        accountRef: "acct_members",
      });
      check(
        settlement.status === 200 &&
          inboundResponseSchema.parse(settlement.json).status === "accepted",
        `membership settlement ${key} failed: ${settlement.text}`,
      );
      const payment = paymentResponseSchema.parse(
        (await req(base, `/api/v1/payments/${created.paymentId}`, { cookie: ownerCookie })).json,
      ).payment;
      check(payment.state === "settled", `payment ${key} not settled`);
      const list = membershipListResponseSchema.parse(
        (
          await req(base, `/api/v1/memberships?contactId=${contact.id}`, {
            cookie: staff.cookie,
          })
        ).json,
      ).memberships;
      const membership = list.find(
        (item) =>
          item.contactId === contact.id &&
          item.plan.id === plan.id &&
          item.providerRef === created.paymentId,
      );
      check(membership !== undefined, `membership ${key} not activated: ${JSON.stringify(list)}`);
      return { membership, paymentId: created.paymentId };
    }

    const purchaseA = await purchaseMembership(contactA, "a");
    const membershipA = purchaseA.membership;
    check(
      membershipA.state === "active" &&
        membershipA.paidUntil > Date.now() &&
        membershipA.periods.length === 1 &&
        membershipA.periods[0]?.granted === 5 &&
        membershipA.periods[0]?.usedUnits === 0 &&
        membershipA.periods[0]?.remainingUnits === 5 &&
        membershipA.periods[0]?.remainingUnits === 5 &&
        membershipA.periods[0]?.sourceKey === `payment:${purchaseA.paymentId}` &&
        membershipA.currentRemainingUnits === 5,
      `membership A activation mismatch: ${JSON.stringify(membershipA)}`,
    );
    const membershipAuditOutbox = await db.inspector.query<{
      audit_count: number | string;
      outbox_count: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM audit WHERE action = 'membership.activated' AND target_key = ?) AS audit_count, (SELECT COUNT(*) FROM outbox WHERE event_type = 'membership.renewed' AND aggregate_id = ?) AS outbox_count",
      [`membership:${membershipA.id}`, membershipA.id],
    );
    check(
      Number(membershipAuditOutbox[0]?.audit_count) === 1 &&
        Number(membershipAuditOutbox[0]?.outbox_count) === 1,
      `membership activation audit/outbox mismatch: ${JSON.stringify(membershipAuditOutbox)}`,
    );
    const portalA = membershipListResponseSchema.parse(
      (await req(base, "/api/v1/portal/memberships", { cookie: customerA.cookie })).json,
    ).memberships;
    const portalBBefore = membershipListResponseSchema.parse(
      (await req(base, "/api/v1/portal/memberships", { cookie: customerB.cookie })).json,
    ).memberships;
    check(
      portalA.length === 1 &&
        portalA[0]?.id === membershipA.id &&
        portalA[0]?.currentRemainingUnits === 5 &&
        portalBBefore.length === 0,
      `portal membership isolation mismatch: ${JSON.stringify({ portalA, portalBBefore })}`,
    );

    async function createBooking(
      customer: { id: string; email: string; cookie: string },
      expectedContactId: string,
      day: number,
      hour: number,
      key: string,
    ) {
      const start = Date.UTC(2027, 2, day, hour, 0, 0);
      const holdRes = await req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `m32a-${key}-${dialect}` },
        body: {
          locationId: location.id,
          serviceId: service.id,
          start,
          contact: { display: `Member ${key}`, email: customer.email },
        },
      });
      check(holdRes.status === 201, `booking hold ${key} failed: ${holdRes.text}`);
      const hold = bookingHoldCreateResponseSchema.parse(holdRes.json);
      const confirmRes = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
        method: "POST",
        cookie: customer.cookie,
        body: { contactProof: hold.ownerKey, termsVersion: 1 },
      });
      check(confirmRes.status === 201, `booking confirm ${key} failed: ${confirmRes.text}`);
      const confirmed = bookingConfirmResponseSchema.parse(confirmRes.json);
      const contactRow = await db.inspector.query<{ contact_id: string }>(
        "SELECT contact_id FROM booking WHERE id = ?",
        [confirmed.bookingId],
      );
      check(
        contactRow[0]?.contact_id === expectedContactId,
        `booking ${key} contact mismatch: ${contactRow[0]?.contact_id} != ${expectedContactId}`,
      );
      return confirmed.bookingId;
    }
    async function reserveUsage(
      membershipId: string,
      bookingId: string,
      units: number,
      expectedStatus = 201,
    ) {
      const response = await req(base, `/api/v1/memberships/${membershipId}/usage`, {
        method: "POST",
        cookie: staff.cookie,
        body: { bookingId, units },
      });
      check(
        response.status === expectedStatus,
        `reserve usage expected ${expectedStatus}, got ${response.status}: ${response.text}`,
      );
      return membershipUsageResponseSchema.parse(response.json);
    }
    async function membershipDetail(membershipId: string) {
      const response = await req(base, `/api/v1/memberships/${membershipId}`, {
        cookie: staff.cookie,
      });
      check(response.status === 200, `membership detail failed: ${response.text}`);
      return membershipResponseSchema.parse(response.json).membership;
    }

    const bookingsA = [];
    for (let index = 0; index < 6; index += 1) {
      bookingsA.push(await createBooking(customerA, contactA.id, 7, 9 + index, `a${index + 1}`));
    }
    for (let index = 0; index < 5; index += 1) {
      const bookingId = bookingsA[index];
      check(bookingId !== undefined, "booking A missing");
      const result = await reserveUsage(membershipA.id, bookingId, 1, 201);
      check(
        result.remaining === 4 - index && result.state === "reserved" && result.replayed === false,
        `reservation ${index + 1} mismatch: ${JSON.stringify(result)}`,
      );
      if (index === 0) {
        const replay = await reserveUsage(membershipA.id, bookingId, 1, 200);
        check(
          replay.usageId === result.usageId && replay.remaining === 4 && replay.replayed === true,
          `first reservation replay mismatch: ${JSON.stringify(replay)}`,
        );
      }
    }
    const sixthBookingId = bookingsA[5];
    check(sixthBookingId !== undefined, "sixth booking missing");
    expectError(
      await req(base, `/api/v1/memberships/${membershipA.id}/usage`, {
        method: "POST",
        cookie: staff.cookie,
        body: { bookingId: sixthBookingId, units: 1 },
      }),
      409,
      "MEMBERSHIP_INSUFFICIENT_UNITS",
    );
    const exhausted = await membershipDetail(membershipA.id);
    check(
      exhausted.periods.length === 1 &&
        exhausted.periods[0]?.usedUnits === 5 &&
        exhausted.periods[0]?.remainingUnits === 0 &&
        exhausted.periods[0]?.usages.length === 5 &&
        exhausted.currentRemainingUnits === 0,
      `exhausted membership mismatch: ${JSON.stringify(exhausted)}`,
    );
    pass(
      `M32.A-1 ${dialect}: verified membership settlement activated one 5-visit one-time period; five confirmed bookings exhausted the pack with remaining 4→0, a sixth failed MEMBERSHIP_INSUFFICIENT_UNITS and replay reused the first usage`,
    );

    const bookingOneId = bookingsA[0];
    const bookingTwoId = bookingsA[1];
    const bookingFiveId = bookingsA[4];
    check(
      bookingOneId !== undefined && bookingTwoId !== undefined && bookingFiveId !== undefined,
      "booking ids missing",
    );
    const cancelRes = await req(base, `/api/v1/bookings/${bookingFiveId}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: { reason: "Customer cancelled membership visit" },
    });
    check(cancelRes.status === 200, `booking cancel failed: ${cancelRes.text}`);
    const afterCancel = await membershipDetail(membershipA.id);
    const releasedUsage = afterCancel.periods[0]?.usages.find(
      (usage) => usage.bookingId === bookingFiveId,
    );
    check(
      releasedUsage?.state === "released" &&
        afterCancel.periods[0]?.usedUnits === 4 &&
        afterCancel.periods[0]?.remainingUnits === 1 &&
        afterCancel.currentRemainingUnits === 1,
      `cancellation release mismatch: ${JSON.stringify(afterCancel)}`,
    );
    const cancelReplay = await req(base, `/api/v1/bookings/${bookingFiveId}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: { reason: "Retry cancellation" },
    });
    check(cancelReplay.status === 200, `booking cancel replay failed: ${cancelReplay.text}`);
    const afterCancelReplay = await membershipDetail(membershipA.id);
    const releaseAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'membership.usage_released' AND target_key = ?",
      [`membership:${membershipA.id}`],
    );
    check(
      afterCancelReplay.periods[0]?.remainingUnits === 1 && Number(releaseAudit[0]?.count) === 1,
      `cancellation replay changed entitlement: ${JSON.stringify(afterCancelReplay)}`,
    );
    const completeRes = await req(base, `/api/v1/bookings/${bookingOneId}/status`, {
      method: "POST",
      cookie: ownerCookie,
      body: { status: "completed" },
    });
    check(completeRes.status === 200, `booking complete failed: ${completeRes.text}`);
    const noShowRes = await req(base, `/api/v1/bookings/${bookingTwoId}/status`, {
      method: "POST",
      cookie: ownerCookie,
      body: { status: "no_show" },
    });
    check(noShowRes.status === 200, `booking no-show failed: ${noShowRes.text}`);
    const afterCompletion = await membershipDetail(membershipA.id);
    const consumedUsages = afterCompletion.periods[0]?.usages.filter(
      (usage) => usage.state === "consumed",
    );
    const consumeAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'membership.usage_consumed' AND target_key = ?",
      [`membership:${membershipA.id}`],
    );
    check(
      consumedUsages?.length === 2 &&
        afterCompletion.periods[0]?.usedUnits === 4 &&
        afterCompletion.periods[0]?.remainingUnits === 1 &&
        Number(consumeAudit[0]?.count) === 2,
      `completion/no-show consumption mismatch: ${JSON.stringify({
        afterCompletion,
        consumeAudit,
      })}`,
    );
    const sixthReserved = await reserveUsage(membershipA.id, sixthBookingId, 1, 201);
    check(
      sixthReserved.remaining === 0 && sixthReserved.state === "reserved",
      `sixth reservation after cancellation failed: ${JSON.stringify(sixthReserved)}`,
    );
    pass(
      `M32.A-2 ${dialect}: cancelling one reserved visit restored the unit once (replay left one release audit and remaining 1); completed and no-show bookings consumed their usages, and the restored visit was then reserved by the waiting sixth booking`,
    );

    const purchaseB = await purchaseMembership(contactB, "b");
    const membershipB = purchaseB.membership;
    check(
      membershipB.periods.length === 1 && membershipB.currentRemainingUnits === 5,
      `membership B activation mismatch: ${JSON.stringify(membershipB)}`,
    );
    const bookingBOne = await createBooking(customerB, contactB.id, 8, 9, "b1");
    const bookingBTwo = await createBooking(customerB, contactB.id, 8, 10, "b2");
    const bookingBThree = await createBooking(customerB, contactB.id, 8, 11, "b3");
    const reserveFour = await reserveUsage(membershipB.id, bookingBOne, 4, 201);
    check(
      reserveFour.remaining === 1 && reserveFour.state === "reserved",
      `B four-unit reservation mismatch: ${JSON.stringify(reserveFour)}`,
    );
    const [raceA, raceB] = await Promise.all([
      req(base, `/api/v1/memberships/${membershipB.id}/usage`, {
        method: "POST",
        cookie: staff.cookie,
        body: { bookingId: bookingBTwo, units: 1 },
      }),
      req(base, `/api/v1/memberships/${membershipB.id}/usage`, {
        method: "POST",
        cookie: staff.cookie,
        body: { bookingId: bookingBThree, units: 1 },
      }),
    ]);
    const raceWinner = [raceA, raceB].find((response) => response.status === 201);
    const raceLoser = [raceA, raceB].find((response) => response.status === 409);
    check(
      raceWinner !== undefined && raceLoser !== undefined,
      "last-unit reservations did not serialize",
    );
    expectError(raceLoser, 409, "MEMBERSHIP_INSUFFICIENT_UNITS");
    const raceResult = membershipUsageResponseSchema.parse(raceWinner.json);
    check(raceResult.remaining === 0, `race remaining mismatch: ${JSON.stringify(raceResult)}`);
    const afterRace = await membershipDetail(membershipB.id);
    const raceUsageRows = await db.inspector.query<{
      count: number | string;
      total_units: number | string;
    }>(
      "SELECT COUNT(*) AS count, COALESCE(SUM(units), 0) AS total_units FROM membership_usage WHERE period_id = ?",
      [afterRace.periods[0]?.id ?? ""],
    );
    check(
      afterRace.periods[0]?.remainingUnits === 0 &&
        afterRace.periods[0]?.usages.length === 2 &&
        Number(raceUsageRows[0]?.count) === 2 &&
        Number(raceUsageRows[0]?.total_units) === 5,
      `last-unit race mismatch: ${JSON.stringify({ afterRace, raceUsageRows })}`,
    );
    pass(
      `M32.A-3 ${dialect}: reservation of 4 visits left 1 unit; two parallel last-unit reservations produced one 201 and one 409 MEMBERSHIP_INSUFFICIENT_UNITS with exactly two usage rows totaling 5 units`,
    );

    const portalAfter = membershipListResponseSchema.parse(
      (await req(base, "/api/v1/portal/memberships", { cookie: customerA.cookie })).json,
    ).memberships;
    const portalBAfter = membershipListResponseSchema.parse(
      (await req(base, "/api/v1/portal/memberships", { cookie: customerB.cookie })).json,
    ).memberships;
    check(
      portalAfter.length === 1 &&
        portalAfter[0]?.id === membershipA.id &&
        portalAfter[0]?.currentRemainingUnits === 0 &&
        portalBAfter.length === 1 &&
        portalBAfter[0]?.id === membershipB.id &&
        portalAfter.every((membership) => membership.contactId === contactA.id) &&
        portalBAfter.every((membership) => membership.contactId === contactB.id),
      `portal isolation mismatch: ${JSON.stringify({ portalAfter, portalBAfter })}`,
    );

    const auditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'membership.%' OR action LIKE 'membership_plan.%'",
    );
    const actionCounts = new Map<string, number>();
    for (const row of auditRows)
      actionCounts.set(row.action, (actionCounts.get(row.action) ?? 0) + 1);
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const dbState = await db.inspector.query<{
      plans: number | string;
      memberships: number | string;
      periods: number | string;
      usages: number | string;
      reserved: number | string;
      consumed: number | string;
      released: number | string;
      renewed_events: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM membership_plan_version) AS plans, (SELECT COUNT(*) FROM membership) AS memberships, (SELECT COUNT(*) FROM membership_period) AS periods, (SELECT COUNT(*) FROM membership_usage) AS usages, (SELECT COUNT(*) FROM membership_usage WHERE state = 'reserved') AS reserved, (SELECT COUNT(*) FROM membership_usage WHERE state = 'consumed') AS consumed, (SELECT COUNT(*) FROM membership_usage WHERE state = 'released') AS released, (SELECT COUNT(*) FROM outbox WHERE event_type = 'membership.renewed') AS renewed_events, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    const outboxRows = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'membership.renewed'",
    );
    const outboxKeys = outboxRows.map((row) =>
      Object.keys(parseJson<Record<string, unknown>>(row.payload)).sort().join(","),
    );
    check(
      Number(dbState[0]?.plans) === 1 &&
        Number(dbState[0]?.memberships) === 2 &&
        Number(dbState[0]?.periods) === 2 &&
        Number(dbState[0]?.usages) === 8 &&
        Number(dbState[0]?.reserved) === 5 &&
        Number(dbState[0]?.consumed) === 2 &&
        Number(dbState[0]?.released) === 1 &&
        Number(dbState[0]?.renewed_events) === 2 &&
        Number(dbState[0]?.schema_level) === 86 &&
        actionCounts.get("membership_plan.created") === 1 &&
        actionCounts.get("membership.activated") === 2 &&
        actionCounts.get("membership.usage_reserved") === 8 &&
        actionCounts.get("membership.usage_released") === 1 &&
        actionCounts.get("membership.usage_consumed") === 2 &&
        outboxKeys.every((keys) => keys === "membershipId,periodId") &&
        !auditText.includes(customerA.email) &&
        !auditText.includes(customerB.email),
      `membership DB/audit invariants mismatch: ${JSON.stringify({
        dbState,
        actionCounts: Object.fromEntries(actionCounts),
      })}`,
    );
    pass(
      `M32.A-4 ${dialect}: 1 plan version, 2 memberships, 2 periods, 8 usages (5 reserved, 2 consumed, 1 released) and 2 membership.renewed events persisted at schema 86; portal lists stayed contact-scoped and audit carried no customer emails`,
    );
  } finally {
    await server.stop();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
    await db.handle.close();
    await db.inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M32.A checks passed\n");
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
