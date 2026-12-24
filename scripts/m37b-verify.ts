#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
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
  invoiceAdjustmentResponseSchema,
  invoiceApplicationResponseSchema,
  invoiceCreditResponseSchema,
  invoiceIssueResponseSchema,
  invoiceReminderMutationResponseSchema,
  invoiceReminderResponseSchema,
  invoiceResponseSchema,
  orderResponseSchema,
  paymentCreateResponseSchema,
  paymentRefundResponseSchema,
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
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};
const PG_ADMIN_URL =
  process.env.M37B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m37b-"));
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
    const path = join(workDir, `m37b-${databaseCounter}.sqlite`);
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
  const name = `svc_m37b_${process.pid}_${databaseCounter}`;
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
  const runWorker = () => {
    const args =
      dialect === "sqlite"
        ? ["--dialect=sqlite", `--path=${db.env.SQLITE_PATH ?? ""}`, "--worker-id=w-m37b", "--once"]
        : ["--dialect=postgres", "--worker-id=w-m37b", "--once"];
    const result = spawnSync(process.execPath, [WORKER_CLI, ...args], {
      env: { ...process.env, ...db.env, ...STORAGE_ENV },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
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
  const providerSecret = "whsec_m37b_provider_secret_0123456789";
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m37b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m37b-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m37b-${dialect}@example.test`;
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
    const customerEmail = `billing-client-m37b-${dialect}@example.test`;
    const customerSignup = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: customerEmail, password: PASSWORD, name: "Billing Client" },
    });
    check(customerSignup.status === 200, `customer signup failed: ${customerSignup.text}`);
    const customerId = (customerSignup.json as { user?: { id?: string } }).user?.id ?? "";
    const customerCookie = cookieHeader(customerSignup.response);
    const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: customerId, scopeKey: "self", enabled: true },
    });
    check(portalGrant.status === 200, `portal grant failed: ${portalGrant.text}`);
    const contactRes = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: `Billing Client ${dialect}`,
        verifiedSubject: customerEmail,
        channels: [{ kind: "email", value: customerEmail }],
        source: "reception",
        activity: { sourceKey: `m37b-contact-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(contactRes.status === 201, `contact failed: ${contactRes.text}`);
    const contact = crmIntakeResponseSchema.parse(contactRes.json).contact;
    const inviteRes = await req(base, "/api/v1/portal/links/invites", {
      method: "POST",
      cookie: ownerCookie,
      body: { contactId: contact.id, expiresInMinutes: 60 },
    });
    check(inviteRes.status === 201, `portal invite failed: ${inviteRes.text}`);
    const invite = portalInviteCreateResponseSchema.parse(inviteRes.json);
    const claimRes = await req(base, "/api/v1/portal/links/claim", {
      method: "POST",
      cookie: customerCookie,
      body: { actionToken: invite.actionToken },
    });
    check(claimRes.status === 201, `portal claim failed: ${claimRes.text}`);
    portalLinkClaimResponseSchema.parse(claimRes.json);
    expectError(await req(base, "/api/v1/invoices"), 401, "UNAUTHENTICATED");

    const connectionRes = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "payments",
        provider: "test",
        label: "M37B local payments",
        config: { baseUrl: `http://127.0.0.1:${providerPort}`, paymentAccount: "acct_m37b" },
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
    async function createInvoice(sourceKey: string, totalMinor: number, dueDate = "2099-12-31") {
      const draftRes = await req(base, "/api/v1/invoices", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey,
          contactId: contact.id,
          currency: "USD",
          dueDate,
          lines: [{ description: `${sourceKey} line`, quantity: 1, unitPriceMinor: totalMinor }],
        },
      });
      check(draftRes.status === 201, `invoice draft ${sourceKey} failed: ${draftRes.text}`);
      const draft = invoiceResponseSchema.parse(draftRes.json).invoice;
      const issueRes = await req(base, `/api/v1/invoices/${draft.id}/issue`, {
        method: "POST",
        cookie: ownerCookie,
        body: { expectedTotal: totalMinor },
      });
      check(issueRes.status === 200, `invoice issue ${sourceKey} failed: ${issueRes.text}`);
      const issued = invoiceIssueResponseSchema.parse(issueRes.json);
      return { id: draft.id, number: issued.number };
    }
    async function invoiceView(invoiceId: string) {
      const response = await req(base, `/api/v1/invoices/${invoiceId}`, {
        cookie: ownerCookie,
      });
      check(response.status === 200, `invoice view failed: ${response.text}`);
      return invoiceResponseSchema.parse(response.json).invoice;
    }
    async function createSettledOrderPayment(key: string, totalMinor: number) {
      const digest = createHash("sha256").update(`m37b-${key}-${dialect}`).digest("hex");
      const orderRes = await req(base, "/api/v1/orders", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey: `m37b-${key}-${dialect}`,
          contactId: contact.id,
          assignedUserId: ownerId,
          agreement: {
            type: "direct",
            description: `M37B order ${key}`,
            currency: "USD",
            totalMinor,
            revisionDigest: digest,
          },
          milestones: [{ title: "Delivery", required: false, customerVisible: true }],
        },
      });
      check(orderRes.status === 201, `order ${key} failed: ${orderRes.text}`);
      const order = orderResponseSchema.parse(orderRes.json).order;
      const paymentRes = await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey: `m37b-payment-${key}-${dialect}`,
          purpose: `order_payment:${order.id}`,
          pricingVersion: `order:${digest}`,
        },
      });
      check(paymentRes.status === 201, `payment ${key} failed: ${paymentRes.text}`);
      const payment = paymentCreateResponseSchema.parse(paymentRes.json);
      const attempts = await db.inspector.query<{ provider_ref: string }>(
        "SELECT provider_ref FROM payment_attempt_ref WHERE payment_id = ?",
        [payment.paymentId],
      );
      const providerRef = attempts[0]?.provider_ref ?? "";
      const settlement = await signedInbound({
        providerId: `m37b-settle-${key}-${dialect}`,
        type: "payment.settled",
        paymentId: payment.paymentId,
        providerRef,
        amountMinor: totalMinor,
        currency: "USD",
        accountRef: "acct_m37b",
      });
      check(settlement.status === 200, `settlement ${key} failed: ${settlement.text}`);
      const detail = paymentResponseSchema.parse(
        (
          await req(base, `/api/v1/payments/${payment.paymentId}`, {
            cookie: ownerCookie,
          })
        ).json,
      ).payment;
      return {
        paymentId: payment.paymentId,
        providerRef,
        movementId: detail.movements[0]?.id ?? "",
      };
    }

    const invoice1 = await createInvoice(`m37b-main-${dialect}`, 10000);
    const paidPayment = await createSettledOrderPayment("main", 10000);
    const applyRes = await req(base, `/api/v1/invoices/${invoice1.id}/applications`, {
      method: "POST",
      cookie: ownerCookie,
      body: { movementId: paidPayment.movementId },
    });
    check(applyRes.status === 201, `apply movement failed: ${applyRes.text}`);
    const applied = invoiceApplicationResponseSchema.parse(applyRes.json);
    check(
      applied.invoice.state === "paid" && applied.invoice.balanceMinor === 0,
      "invoice not paid",
    );
    const refundKey = `m37b-refund-${dialect}`;
    const refundReqRes = await req(base, `/api/v1/payments/${paidPayment.paymentId}/refunds`, {
      method: "POST",
      cookie: ownerCookie,
      body: { requestKey: refundKey, amountMinor: 3000 },
    });
    check(refundReqRes.status === 201, `refund request failed: ${refundReqRes.text}`);
    const refundRecord = paymentRefundResponseSchema.parse(refundReqRes.json).refund;
    const refundSettle = await signedInbound({
      providerId: `m37b-refund-${dialect}`,
      type: "refund.succeeded",
      paymentId: paidPayment.paymentId,
      providerRef: paidPayment.providerRef,
      amountMinor: 3000,
      currency: "USD",
      accountRef: "acct_m37b",
      refundRequestKey: refundKey,
    });
    check(refundSettle.status === 200, `refund settlement failed: ${refundSettle.text}`);
    const afterRefund = await invoiceView(invoice1.id);
    const refundAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'invoice.refund_recorded' AND target_key = ?",
      [`invoice:${invoice1.id}`],
    );
    check(
      afterRefund.state === "partial" &&
        afterRefund.balanceMinor === 3000 &&
        afterRefund.paymentsMinor === 10000 &&
        afterRefund.refundsMinor === 3000 &&
        afterRefund.netPaymentsMinor === 7000 &&
        afterRefund.refunds.length === 1 &&
        afterRefund.refunds[0]?.refundId === refundRecord.id &&
        afterRefund.refunds[0]?.amountMinor === 3000 &&
        Number(refundAudit[0]?.count) === 1,
      `invoice refund accounting mismatch: ${JSON.stringify({ afterRefund, refundAudit })}`,
    );
    expectError(
      await req(base, `/api/v1/invoices/${invoice1.id}/credit-notes`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          amountMinor: 2000,
          reason: "Wrong amount",
          paymentId: paidPayment.paymentId,
          refundRequestKey: refundKey,
        },
      }),
      409,
      "INVOICE_REFUND_CREDIT_MISMATCH",
    );
    const creditNoteRes = await req(base, `/api/v1/invoices/${invoice1.id}/credit-notes`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        amountMinor: 3000,
        reason: "Refund matched by credit note",
        paymentId: paidPayment.paymentId,
        refundRequestKey: refundKey,
      },
    });
    check(creditNoteRes.status === 201, `credit note failed: ${creditNoteRes.text}`);
    const creditNote = invoiceCreditResponseSchema.parse(creditNoteRes.json);
    check(
      creditNote.credit.kind === "credit_note" &&
        creditNote.credit.number === "CN-000001" &&
        creditNote.credit.amountMinor === 3000 &&
        creditNote.credit.paymentRefundId === refundRecord.id &&
        creditNote.invoice.state === "credited" &&
        creditNote.invoice.balanceMinor === 0 &&
        creditNote.invoice.creditsMinor === 3000 &&
        creditNote.invoice.refundsMinor === 3000 &&
        creditNote.invoice.netPaymentsMinor === 7000 &&
        creditNote.invoice.credits.length === 1,
      `credit note match mismatch: ${JSON.stringify(creditNote)}`,
    );
    expectError(
      await req(base, `/api/v1/invoices/${invoice1.id}/credit-notes`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          amountMinor: 3000,
          reason: "Duplicate",
          paymentId: paidPayment.paymentId,
          refundRequestKey: refundKey,
        },
      }),
      409,
      "INVOICE_REFUND_ALREADY_CREDITED",
    );
    const portalInvoices = portalInvoicesResponseSchema.parse(
      (await req(base, "/api/v1/portal/invoices", { cookie: customerCookie })).json,
    ).invoices;
    const portalMain = portalInvoiceResponseSchema.parse(
      (
        await req(base, `/api/v1/portal/invoices/${invoice1.id}`, {
          cookie: customerCookie,
        })
      ).json,
    ).invoice;
    check(
      portalInvoices.length === 1 &&
        portalMain.state === "credited" &&
        portalMain.balanceMinor === 0 &&
        portalMain.netPaymentsMinor === 7000 &&
        portalMain.refundsMinor === 3000 &&
        portalMain.credits.length === 1 &&
        portalMain.credits[0]?.kind === "credit_note" &&
        portalMain.refunds.length === 1 &&
        !JSON.stringify(portalMain).includes("acct_m37b"),
      `portal correction history mismatch: ${JSON.stringify(portalMain)}`,
    );
    pass(
      `M37.B-1 ${dialect}: a 10000 paid invoice refunded 3000 returned to balance 3000/net 7000; a matching linked 3000 credit note CN-000001 cleared the balance to 0/credited, duplicate crediting was rejected and portal showed the correction history with no phantom debt`,
    );

    const invoice2 = await createInvoice(`m37b-adjust-${dialect}`, 5000);
    const adj1Res = await req(base, `/api/v1/invoices/${invoice2.id}/adjustments`, {
      method: "POST",
      cookie: ownerCookie,
      body: { sourceKey: `m37b-adj1-${dialect}`, amountMinor: 1000, reason: "Added scope" },
    });
    check(adj1Res.status === 201, `adjustment 1 failed: ${adj1Res.text}`);
    const adj1 = invoiceAdjustmentResponseSchema.parse(adj1Res.json);
    check(
      adj1.adjustment.number === "ADJ-000001" &&
        adj1.adjustment.amountMinor === 1000 &&
        adj1.invoice.balanceMinor === 6000 &&
        adj1.invoice.adjustmentsMinor === 1000 &&
        adj1.invoice.state === "issued",
      `adjustment 1 mismatch: ${JSON.stringify(adj1)}`,
    );
    const adj1ReplayRes = await req(base, `/api/v1/invoices/${invoice2.id}/adjustments`, {
      method: "POST",
      cookie: ownerCookie,
      body: { sourceKey: `m37b-adj1-${dialect}`, amountMinor: 1000, reason: "Added scope" },
    });
    check(adj1ReplayRes.status === 200, `adjustment replay failed: ${adj1ReplayRes.text}`);
    const adj1Replay = invoiceAdjustmentResponseSchema.parse(adj1ReplayRes.json);
    check(
      adj1Replay.adjustment.id === adj1.adjustment.id &&
        adj1Replay.invoice.balanceMinor === 6000 &&
        adj1Replay.invoice.adjustments.length === 1,
      `adjustment replay duplicated: ${JSON.stringify(adj1Replay)}`,
    );
    expectError(
      await req(base, `/api/v1/invoices/${invoice2.id}/adjustments`, {
        method: "POST",
        cookie: ownerCookie,
        body: { sourceKey: `m37b-adj1-${dialect}`, amountMinor: 500, reason: "Changed" },
      }),
      409,
      "INVOICE_ADJUSTMENT_SOURCE_CONFLICT",
    );
    const adj2Res = await req(base, `/api/v1/invoices/${invoice2.id}/adjustments`, {
      method: "POST",
      cookie: ownerCookie,
      body: { sourceKey: `m37b-adj2-${dialect}`, amountMinor: -2000, reason: "Goodwill reduction" },
    });
    check(adj2Res.status === 201, `adjustment 2 failed: ${adj2Res.text}`);
    const adj2 = invoiceAdjustmentResponseSchema.parse(adj2Res.json);
    check(
      adj2.adjustment.number === "ADJ-000002" &&
        adj2.adjustment.amountMinor === -2000 &&
        adj2.invoice.balanceMinor === 4000 &&
        adj2.invoice.adjustmentsMinor === -1000 &&
        adj2.invoice.adjustments.length === 2,
      `adjustment 2 mismatch: ${JSON.stringify(adj2)}`,
    );
    expectError(
      await req(base, `/api/v1/invoices/${invoice2.id}/adjustments`, {
        method: "POST",
        cookie: ownerCookie,
        body: { sourceKey: `m37b-adj3-${dialect}`, amountMinor: -5000, reason: "Too much" },
      }),
      409,
      "INVOICE_ADJUSTMENT_EXCEEDS_BALANCE",
    );
    const adjustAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'invoice.adjusted' AND target_key = ?",
      [`invoice:${invoice2.id}`],
    );
    check(Number(adjustAudit[0]?.count) === 2, "adjustment replay wrote extra audit");
    pass(
      `M37.B-2 ${dialect}: signed adjustments +1000 then -2000 moved balance 5000→6000→4000 with ADJ-000001/2, source replay stayed idempotent, conflicting sourceKey and over-reduction were rejected`,
    );

    const invoice3 = await createInvoice(`m37b-remind-${dialect}`, 2000);
    expectError(
      await req(base, `/api/v1/invoices/${invoice1.id}/reminders`, {
        method: "POST",
        cookie: ownerCookie,
        body: { sourceKey: `m37b-paid-remind-${dialect}`, scheduledFor: Date.now() + 60_000 },
      }),
      409,
      "INVOICE_NO_BALANCE_DUE",
    );
    const scheduledFor = Date.now() + 1500;
    const reminderBody = {
      sourceKey: `m37b-reminder1-${dialect}`,
      scheduledFor,
      note: "Polite payment reminder",
    };
    const reminder1Res = await req(base, `/api/v1/invoices/${invoice3.id}/reminders`, {
      method: "POST",
      cookie: ownerCookie,
      body: reminderBody,
    });
    check(reminder1Res.status === 201, `reminder 1 failed: ${reminder1Res.text}`);
    const reminder1 = invoiceReminderMutationResponseSchema.parse(reminder1Res.json);
    check(
      reminder1.replayed === false &&
        reminder1.reminder.state === "scheduled" &&
        reminder1.reminder.scheduledFor === scheduledFor &&
        reminder1.reminder.note === "Polite payment reminder" &&
        reminder1.invoice.reminders.length === 1,
      `reminder 1 mismatch: ${JSON.stringify(reminder1)}`,
    );
    const reminder1ReplayRes = await req(base, `/api/v1/invoices/${invoice3.id}/reminders`, {
      method: "POST",
      cookie: ownerCookie,
      body: reminderBody,
    });
    check(reminder1ReplayRes.status === 200, `reminder replay failed: ${reminder1ReplayRes.text}`);
    const reminder1Replay = invoiceReminderMutationResponseSchema.parse(reminder1ReplayRes.json);
    expectError(
      await req(base, `/api/v1/invoices/${invoice3.id}/reminders`, {
        method: "POST",
        cookie: ownerCookie,
        body: { ...reminderBody, note: "Different" },
      }),
      409,
      "INVOICE_REMINDER_SOURCE_CONFLICT",
    );
    const reminderJobs = await db.inspector.query<{ state: string; dedupe_key: string }>(
      "SELECT state, dedupe_key FROM job WHERE kind = 'invoice.remind' ORDER BY dedupe_key ASC",
    );
    check(
      reminder1Replay.replayed === true &&
        reminder1Replay.reminder.id === reminder1.reminder.id &&
        reminderJobs.length === 1 &&
        reminderJobs[0]?.dedupe_key === `invoice.remind:${reminder1.reminder.id}` &&
        reminderJobs[0]?.state === "pending",
      `reminder replay/job mismatch: ${JSON.stringify({ reminder1Replay, reminderJobs })}`,
    );
    const reminder2Res = await req(base, `/api/v1/invoices/${invoice3.id}/reminders`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m37b-reminder2-${dialect}`,
        scheduledFor: Date.now() + 86_400_000,
        note: "Later reminder",
      },
    });
    check(reminder2Res.status === 201, `reminder 2 failed: ${reminder2Res.text}`);
    const reminder2 = invoiceReminderMutationResponseSchema.parse(reminder2Res.json);
    const cancelRes = await req(
      base,
      `/api/v1/invoices/${invoice3.id}/reminders/${reminder2.reminder.id}/cancel`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(cancelRes.status === 200, `reminder cancel failed: ${cancelRes.text}`);
    const cancelled = invoiceReminderResponseSchema.parse(cancelRes.json);
    const cancelReplayRes = await req(
      base,
      `/api/v1/invoices/${invoice3.id}/reminders/${reminder2.reminder.id}/cancel`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    const cancelReplay = invoiceReminderResponseSchema.parse(cancelReplayRes.json);
    check(
      cancelled.replayed === false &&
        cancelled.reminder.state === "cancelled" &&
        cancelReplay.replayed === true &&
        cancelReplay.reminder.id === reminder2.reminder.id,
      `reminder cancellation replay mismatch: ${JSON.stringify({ cancelled, cancelReplay })}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 1700));
    runWorker();
    const afterReminderWorker = await invoiceView(invoice3.id);
    const sentReminder = afterReminderWorker.reminders.find(
      (reminder) => reminder.id === reminder1.reminder.id,
    );
    const cancelledReminder = afterReminderWorker.reminders.find(
      (reminder) => reminder.id === reminder2.reminder.id,
    );
    const noticeRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM notice WHERE kind = 'business.invoice_due'",
    );
    const doneJobs = await db.inspector.query<{ state: string; dedupe_key: string }>(
      "SELECT state, dedupe_key FROM job WHERE kind = 'invoice.remind' ORDER BY dedupe_key ASC",
    );
    const reminderAudit = await db.inspector.query<{
      scheduled: number | string;
      sent: number | string;
      cancelled: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM audit WHERE action = 'invoice.reminder_scheduled' AND target_key = ?) AS scheduled, (SELECT COUNT(*) FROM audit WHERE action = 'invoice.reminder_sent' AND target_key = ?) AS sent, (SELECT COUNT(*) FROM audit WHERE action = 'invoice.reminder_cancelled' AND target_key = ?) AS cancelled",
      [`invoice:${invoice3.id}`, `invoice:${invoice3.id}`, `invoice:${invoice3.id}`],
    );
    expectError(
      await req(base, `/api/v1/invoices/${invoice3.id}/reminders/${reminder1.reminder.id}/cancel`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "INVOICE_REMINDER_STATE_INVALID",
    );
    check(
      sentReminder?.state === "sent" &&
        sentReminder.sentAt !== null &&
        cancelledReminder?.state === "cancelled" &&
        Number(noticeRows[0]?.count) >= 1 &&
        doneJobs.some(
          (job) =>
            job.dedupe_key === `invoice.remind:${reminder1.reminder.id}` &&
            job.state === "completed",
        ) &&
        Number(reminderAudit[0]?.scheduled) === 2 &&
        Number(reminderAudit[0]?.sent) === 1 &&
        Number(reminderAudit[0]?.cancelled) === 1,
      `reminder worker mismatch: ${JSON.stringify({
        sentReminder,
        cancelledReminder,
        noticeRows,
        doneJobs,
        reminderAudit,
      })}`,
    );
    pass(
      `M37.B-3 ${dialect}: reminder scheduling was idempotent with one linked job; cancellation was idempotent; the worker sent the due reminder once (state sent/sentAt, staff business.invoice_due alert, completed job), cancelled reminder stayed silent and paid invoices rejected reminders`,
    );

    const allInvoices = await req(base, "/api/v1/invoices", { cookie: ownerCookie });
    const list = allInvoices.json as { invoices: Array<{ id: string }> };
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
      refunds: number | string;
      adjustments: number | string;
      reminders: number | string;
      issued_events: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM invoice) AS invoices, (SELECT COUNT(*) FROM invoice_application) AS applications, (SELECT COUNT(*) FROM billing_receipt) AS receipts, (SELECT COUNT(*) FROM invoice_credit) AS credits, (SELECT COUNT(*) FROM billing_refund) AS refunds, (SELECT COUNT(*) FROM invoice_adjustment) AS adjustments, (SELECT COUNT(*) FROM invoice_reminder) AS reminders, (SELECT COUNT(*) FROM outbox WHERE event_type = 'invoice.issued') AS issued_events, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    check(
      list.invoices.length === 3 &&
        Number(dbState[0]?.invoices) === 3 &&
        Number(dbState[0]?.applications) === 1 &&
        Number(dbState[0]?.receipts) === 1 &&
        Number(dbState[0]?.credits) === 1 &&
        Number(dbState[0]?.refunds) === 1 &&
        Number(dbState[0]?.adjustments) === 2 &&
        Number(dbState[0]?.reminders) === 2 &&
        Number(dbState[0]?.issued_events) === 3 &&
        Number(dbState[0]?.schema_level) === 89 &&
        actionCounts.get("invoice.refund_recorded") === 1 &&
        actionCounts.get("invoice.credit_note_issued") === 1 &&
        actionCounts.get("invoice.adjusted") === 2 &&
        actionCounts.get("invoice.reminder_scheduled") === 2 &&
        actionCounts.get("invoice.reminder_sent") === 1 &&
        actionCounts.get("invoice.reminder_cancelled") === 1 &&
        !auditText.includes(customerEmail) &&
        !auditText.includes(providerSecret) &&
        !auditText.includes("acct_m37b"),
      `M37.B persistence mismatch: ${JSON.stringify({
        dbState,
        actionCounts: Object.fromEntries(actionCounts),
      })}`,
    );
    pass(
      `M37.B-4 ${dialect}: 3 invoices, 1 application/receipt, 1 refund-backed credit note, 1 billing refund, 2 adjustments and 2 reminders persisted at schema 89 with audit redaction and portal correction history`,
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
  process.stdout.write("M37.B checks passed\n");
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
