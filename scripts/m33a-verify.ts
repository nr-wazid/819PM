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
  claimOwnerResponseSchema,
  connectionSummarySchema,
  connectionTestResponseSchema,
  crmIntakeResponseSchema,
  giftCardApplicationResponseSchema,
  giftCardCaptureResponseSchema,
  giftCardIssueResponseSchema,
  giftCardListResponseSchema,
  giftCardReleaseResponseSchema,
  giftCardResponseSchema,
  inboundResponseSchema,
  orderResponseSchema,
  paymentCreateResponseSchema,
  paymentResponseSchema,
  publicGiftCardLookupResponseSchema,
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
  process.env.M33A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m33a-"));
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
    const path = join(workDir, `m33a-${databaseCounter}.sqlite`);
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
  const name = `svc_m33a_${process.pid}_${databaseCounter}`;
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
  const providerSecret = "whsec_m33a_provider_secret_0123456789";
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m33a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m33a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m33a-${dialect}@example.test`;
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
    async function makeUser(label: string) {
      const email = `${label}-m33a-${dialect}@example.test`;
      const response = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M33 ${label}` },
      });
      check(response.status === 200, `${label} signup failed: ${response.text}`);
      const user = (response.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} id missing`);
      return { id: user.id, email, cookie: cookieHeader(response.response) };
    }
    const staff = await makeUser("staff");
    const viewer = await makeUser("viewer");
    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "card_ops",
        rules: [{ ability: "cards.apply", scope: "installation" }],
      },
    });
    check(role.status === 200, `cards role failed: ${role.text}`);
    const grant = await req(base, "/api/v1/roles/card_ops/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staff.id, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `cards grant failed: ${grant.text}`);
    expectError(await req(base, "/api/v1/gift-cards"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/gift-cards", { cookie: viewer.cookie }), 403, "FORBIDDEN");
    check(
      (await req(base, "/admin/gift-cards")).text.includes("Gift cards") &&
        (await req(base, "/gift-cards")).text.includes("Gift card balance") &&
        (await req(base, "/")).text.includes("/admin/gift-cards"),
      "gift card pages or navigation missing",
    );

    const connectionRes = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "payments",
        provider: "test",
        label: "Gift card funding payments",
        config: { baseUrl: `http://127.0.0.1:${providerPort}`, paymentAccount: "acct_cards" },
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

    const contactRes = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: `Gift Buyer ${dialect}`,
        verifiedSubject: `buyer-m33a-${dialect}@example.test`,
        channels: [{ kind: "email", value: `buyer-m33a-${dialect}@example.test` }],
        source: "reception",
        activity: { sourceKey: `m33a-contact-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(contactRes.status === 201, `contact failed: ${contactRes.text}`);
    const contact = crmIntakeResponseSchema.parse(contactRes.json).contact;

    const revisionDigest = createHash("sha256").update(`m33a-order-${dialect}`).digest("hex");
    const orderRes = await req(base, "/api/v1/orders", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m33a-order-${dialect}`,
        contactId: contact.id,
        assignedUserId: ownerId,
        agreement: {
          type: "direct",
          description: "Gift card funding order",
          currency: "USD",
          totalMinor: 5000,
          revisionDigest,
        },
        milestones: [{ title: "Delivery", required: true, customerVisible: true }],
      },
    });
    check(orderRes.status === 201, `order failed: ${orderRes.text}`);
    const order = orderResponseSchema.parse(orderRes.json).order;
    const paymentRes = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m33a-payment-${dialect}`,
        purpose: `order_payment:${order.id}`,
        pricingVersion: `order:${revisionDigest}`,
      },
    });
    check(paymentRes.status === 201, `payment create failed: ${paymentRes.text}`);
    const paymentCreated = paymentCreateResponseSchema.parse(paymentRes.json);
    const attempts = await db.inspector.query<{ provider_ref: string }>(
      "SELECT provider_ref FROM payment_attempt_ref WHERE payment_id = ?",
      [paymentCreated.paymentId],
    );
    const providerRef = attempts[0]?.provider_ref ?? "";
    check(providerRef.length > 0, "payment provider ref missing");
    const rawInbound = JSON.stringify({
      providerId: `funding-paid-${dialect}`,
      type: "payment.settled",
      paymentId: paymentCreated.paymentId,
      providerRef,
      amountMinor: 5000,
      currency: "USD",
      accountRef: "acct_cards",
    });
    const inboundRes = await fetch(`${base}/api/v1/integrations/inbound/${connection.id}`, {
      method: "POST",
      headers: {
        origin: base,
        "content-type": "application/json",
        "x-provider-signature": createHmac("sha256", providerSecret)
          .update(rawInbound)
          .digest("hex"),
      },
      body: rawInbound,
    });
    const inboundText = await inboundRes.text();
    check(
      inboundRes.status === 200 &&
        inboundResponseSchema.parse(JSON.parse(inboundText)).status === "accepted",
      `funding settlement failed: ${inboundText}`,
    );
    const paymentDetail = paymentResponseSchema.parse(
      (await req(base, `/api/v1/payments/${paymentCreated.paymentId}`, { cookie: ownerCookie }))
        .json,
    ).payment;
    const fundingMovementId = paymentDetail.movements[0]?.id ?? "";
    check(
      paymentDetail.state === "settled" && fundingMovementId.length > 0,
      "funding movement missing",
    );

    async function issueCard(body: Record<string, unknown>, expectedStatus = 201) {
      const response = await req(base, "/api/v1/gift-cards", {
        method: "POST",
        cookie: staff.cookie,
        body,
      });
      check(response.status === expectedStatus, `issue card failed: ${response.text}`);
      return giftCardIssueResponseSchema.parse(response.json);
    }
    const fundedBody = {
      sourceKey: `funded-${dialect}`,
      currency: "USD",
      amountMinor: 5000,
      funding: { kind: "verified_movement", movementId: fundingMovementId },
    };
    const funded = await issueCard(fundedBody);
    const fullCode = funded.code ?? "";
    check(
      /^GC-(?:[0-9A-F]{4}-){4}[0-9A-F]{4}$/.test(fullCode),
      `unexpected code format: ${fullCode}`,
    );
    check(
      funded.card.state === "active" &&
        funded.card.balanceMinor === 5000 &&
        funded.card.availableMinor === 5000 &&
        funded.card.heldMinor === 0 &&
        funded.card.fundingKind === "verified_movement" &&
        funded.card.suffix === fullCode.slice(-4) &&
        funded.card.maskedCode.endsWith(funded.card.suffix) &&
        !funded.card.maskedCode.includes(fullCode),
      `funded card mismatch: ${JSON.stringify(funded)}`,
    );
    const fundedReplay = await issueCard(fundedBody, 200);
    check(
      fundedReplay.card.id === funded.card.id &&
        fundedReplay.code === null &&
        fundedReplay.card.balanceMinor === 5000,
      `issue replay mismatch: ${JSON.stringify(fundedReplay)}`,
    );
    expectError(
      await req(base, "/api/v1/gift-cards", {
        method: "POST",
        cookie: staff.cookie,
        body: { ...fundedBody, amountMinor: 4000 },
      }),
      409,
      "CARD_SOURCE_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/gift-cards", {
        method: "POST",
        cookie: staff.cookie,
        body: {
          sourceKey: `over-${dialect}`,
          currency: "USD",
          amountMinor: 100,
          funding: { kind: "verified_movement", movementId: fundingMovementId },
        },
      }),
      409,
      "CARD_FUNDING_INSUFFICIENT",
    );
    expectError(
      await req(base, "/api/v1/gift-cards", {
        method: "POST",
        cookie: staff.cookie,
        body: {
          sourceKey: `eur-${dialect}`,
          currency: "EUR",
          amountMinor: 100,
          funding: { kind: "verified_movement", movementId: fundingMovementId },
        },
      }),
      409,
      "CARD_CURRENCY_MISMATCH",
    );
    expectError(
      await req(base, "/api/v1/gift-cards", {
        method: "POST",
        cookie: staff.cookie,
        body: {
          sourceKey: `bad-adjust-${dialect}`,
          currency: "USD",
          amountMinor: 100,
          funding: { kind: "adjustment", reason: "  " },
        },
      }),
      400,
      "INVALID_REQUEST",
    );

    const adjusted = await issueCard({
      sourceKey: `adjust-${dialect}`,
      currency: "USD",
      amountMinor: 2500,
      funding: { kind: "adjustment", reason: "Promotional correction" },
    });
    const adjustedCode = adjusted.code ?? "";
    check(
      adjusted.card.fundingKind === "adjustment" &&
        adjusted.card.balanceMinor === 2500 &&
        adjustedCode.length > 16,
      `adjustment card mismatch: ${JSON.stringify(adjusted)}`,
    );
    const emptyAdjusted = await issueCard({
      sourceKey: `empty-${dialect}`,
      currency: "USD",
      amountMinor: 500,
      funding: { kind: "adjustment", reason: "Small promotion" },
    });
    const emptyCode = emptyAdjusted.code ?? "";
    const allCodes = [fullCode, adjustedCode, emptyCode];

    const list = giftCardListResponseSchema.parse(
      (await req(base, "/api/v1/gift-cards", { cookie: staff.cookie })).json,
    );
    const fundedDetail = giftCardResponseSchema.parse(
      (
        await req(base, `/api/v1/gift-cards/${funded.card.id}`, {
          cookie: staff.cookie,
        })
      ).json,
    ).card;
    check(
      list.cards.length === 3 &&
        list.cards.every((card) => !JSON.stringify(card).includes("GC-")) &&
        fundedDetail.entries.length === 1 &&
        fundedDetail.entries[0]?.kind === "credit" &&
        fundedDetail.entries[0]?.delta === 5000 &&
        fundedDetail.entries[0]?.reference === `funding:${fundingMovementId}` &&
        fundedDetail.holds.length === 0 &&
        !JSON.stringify(fundedDetail).includes(fullCode),
      `staff views mismatch: ${JSON.stringify({ list, fundedDetail })}`,
    );
    expectError(
      await req(base, "/api/v1/public/gift-cards/lookup", {
        method: "POST",
        body: { proof: "GC-0000-0000-0000-0000-0000" },
      }),
      404,
      "CARD_NOT_FOUND",
    );
    const publicBefore = publicGiftCardLookupResponseSchema.parse(
      (
        await req(base, "/api/v1/public/gift-cards/lookup", {
          method: "POST",
          body: { proof: ` ${fullCode.toLowerCase()} ` },
        })
      ).json,
    ).card;
    check(
      publicBefore.currency === "USD" &&
        publicBefore.state === "active" &&
        publicBefore.balanceMinor === 5000 &&
        publicBefore.availableMinor === 5000 &&
        publicBefore.entries.length === 1 &&
        publicBefore.entries[0]?.kind === "credit" &&
        !JSON.stringify(publicBefore).includes(fullCode),
      `public preview mismatch: ${JSON.stringify(publicBefore)}`,
    );
    pass(
      `M33.A-1 ${dialect}: a settled 5000 movement funded one 5000 card, raw code returned once only and stored/audited/looked up without exposing it; source replay returned masked card with no duplicate credit or code`,
    );

    async function applyCard(body: { proof: string; orderKey: string; amountMinor: number }) {
      const response = await req(base, "/api/v1/gift-cards/applications", {
        method: "POST",
        cookie: staff.cookie,
        body,
      });
      return response;
    }
    async function captureReservation(reservationId: string) {
      const response = await req(base, `/api/v1/gift-cards/reservations/${reservationId}/capture`, {
        method: "POST",
        cookie: staff.cookie,
        body: {},
      });
      check(response.status === 200, `capture failed: ${response.text}`);
      return giftCardCaptureResponseSchema.parse(response.json);
    }
    const orderOneKey = `order-one-${dialect}`;
    const holdOneRes = await applyCard({
      proof: fullCode,
      orderKey: orderOneKey,
      amountMinor: 1200,
    });
    check(holdOneRes.status === 201, `hold one failed: ${holdOneRes.text}`);
    const holdOne = giftCardApplicationResponseSchema.parse(holdOneRes.json);
    check(
      holdOne.remaining === 3800 && holdOne.state === "active" && holdOne.replayed === false,
      `hold one mismatch: ${JSON.stringify(holdOne)}`,
    );
    const holdOneReplayRes = await applyCard({
      proof: fullCode,
      orderKey: orderOneKey,
      amountMinor: 1200,
    });
    check(holdOneReplayRes.status === 200, `hold replay status mismatch: ${holdOneReplayRes.text}`);
    const holdOneReplay = giftCardApplicationResponseSchema.parse(holdOneReplayRes.json);
    check(
      holdOneReplay.reservationId === holdOne.reservationId &&
        holdOneReplay.remaining === 3800 &&
        holdOneReplay.replayed === true,
      `hold replay mismatch: ${JSON.stringify(holdOneReplay)}`,
    );
    expectError(
      await applyCard({ proof: fullCode, orderKey: orderOneKey, amountMinor: 1300 }),
      409,
      "CARD_ORDER_CONFLICT",
    );
    const firstCapture = await captureReservation(holdOne.reservationId);
    check(
      firstCapture.card.balanceMinor === 3800 &&
        firstCapture.card.availableMinor === 3800 &&
        firstCapture.card.heldMinor === 0 &&
        firstCapture.remaining === 3800 &&
        firstCapture.replayed === false,
      `first capture mismatch: ${JSON.stringify(firstCapture)}`,
    );
    const firstCaptureReplay = await captureReservation(holdOne.reservationId);
    check(
      firstCaptureReplay.entryId === firstCapture.entryId &&
        firstCaptureReplay.replayed === true &&
        firstCaptureReplay.card.balanceMinor === 3800,
      `capture replay mismatch: ${JSON.stringify(firstCaptureReplay)}`,
    );
    const reloadAfterSpend = publicGiftCardLookupResponseSchema.parse(
      (
        await req(base, "/api/v1/public/gift-cards/lookup", {
          method: "POST",
          body: { proof: fullCode },
        })
      ).json,
    ).card;
    const fundedEntriesAfterOne = await db.inspector.query<{
      kind: string;
      delta: number | string;
    }>(
      "SELECT kind, delta FROM gift_card_entry WHERE card_id = ? ORDER BY created_at ASC, id ASC",
      [funded.card.id],
    );
    check(
      reloadAfterSpend.balanceMinor === 3800 &&
        reloadAfterSpend.availableMinor === 3800 &&
        reloadAfterSpend.entries.filter((entry) => entry.kind === "debit").length === 1 &&
        fundedEntriesAfterOne.length === 2,
      `reload after spend mismatch: ${JSON.stringify({ reloadAfterSpend, fundedEntriesAfterOne })}`,
    );
    pass(
      `M33.A-2 ${dialect}: reserved 1200 then captured once, reload showed 3800 with exactly one debit entry; reservation and capture replay reused the same rows`,
    );

    const [raceA, raceB] = await Promise.all([
      applyCard({ proof: fullCode, orderKey: `race-a-${dialect}`, amountMinor: 3000 }),
      applyCard({ proof: fullCode, orderKey: `race-b-${dialect}`, amountMinor: 3000 }),
    ]);
    const raceWinner = [raceA, raceB].find((response) => response.status === 201);
    const raceLoser = [raceA, raceB].find((response) => response.status === 409);
    check(
      raceWinner !== undefined && raceLoser !== undefined,
      "parallel card spends did not serialize",
    );
    expectError(raceLoser, 409, "CARD_INSUFFICIENT_BALANCE");
    const raceHold = giftCardApplicationResponseSchema.parse(raceWinner.json);
    check(raceHold.remaining === 800, `race hold remaining mismatch: ${JSON.stringify(raceHold)}`);
    const raceCapture = await captureReservation(raceHold.reservationId);
    check(
      raceCapture.card.balanceMinor === 800 &&
        raceCapture.card.availableMinor === 800 &&
        raceCapture.remaining === 800 &&
        raceCapture.replayed === false,
      `race capture mismatch: ${JSON.stringify(raceCapture)}`,
    );
    const fundedEntriesAfterRace = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM gift_card_entry WHERE card_id = ? AND kind = 'debit'",
      [funded.card.id],
    );
    const fundedHoldsAfterRace = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM gift_card_hold WHERE card_id = ? AND state = 'captured'",
      [funded.card.id],
    );
    check(
      Number(fundedEntriesAfterRace[0]?.count) === 2 &&
        Number(fundedHoldsAfterRace[0]?.count) === 2,
      `parallel spend produced wrong debit/hold counts: ${JSON.stringify({
        fundedEntriesAfterRace,
        fundedHoldsAfterRace,
      })}`,
    );
    pass(
      `M33.A-3 ${dialect}: two parallel 3000 spends against 3800 produced one 201 reservation, one 409 CARD_INSUFFICIENT_BALANCE and one debit after capture`,
    );

    const interruptedKey = `interrupted-${dialect}`;
    const interruptedRes = await applyCard({
      proof: adjustedCode,
      orderKey: interruptedKey,
      amountMinor: 2000,
    });
    check(interruptedRes.status === 201, `interrupted hold failed: ${interruptedRes.text}`);
    const interrupted = giftCardApplicationResponseSchema.parse(interruptedRes.json);
    check(
      interrupted.remaining === 500,
      `interrupted hold mismatch: ${JSON.stringify(interrupted)}`,
    );
    const [releaseA, releaseB] = await Promise.all([
      req(base, `/api/v1/gift-cards/reservations/${interrupted.reservationId}/release`, {
        method: "POST",
        cookie: staff.cookie,
        body: {},
      }),
      req(base, `/api/v1/gift-cards/reservations/${interrupted.reservationId}/release`, {
        method: "POST",
        cookie: staff.cookie,
        body: {},
      }),
    ]);
    check(releaseA.status === 200 && releaseB.status === 200, "parallel releases failed");
    const releases = [releaseA, releaseB].map((response) =>
      giftCardReleaseResponseSchema.parse(response.json),
    );
    check(
      releases.every((release) => release.state === "released" && release.remaining === 2500) &&
        releases.filter((release) => release.replayed === false).length === 1 &&
        releases.filter((release) => release.replayed === true).length === 1,
      `release results mismatch: ${JSON.stringify(releases)}`,
    );
    expectError(
      await req(base, `/api/v1/gift-cards/reservations/${interrupted.reservationId}/capture`, {
        method: "POST",
        cookie: staff.cookie,
        body: {},
      }),
      409,
      "CARD_HOLD_CLOSED",
    );
    expectError(
      await applyCard({ proof: adjustedCode, orderKey: interruptedKey, amountMinor: 2000 }),
      409,
      "CARD_HOLD_CLOSED",
    );
    const adjustedDetail = giftCardResponseSchema.parse(
      (
        await req(base, `/api/v1/gift-cards/${adjusted.card.id}`, {
          cookie: staff.cookie,
        })
      ).json,
    ).card;
    const releaseAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'card.hold_released' AND target_key = ?",
      [`card:${adjusted.card.id}`],
    );
    check(
      adjustedDetail.balanceMinor === 2500 &&
        adjustedDetail.availableMinor === 2500 &&
        adjustedDetail.entries.length === 1 &&
        adjustedDetail.entries[0]?.kind === "credit" &&
        adjustedDetail.holds.length === 1 &&
        adjustedDetail.holds[0]?.state === "released" &&
        Number(releaseAudit[0]?.count) === 1,
      `interrupted release mismatch: ${JSON.stringify({ adjustedDetail, releaseAudit })}`,
    );
    pass(
      `M33.A-4 ${dialect}: an interrupted 2000 reservation released once under parallel calls, restored available value to 2500 with no debit, and rejected later capture/application on the closed hold`,
    );

    const emptyHoldRes = await applyCard({
      proof: emptyCode,
      orderKey: `empty-order-${dialect}`,
      amountMinor: 500,
    });
    check(emptyHoldRes.status === 201, `empty card hold failed: ${emptyHoldRes.text}`);
    const emptyHold = giftCardApplicationResponseSchema.parse(emptyHoldRes.json);
    const emptyCapture = await captureReservation(emptyHold.reservationId);
    check(
      emptyCapture.card.state === "empty" &&
        emptyCapture.card.balanceMinor === 0 &&
        emptyCapture.card.availableMinor === 0 &&
        emptyHold.remaining === 0,
      `empty card capture mismatch: ${JSON.stringify(emptyCapture)}`,
    );
    expectError(
      await applyCard({
        proof: emptyCode,
        orderKey: `after-empty-${dialect}`,
        amountMinor: 100,
      }),
      409,
      "CARD_UNAVAILABLE",
    );
    pass(
      `M33.A-5 ${dialect}: spending the final 500 moved the card to empty and blocked further reservations`,
    );

    const auditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'card.%'",
    );
    const actionCounts = new Map<string, number>();
    for (const row of auditRows)
      actionCounts.set(row.action, (actionCounts.get(row.action) ?? 0) + 1);
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const cardRows = await db.inspector.query<Record<string, unknown>>("SELECT * FROM gift_card");
    const cardText = JSON.stringify(cardRows);
    const outboxRows = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'card.redeemed'",
    );
    const outboxText = outboxRows.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    const dbState = await db.inspector.query<{
      cards: number | string;
      entries: number | string;
      holds: number | string;
      redeemed_events: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM gift_card) AS cards, (SELECT COUNT(*) FROM gift_card_entry) AS entries, (SELECT COUNT(*) FROM gift_card_hold) AS holds, (SELECT COUNT(*) FROM outbox WHERE event_type = 'card.redeemed') AS redeemed_events, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    check(
      Number(dbState[0]?.cards) === 3 &&
        Number(dbState[0]?.entries) === 6 &&
        Number(dbState[0]?.holds) === 4 &&
        Number(dbState[0]?.redeemed_events) === 3 &&
        Number(dbState[0]?.schema_level) === 78 &&
        actionCounts.get("card.issued") === 1 &&
        actionCounts.get("card.adjusted_issue") === 2 &&
        actionCounts.get("card.hold_created") === 4 &&
        actionCounts.get("card.redeemed") === 3 &&
        actionCounts.get("card.hold_released") === 1 &&
        allCodes.every(
          (code) =>
            !auditText.includes(code) && !cardText.includes(code) && !outboxText.includes(code),
        ) &&
        !auditText.toLowerCase().includes("proof") &&
        cardRows.every(
          (row) =>
            typeof row.lookup_digest === "string" &&
            /^[0-9a-f]{64}$/.test(row.lookup_digest) &&
            typeof row.suffix === "string" &&
            row.suffix.length === 4,
        ),
      `gift card DB/audit invariants mismatch: ${JSON.stringify({
        dbState,
        actionCounts: Object.fromEntries(actionCounts),
      })}`,
    );
    pass(
      `M33.A-6 ${dialect}: 3 cards, 6 entries, 4 holds, 3 card.redeemed events persisted at schema 78 with hashed lookup digests, suffix-only masks and no raw code in cards, audit or outbox`,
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
  process.stdout.write("M33.A checks passed\n");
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
