#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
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
  orderResponseSchema,
  paymentCreateResponseSchema,
  paymentRefundPreviewResponseSchema,
  paymentRefundResponseSchema,
  paymentResponseSchema,
  publicPaymentResponseSchema,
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
  process.env.M36B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m36b-"));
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
    const path = join(workDir, `m36b-${databaseCounter}.sqlite`);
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
  const name = `svc_m36b_${process.pid}_${databaseCounter}`;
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
  const providerSecret = "whsec_m36b_provider_secret_0123456789";
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m36b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m36b-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m36b-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: env.INSTALL_CLAIM_TOKEN },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const staffEmail = `staff-m36b-${dialect}@example.test`;
    const staffSignup = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: staffEmail, password: PASSWORD, name: "M36B Payments Staff" },
    });
    check(staffSignup.status === 200, `staff signup failed: ${staffSignup.text}`);
    const staffId = (staffSignup.json as { user?: { id?: string } }).user?.id ?? "";
    const staffCookie = cookieHeader(staffSignup.response);
    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "payments_ops",
        rules: [{ ability: "payments.collect", scope: "installation" }],
      },
    });
    check(role.status === 200, `payments role failed: ${role.text}`);
    const grant = await req(base, "/api/v1/roles/payments_ops/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `payments grant failed: ${grant.text}`);

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `M36B Studio ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business failed: ${businessSave.text}`);
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "M36B Studio",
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
          body: { name: "M36B Services", position: 1 },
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
            title: "Full Payment Service",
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
        body: { amount: 7000, currency: "USD", visible: true },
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
    const staffResource = await createResource("staff", "M36B Practitioner");
    const roomResource = await createResource("room", "M36B Room");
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
    const start = Date.UTC(2027, 2, 7, 10, 0, 0);
    const holdRes = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `m36b-booking-${dialect}` },
      body: {
        locationId: location.id,
        serviceId: service.id,
        start,
        contact: { display: "Full Payer", email: `full-payer-${dialect}@example.test` },
      },
    });
    check(holdRes.status === 201, `hold failed: ${holdRes.text}`);
    const hold = bookingHoldCreateResponseSchema.parse(holdRes.json);
    const confirmRes = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: hold.ownerKey, termsVersion: 1 },
    });
    check(confirmRes.status === 201, `confirm failed: ${confirmRes.text}`);
    const bookingId = bookingConfirmResponseSchema.parse(confirmRes.json).bookingId;

    const connectionRes = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "payments",
        provider: "test",
        label: "M36B local payments",
        config: { baseUrl: `http://127.0.0.1:${providerPort}`, paymentAccount: "acct_m36b" },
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
        /* ignore */
      }
      return { status: response.status, json, text };
    }
    async function createPayment(
      sourceKey: string,
      purpose: string,
      pricingVersion: string,
      ttlSeconds?: number,
    ) {
      const response = await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: staffCookie,
        body: { sourceKey, purpose, pricingVersion, ...(ttlSeconds ? { ttlSeconds } : {}) },
      });
      check(response.status === 201, `payment create ${sourceKey} failed: ${response.text}`);
      const created = paymentCreateResponseSchema.parse(response.json);
      const attempts = await db.inspector.query<{ provider_ref: string }>(
        "SELECT provider_ref FROM payment_attempt_ref WHERE payment_id = ?",
        [created.paymentId],
      );
      const providerRef = attempts[0]?.provider_ref ?? "";
      check(providerRef.length > 0, `provider ref missing for ${sourceKey}`);
      const token = created.checkoutUrl?.split("/pay/")[1] ?? "";
      return { ...created, providerRef, token };
    }
    async function paymentView(paymentId: string) {
      const response = await req(base, `/api/v1/payments/${paymentId}`, { cookie: staffCookie });
      check(response.status === 200, `payment view failed: ${response.text}`);
      return paymentResponseSchema.parse(response.json).payment;
    }
    async function settlePayment(
      paymentId: string,
      providerRef: string,
      amountMinor: number,
      key: string,
    ) {
      const settlement = await signedInbound({
        providerId: `settle-${key}-${dialect}`,
        type: "payment.settled",
        paymentId,
        providerRef,
        amountMinor,
        currency: "USD",
        accountRef: "acct_m36b",
      });
      check(
        settlement.status === 200 &&
          inboundResponseSchema.parse(settlement.json).status === "accepted",
        `settle ${key} failed: ${settlement.text}`,
      );
    }
    async function settleRefund(
      paymentId: string,
      providerRef: string,
      amountMinor: number,
      requestKey: string,
      key: string,
    ) {
      const refundEvent = await signedInbound({
        providerId: `refund-${key}-${dialect}`,
        type: "refund.succeeded",
        paymentId,
        providerRef,
        amountMinor,
        currency: "USD",
        accountRef: "acct_m36b",
        refundRequestKey: requestKey,
      });
      check(
        refundEvent.status === 200 &&
          inboundResponseSchema.parse(refundEvent.json).status === "accepted",
        `refund ${key} failed: ${refundEvent.text}`,
      );
    }

    expectError(
      await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: staffCookie,
        body: {
          sourceKey: `m36b-full-bad-${dialect}`,
          purpose: `booking_full:${bookingId}`,
          pricingVersion: "full:6000:USD",
        },
      }),
      400,
      "PAYMENT_AMOUNT_MISMATCH",
    );
    const fullPayment = await createPayment(
      `m36b-full-${dialect}`,
      `booking_full:${bookingId}`,
      "full:7000:USD",
    );
    check(
      fullPayment.checkoutUrl?.startsWith(`${base}/pay/`) === true,
      "full booking payment link missing",
    );
    await settlePayment(fullPayment.paymentId, fullPayment.providerRef, 7000, "full");
    const fullView = await paymentView(fullPayment.paymentId);
    const bookingRows = await db.inspector.query<{ status: string }>(
      "SELECT status FROM booking WHERE id = ?",
      [bookingId],
    );
    const fullAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'payment.created' AND target_key = ?",
      [`payment:${fullPayment.paymentId}`],
    );
    check(
      fullView.state === "settled" &&
        fullView.amountMinor === 7000 &&
        fullView.netMinor === 7000 &&
        fullView.refundableMinor === 7000 &&
        fullView.movements.length === 1 &&
        fullView.movements[0]?.kind === "charge" &&
        bookingRows[0]?.status === "confirmed" &&
        parseJson<Record<string, unknown>>(fullAudit[0]?.change).purposeType === "booking_full",
      `full booking payment mismatch: ${JSON.stringify({ fullView, bookingRows, fullAudit })}`,
    );
    pass(
      `M36.B-1 ${dialect}: booking_full charged the server-priced 7000 offering amount, rejected a mismatched pricing snapshot, settled via verified provider callback and kept the confirmed booking`,
    );

    const customerEmail = `m36b-customer-${dialect}@example.test`;
    const contactRes = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: `Payment Client ${dialect}`,
        verifiedSubject: customerEmail,
        channels: [{ kind: "email", value: customerEmail }],
        source: "reception",
        activity: { sourceKey: `m36b-contact-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(contactRes.status === 201, `contact failed: ${contactRes.text}`);
    const contact = crmIntakeResponseSchema.parse(contactRes.json).contact;
    async function createOrder(key: string, totalMinor: number) {
      const digest = createHash("sha256").update(`m36b-${key}-${dialect}`).digest("hex");
      const response = await req(base, "/api/v1/orders", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey: `m36b-${key}-${dialect}`,
          contactId: contact.id,
          assignedUserId: ownerId,
          agreement: {
            type: "direct",
            description: `M36B order ${key}`,
            currency: "USD",
            totalMinor,
            revisionDigest: digest,
          },
          milestones: [{ title: "Delivery", required: false, customerVisible: true }],
        },
      });
      check(response.status === 201, `order ${key} failed: ${response.text}`);
      return orderResponseSchema.parse(response.json).order;
    }

    const orderRefund = await createOrder("refund", 5000);
    const digestRefund = createHash("sha256").update(`m36b-refund-${dialect}`).digest("hex");
    const refundPayment = await createPayment(
      `m36b-refund-${dialect}`,
      `order_payment:${orderRefund.id}`,
      `order:${digestRefund}`,
    );
    await settlePayment(refundPayment.paymentId, refundPayment.providerRef, 5000, "refund");
    const previewPartial = paymentRefundPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/payments/${refundPayment.paymentId}/refund-preview`, {
          method: "POST",
          cookie: staffCookie,
          body: { amountMinor: 2000 },
        })
      ).json,
    );
    check(
      previewPartial.allowed === true && previewPartial.refundableMinor === 5000,
      `partial preview mismatch: ${JSON.stringify(previewPartial)}`,
    );
    const partialRequestRes = await req(
      base,
      `/api/v1/payments/${refundPayment.paymentId}/refunds`,
      {
        method: "POST",
        cookie: staffCookie,
        body: { requestKey: `m36b-refund-1-${dialect}`, amountMinor: 2000 },
      },
    );
    check(
      partialRequestRes.status === 201,
      `partial refund request failed: ${partialRequestRes.text}`,
    );
    const partialRequest = paymentRefundResponseSchema.parse(partialRequestRes.json);
    check(
      partialRequest.refund.state === "pending" && partialRequest.refundableMinor === 3000,
      `partial pending reservation mismatch: ${JSON.stringify(partialRequest)}`,
    );
    await settleRefund(
      refundPayment.paymentId,
      refundPayment.providerRef,
      2000,
      `m36b-refund-1-${dialect}`,
      "1",
    );
    const afterPartial = await paymentView(refundPayment.paymentId);
    check(
      afterPartial.state === "partially_refunded" &&
        afterPartial.netMinor === 3000 &&
        afterPartial.refundableMinor === 3000 &&
        afterPartial.movements.length === 2 &&
        afterPartial.movements[1]?.kind === "refund" &&
        afterPartial.movements[1]?.amountMinor === -2000 &&
        afterPartial.refunds[0]?.state === "succeeded",
      `after partial refund mismatch: ${JSON.stringify(afterPartial)}`,
    );
    const fullRefundRes = await req(base, `/api/v1/payments/${refundPayment.paymentId}/refunds`, {
      method: "POST",
      cookie: staffCookie,
      body: { requestKey: `m36b-refund-2-${dialect}`, amountMinor: 3000 },
    });
    check(fullRefundRes.status === 201, `full refund request failed: ${fullRefundRes.text}`);
    await settleRefund(
      refundPayment.paymentId,
      refundPayment.providerRef,
      3000,
      `m36b-refund-2-${dialect}`,
      "2",
    );
    const afterFull = await paymentView(refundPayment.paymentId);
    const previewAfterFull = paymentRefundPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/payments/${refundPayment.paymentId}/refund-preview`, {
          method: "POST",
          cookie: staffCookie,
          body: { amountMinor: 100 },
        })
      ).json,
    );
    expectError(
      await req(base, `/api/v1/payments/${refundPayment.paymentId}/refunds`, {
        method: "POST",
        cookie: staffCookie,
        body: { requestKey: `m36b-refund-3-${dialect}`, amountMinor: 100 },
      }),
      409,
      "PAYMENT_NOT_REFUNDABLE",
    );
    check(
      afterFull.state === "refunded" &&
        afterFull.netMinor === 0 &&
        afterFull.refundableMinor === 0 &&
        afterFull.movements.length === 3 &&
        afterFull.refunds.length === 2 &&
        afterFull.refunds.every((refund) => refund.state === "succeeded") &&
        previewAfterFull.allowed === false &&
        previewAfterFull.reason === "payment_not_refundable",
      `after full refund mismatch: ${JSON.stringify({ afterFull, previewAfterFull })}`,
    );
    pass(
      `M36.B-2 ${dialect}: a 5000 settlement supported a 2000 partial refund to partially_refunded/3000 remaining, then a 3000 final refund to refunded/0; further refunds returned 409 PAYMENT_NOT_REFUNDABLE`,
    );

    const orderEarly = await createOrder("early", 3000);
    const digestEarly = createHash("sha256").update(`m36b-early-${dialect}`).digest("hex");
    const earlyPayment = await createPayment(
      `m36b-early-${dialect}`,
      `order_payment:${orderEarly.id}`,
      `order:${digestEarly}`,
    );
    const earlyRefundEvent = await signedInbound({
      providerId: `m36b-early-refund-${dialect}`,
      type: "refund.succeeded",
      paymentId: earlyPayment.paymentId,
      providerRef: earlyPayment.providerRef,
      amountMinor: 1000,
      currency: "USD",
      accountRef: "acct_m36b",
      refundRequestKey: `m36b-early-key-${dialect}`,
    });
    check(earlyRefundEvent.status === 200, `early refund event failed: ${earlyRefundEvent.text}`);
    const deferredView = await paymentView(earlyPayment.paymentId);
    const deferredRows = await db.inspector.query<{ state: string }>(
      "SELECT state FROM payment_provider_event WHERE payment_id = ?",
      [earlyPayment.paymentId],
    );
    check(
      deferredView.state === "requires_action" &&
        deferredView.reconciliationReason === "refund_before_capture" &&
        deferredView.movements.length === 0 &&
        deferredView.refunds.length === 0 &&
        deferredRows.length === 1 &&
        deferredRows[0]?.state === "deferred",
      `deferred refund mismatch: ${JSON.stringify({ deferredView, deferredRows })}`,
    );
    await settlePayment(earlyPayment.paymentId, earlyPayment.providerRef, 3000, "early");
    const reconciledView = await paymentView(earlyPayment.paymentId);
    const reconciledEvent = await db.inspector.query<{
      state: string;
      applied_at: number | string | null;
    }>("SELECT state, applied_at FROM payment_provider_event WHERE payment_id = ?", [
      earlyPayment.paymentId,
    ]);
    const deferredAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'payment.deferred_event_applied' AND target_key = ?",
      [`payment:${earlyPayment.paymentId}`],
    );
    check(
      reconciledView.state === "partially_refunded" &&
        reconciledView.reconciliationReason === null &&
        reconciledView.netMinor === 2000 &&
        reconciledView.refundableMinor === 2000 &&
        reconciledView.movements
          .map((movement) => movement.kind)
          .sort()
          .join(",") === "charge,refund" &&
        reconciledView.refunds.length === 1 &&
        reconciledView.refunds[0]?.state === "succeeded" &&
        reconciledView.refunds[0]?.requestKey === `m36b-early-key-${dialect}` &&
        reconciledEvent[0]?.state === "applied" &&
        reconciledEvent[0]?.applied_at !== null &&
        Number(deferredAudit[0]?.count) === 1,
      `refund-before-capture reconciliation mismatch: ${JSON.stringify({
        reconciledView,
        reconciledEvent,
        deferredAudit,
      })}`,
    );
    pass(
      `M36.B-3 ${dialect}: a 1000 refund callback arriving before the 3000 capture callback was durably deferred as requires_action/refund_before_capture, then reconciled to one charge + one refund (partially_refunded/2000) when capture settled`,
    );

    const orderDispute = await createOrder("dispute", 4000);
    const digestDispute = createHash("sha256").update(`m36b-dispute-${dialect}`).digest("hex");
    const disputePayment = await createPayment(
      `m36b-dispute-${dialect}`,
      `order_payment:${orderDispute.id}`,
      `order:${digestDispute}`,
    );
    await settlePayment(disputePayment.paymentId, disputePayment.providerRef, 4000, "dispute");
    const openRes = await signedInbound({
      providerId: `m36b-dispute-open-${dialect}`,
      type: "dispute.opened",
      paymentId: disputePayment.paymentId,
      providerRef: disputePayment.providerRef,
      amountMinor: 4000,
      currency: "USD",
      accountRef: "acct_m36b",
      disputeId: `dp_1_${dialect}`,
      reason: "Customer claim",
    });
    check(openRes.status === 200, `dispute open failed: ${openRes.text}`);
    const disputedView = await paymentView(disputePayment.paymentId);
    const disputedPreview = paymentRefundPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/payments/${disputePayment.paymentId}/refund-preview`, {
          method: "POST",
          cookie: staffCookie,
          body: { amountMinor: 1000 },
        })
      ).json,
    );
    expectError(
      await req(base, `/api/v1/payments/${disputePayment.paymentId}/refunds`, {
        method: "POST",
        cookie: staffCookie,
        body: { requestKey: `m36b-blocked-${dialect}`, amountMinor: 1000 },
      }),
      409,
      "PAYMENT_DISPUTED",
    );
    check(
      disputedView.state === "disputed" &&
        disputedView.reconciliationReason === "provider_dispute" &&
        disputedView.disputes.length === 1 &&
        disputedView.disputes[0]?.state === "opened" &&
        disputedView.disputes[0]?.providerDisputeId === `dp_1_${dialect}` &&
        disputedPreview.allowed === false &&
        disputedPreview.reason === "payment_disputed",
      `disputed state mismatch: ${JSON.stringify({ disputedView, disputedPreview })}`,
    );
    const wonRes = await signedInbound({
      providerId: `m36b-dispute-won-${dialect}`,
      type: "dispute.resolved",
      paymentId: disputePayment.paymentId,
      providerRef: disputePayment.providerRef,
      amountMinor: 4000,
      currency: "USD",
      accountRef: "acct_m36b",
      disputeId: `dp_1_${dialect}`,
      outcome: "won",
    });
    check(wonRes.status === 200, `dispute won failed: ${wonRes.text}`);
    const restoredView = await paymentView(disputePayment.paymentId);
    check(
      restoredView.state === "settled" &&
        restoredView.reconciliationReason === null &&
        restoredView.disputes[0]?.state === "won" &&
        restoredView.disputes[0]?.resolvedAt !== null,
      `dispute won restore mismatch: ${JSON.stringify(restoredView)}`,
    );
    const afterWinRefund = await req(base, `/api/v1/payments/${disputePayment.paymentId}/refunds`, {
      method: "POST",
      cookie: staffCookie,
      body: { requestKey: `m36b-dispute-refund-${dialect}`, amountMinor: 1000 },
    });
    check(afterWinRefund.status === 201, `refund after dispute win failed: ${afterWinRefund.text}`);
    await settleRefund(
      disputePayment.paymentId,
      disputePayment.providerRef,
      1000,
      `m36b-dispute-refund-${dialect}`,
      "dispute",
    );
    const afterDisputeRefund = await paymentView(disputePayment.paymentId);
    const openLostRes = await signedInbound({
      providerId: `m36b-dispute-open2-${dialect}`,
      type: "dispute.opened",
      paymentId: disputePayment.paymentId,
      providerRef: disputePayment.providerRef,
      amountMinor: 3000,
      currency: "USD",
      accountRef: "acct_m36b",
      disputeId: `dp_2_${dialect}`,
      reason: "Second claim",
    });
    check(openLostRes.status === 200, `second dispute open failed: ${openLostRes.text}`);
    const lostRes = await signedInbound({
      providerId: `m36b-dispute-lost-${dialect}`,
      type: "dispute.resolved",
      paymentId: disputePayment.paymentId,
      providerRef: disputePayment.providerRef,
      amountMinor: 3000,
      currency: "USD",
      accountRef: "acct_m36b",
      disputeId: `dp_2_${dialect}`,
      outcome: "lost",
    });
    check(lostRes.status === 200, `dispute lost failed: ${lostRes.text}`);
    const lostView = await paymentView(disputePayment.paymentId);
    expectError(
      await req(base, `/api/v1/payments/${disputePayment.paymentId}/refunds`, {
        method: "POST",
        cookie: staffCookie,
        body: { requestKey: `m36b-blocked2-${dialect}`, amountMinor: 500 },
      }),
      409,
      "PAYMENT_DISPUTED",
    );
    check(
      afterDisputeRefund.state === "partially_refunded" &&
        afterDisputeRefund.netMinor === 3000 &&
        lostView.state === "disputed" &&
        lostView.reconciliationReason === "dispute_lost" &&
        lostView.disputes.length === 2 &&
        lostView.disputes.some(
          (dispute) => dispute.providerDisputeId === `dp_2_${dialect}` && dispute.state === "lost",
        ),
      `dispute lost mismatch: ${JSON.stringify({ afterDisputeRefund, lostView })}`,
    );
    pass(
      `M36.B-4 ${dialect}: dispute.opened set explicit disputed/provider_dispute and blocked refunds; a won resolution restored settled and allowed a 1000 partial refund, while a second lost dispute kept disputed/dispute_lost and blocked further refunds`,
    );

    const orderExpired = await createOrder("expired", 1000);
    const digestExpired = createHash("sha256").update(`m36b-expired-${dialect}`).digest("hex");
    const expiredPayment = await createPayment(
      `m36b-expired-${dialect}`,
      `order_payment:${orderExpired.id}`,
      `order:${digestExpired}`,
      1,
    );
    const publicBefore = publicPaymentResponseSchema.parse(
      (await req(base, `/api/v1/public/payments/${encodeURIComponent(expiredPayment.token)}`)).json,
    ).payment;
    check(publicBefore.expired === false && publicBefore.state === "pending", "link expired early");
    await new Promise((resolve) => setTimeout(resolve, 1150));
    const publicAfter = publicPaymentResponseSchema.parse(
      (await req(base, `/api/v1/public/payments/${encodeURIComponent(expiredPayment.token)}`)).json,
    ).payment;
    const expiredView = await paymentView(expiredPayment.paymentId);
    const expiredPreview = paymentRefundPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/payments/${expiredPayment.paymentId}/refund-preview`, {
          method: "POST",
          cookie: staffCookie,
          body: { amountMinor: 100 },
        })
      ).json,
    );
    const payPage = await req(base, `/pay/${encodeURIComponent(expiredPayment.token)}`);
    check(
      publicAfter.expired === true &&
        publicAfter.state === "pending" &&
        expiredView.checkoutExpired === true &&
        expiredPreview.allowed === false &&
        expiredPreview.reason === "payment_not_refundable" &&
        payPage.status === 200 &&
        payPage.text.includes("Secure deposit payment"),
      `expired link mismatch: ${JSON.stringify({ publicAfter, expiredView, expiredPreview })}`,
    );
    pass(
      `M36.B-5 ${dialect}: a 1-second payment link reported expired through public and staff views after expiry, remained pending/not refundable and did not confirm from browser access`,
    );

    const auditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'payment.%'",
    );
    const actionCounts = new Map<string, number>();
    for (const row of auditRows)
      actionCounts.set(row.action, (actionCounts.get(row.action) ?? 0) + 1);
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const dbState = await db.inspector.query<{
      payments: number | string;
      movements: number | string;
      refunds: number | string;
      disputes: number | string;
      provider_events: number | string;
      applied_events: number | string;
      posted_events: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM payment) AS payments, (SELECT COUNT(*) FROM payment_movement) AS movements, (SELECT COUNT(*) FROM payment_refund) AS refunds, (SELECT COUNT(*) FROM payment_dispute) AS disputes, (SELECT COUNT(*) FROM payment_provider_event) AS provider_events, (SELECT COUNT(*) FROM payment_provider_event WHERE state = 'applied') AS applied_events, (SELECT COUNT(*) FROM outbox WHERE event_type = 'payment.posted') AS posted_events, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    check(
      Number(dbState[0]?.payments) === 5 &&
        Number(dbState[0]?.movements) === 8 &&
        Number(dbState[0]?.refunds) === 4 &&
        Number(dbState[0]?.disputes) === 2 &&
        Number(dbState[0]?.provider_events) === 1 &&
        Number(dbState[0]?.applied_events) === 1 &&
        Number(dbState[0]?.posted_events) === 8 &&
        Number(dbState[0]?.schema_level) === 86 &&
        actionCounts.get("payment.event_deferred") === 1 &&
        actionCounts.get("payment.deferred_event_applied") === 1 &&
        actionCounts.get("payment.refund_settled") === 4 &&
        actionCounts.get("payment.dispute_opened") === 2 &&
        actionCounts.get("payment.dispute_resolved") === 2 &&
        !auditText.includes(providerSecret) &&
        !auditText.includes("acct_m36b"),
      `M36.B persistence mismatch: ${JSON.stringify({
        dbState,
        actionCounts: Object.fromEntries(actionCounts),
      })}`,
    );
    pass(
      `M36.B-6 ${dialect}: 5 payments, 8 movements, 4 refunds, 2 disputes, 1 applied deferred provider event and 8 payment.posted events persisted at schema 86 with redacted audit`,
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
  process.stdout.write("M36.B checks passed\n");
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
