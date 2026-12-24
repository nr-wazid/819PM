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
  bookingDetailResponseSchema,
  bookingHoldCreateResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  connectionSummarySchema,
  connectionTestResponseSchema,
  inboundResponseSchema,
  locationResponseSchema,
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
  process.env.M36A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m36a-"));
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
    const path = join(workDir, `m36a-${databaseCounter}.sqlite`);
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
  const name = `svc_m36a_${process.pid}_${databaseCounter}`;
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
  const providerSecret = "whsec_m36a_provider_secret_0123456789";
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m36a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m36a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m36a-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: env.INSTALL_CLAIM_TOKEN },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    const signIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    const ownerCookie = cookieHeader(signIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `staff-m36a-${dialect}@example.test`,
        password: PASSWORD,
        name: "Payment Staff",
      },
    });
    check(staffSignUp.status === 200, `staff signup failed: ${staffSignUp.text}`);
    const staffId = (staffSignUp.json as { user?: { id?: string } }).user?.id ?? "";
    const staffCookie = cookieHeader(staffSignUp.response);
    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "payments_ops",
        rules: [{ ability: "payments.collect", scope: "installation" }],
      },
    });
    check(role.status === 200, `role failed: ${role.text}`);
    const grant = await req(base, "/api/v1/roles/payments_ops/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `grant failed: ${grant.text}`);
    expectError(await req(base, "/api/v1/payments"), 401, "UNAUTHENTICATED");
    check(
      (await req(base, "/admin/payments")).text.includes("Payments and deposits") &&
        (await req(base, "/")).text.includes("/admin/payments"),
      "payment UI/nav missing",
    );

    const connectionRes = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "payments",
        provider: "test",
        label: "Local payments",
        config: { baseUrl: `http://127.0.0.1:${providerPort}`, paymentAccount: "acct_e2e" },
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
    const tested = connectionTestResponseSchema.parse(testConnection.json);
    check(tested.state === "connected", `connection not connected: ${tested.state}`);

    // Booking fixture (same public booking path as J3).
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Payments Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business failed: ${businessSave.text}`);
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Payments Studio",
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
          body: { name: "Payments", position: 1 },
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
            title: "Deposit Service",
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
    const staffResource = await createResource("staff", "Pay Practitioner");
    const roomResource = await createResource("room", "Pay Room");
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
    async function createBooking(hour: number, key: string) {
      const start = Date.UTC(2027, 2, 7, hour, 0, 0);
      const holdRes = await req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `m36a-${key}-${dialect}` },
        body: {
          locationId: location.id,
          serviceId: service.id,
          start,
          contact: { display: `Payer ${key}`, email: `payer-${key}-m36a-${dialect}@example.test` },
        },
      });
      check(holdRes.status === 201, `hold ${key} failed: ${holdRes.text}`);
      const hold = bookingHoldCreateResponseSchema.parse(holdRes.json);
      const confirmRes = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
        method: "POST",
        body: { contactProof: hold.ownerKey, termsVersion: 1 },
      });
      check(confirmRes.status === 201, `confirm ${key} failed: ${confirmRes.text}`);
      return bookingConfirmResponseSchema.parse(confirmRes.json).bookingId;
    }
    const bookingA = await createBooking(10, "a");
    const bookingB = await createBooking(12, "b");

    // Invalid snapshots rejected before any payment row.
    expectError(
      await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: staffCookie,
        body: {
          sourceKey: "bad-amount",
          purpose: `booking_deposit:${bookingA}`,
          pricingVersion: "deposit:4000:USD",
        },
      }),
      400,
      "PAYMENT_AMOUNT_MISMATCH",
    );
    expectError(
      await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: staffCookie,
        body: {
          sourceKey: "bad-currency",
          purpose: `booking_deposit:${bookingA}`,
          pricingVersion: "deposit:5000:EUR",
        },
      }),
      400,
      "PAYMENT_CURRENCY_MISMATCH",
    );
    const paymentRes = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: staffCookie,
      body: {
        sourceKey: `dep-${dialect}`,
        purpose: `booking_deposit:${bookingA}`,
        pricingVersion: "deposit:5000:USD",
      },
    });
    check(paymentRes.status === 201, `payment create failed: ${paymentRes.text}`);
    const created = paymentCreateResponseSchema.parse(paymentRes.json);
    check(
      created.state === "pending" && created.checkoutUrl?.startsWith(`${base}/pay/`) === true,
      `payment create response mismatch: ${JSON.stringify(created)}`,
    );
    const checkoutToken = created.checkoutUrl?.split("/pay/")[1] ?? "";
    const replayCreate = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: staffCookie,
      body: {
        sourceKey: `dep-${dialect}`,
        purpose: `booking_deposit:${bookingA}`,
        pricingVersion: "deposit:5000:USD",
      },
    });
    check(
      replayCreate.status === 200 &&
        paymentCreateResponseSchema.parse(replayCreate.json).paymentId === created.paymentId,
      "payment sourceKey replay created another intent",
    );
    const attempts = await db.inspector.query<{ provider_ref: string; connection_id: string }>(
      "SELECT provider_ref, connection_id FROM payment_attempt_ref WHERE payment_id = ?",
      [created.paymentId],
    );
    const providerRefA = attempts[0]?.provider_ref ?? "";
    check(attempts.length === 1 && providerRefA.length > 0, "attempt ref missing");
    const publicView = publicPaymentResponseSchema.parse(
      (await req(base, `/api/v1/public/payments/${encodeURIComponent(checkoutToken)}`)).json,
    ).payment;
    check(
      publicView.amountMinor === 5000 &&
        publicView.currency === "USD" &&
        publicView.state === "pending" &&
        publicView.expired === false &&
        (await req(base, `/pay/${encodeURIComponent(checkoutToken)}?returned=1`)).text.includes(
          "Secure deposit payment",
        ),
      `public payment view mismatch: ${JSON.stringify(publicView)}`,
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
      return { status: response.status, json, text, raw };
    }

    const wrongEvents = [
      {
        providerId: `wrong-account-${dialect}`,
        accountRef: "acct_other",
        amountMinor: 5000,
        currency: "USD",
        reason: "account_mismatch",
      },
      {
        providerId: `wrong-amount-${dialect}`,
        accountRef: "acct_e2e",
        amountMinor: 4000,
        currency: "USD",
        reason: "amount_mismatch",
      },
      {
        providerId: `wrong-currency-${dialect}`,
        accountRef: "acct_e2e",
        amountMinor: 5000,
        currency: "EUR",
        reason: "currency_mismatch",
      },
    ];
    for (const wrong of wrongEvents) {
      const inbound = await signedInbound({
        providerId: wrong.providerId,
        type: "payment.settled",
        paymentId: created.paymentId,
        providerRef: providerRefA,
        amountMinor: wrong.amountMinor,
        currency: wrong.currency,
        accountRef: wrong.accountRef,
      });
      check(inbound.status === 200, `wrong event failed: ${inbound.text}`);
      const detail = paymentResponseSchema.parse(
        (await req(base, `/api/v1/payments/${created.paymentId}`, { cookie: staffCookie })).json,
      ).payment;
      check(
        detail.state === "unknown" &&
          detail.reconciliationReason === wrong.reason &&
          detail.movements.length === 0 &&
          detail.refundableMinor === 0,
        `wrong event ${wrong.reason} unexpectedly settled: ${JSON.stringify(detail)}`,
      );
    }
    const validEvent = {
      providerId: `paid-${dialect}`,
      type: "payment.settled",
      paymentId: created.paymentId,
      providerRef: providerRefA,
      amountMinor: 5000,
      currency: "USD",
      accountRef: "acct_e2e",
    };
    const validInbound = await signedInbound(validEvent);
    check(
      validInbound.status === 200 &&
        inboundResponseSchema.parse(validInbound.json).status === "accepted",
      `valid inbound failed: ${validInbound.text}`,
    );
    const retryInbound = await signedInbound(validEvent);
    check(
      retryInbound.status === 200 &&
        inboundResponseSchema.parse(retryInbound.json).status === "duplicate",
      `retried inbound not duplicate: ${retryInbound.text}`,
    );
    const settled = paymentResponseSchema.parse(
      (await req(base, `/api/v1/payments/${created.paymentId}`, { cookie: staffCookie })).json,
    ).payment;
    const bookingDetail = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${bookingA}`, { cookie: ownerCookie })).json,
    );
    const movementRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM payment_movement WHERE payment_id = ?",
      [created.paymentId],
    );
    const postedEvents = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'payment.posted' AND aggregate_id = ?",
      [created.paymentId],
    );
    check(
      settled.state === "settled" &&
        settled.reconciliationReason === null &&
        settled.movements.length === 1 &&
        settled.movements[0]?.kind === "charge" &&
        settled.movements[0]?.amountMinor === 5000 &&
        settled.netMinor === 5000 &&
        settled.refundableMinor === 5000 &&
        bookingDetail.booking.status === "confirmed" &&
        Number(movementRows[0]?.count) === 1 &&
        Number(postedEvents[0]?.count) === 1,
      `valid settlement mismatch: ${JSON.stringify({ settled, bookingDetail, movementRows, postedEvents })}`,
    );
    pass(
      `M36.A-1 ${dialect}: hosted deposit intent created once, browser return changed nothing, verified settlement retry posted one charge event/movement and kept the booking confirmed; wrong amount/currency/account stayed unknown without closing debt`,
    );

    // Refund previews and competing refund concurrency.
    const previewOk = paymentRefundPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/payments/${created.paymentId}/refund-preview`, {
          method: "POST",
          cookie: staffCookie,
          body: { amountMinor: 3000 },
        })
      ).json,
    );
    const previewTooMuch = paymentRefundPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/payments/${created.paymentId}/refund-preview`, {
          method: "POST",
          cookie: staffCookie,
          body: { amountMinor: 6000 },
        })
      ).json,
    );
    check(
      previewOk.allowed === true &&
        previewOk.refundableMinor === 5000 &&
        previewTooMuch.allowed === false &&
        previewTooMuch.reason === "exceeds_refundable",
      `refund preview mismatch: ${JSON.stringify({ previewOk, previewTooMuch })}`,
    );
    const [refundA, refundB] = await Promise.all([
      req(base, `/api/v1/payments/${created.paymentId}/refunds`, {
        method: "POST",
        cookie: staffCookie,
        body: { requestKey: `ref-a-${dialect}`, amountMinor: 3000 },
      }),
      req(base, `/api/v1/payments/${created.paymentId}/refunds`, {
        method: "POST",
        cookie: staffCookie,
        body: { requestKey: `ref-b-${dialect}`, amountMinor: 3000 },
      }),
    ]);
    const refundWinner = [refundA, refundB].find((res) => res.status === 201);
    const refundLoser = [refundA, refundB].find((res) => res.status === 409);
    check(
      refundWinner !== undefined && refundLoser !== undefined,
      "competing refunds did not serialize",
    );
    expectError(refundLoser, 409, "REFUND_EXCEEDS_AVAILABLE");
    paymentRefundResponseSchema.parse(refundWinner.json);
    const afterRace = paymentResponseSchema.parse(
      (await req(base, `/api/v1/payments/${created.paymentId}`, { cookie: staffCookie })).json,
    ).payment;
    check(
      afterRace.refunds.length === 1 && afterRace.refundableMinor === 2000,
      `refund pending reservation mismatch: ${JSON.stringify(afterRace)}`,
    );
    const secondRefund = await req(base, `/api/v1/payments/${created.paymentId}/refunds`, {
      method: "POST",
      cookie: staffCookie,
      body: { requestKey: `ref-c-${dialect}`, amountMinor: 2000 },
    });
    check(secondRefund.status === 201, `second refund failed: ${secondRefund.text}`);
    const replayRefund = await req(base, `/api/v1/payments/${created.paymentId}/refunds`, {
      method: "POST",
      cookie: staffCookie,
      body: { requestKey: `ref-c-${dialect}`, amountMinor: 2000 },
    });
    check(
      replayRefund.status === 200 &&
        paymentRefundResponseSchema.parse(replayRefund.json).replayed === true,
      "refund replay was not idempotent",
    );
    const refundCount = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM payment_refund WHERE payment_id = ?",
      [created.paymentId],
    );
    check(Number(refundCount[0]?.count) === 2, "refund replay created extra reservation");

    // Late deposit after booking cancellation: one movement, explicit late state, no new booking.
    const lateRes = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: staffCookie,
      body: {
        sourceKey: `late-${dialect}`,
        purpose: `booking_deposit:${bookingB}`,
        pricingVersion: "deposit:5000:USD",
      },
    });
    check(lateRes.status === 201, `late payment create failed: ${lateRes.text}`);
    const lateCreated = paymentCreateResponseSchema.parse(lateRes.json);
    const lateAttempts = await db.inspector.query<{ provider_ref: string }>(
      "SELECT provider_ref FROM payment_attempt_ref WHERE payment_id = ?",
      [lateCreated.paymentId],
    );
    const cancelB = await req(base, `/api/v1/bookings/${bookingB}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: { reason: "Customer cancelled" },
    });
    check(cancelB.status === 200, `cancel B failed: ${cancelB.text}`);
    const bookingCountBefore = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking",
    );
    const lateInbound = await signedInbound({
      providerId: `late-paid-${dialect}`,
      type: "payment.settled",
      paymentId: lateCreated.paymentId,
      providerRef: lateAttempts[0]?.provider_ref ?? "",
      amountMinor: 5000,
      currency: "USD",
      accountRef: "acct_e2e",
    });
    check(lateInbound.status === 200, `late inbound failed: ${lateInbound.text}`);
    const lateDetail = paymentResponseSchema.parse(
      (await req(base, `/api/v1/payments/${lateCreated.paymentId}`, { cookie: staffCookie })).json,
    ).payment;
    const bookingCountAfter = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking",
    );
    check(
      lateDetail.state === "late" &&
        lateDetail.reconciliationReason === "booking_not_confirmed" &&
        lateDetail.movements.length === 1 &&
        Number(bookingCountAfter[0]?.count) === Number(bookingCountBefore[0]?.count),
      `late deposit disposition mismatch: ${JSON.stringify({ lateDetail, bookingCountBefore, bookingCountAfter })}`,
    );
    pass(
      `M36.A-2 ${dialect}: refund previews were explicit, competing refunds reserved against settlement without exceeding it, and a late deposit posted once as late without creating another booking`,
    );

    const auditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'payment.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const dbState = await db.inspector.query<{
      payments: number | string;
      attempts: number | string;
      movements: number | string;
      refunds: number | string;
      posted: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM payment) AS payments, (SELECT COUNT(*) FROM payment_attempt_ref) AS attempts, (SELECT COUNT(*) FROM payment_movement) AS movements, (SELECT COUNT(*) FROM payment_refund) AS refunds, (SELECT COUNT(*) FROM outbox WHERE event_type = 'payment.posted') AS posted, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    check(
      Number(dbState[0]?.payments) === 2 &&
        Number(dbState[0]?.attempts) === 2 &&
        Number(dbState[0]?.movements) === 2 &&
        Number(dbState[0]?.refunds) === 2 &&
        Number(dbState[0]?.posted) === 2 &&
        Number(dbState[0]?.schema_level) === 85 &&
        !auditText.includes("acct_e2e") &&
        !auditText.includes(providerSecret) &&
        !auditText.includes(checkoutToken),
      `payment DB/redaction invariants mismatch: ${JSON.stringify({ dbState, auditText })}`,
    );
    pass(
      `M36.A-3 ${dialect}: payment/attempt/movement/refund rows and two posted events verified, audit kept provider account/secret/token out, and schema level 85 recorded`,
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
  process.stdout.write("M36.A checks passed\n");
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
