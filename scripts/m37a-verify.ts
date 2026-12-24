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
  billingReceiptResponseSchema,
  claimOwnerResponseSchema,
  connectionSummarySchema,
  connectionTestResponseSchema,
  crmIntakeResponseSchema,
  inboundResponseSchema,
  invoiceApplicationResponseSchema,
  invoiceCreditResponseSchema,
  invoiceIssueResponseSchema,
  invoiceListResponseSchema,
  invoiceResponseSchema,
  locationResponseSchema,
  orderResponseSchema,
  paymentCreateResponseSchema,
  paymentResponseSchema,
  portalInviteCreateResponseSchema,
  portalInvoiceResponseSchema,
  portalInvoicesResponseSchema,
  portalLinkClaimResponseSchema,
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
  process.env.M37A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m37a-"));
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
    const path = join(workDir, `m37a-${databaseCounter}.sqlite`);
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
  const name = `svc_m37a_${process.pid}_${databaseCounter}`;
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
  const providerSecret = "whsec_m37a_provider_secret_0123456789";
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m37a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m37a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m37a-${dialect}@example.test`;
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
      const email = `${label}-m37a-${dialect}@example.test`;
      const response = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M37 ${label}` },
      });
      check(response.status === 200, `${label} signup failed: ${response.text}`);
      const user = (response.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} user id missing`);
      return { id: user.id, email, cookie: cookieHeader(response.response) };
    }
    const staff = await makeUser("staff");
    const customerA = await makeUser("customer-a");
    const customerB = await makeUser("customer-b");
    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "billing_ops",
        rules: [
          { ability: "billing.issue", scope: "installation" },
          { ability: "payments.collect", scope: "installation" },
        ],
      },
    });
    check(role.status === 200, `billing role failed: ${role.text}`);
    const grant = await req(base, "/api/v1/roles/billing_ops/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staff.id, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `billing grant failed: ${grant.text}`);
    for (const customer of [customerA, customerB]) {
      const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: customer.id, scopeKey: "self", enabled: true },
      });
      check(portalGrant.status === 200, `portal grant failed: ${portalGrant.text}`);
    }
    expectError(await req(base, "/api/v1/invoices"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/invoices", { cookie: customerB.cookie }),
      403,
      "FORBIDDEN",
    );

    const adminPage = await req(base, "/admin/invoices");
    const portalPage = await req(base, "/portal/invoices");
    check(
      adminPage.status === 200 &&
        adminPage.text.includes("Invoices and receipts") &&
        portalPage.status === 200 &&
        portalPage.text.includes("Invoices and receipts") &&
        (await req(base, "/")).text.includes("/admin/invoices") &&
        (await req(base, "/portal")).text.includes("/portal/invoices"),
      "billing pages or navigation missing",
    );

    const connectionRes = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "payments",
        provider: "test",
        label: "Billing local payments",
        config: { baseUrl: `http://127.0.0.1:${providerPort}`, paymentAccount: "acct_billing" },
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

    const businessName = `Billing Biz ${dialect}`;
    const businessEmail = `billing-${dialect}@example.test`;
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: businessName,
        locale: "en",
        currency: "USD",
        contact: { email: businessEmail },
      },
    });
    check(businessSave.status === 200, `business failed: ${businessSave.text}`);
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Billing Studio",
            zone: "UTC",
            address: { line1: "1 Main", city: "Metro" },
          },
        })
      ).json,
    ).location;

    async function intake(label: string, email: string) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Billing Client ${label}`,
          verifiedSubject: email,
          channels: [{ kind: "email", value: email }],
          source: "reception",
          activity: { sourceKey: `m37a-contact-${label}-${dialect}`, kind: "phone_enquiry" },
        },
      });
      check(response.status === 201, `contact ${label} failed: ${response.text}`);
      return crmIntakeResponseSchema.parse(response.json).contact;
    }
    const contactA = await intake("A", customerA.email);
    const contactB = await intake("B", customerB.email);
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
    await linkPortal(contactA.id, customerA);
    await linkPortal(contactB.id, customerB);

    async function createInvoice(
      input: {
        sourceKey: string;
        contactId: string;
        currency: string;
        dueDate: string;
        lines: Array<{ description: string; quantity: number; unitPriceMinor: number }>;
      },
      expectedStatus = 201,
    ) {
      const response = await req(base, "/api/v1/invoices", {
        method: "POST",
        cookie: staff.cookie,
        body: input,
      });
      check(
        response.status === expectedStatus,
        `invoice create ${input.sourceKey} failed: ${response.text}`,
      );
      return invoiceResponseSchema.parse(response.json).invoice;
    }
    async function issueInvoice(invoiceId: string, expectedTotal: number) {
      const response = await req(base, `/api/v1/invoices/${invoiceId}/issue`, {
        method: "POST",
        cookie: staff.cookie,
        body: { expectedTotal },
      });
      check(response.status === 200, `invoice issue failed: ${response.text}`);
      return invoiceIssueResponseSchema.parse(response.json);
    }

    const digest = (value: string) => createHash("sha256").update(value).digest("hex");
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
    async function createSettledMovement(key: string, amountMinor: number, currency = "USD") {
      const sourceKey = `order-${key}-${dialect}`;
      const revisionDigest = digest(`${sourceKey}:${amountMinor}:${currency}`);
      const orderRes = await req(base, "/api/v1/orders", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey,
          contactId: contactA.id,
          assignedUserId: ownerId,
          agreement: {
            type: "direct",
            description: `Invoice settlement ${key}`,
            currency,
            totalMinor: amountMinor,
            revisionDigest,
          },
          milestones: [{ title: "Delivery", required: true, customerVisible: true }],
        },
      });
      check(orderRes.status === 201, `order ${key} failed: ${orderRes.text}`);
      const order = orderResponseSchema.parse(orderRes.json).order;
      const paymentRes = await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: staff.cookie,
        body: {
          sourceKey: `pmt-${key}-${dialect}`,
          purpose: `order_payment:${order.id}`,
          pricingVersion: `order:${revisionDigest}`,
        },
      });
      check(paymentRes.status === 201, `payment ${key} failed: ${paymentRes.text}`);
      const created = paymentCreateResponseSchema.parse(paymentRes.json);
      const attempts = await db.inspector.query<{ provider_ref: string }>(
        "SELECT provider_ref FROM payment_attempt_ref WHERE payment_id = ?",
        [created.paymentId],
      );
      const providerRef = attempts[0]?.provider_ref ?? "";
      check(providerRef.length > 0, `payment ${key} provider ref missing`);
      const inbound = await signedInbound({
        providerId: `paid-${key}-${dialect}`,
        type: "payment.settled",
        paymentId: created.paymentId,
        providerRef,
        amountMinor,
        currency,
        accountRef: "acct_billing",
      });
      check(
        inbound.status === 200 && inboundResponseSchema.parse(inbound.json).status === "accepted",
        `settlement ${key} failed: ${inbound.text}`,
      );
      const detail = paymentResponseSchema.parse(
        (await req(base, `/api/v1/payments/${created.paymentId}`, { cookie: staff.cookie })).json,
      ).payment;
      check(
        detail.state === "settled" &&
          detail.movements.length === 1 &&
          detail.movements[0]?.kind === "charge",
        `settled payment ${key} mismatch: ${JSON.stringify(detail)}`,
      );
      return detail.movements[0].id;
    }
    async function applyMovement(invoiceId: string, movementId: string, expectedStatus = 201) {
      const response = await req(base, `/api/v1/invoices/${invoiceId}/applications`, {
        method: "POST",
        cookie: staff.cookie,
        body: { movementId },
      });
      check(
        response.status === expectedStatus,
        `apply movement failed (${expectedStatus}): ${response.text}`,
      );
      return invoiceApplicationResponseSchema.parse(response.json);
    }

    // Main invoice: draft -> issue -> partial 3000 -> paid 7000.
    const mainDraft = await createInvoice({
      sourceKey: `main-${dialect}`,
      contactId: contactA.id,
      currency: "USD",
      dueDate: "2099-12-31",
      lines: [
        { description: "Consulting", quantity: 2, unitPriceMinor: 3000 },
        { description: "Materials", quantity: 1, unitPriceMinor: 4000 },
      ],
    });
    check(
      mainDraft.state === "draft" &&
        mainDraft.number === null &&
        mainDraft.totalMinor === 10000 &&
        mainDraft.lines.length === 2 &&
        mainDraft.lines[0]?.amountMinor === 6000 &&
        mainDraft.balanceMinor === 10000,
      `main draft mismatch: ${JSON.stringify(mainDraft)}`,
    );
    const mainReplayDraft = await createInvoice(
      {
        sourceKey: `main-${dialect}`,
        contactId: contactA.id,
        currency: "USD",
        dueDate: "2099-12-31",
        lines: [{ description: "Consulting", quantity: 2, unitPriceMinor: 3000 }],
      },
      200,
    );
    check(
      mainReplayDraft.id === mainDraft.id && mainReplayDraft.totalMinor === 10000,
      "invoice sourceKey replay created or changed draft",
    );

    const movement3000 = await createSettledMovement("3000", 3000);
    expectError(
      await req(base, `/api/v1/invoices/${mainDraft.id}/applications`, {
        method: "POST",
        cookie: staff.cookie,
        body: { movementId: movement3000 },
      }),
      409,
      "INVOICE_NOT_ISSUED",
    );
    expectError(
      await req(base, `/api/v1/invoices/${mainDraft.id}/void`, {
        method: "POST",
        cookie: staff.cookie,
        body: { reason: "Draft cannot be voided" },
      }),
      409,
      "INVOICE_NOT_ISSUED",
    );
    expectError(
      await req(base, `/api/v1/invoices/${mainDraft.id}/issue`, {
        method: "POST",
        cookie: staff.cookie,
        body: { expectedTotal: 9999 },
      }),
      409,
      "INVOICE_TOTAL_MISMATCH",
    );
    const issuedMain = await issueInvoice(mainDraft.id, 10000);
    check(
      issuedMain.number === "INV-000001" && issuedMain.balance === 10000,
      `main issuance mismatch: ${JSON.stringify(issuedMain)}`,
    );
    const issuedMainReplay = await issueInvoice(mainDraft.id, 10000);
    check(
      issuedMainReplay.number === "INV-000001" && issuedMainReplay.balance === 10000,
      `main issue replay mismatch: ${JSON.stringify(issuedMainReplay)}`,
    );
    const businessRename = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: `Renamed Biz ${dialect}`,
        locale: "en",
        currency: "USD",
        contact: { email: `renamed-${dialect}@example.test` },
      },
    });
    check(businessRename.status === 200, `business rename failed: ${businessRename.text}`);

    const mainBeforeApply = invoiceResponseSchema.parse(
      (await req(base, `/api/v1/invoices/${mainDraft.id}`, { cookie: staff.cookie })).json,
    ).invoice;
    check(
      mainBeforeApply.number === "INV-000001" &&
        mainBeforeApply.state === "issued" &&
        mainBeforeApply.sellerSnapshot?.name === businessName &&
        Array.isArray(mainBeforeApply.sellerSnapshot?.locations) &&
        JSON.stringify(mainBeforeApply.sellerSnapshot?.locations).includes("Billing Studio") &&
        location.name === "Billing Studio" &&
        mainBeforeApply.recipientSnapshot?.display === contactA.display &&
        JSON.stringify(mainBeforeApply.recipientSnapshot).includes(customerA.email) &&
        mainBeforeApply.issuedAt !== null,
      `issued snapshots mismatch: ${JSON.stringify(mainBeforeApply)}`,
    );

    const firstApply = await applyMovement(mainDraft.id, movement3000);
    check(
      firstApply.invoice.state === "partial" &&
        firstApply.invoice.balanceMinor === 7000 &&
        firstApply.invoice.paymentsMinor === 3000 &&
        firstApply.invoice.applications.length === 1 &&
        firstApply.invoice.receipts.length === 1 &&
        firstApply.application.amountMinor === 3000 &&
        firstApply.receipt.number === "RCT-000001" &&
        firstApply.receipt.snapshot.amountAppliedMinor === 3000 &&
        firstApply.receipt.snapshot.balanceAfterMinor === 7000 &&
        firstApply.receipt.snapshot.seller !== null,
      `first application mismatch: ${JSON.stringify(firstApply)}`,
    );
    const firstReplay = await applyMovement(mainDraft.id, movement3000, 200);
    check(
      firstReplay.application.id === firstApply.application.id &&
        firstReplay.receipt.id === firstApply.receipt.id &&
        firstReplay.receipt.number === "RCT-000001" &&
        firstReplay.invoice.receipts.length === 1 &&
        firstReplay.invoice.balanceMinor === 7000,
      `first movement replay changed invoice/receipts: ${JSON.stringify(firstReplay)}`,
    );

    const movement7000 = await createSettledMovement("7000", 7000);
    const secondApply = await applyMovement(mainDraft.id, movement7000);
    check(
      secondApply.invoice.state === "paid" &&
        secondApply.invoice.balanceMinor === 0 &&
        secondApply.invoice.paymentsMinor === 10000 &&
        secondApply.invoice.applications.length === 2 &&
        secondApply.invoice.receipts.length === 2 &&
        secondApply.receipt.number === "RCT-000002" &&
        secondApply.receipt.snapshot.balanceAfterMinor === 0,
      `second application mismatch: ${JSON.stringify(secondApply)}`,
    );
    const secondReplay = await applyMovement(mainDraft.id, movement7000, 200);
    check(
      secondReplay.receipt.id === secondApply.receipt.id &&
        secondReplay.invoice.receipts.length === 2 &&
        secondReplay.invoice.balanceMinor === 0,
      "second movement replay changed receipt count or balance",
    );
    const mainAfter = invoiceResponseSchema.parse(
      (await req(base, `/api/v1/invoices/${mainDraft.id}`, { cookie: staff.cookie })).json,
    ).invoice;
    check(
      mainAfter.sellerSnapshot?.name === businessName &&
        mainAfter.receipts[0]?.snapshot.seller !== null &&
        (mainAfter.receipts[0]?.snapshot.seller as { name?: string } | undefined)?.name ===
          businessName,
      "issued snapshots changed after business rename",
    );
    pass(
      `M37.A-1 ${dialect}: issued 10000, applied 3000 then 7000; balance moved 10000 -> 7000 -> 0 with two immutable receipts; issue and partial replay changed no numbers, receipt counts or balances`,
    );

    // Cross-currency rejection and explicit void of an unpaid issued invoice.
    const eurInvoice = await createInvoice({
      sourceKey: `eur-${dialect}`,
      contactId: contactA.id,
      currency: "EUR",
      dueDate: "2099-12-31",
      lines: [{ description: "Euro service", quantity: 1, unitPriceMinor: 5000 }],
    });
    const issuedEur = await issueInvoice(eurInvoice.id, 5000);
    check(issuedEur.number === "INV-000002", `EUR invoice number mismatch: ${issuedEur.number}`);
    expectError(
      await req(base, `/api/v1/invoices/${eurInvoice.id}/applications`, {
        method: "POST",
        cookie: staff.cookie,
        body: { movementId: movement3000 },
      }),
      409,
      "INVOICE_CURRENCY_MISMATCH",
    );
    const voidRes = await req(base, `/api/v1/invoices/${eurInvoice.id}/void`, {
      method: "POST",
      cookie: staff.cookie,
      body: { reason: "Opened in error" },
    });
    check(voidRes.status === 200, `void failed: ${voidRes.text}`);
    const voided = invoiceResponseSchema.parse(voidRes.json).invoice;
    const voidReplay = await req(base, `/api/v1/invoices/${eurInvoice.id}/void`, {
      method: "POST",
      cookie: staff.cookie,
      body: { reason: "Opened in error" },
    });
    check(
      voided.state === "void" &&
        voided.applications.length === 0 &&
        voidReplay.status === 200 &&
        invoiceResponseSchema.parse(voidReplay.json).invoice.revision === voided.revision,
      `void disposition mismatch: ${voided.state}`,
    );
    pass(
      `M37.A-2 ${dialect}: cross-currency movement application was rejected with INVOICE_CURRENCY_MISMATCH and an unpaid issued invoice voided explicitly and idempotently`,
    );

    // Overpayment records explicit disposal; credits reduce balance with numbered documents.
    const overInvoice = await createInvoice({
      sourceKey: `over-${dialect}`,
      contactId: contactA.id,
      currency: "USD",
      dueDate: "2099-12-31",
      lines: [{ description: "Fixed fee", quantity: 1, unitPriceMinor: 4000 }],
    });
    const issuedOver = await issueInvoice(overInvoice.id, 4000);
    check(issuedOver.number === "INV-000003", `over invoice number mismatch: ${issuedOver.number}`);
    const movement5000 = await createSettledMovement("5000", 5000);
    const overApply = await applyMovement(overInvoice.id, movement5000);
    check(
      overApply.invoice.state === "paid" &&
        overApply.invoice.balanceMinor === 0 &&
        overApply.application.amountMinor === 4000 &&
        overApply.receipt.snapshot.amountAppliedMinor === 4000 &&
        overApply.receipt.snapshot.overpaymentMinor === 1000 &&
        overApply.receipt.number === "RCT-000003",
      `overpayment disposition mismatch: ${JSON.stringify(overApply)}`,
    );
    const overReplay = await applyMovement(overInvoice.id, movement5000, 200);
    check(
      overReplay.receipt.id === overApply.receipt.id && overReplay.invoice.receipts.length === 1,
      "overpayment movement replay changed receipt",
    );

    const creditInvoice = await createInvoice({
      sourceKey: `credit-${dialect}`,
      contactId: contactA.id,
      currency: "USD",
      dueDate: "2099-12-31",
      lines: [{ description: "Package", quantity: 1, unitPriceMinor: 6000 }],
    });
    const issuedCredit = await issueInvoice(creditInvoice.id, 6000);
    check(
      issuedCredit.number === "INV-000004",
      `credit invoice number mismatch: ${issuedCredit.number}`,
    );
    const movement2000 = await createSettledMovement("2000", 2000);
    const partialCredit = await applyMovement(creditInvoice.id, movement2000);
    check(
      partialCredit.invoice.state === "partial" &&
        partialCredit.invoice.balanceMinor === 4000 &&
        partialCredit.receipt.number === "RCT-000004",
      `credit invoice partial mismatch: ${JSON.stringify(partialCredit.invoice)}`,
    );
    const credit1Res = await req(base, `/api/v1/invoices/${creditInvoice.id}/credits`, {
      method: "POST",
      cookie: staff.cookie,
      body: { amountMinor: 2500, reason: "Service adjustment" },
    });
    check(credit1Res.status === 201, `credit 1 failed: ${credit1Res.text}`);
    const credit1 = invoiceCreditResponseSchema.parse(credit1Res.json);
    check(
      credit1.credit.number === "CRD-000001" &&
        credit1.invoice.state === "partial" &&
        credit1.invoice.balanceMinor === 1500 &&
        credit1.invoice.creditsMinor === 2500,
      `credit 1 mismatch: ${JSON.stringify(credit1)}`,
    );
    expectError(
      await req(base, `/api/v1/invoices/${creditInvoice.id}/credits`, {
        method: "POST",
        cookie: staff.cookie,
        body: { amountMinor: 2000, reason: "Too much" },
      }),
      409,
      "INVOICE_CREDIT_EXCEEDS_BALANCE",
    );
    const credit2Res = await req(base, `/api/v1/invoices/${creditInvoice.id}/credits`, {
      method: "POST",
      cookie: staff.cookie,
      body: { amountMinor: 1500, reason: "Final adjustment" },
    });
    check(credit2Res.status === 201, `credit 2 failed: ${credit2Res.text}`);
    const credit2 = invoiceCreditResponseSchema.parse(credit2Res.json);
    check(
      credit2.credit.number === "CRD-000002" &&
        credit2.invoice.state === "credited" &&
        credit2.invoice.balanceMinor === 0 &&
        credit2.invoice.creditsMinor === 4000 &&
        credit2.invoice.receipts.length === 1,
      `credit 2 mismatch: ${JSON.stringify(credit2)}`,
    );
    pass(
      `M37.A-3 ${dialect}: a 5000 movement against a 4000 invoice recorded a 1000 overpayment and one receipt; numbered credits reduced the balance explicitly to 0 in credited state`,
    );

    // Overdue derivation/filter, draft invoice, portal privacy and UI filters.
    const overdueInvoice = await createInvoice({
      sourceKey: `overdue-${dialect}`,
      contactId: contactA.id,
      currency: "USD",
      dueDate: "2020-01-01",
      lines: [{ description: "Late invoice", quantity: 1, unitPriceMinor: 1000 }],
    });
    const issuedOverdue = await issueInvoice(overdueInvoice.id, 1000);
    check(
      issuedOverdue.number === "INV-000005",
      `overdue invoice number mismatch: ${issuedOverdue.number}`,
    );
    const draftInvoice = await createInvoice({
      sourceKey: `draft-${dialect}`,
      contactId: contactA.id,
      currency: "USD",
      dueDate: "2099-12-31",
      lines: [{ description: "Unsent draft", quantity: 1, unitPriceMinor: 2000 }],
    });

    const overdueView = invoiceResponseSchema.parse(
      (await req(base, `/api/v1/invoices/${overdueInvoice.id}`, { cookie: staff.cookie })).json,
    ).invoice;
    const overdueList = invoiceListResponseSchema.parse(
      (await req(base, "/api/v1/invoices?state=overdue", { cookie: staff.cookie })).json,
    ).invoices;
    const paidList = invoiceListResponseSchema.parse(
      (await req(base, "/api/v1/invoices?state=paid", { cookie: staff.cookie })).json,
    ).invoices;
    const draftList = invoiceListResponseSchema.parse(
      (await req(base, "/api/v1/invoices?state=draft", { cookie: staff.cookie })).json,
    ).invoices;
    check(
      overdueView.state === "overdue" &&
        overdueView.number === "INV-000005" &&
        overdueList.length === 1 &&
        overdueList[0]?.id === overdueInvoice.id &&
        paidList.length === 2 &&
        paidList.every((invoice) => invoice.state === "paid") &&
        draftList.length === 1 &&
        draftList[0]?.id === draftInvoice.id,
      `state filtering mismatch: ${JSON.stringify({
        overdueView: overdueView.state,
        overdueIds: overdueList.map((invoice) => invoice.id),
        paidStates: paidList.map((invoice) => invoice.state),
        draftStates: draftList.map((invoice) => invoice.state),
      })}`,
    );

    const portalListA = portalInvoicesResponseSchema.parse(
      (await req(base, "/api/v1/portal/invoices", { cookie: customerA.cookie })).json,
    ).invoices;
    const portalListB = portalInvoicesResponseSchema.parse(
      (await req(base, "/api/v1/portal/invoices", { cookie: customerB.cookie })).json,
    ).invoices;
    check(
      portalListA.length === 4 &&
        portalListA.every((invoice) => invoice.id !== eurInvoice.id) &&
        portalListA.every((invoice) => invoice.id !== draftInvoice.id) &&
        portalListA.some(
          (invoice) => invoice.id === overdueInvoice.id && invoice.state === "overdue",
        ) &&
        portalListA.some(
          (invoice) => invoice.id === creditInvoice.id && invoice.state === "credited",
        ) &&
        portalListA.find((invoice) => invoice.id === mainDraft.id)?.sellerSnapshot?.name ===
          businessName &&
        portalListB.length === 0,
      `portal isolation/state mismatch: ${JSON.stringify({
        a: portalListA.map((invoice) => [invoice.id, invoice.state]),
        b: portalListB,
      })}`,
    );
    const portalMain = portalInvoiceResponseSchema.parse(
      (
        await req(base, `/api/v1/portal/invoices/${mainDraft.id}`, {
          cookie: customerA.cookie,
        })
      ).json,
    ).invoice;
    const portalReceipt = billingReceiptResponseSchema.parse(
      (
        await req(base, `/api/v1/portal/receipts/${firstApply.receipt.id}`, {
          cookie: customerA.cookie,
        })
      ).json,
    ).receipt;
    expectError(
      await req(base, `/api/v1/portal/invoices/${mainDraft.id}`, {
        cookie: customerB.cookie,
      }),
      404,
      "INVOICE_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/portal/receipts/${firstApply.receipt.id}`, {
        cookie: customerB.cookie,
      }),
      404,
      "RECEIPT_NOT_FOUND",
    );
    expectError(await req(base, "/api/v1/portal/invoices"), 401, "UNAUTHENTICATED");
    check(
      portalMain.receipts.length === 2 &&
        portalMain.balanceMinor === 0 &&
        portalReceipt.number === "RCT-000001" &&
        portalReceipt.snapshot.amountAppliedMinor === 3000,
      `portal invoice/receipt mismatch: ${JSON.stringify(portalMain)}`,
    );
    pass(
      `M37.A-4 ${dialect}: paid/overdue/credited/draft states and filters resolved correctly; linked portal customers saw only their four non-draft/non-void invoices and private receipts while another linked customer saw none and got 404 on direct access`,
    );

    // DB invariants, audit actions and redaction.
    const auditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'invoice.%'",
    );
    const actionCounts = new Map<string, number>();
    for (const row of auditRows)
      actionCounts.set(row.action, (actionCounts.get(row.action) ?? 0) + 1);
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const dbState = await db.inspector.query<{
      invoices: number | string;
      applications: number | string;
      receipts: number | string;
      credits: number | string;
      issued_events: number | string;
      schema_level: number | string;
      stored_overdue: number | string;
      main_seller: unknown;
    }>(
      "SELECT (SELECT COUNT(*) FROM invoice) AS invoices, (SELECT COUNT(*) FROM invoice_application) AS applications, (SELECT COUNT(*) FROM billing_receipt) AS receipts, (SELECT COUNT(*) FROM invoice_credit) AS credits, (SELECT COUNT(*) FROM outbox WHERE event_type = 'invoice.issued') AS issued_events, (SELECT schema_level FROM installation LIMIT 1) AS schema_level, (SELECT COUNT(*) FROM invoice WHERE state = 'overdue') AS stored_overdue, (SELECT seller_snapshot FROM invoice WHERE id = ?) AS main_seller",
      [mainDraft.id],
    );
    const storedSeller =
      typeof dbState[0]?.main_seller === "string"
        ? parseJson<Record<string, unknown>>(dbState[0].main_seller)
        : (dbState[0]?.main_seller as Record<string, unknown> | undefined);
    const invoiceNumbers = await db.inspector.query<{ number: string }>(
      "SELECT number FROM invoice WHERE number IS NOT NULL ORDER BY number ASC",
    );
    check(
      Number(dbState[0]?.invoices) === 6 &&
        Number(dbState[0]?.applications) === 4 &&
        Number(dbState[0]?.receipts) === 4 &&
        Number(dbState[0]?.credits) === 2 &&
        Number(dbState[0]?.issued_events) === 5 &&
        Number(dbState[0]?.schema_level) === 86 &&
        Number(dbState[0]?.stored_overdue) === 0 &&
        storedSeller?.name === businessName &&
        actionCounts.get("invoice.created") === 6 &&
        actionCounts.get("invoice.issued") === 5 &&
        actionCounts.get("invoice.movement_applied") === 4 &&
        actionCounts.get("invoice.overpayment_recorded") === 1 &&
        actionCounts.get("invoice.credit_issued") === 2 &&
        actionCounts.get("invoice.voided") === 1 &&
        invoiceNumbers.map((row) => row.number).join(",") ===
          "INV-000001,INV-000002,INV-000003,INV-000004,INV-000005" &&
        !auditText.includes(providerSecret) &&
        !auditText.includes(businessEmail) &&
        !auditText.includes(`renamed-${dialect}@example.test`) &&
        !auditText.includes("checkoutToken"),
      `billing DB/audit invariants mismatch: ${JSON.stringify({
        dbState,
        actionCounts: Object.fromEntries(actionCounts),
        invoiceNumbers,
      })}`,
    );
    pass(
      `M37.A-5 ${dialect}: 6 invoices, 4 applications/receipts, 2 credits, 5 issued events and sequential INV/RCT/CRD numbers persisted at schema level 86; overdue stayed derived, seller snapshots stayed frozen and audit actions had no provider secret or email`,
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
  process.stdout.write("M37.A checks passed\n");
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
