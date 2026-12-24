#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  crmIntakeResponseSchema,
  documentChecklistCreateResponseSchema,
  documentSignatureCreateResponseSchema,
  documentVersionReviewResponseSchema,
  orderListResponseSchema,
  orderProgressResponseSchema,
  orderResponseSchema,
  orderTransitionResponseSchema,
  portalDocumentUploadResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalOrderResponseSchema,
  portalOrdersResponseSchema,
  quoteDecisionResponseSchema,
  quoteResponseSchema,
  quoteSendResponseSchema,
  quoteTemplateResponseSchema,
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
  process.env.M34C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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

async function rawReq(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    bytes?: Uint8Array;
    headers?: Record<string, string>;
    cookie?: string;
  } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.bytes as unknown as BodyInit | undefined,
    redirect: "manual",
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, response, bytes, text };
}
const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m34c-"));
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
    const path = join(workDir, `m34c-${databaseCounter}.sqlite`);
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
  const name = `svc_m34c_${process.pid}_${databaseCounter}`;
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
        ? ["--dialect=sqlite", `--path=${db.env.SQLITE_PATH ?? ""}`, "--worker-id=m34c", "--once"]
        : ["--dialect=postgres", "--worker-id=m34c", "--once"];
    const result = spawnSync(process.execPath, [WORKER_CLI, ...args], {
      env: { ...process.env, ...db.env, ...STORAGE_ENV },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m34c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m34c-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m34c-${dialect}@example.test`;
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
      const email = `${label}-m34c-${dialect}@example.test`;
      const signUp = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M34C ${label}` },
      });
      check(signUp.status === 200, `${label} signup failed: ${signUp.text}`);
      const user = (signUp.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} user id missing`);
      return { id: user.id, email, cookie: cookieHeader(signUp.response) };
    }
    const staff = await makeUser("staff");
    const customerA = await makeUser("customer-a");
    const customerB = await makeUser("customer-b");
    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "quote_delivery",
        rules: [
          { ability: "quotes.decide", scope: "installation" },
          { ability: "orders.advance", scope: "installation" },
        ],
      },
    });
    check(role.status === 200, `staff role failed: ${role.text}`);
    const staffGrant = await req(base, "/api/v1/roles/quote_delivery/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staff.id, scopeKey: "installation", enabled: true },
    });
    check(staffGrant.status === 200, `staff grant failed: ${staffGrant.text}`);
    for (const customer of [customerA, customerB]) {
      const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: customer.id, scopeKey: "self", enabled: true },
      });
      check(portalGrant.status === 200, `portal grant failed: ${portalGrant.text}`);
    }
    async function intake(label: string, user: { email: string }) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Delivery Client ${label}`,
          verifiedSubject: user.email,
          channels: [{ kind: "email", value: user.email }],
          source: "reception",
          activity: { sourceKey: `m34c-contact-${label}-${dialect}`, kind: "phone_enquiry" },
        },
      });
      check(response.status === 201, `contact ${label} failed: ${response.text}`);
      return crmIntakeResponseSchema.parse(response.json).contact;
    }
    const contactA = await intake("A", customerA);
    const contactB = await intake("B", customerB);
    async function linkPortal(contactId: string, customer: { cookie: string }) {
      const invite = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
      });
      check(invite.status === 201, `portal invite failed: ${invite.text}`);
      const parsedInvite = portalInviteCreateResponseSchema.parse(invite.json);
      const claimed = await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie: customer.cookie,
        body: { actionToken: parsedInvite.actionToken },
      });
      check(claimed.status === 201, `portal claim failed: ${claimed.text}`);
      portalLinkClaimResponseSchema.parse(claimed.json);
    }
    await linkPortal(contactA.id, customerA);
    await linkPortal(contactB.id, customerB);

    const adminPage = await req(base, "/admin/orders");
    const portalPage = await req(base, "/portal/orders");
    check(
      adminPage.status === 200 &&
        adminPage.text.includes("Service orders") &&
        portalPage.status === 200 &&
        portalPage.text.includes("Service progress"),
      "order pages missing",
    );
    expectError(await req(base, "/api/v1/orders"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/orders", { cookie: customerA.cookie }), 403, "FORBIDDEN");

    const templateRes = await req(base, "/api/v1/quote-templates", {
      method: "POST",
      cookie: staff.cookie,
      body: {
        name: "Delivery Proposal",
        title: "Delivery Proposal",
        intro: "Prepared for your delivery engagement.",
        footer: "Delivery client copy.",
        defaultTerms: "Balance due on delivery.",
        validityDays: 15,
        approvalRequirement: "signed_document_evidence",
      },
    });
    check(templateRes.status === 201, `template create failed: ${templateRes.text}`);
    const template = quoteTemplateResponseSchema.parse(templateRes.json).template;
    const quoteRes = await req(base, "/api/v1/quotes", {
      method: "POST",
      cookie: staff.cookie,
      body: {
        contactId: contactA.id,
        currency: "USD",
        lines: [
          {
            description: "Implementation engagement",
            quantity: 1,
            unitPriceMinor: 400_000,
            adjustmentMinor: -10_000,
          },
        ],
        templateId: template.id,
      },
    });
    check(quoteRes.status === 201, `quote create failed: ${quoteRes.text}`);
    const quote = quoteResponseSchema.parse(quoteRes.json).quote;
    const revision = quote.revisions.find((entry) => entry.number === 1);
    check(
      revision !== undefined &&
        revision.templateSnapshot?.version === 1 &&
        revision.approvalRequirement === "signed_document_evidence" &&
        revision.totalMinor === 390_000 &&
        revision.terms === "Balance due on delivery.",
      `quote revision mismatch: ${JSON.stringify(quote)}`,
    );

    const checklistRes = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contactA.id,
        ownerUserId: ownerId,
        items: [{ label: "Accepted scope", required: true, allowedTypes: ["application/pdf"] }],
      },
    });
    check(checklistRes.status === 201, `checklist failed: ${checklistRes.text}`);
    const checklist = documentChecklistCreateResponseSchema.parse(checklistRes.json).checklist;
    const checklistItem = checklist.items[0];
    check(checklistItem !== undefined, "checklist item missing");
    const scopeBytes = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Dialect (${dialect}-m34c-scope) >>\nendobj\n%%EOF\n`,
    );
    const uploadRes = await rawReq(
      base,
      `/api/v1/portal/document-items/${checklistItem.id}/versions`,
      {
        method: "PUT",
        cookie: customerA.cookie,
        headers: {
          "content-type": "application/pdf",
          "x-document-filename": encodeURIComponent("scope.pdf"),
        },
        bytes: scopeBytes,
      },
    );
    check(uploadRes.status === 201, `scope upload failed: ${uploadRes.text}`);
    const evidenceVersion = portalDocumentUploadResponseSchema.parse(uploadRes.json).version;
    runWorker();
    const reviewRes = await req(base, `/api/v1/document-versions/${evidenceVersion.id}/review`, {
      method: "POST",
      cookie: ownerCookie,
      body: { decision: "accept" },
    });
    check(reviewRes.status === 200, `scope review failed: ${reviewRes.text}`);
    documentVersionReviewResponseSchema.parse(reviewRes.json);
    const signatureRes = await req(
      base,
      `/api/v1/portal/document-versions/${evidenceVersion.id}/signatures`,
      {
        method: "POST",
        cookie: customerA.cookie,
        body: {
          versionNumber: evidenceVersion.number,
          digest: evidenceVersion.digest,
          intent: "sign_document",
          statement: "I sign the accepted delivery scope.",
        },
      },
    );
    check(signatureRes.status === 201, `scope signature failed: ${signatureRes.text}`);
    documentSignatureCreateResponseSchema.parse(signatureRes.json);

    const sendRes = await req(base, `/api/v1/quotes/${quote.id}/revisions/${revision.id}/send`, {
      method: "POST",
      cookie: staff.cookie,
      body: {},
    });
    check(sendRes.status === 200, `quote send failed: ${sendRes.text}`);
    const sent = quoteSendResponseSchema.parse(sendRes.json);
    const acceptRes = await req(base, `/api/v1/quote-revisions/${revision.id}/decision`, {
      method: "POST",
      cookie: customerA.cookie,
      headers: { "x-quote-approval-token": sent.approvalToken },
      body: { outcome: "accept", evidenceId: evidenceVersion.id },
    });
    check(acceptRes.status === 200, `quote accept failed: ${acceptRes.text}`);
    const accepted = quoteDecisionResponseSchema.parse(acceptRes.json);
    check(
      accepted.status === "accepted" &&
        accepted.replayed === false &&
        accepted.receipt.evidenceId === evidenceVersion.id &&
        accepted.receipt.revisionDigest === revision.contentDigest,
      `accepted quote receipt mismatch: ${JSON.stringify(accepted)}`,
    );
    const ordersAfterAccept = orderListResponseSchema.parse(
      (await req(base, "/api/v1/orders", { cookie: staff.cookie })).json,
    ).orders;
    const orderA = ordersAfterAccept[0];
    const orderAQuote = orderA?.agreement.type === "quote" ? orderA.agreement : null;
    check(
      ordersAfterAccept.length === 1 &&
        orderA !== undefined &&
        orderA.sourceKey === `quote:${quote.id}:${revision.id}` &&
        orderA.contactId === contactA.id &&
        orderA.assignedUserId === staff.id &&
        orderA.state === "planned" &&
        orderA.version === 1 &&
        orderA.agreement.type === "quote" &&
        orderAQuote?.quoteId === quote.id &&
        orderAQuote.revisionId === revision.id &&
        orderAQuote.revisionNumber === 1 &&
        orderAQuote.revisionDigest === revision.contentDigest &&
        orderAQuote.currency === "USD" &&
        orderAQuote.totalMinor === 390_000 &&
        orderAQuote.terms === "Balance due on delivery." &&
        Array.isArray(orderAQuote.lines) &&
        orderAQuote.lines.length === 1 &&
        orderAQuote.templateSnapshot?.id === template.id &&
        orderAQuote.templateSnapshot?.version === 1 &&
        orderAQuote.templateSnapshot?.title === "Delivery Proposal" &&
        orderAQuote.templateSnapshot?.footer === "Delivery client copy." &&
        orderAQuote.approvalRequirement === "signed_document_evidence" &&
        orderAQuote.acceptedAt === accepted.receipt.at &&
        orderAQuote.decisionEvidenceId === evidenceVersion.id &&
        orderA.milestones.length === 1 &&
        orderA.milestones[0]?.title === "Kickoff" &&
        orderA.milestones[0]?.required === true &&
        orderA.milestones[0]?.customerVisible === true &&
        orderA.history.length === 1 &&
        orderA.history[0]?.kind === "created" &&
        orderA.history[0]?.reason === "quote_accepted" &&
        orderA.portalPreview.quote?.quoteId === quote.id &&
        orderA.portalPreview.quote?.revisionId === revision.id &&
        orderA.portalPreview.quote?.revisionNumber === 1 &&
        orderA.portalPreview.quote?.totalMinor === 390_000 &&
        orderA.portalPreview.quote?.currency === "USD" &&
        orderA.portalPreview.quote?.acceptedAt === accepted.receipt.at &&
        !JSON.stringify(orderA.portalPreview).includes("Balance due") &&
        !JSON.stringify(orderA.portalPreview).includes("Delivery Proposal"),
      `quote order snapshot mismatch: ${JSON.stringify({ ordersAfterAccept })}`,
    );
    const replayAccept = await req(base, `/api/v1/quote-revisions/${revision.id}/decision`, {
      method: "POST",
      cookie: customerA.cookie,
      headers: { "x-quote-approval-token": sent.approvalToken },
      body: { outcome: "accept", evidenceId: evidenceVersion.id },
    });
    check(
      replayAccept.status === 200 && quoteDecisionResponseSchema.parse(replayAccept.json).replayed,
      "quote acceptance replay failed",
    );
    const ordersAfterReplay = orderListResponseSchema.parse(
      (await req(base, "/api/v1/orders", { cookie: staff.cookie })).json,
    ).orders;
    const orderCreatedAuditAfterReplay = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'order.created'",
    );
    check(
      ordersAfterReplay.length === 1 && Number(orderCreatedAuditAfterReplay[0]?.count) === 1,
      `quote acceptance replay duplicated order: ${JSON.stringify(ordersAfterReplay)}`,
    );

    const templateUpdate = await req(base, `/api/v1/quote-templates/${template.id}`, {
      method: "PUT",
      cookie: staff.cookie,
      body: {
        name: "Delivery Proposal",
        title: "Changed after acceptance",
        intro: "Changed intro.",
        footer: "Changed footer.",
        defaultTerms: "Changed terms.",
        validityDays: 30,
        approvalRequirement: "document_evidence",
      },
    });
    check(templateUpdate.status === 200, `template update failed: ${templateUpdate.text}`);
    const orderAfterTemplateUpdate = orderListResponseSchema.parse(
      (await req(base, "/api/v1/orders", { cookie: staff.cookie })).json,
    ).orders;
    check(
      orderAfterTemplateUpdate.length === 1 &&
        orderAfterTemplateUpdate[0]?.agreement.type === "quote" &&
        orderAfterTemplateUpdate[0].agreement.templateSnapshot?.version === 1 &&
        orderAfterTemplateUpdate[0].agreement.templateSnapshot?.title === "Delivery Proposal" &&
        orderAfterTemplateUpdate[0].agreement.approvalRequirement === "signed_document_evidence" &&
        orderAfterTemplateUpdate[0].agreement.terms === "Balance due on delivery.",
      `template update mutated accepted order agreement: ${JSON.stringify(orderAfterTemplateUpdate)}`,
    );

    const declineQuoteRes = await req(base, "/api/v1/quotes", {
      method: "POST",
      cookie: staff.cookie,
      body: {
        contactId: contactA.id,
        currency: "USD",
        lines: [{ description: "Declined alternative", quantity: 1, unitPriceMinor: 10_000 }],
        validUntil: Date.now() + 7 * 86_400_000,
        terms: "Declined alternative terms.",
      },
    });
    check(declineQuoteRes.status === 201, `decline quote create failed: ${declineQuoteRes.text}`);
    const declineQuote = quoteResponseSchema.parse(declineQuoteRes.json).quote;
    const declineRevision = declineQuote.revisions.find((entry) => entry.number === 1);
    check(declineRevision !== undefined, "declined revision missing");
    const declineSend = await req(
      base,
      `/api/v1/quotes/${declineQuote.id}/revisions/${declineRevision.id}/send`,
      { method: "POST", cookie: staff.cookie, body: {} },
    );
    check(declineSend.status === 200, `decline send failed: ${declineSend.text}`);
    const declineSent = quoteSendResponseSchema.parse(declineSend.json);
    const declineDecision = await req(
      base,
      `/api/v1/quote-revisions/${declineRevision.id}/decision`,
      {
        method: "POST",
        cookie: customerA.cookie,
        headers: { "x-quote-approval-token": declineSent.approvalToken },
        body: { outcome: "decline" },
      },
    );
    check(declineDecision.status === 200, `decline failed: ${declineDecision.text}`);
    const declined = quoteDecisionResponseSchema.parse(declineDecision.json);
    const ordersAfterDecline = orderListResponseSchema.parse(
      (await req(base, "/api/v1/orders", { cookie: staff.cookie })).json,
    ).orders;
    const declinedOrderCount = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM service_order WHERE source_key = ?",
      [`quote:${declineQuote.id}:${declineRevision.id}`],
    );
    check(
      declined.status === "declined" &&
        ordersAfterDecline.length === 1 &&
        Number(declinedOrderCount[0]?.count) === 0,
      `declined quote created an order: ${JSON.stringify({ declined, ordersAfterDecline })}`,
    );
    pass(
      `M34.C-1 ${dialect}: accepting a templated, evidenced quote created exactly one planned order assigned to the quote author with the frozen revision/template/approval/evidence snapshot; replay and template changes did not duplicate or mutate it, and a declined quote created no order`,
    );

    const kickoff = orderA.milestones[0];
    check(kickoff !== undefined, "Kickoff milestone missing");
    const completeKickoff = await req(
      base,
      `/api/v1/orders/${orderA.id}/milestones/${kickoff.id}/complete`,
      { method: "POST", cookie: staff.cookie, body: {} },
    );
    check(completeKickoff.status === 200, `complete Kickoff failed: ${completeKickoff.text}`);
    orderResponseSchema.parse(completeKickoff.json);
    const activeOrder = await req(base, `/api/v1/orders/${orderA.id}/transitions`, {
      method: "POST",
      cookie: staff.cookie,
      body: { target: "active" },
    });
    check(activeOrder.status === 200, `activate order failed: ${activeOrder.text}`);
    orderTransitionResponseSchema.parse(activeOrder.json);
    const waitingOrder = await req(base, `/api/v1/orders/${orderA.id}/transitions`, {
      method: "POST",
      cookie: staff.cookie,
      body: { target: "waiting" },
    });
    check(waitingOrder.status === 200, `wait order failed: ${waitingOrder.text}`);
    const waitingTransition = orderTransitionResponseSchema.parse(waitingOrder.json);
    const publicFact1Res = await req(base, `/api/v1/orders/${orderA.id}/progress`, {
      method: "POST",
      cookie: staff.cookie,
      body: { summary: "Design workshop completed", public: true },
    });
    const privateFactRes = await req(base, `/api/v1/orders/${orderA.id}/progress`, {
      method: "POST",
      cookie: staff.cookie,
      body: { summary: "Internal margin note", public: false },
    });
    const publicFact2Res = await req(base, `/api/v1/orders/${orderA.id}/progress`, {
      method: "POST",
      cookie: staff.cookie,
      body: { summary: "Delivery scheduled", public: true },
    });
    check(
      publicFact1Res.status === 201 &&
        privateFactRes.status === 201 &&
        publicFact2Res.status === 201,
      "progress fact creation failed",
    );
    orderProgressResponseSchema.parse(publicFact1Res.json);
    orderProgressResponseSchema.parse(privateFactRes.json);
    orderProgressResponseSchema.parse(publicFact2Res.json);
    const staffOrderDetail = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${orderA.id}`, { cookie: staff.cookie })).json,
    ).order;
    check(
      staffOrderDetail.state === "waiting" &&
        staffOrderDetail.version === waitingTransition.version + 3 &&
        staffOrderDetail.milestones[0]?.completedAt !== null &&
        staffOrderDetail.progressFacts.length === 3 &&
        staffOrderDetail.portalPreview.progressFacts.length === 2 &&
        staffOrderDetail.portalPreview.progressFacts.map((fact) => fact.summary).join("|") ===
          "Design workshop completed|Delivery scheduled" &&
        staffOrderDetail.portalPreview.quote?.quoteId === quote.id &&
        !JSON.stringify(staffOrderDetail.portalPreview).includes("Internal margin note"),
      `staff order detail projection mismatch: ${JSON.stringify(staffOrderDetail)}`,
    );
    const portalOrdersA = portalOrdersResponseSchema.parse(
      (await req(base, "/api/v1/portal/orders", { cookie: customerA.cookie })).json,
    ).orders;
    const portalOrdersB = portalOrdersResponseSchema.parse(
      (await req(base, "/api/v1/portal/orders", { cookie: customerB.cookie })).json,
    ).orders;
    const portalDetailA = portalOrderResponseSchema.parse(
      (await req(base, `/api/v1/portal/orders/${orderA.id}`, { cookie: customerA.cookie })).json,
    ).order;
    const portalOrdersText = JSON.stringify(portalOrdersA);
    check(
      portalOrdersA.length === 1 &&
        portalOrdersB.length === 0 &&
        portalOrdersA[0]?.id === orderA.id &&
        portalOrdersA[0]?.state === "waiting" &&
        portalOrdersA[0]?.quote?.quoteId === quote.id &&
        portalOrdersA[0]?.quote?.revisionNumber === 1 &&
        portalOrdersA[0]?.quote?.totalMinor === 390_000 &&
        portalOrdersA[0]?.quote?.currency === "USD" &&
        portalOrdersA[0]?.quote?.acceptedAt === accepted.receipt.at &&
        portalOrdersA[0]?.milestones.length === 1 &&
        portalOrdersA[0]?.milestones[0]?.title === "Kickoff" &&
        portalOrdersA[0]?.milestones[0]?.completedAt !== null &&
        portalOrdersA[0]?.progressFacts.length === 2 &&
        portalOrdersA[0]?.progressFacts.map((fact) => fact.summary).join("|") ===
          "Design workshop completed|Delivery scheduled" &&
        !portalOrdersText.includes("Internal margin note") &&
        !portalOrdersText.includes("Balance due on delivery") &&
        !portalOrdersText.includes("Delivery Proposal") &&
        !portalOrdersText.includes("templateSnapshot") &&
        portalDetailA.id === orderA.id &&
        portalDetailA.quote?.quoteId === quote.id &&
        portalDetailA.progressFacts.length === 2,
      `portal quote progress projection mismatch: ${JSON.stringify({ portalOrdersA, portalDetailA })}`,
    );
    expectError(
      await req(base, `/api/v1/portal/orders/${orderA.id}`, { cookie: customerB.cookie }),
      404,
      "ORDER_NOT_FOUND",
    );
    expectError(await req(base, `/api/v1/portal/orders/${orderA.id}`), 401, "UNAUTHENTICATED");
    pass(
      `M34.C-2 ${dialect}: accepted quote order progress exposed the accepted quote summary, customer-visible Kickoff milestone and public facts to the linked customer while hiding private notes and internal agreement details; unrelated customers received 404`,
    );

    const finalOrders = await db.inspector.query<{
      id: string;
      source_key: string;
      contact_id: string;
      assigned_user_id: string;
      agreement: unknown;
      state: string;
      version: number | string;
    }>(
      "SELECT id, source_key, contact_id, assigned_user_id, agreement, state, version FROM service_order",
    );
    const finalAgreement = finalOrders[0]
      ? parseJson<Record<string, unknown>>(finalOrders[0].agreement)
      : null;
    const finalMilestones = await db.inspector.query<{
      title: string;
      completed_at: number | string | null;
      required: number | boolean;
      customer_visible: number | boolean;
    }>("SELECT title, completed_at, required, customer_visible FROM service_order_milestone");
    const finalFacts = await db.inspector.query<{
      seq: number | string;
      summary: string;
      public: number | boolean;
    }>("SELECT seq, summary, public FROM order_progress_fact ORDER BY seq ASC");
    const finalHistory = await db.inspector.query<{ kind: string; reason: string }>(
      "SELECT kind, reason FROM order_history ORDER BY seq ASC",
    );
    const finalQuotes = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM quote",
    );
    const finalDecisions = await db.inspector.query<{ outcome: string }>(
      "SELECT outcome FROM quote_decision ORDER BY outcome ASC",
    );
    const finalAudits = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'order.%' OR action LIKE 'quote.%'",
    );
    const auditCounts = new Map<string, number>();
    for (const row of finalAudits) {
      auditCounts.set(row.action, (auditCounts.get(row.action) ?? 0) + 1);
    }
    const auditText = JSON.stringify(finalAudits);
    const acceptedOutbox = await db.inspector.query<{
      aggregate_type: string;
      aggregate_id: string;
      stream_sequence: number | string;
      event_type: string;
      payload: unknown;
    }>(
      "SELECT aggregate_type, aggregate_id, stream_sequence, event_type, payload FROM outbox WHERE event_type IN ('quote.accepted', 'order.completed')",
    );
    const outboxText = JSON.stringify(acceptedOutbox);
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    const publicFacts = finalFacts.filter((fact) => Number(fact.public) === 1);
    check(
      finalOrders.length === 1 &&
        finalOrders[0]?.source_key === `quote:${quote.id}:${revision.id}` &&
        finalOrders[0]?.assigned_user_id === staff.id &&
        finalOrders[0]?.contact_id === contactA.id &&
        finalOrders[0]?.state === "waiting" &&
        finalAgreement?.type === "quote" &&
        finalAgreement.quoteId === quote.id &&
        finalAgreement.revisionId === revision.id &&
        finalAgreement.revisionDigest === revision.contentDigest &&
        finalAgreement.approvalRequirement === "signed_document_evidence" &&
        finalAgreement.acceptedAt === accepted.receipt.at &&
        finalAgreement.decisionEvidenceId === evidenceVersion.id &&
        typeof finalAgreement.templateSnapshot === "object" &&
        (finalAgreement.templateSnapshot as Record<string, unknown>).version === 1 &&
        finalMilestones.length === 1 &&
        finalMilestones[0]?.title === "Kickoff" &&
        finalMilestones[0]?.completed_at !== null &&
        finalFacts.length === 3 &&
        publicFacts.length === 2 &&
        finalHistory.length === 7 &&
        finalHistory.filter((row) => row.kind === "created" && row.reason === "quote_accepted")
          .length === 1 &&
        finalHistory.filter((row) => row.kind === "milestone_completed").length === 1 &&
        finalHistory.filter((row) => row.kind === "transitioned").length === 2 &&
        finalHistory.filter((row) => row.kind === "progress_added").length === 3 &&
        Number(finalQuotes[0]?.count) === 2 &&
        finalDecisions.map((row) => row.outcome).join(",") === "accepted,declined" &&
        auditCounts.get("order.created") === 1 &&
        auditCounts.get("order.milestone_completed") === 1 &&
        auditCounts.get("order.transitioned") === 2 &&
        auditCounts.get("order.progress_recorded") === 3 &&
        auditCounts.get("quote.decision_recorded") === 2 &&
        acceptedOutbox.length === 1 &&
        acceptedOutbox[0]?.event_type === "quote.accepted" &&
        acceptedOutbox[0]?.aggregate_type === "quote" &&
        acceptedOutbox[0]?.aggregate_id === quote.id &&
        Number(acceptedOutbox[0]?.stream_sequence) === 1 &&
        !auditText.includes("Delivery Proposal") &&
        !auditText.includes("Balance due on delivery") &&
        !auditText.includes("Implementation engagement") &&
        !auditText.includes("I sign the accepted delivery scope") &&
        !auditText.includes("Design workshop completed") &&
        !auditText.includes("Internal margin note") &&
        !auditText.includes(customerA.email) &&
        !outboxText.includes("Delivery Proposal") &&
        !outboxText.includes("Balance due on delivery") &&
        !outboxText.includes(customerA.email) &&
        Number(schemaRow[0]?.schema_level) === 86,
      `M34.C persistence/audit mismatch: ${JSON.stringify({
        finalOrders,
        finalAgreement,
        finalMilestones,
        finalFacts,
        finalHistory,
        finalDecisions,
        auditCounts: Object.fromEntries(auditCounts),
        acceptedOutbox,
      })}`,
    );
    pass(
      `M34.C-3 ${dialect}: one accepted-quote order, one completed Kickoff milestone, three facts (two public), seven history entries, two quote decisions, exact audit/outbox counts and redaction persisted at schema 86`,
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
  process.stdout.write("M34.C checks passed\n");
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
