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
  portalDocumentUploadResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalQuotesResponseSchema,
  quoteDecisionResponseSchema,
  quoteResponseSchema,
  quoteSendResponseSchema,
  quoteTemplateListResponseSchema,
  quoteTemplateResponseSchema,
} from "@sbp/contracts";
import { createObjectStorage, sha256HexBytes } from "@sbp/core";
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
  process.env.M34B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  return (
    left.byteLength === right.byteLength && left.every((value, index) => value === right[index])
  );
}
const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m34b-"));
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
    const path = join(workDir, `m34b-${databaseCounter}.sqlite`);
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
  const name = `svc_m34b_${process.pid}_${databaseCounter}`;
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
  const storage = createObjectStorage({
    endpoint: STORAGE_ENV.S3_ENDPOINT,
    region: STORAGE_ENV.S3_REGION,
    accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
    secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
    bucket: STORAGE_ENV.S3_BUCKET,
  });
  const runWorker = () => {
    const args =
      dialect === "sqlite"
        ? ["--dialect=sqlite", `--path=${db.env.SQLITE_PATH ?? ""}`, "--worker-id=m34b", "--once"]
        : ["--dialect=postgres", "--worker-id=m34b", "--once"];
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
    BETTER_AUTH_SECRET: `m34b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m34b-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m34b-${dialect}@example.test`;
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
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    async function makeUser(label: string) {
      const email = `${label}-m34b-${dialect}@example.test`;
      const signUp = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M34B ${label}` },
      });
      check(signUp.status === 200, `${label} signup failed: ${signUp.text}`);
      const user = (signUp.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} user id missing`);
      const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: user.id, scopeKey: "self", enabled: true },
      });
      check(portalGrant.status === 200, `${label} portal grant failed: ${portalGrant.text}`);
      return { id: user.id, email, cookie: cookieHeader(signUp.response) };
    }
    const customerA = await makeUser("customer-a");
    const customerB = await makeUser("customer-b");
    async function intake(label: string, user: { email: string }) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Proposal Client ${label}`,
          verifiedSubject: user.email,
          channels: [{ kind: "email", value: user.email }],
          source: "reception",
          activity: { sourceKey: `m34b-contact-${label}-${dialect}`, kind: "phone_enquiry" },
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
      const inviteParsed = portalInviteCreateResponseSchema.parse(invite.json);
      const claimed = await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie: customer.cookie,
        body: { actionToken: inviteParsed.actionToken },
      });
      check(claimed.status === 201, `portal claim failed: ${claimed.text}`);
      portalLinkClaimResponseSchema.parse(claimed.json);
    }
    await linkPortal(contactA.id, customerA);
    await linkPortal(contactB.id, customerB);

    const adminPage = await req(base, "/admin/quotes");
    const portalPage = await req(base, "/portal/quotes");
    check(
      adminPage.status === 200 && adminPage.text.includes("Quotes and estimates"),
      `admin quotes page missing: ${adminPage.status}`,
    );
    check(
      portalPage.status === 200 && portalPage.text.includes("Quote approvals"),
      `portal quotes page missing: ${portalPage.status}`,
    );
    expectError(await req(base, "/api/v1/quote-templates"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/quote-templates", { cookie: customerA.cookie }),
      403,
      "FORBIDDEN",
    );
    const template1Res = await req(base, "/api/v1/quote-templates", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Advisory Proposal",
        title: "Advisory Proposal",
        intro: "Prepared for your advisory engagement.",
        footer: "Confidential proposal.",
        defaultTerms: "Payment due within 14 days.",
        validityDays: 10,
        approvalRequirement: "signed_document_evidence",
      },
    });
    check(template1Res.status === 201, `template create failed: ${template1Res.text}`);
    const template1 = quoteTemplateResponseSchema.parse(template1Res.json).template;
    check(
      template1.version === 1 &&
        template1.name === "Advisory Proposal" &&
        template1.title === "Advisory Proposal" &&
        template1.intro === "Prepared for your advisory engagement." &&
        template1.footer === "Confidential proposal." &&
        template1.defaultTerms === "Payment due within 14 days." &&
        template1.validityDays === 10 &&
        template1.approvalRequirement === "signed_document_evidence",
      `template1 mismatch: ${JSON.stringify(template1)}`,
    );
    expectError(
      await req(base, "/api/v1/quote-templates", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          name: "Advisory Proposal",
          title: "Duplicate",
          defaultTerms: "Terms.",
          validityDays: 5,
          approvalRequirement: "none",
        },
      }),
      409,
      "QUOTE_TEMPLATE_NAME_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/quote-templates", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          name: "Invalid Days",
          title: "Invalid",
          defaultTerms: "Terms.",
          validityDays: 0,
          approvalRequirement: "none",
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/quote-templates/${"00000000-0000-4000-8000-000000000000"}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          name: "Missing",
          title: "Missing",
          defaultTerms: "Terms.",
          validityDays: 5,
          approvalRequirement: "none",
        },
      }),
      404,
      "QUOTE_TEMPLATE_NOT_FOUND",
    );
    const templateList1 = quoteTemplateListResponseSchema.parse(
      (await req(base, "/api/v1/quote-templates", { cookie: ownerCookie })).json,
    );
    const templateRow = await db.inspector.query<{ version: number | string; name: string }>(
      "SELECT version, name FROM quote_template",
    );
    check(
      templateList1.templates.length === 1 &&
        templateList1.templates[0]?.id === template1.id &&
        Number(templateRow[0]?.version) === 1 &&
        templateRow[0]?.name === "Advisory Proposal",
      `template persistence/list mismatch: ${JSON.stringify({ templateList1, templateRow })}`,
    );

    const beforeQuoteA = Date.now();
    const quoteARes = await req(base, "/api/v1/quotes", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contactA.id,
        currency: "USD",
        lines: [
          {
            description: "Advisory sprint",
            quantity: 2,
            unitPriceMinor: 150_000,
            adjustmentMinor: -5_000,
          },
        ],
        templateId: template1.id,
      },
    });
    check(quoteARes.status === 201, `quote A create failed: ${quoteARes.text}`);
    const quoteA = quoteResponseSchema.parse(quoteARes.json).quote;
    const revisionA1 = quoteA.revisions.find((revision) => revision.number === 1);
    check(
      quoteA.status === "draft" &&
        revisionA1 !== undefined &&
        revisionA1.state === "draft" &&
        revisionA1.totalMinor === 295_000 &&
        revisionA1.currency === "USD" &&
        revisionA1.terms === "Payment due within 14 days." &&
        revisionA1.validUntil >= beforeQuoteA + 10 * 86_400_000 &&
        revisionA1.validUntil <= Date.now() + 10 * 86_400_000 + 1000 &&
        revisionA1.templateId === template1.id &&
        revisionA1.templateSnapshot?.id === template1.id &&
        revisionA1.templateSnapshot?.version === 1 &&
        revisionA1.templateSnapshot?.name === "Advisory Proposal" &&
        revisionA1.templateSnapshot?.title === "Advisory Proposal" &&
        revisionA1.templateSnapshot?.intro === "Prepared for your advisory engagement." &&
        revisionA1.templateSnapshot?.footer === "Confidential proposal." &&
        revisionA1.approvalRequirement === "signed_document_evidence" &&
        revisionA1.contentDigest.length === 64,
      `quote A template/default mismatch: ${JSON.stringify(quoteA)}`,
    );
    pass(
      `M34.B-1 ${dialect}: owner-only proposal template CRUD created version 1, rejected duplicate names/invalid validity/missing ids, and quote creation froze the template snapshot, defaults and configurable approval requirement into revision 1`,
    );

    const pdfAUrl = `/api/v1/quotes/${quoteA.id}/revisions/${revisionA1.id}/pdf`;
    expectError(await rawReq(base, pdfAUrl), 401, "UNAUTHENTICATED");
    expectError(await rawReq(base, pdfAUrl, { cookie: customerA.cookie }), 403, "FORBIDDEN");
    expectError(
      await rawReq(
        base,
        `/api/v1/quotes/${quoteA.id}/revisions/${"00000000-0000-4000-8000-000000000000"}/pdf`,
        { cookie: ownerCookie },
      ),
      404,
      "QUOTE_REVISION_NOT_FOUND",
    );
    const pdfA1 = await rawReq(base, pdfAUrl, { cookie: ownerCookie });
    check(pdfA1.status === 200, `PDF A export failed: ${pdfA1.text}`);
    const digestA1 = sha256HexBytes(pdfA1.bytes);
    check(
      pdfA1.bytes.byteLength > 500 &&
        pdfA1.text.startsWith("%PDF-1.4") &&
        pdfA1.text.includes("Advisory Proposal") &&
        pdfA1.text.includes("Prepared for your advisory engagement.") &&
        pdfA1.text.includes("Confidential proposal.") &&
        pdfA1.text.includes("Payment due within 14 days.") &&
        pdfA1.text.includes("Advisory sprint") &&
        pdfA1.text.includes("Total: 2950.00 USD") &&
        pdfA1.text.includes(`Revision content digest: ${revisionA1.contentDigest}`) &&
        pdfA1.text.includes("Approval requirement: signed_document_evidence") &&
        pdfA1.text.includes("Accepted document evidence with a customer signature required") &&
        (pdfA1.response.headers.get("content-type") ?? "").includes("application/pdf") &&
        (pdfA1.response.headers.get("content-disposition") ?? "").includes(
          `quote-${revisionA1.id.slice(0, 8)}-r1.pdf`,
        ) &&
        (pdfA1.response.headers.get("cache-control") ?? "").includes("private, no-store") &&
        pdfA1.response.headers.get("x-content-type-options") === "nosniff" &&
        pdfA1.response.headers.get("x-quote-revision-digest") === revisionA1.contentDigest &&
        pdfA1.response.headers.get("x-quote-pdf-digest") === digestA1 &&
        (pdfA1.response.headers.get("etag") ?? "").includes(digestA1),
      `PDF A response/headers mismatch: ${JSON.stringify({
        status: pdfA1.status,
        text: pdfA1.text.slice(0, 800),
        headers: Object.fromEntries(pdfA1.response.headers.entries()),
      })}`,
    );
    const pdfRowsA = await db.inspector.query<{
      id: string;
      revision_id: string;
      revision_digest: string;
      template_version: number | string | null;
      approval_requirement: string;
      blob_key: string;
      digest: string;
      size: number | string;
      generated_by_key: string;
    }>(
      "SELECT id, revision_id, revision_digest, template_version, approval_requirement, blob_key, digest, size, generated_by_key FROM quote_pdf WHERE revision_id = ?",
      [revisionA1.id],
    );
    const storedA1 = await storage.getObject(pdfRowsA[0]?.blob_key ?? "");
    check(
      pdfRowsA.length === 1 &&
        pdfRowsA[0]?.revision_id === revisionA1.id &&
        pdfRowsA[0]?.revision_digest === revisionA1.contentDigest &&
        Number(pdfRowsA[0]?.template_version) === 1 &&
        pdfRowsA[0]?.approval_requirement === "signed_document_evidence" &&
        pdfRowsA[0]?.blob_key === `quotes/${revisionA1.id}/${digestA1}.pdf` &&
        pdfRowsA[0]?.digest === digestA1 &&
        Number(pdfRowsA[0]?.size) === pdfA1.bytes.byteLength &&
        pdfRowsA[0]?.generated_by_key === `user:${ownerId}` &&
        bytesEqual(storedA1, pdfA1.bytes),
      `PDF A storage mismatch: ${JSON.stringify({ pdfRowsA, digestA1 })}`,
    );
    const pdfA1Repeat = await rawReq(base, pdfAUrl, { cookie: ownerCookie });
    const pdfCountAfterRepeat = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM quote_pdf",
    );
    const exportAuditAfterRepeat = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'quote.pdf_exported'",
    );
    check(
      pdfA1Repeat.status === 200 &&
        bytesEqual(pdfA1Repeat.bytes, pdfA1.bytes) &&
        Number(pdfCountAfterRepeat[0]?.count) === 1 &&
        Number(exportAuditAfterRepeat[0]?.count) === 1,
      `PDF A repeat did not reuse stored bytes: ${JSON.stringify({ pdfCountAfterRepeat, exportAuditAfterRepeat })}`,
    );
    expectError(
      await rawReq(base, `/api/v1/portal/quote-revisions/${revisionA1.id}/pdf`, {
        cookie: customerA.cookie,
      }),
      409,
      "QUOTE_NOT_SENT",
    );
    expectError(
      await rawReq(base, `/api/v1/portal/quote-revisions/${revisionA1.id}/pdf`, {
        cookie: customerB.cookie,
      }),
      403,
      "QUOTE_FORBIDDEN",
    );
    expectError(
      await rawReq(base, `/api/v1/portal/quote-revisions/${revisionA1.id}/pdf`),
      401,
      "UNAUTHENTICATED",
    );

    const template2Res = await req(base, `/api/v1/quote-templates/${template1.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: "Advisory Proposal",
        title: "Advisory Proposal Revised",
        intro: "Revised introduction for current engagements.",
        footer: "Revised confidential footer.",
        defaultTerms: "Revised payment terms within 30 days.",
        validityDays: 20,
        approvalRequirement: "document_evidence",
      },
    });
    check(template2Res.status === 200, `template update failed: ${template2Res.text}`);
    const template2 = quoteTemplateResponseSchema.parse(template2Res.json).template;
    check(
      template2.id === template1.id &&
        template2.version === 2 &&
        template2.title === "Advisory Proposal Revised" &&
        template2.approvalRequirement === "document_evidence" &&
        template2.validityDays === 20,
      `template2 mismatch: ${JSON.stringify(template2)}`,
    );
    const quoteAAfterTemplate = quoteResponseSchema.parse(
      (await req(base, `/api/v1/quotes/${quoteA.id}`, { cookie: ownerCookie })).json,
    ).quote;
    const revisionA1Frozen = quoteAAfterTemplate.revisions.find(
      (revision) => revision.id === revisionA1.id,
    );
    const pdfAAfterTemplate = await rawReq(base, pdfAUrl, { cookie: ownerCookie });
    const pdfCountAfterTemplate = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM quote_pdf",
    );
    const exportAuditAfterTemplate = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'quote.pdf_exported'",
    );
    check(
      revisionA1Frozen?.templateSnapshot?.version === 1 &&
        revisionA1Frozen.templateSnapshot.title === "Advisory Proposal" &&
        revisionA1Frozen.terms === "Payment due within 14 days." &&
        revisionA1Frozen.approvalRequirement === "signed_document_evidence" &&
        revisionA1Frozen.contentDigest === revisionA1.contentDigest &&
        pdfAAfterTemplate.status === 200 &&
        bytesEqual(pdfAAfterTemplate.bytes, pdfA1.bytes) &&
        Number(pdfCountAfterTemplate[0]?.count) === 1 &&
        Number(exportAuditAfterTemplate[0]?.count) === 1,
      `template v2 mutated frozen quote A/PDF: ${JSON.stringify({
        revisionA1Frozen,
        pdfCountAfterTemplate,
        exportAuditAfterTemplate,
      })}`,
    );

    const beforeQuoteB = Date.now();
    const quoteBRes = await req(base, "/api/v1/quotes", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contactA.id,
        currency: "USD",
        lines: [{ description: "Advisory implementation", quantity: 1, unitPriceMinor: 200_000 }],
        templateId: template1.id,
      },
    });
    check(quoteBRes.status === 201, `quote B create failed: ${quoteBRes.text}`);
    const quoteB = quoteResponseSchema.parse(quoteBRes.json).quote;
    const revisionB1 = quoteB.revisions.find((revision) => revision.number === 1);
    check(
      revisionB1 !== undefined &&
        revisionB1.totalMinor === 200_000 &&
        revisionB1.terms === "Revised payment terms within 30 days." &&
        revisionB1.validUntil >= beforeQuoteB + 20 * 86_400_000 &&
        revisionB1.validUntil <= Date.now() + 20 * 86_400_000 + 1000 &&
        revisionB1.templateSnapshot?.version === 2 &&
        revisionB1.templateSnapshot.title === "Advisory Proposal Revised" &&
        revisionB1.templateSnapshot.intro === "Revised introduction for current engagements." &&
        revisionB1.templateSnapshot.footer === "Revised confidential footer." &&
        revisionB1.approvalRequirement === "document_evidence" &&
        revisionB1.contentDigest !== revisionA1.contentDigest,
      `quote B v2 template mismatch: ${JSON.stringify(quoteB)}`,
    );
    const pdfB1Url = `/api/v1/quotes/${quoteB.id}/revisions/${revisionB1.id}/pdf`;
    const pdfB1 = await rawReq(base, pdfB1Url, { cookie: ownerCookie });
    const digestB1 = sha256HexBytes(pdfB1.bytes);
    check(
      pdfB1.status === 200 &&
        !bytesEqual(pdfB1.bytes, pdfA1.bytes) &&
        digestB1 !== digestA1 &&
        pdfB1.text.includes("Advisory Proposal Revised") &&
        pdfB1.text.includes("Revised introduction for current engagements.") &&
        pdfB1.text.includes("Revised confidential footer.") &&
        pdfB1.text.includes("Revised payment terms within 30 days.") &&
        pdfB1.text.includes("Advisory implementation") &&
        pdfB1.text.includes("Total: 2000.00 USD") &&
        pdfB1.text.includes(`Revision content digest: ${revisionB1.contentDigest}`) &&
        pdfB1.text.includes("Approval requirement: document_evidence") &&
        pdfB1.text.includes("Accepted document evidence required for approval"),
      `PDF B1 mismatch: ${pdfB1.text.slice(0, 700)}`,
    );
    const sendB1 = await req(base, `/api/v1/quotes/${quoteB.id}/revisions/${revisionB1.id}/send`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(sendB1.status === 200, `send B1 failed: ${sendB1.text}`);
    quoteSendResponseSchema.parse(sendB1.json);
    const portalPdfB1 = await rawReq(base, `/api/v1/portal/quote-revisions/${revisionB1.id}/pdf`, {
      cookie: customerA.cookie,
    });
    check(
      portalPdfB1.status === 200 &&
        bytesEqual(portalPdfB1.bytes, pdfB1.bytes) &&
        portalPdfB1.response.headers.get("x-quote-revision-digest") === revisionB1.contentDigest &&
        portalPdfB1.response.headers.get("x-quote-pdf-digest") === digestB1,
      `portal B1 PDF mismatch: ${portalPdfB1.text.slice(0, 300)}`,
    );

    const quoteBRev2Res = await req(base, `/api/v1/quotes/${quoteB.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        lines: [
          { description: "Expanded advisory retainer", quantity: 1, unitPriceMinor: 250_000 },
        ],
        validUntil: Date.now() + 30 * 86_400_000,
        terms: "Revision two terms apply.",
      },
    });
    check(quoteBRev2Res.status === 201, `quote B rev2 failed: ${quoteBRev2Res.text}`);
    const quoteBAfterRev2 = quoteResponseSchema.parse(quoteBRev2Res.json).quote;
    const revisionB2 = quoteBAfterRev2.revisions.find((revision) => revision.number === 2);
    check(
      revisionB2 !== undefined &&
        revisionB2.state === "draft" &&
        revisionB2.totalMinor === 250_000 &&
        revisionB2.terms === "Revision two terms apply." &&
        revisionB2.templateId === template1.id &&
        revisionB2.templateSnapshot?.version === 2 &&
        revisionB2.approvalRequirement === "document_evidence" &&
        revisionB2.contentDigest !== revisionB1.contentDigest,
      `quote B rev2 inheritance mismatch: ${JSON.stringify(quoteBAfterRev2)}`,
    );
    const pdfB2Url = `/api/v1/quotes/${quoteB.id}/revisions/${revisionB2.id}/pdf`;
    const pdfB2 = await rawReq(base, pdfB2Url, { cookie: ownerCookie });
    const digestB2 = sha256HexBytes(pdfB2.bytes);
    check(
      pdfB2.status === 200 &&
        !bytesEqual(pdfB2.bytes, pdfB1.bytes) &&
        digestB2 !== digestB1 &&
        pdfB2.text.includes("Advisory Proposal Revised") &&
        pdfB2.text.includes("Expanded advisory retainer") &&
        pdfB2.text.includes("Revision two terms apply.") &&
        pdfB2.text.includes("Total: 2500.00 USD") &&
        pdfB2.text.includes(`Revision content digest: ${revisionB2.contentDigest}`),
      `PDF B2 mismatch: ${pdfB2.text.slice(0, 700)}`,
    );
    const pdfCountAfterB2 = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM quote_pdf",
    );
    check(Number(pdfCountAfterB2[0]?.count) === 3, "expected 3 stored quote PDFs");
    const sendB2 = await req(base, `/api/v1/quotes/${quoteB.id}/revisions/${revisionB2.id}/send`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(sendB2.status === 200, `send B2 failed: ${sendB2.text}`);
    quoteSendResponseSchema.parse(sendB2.json);
    const portalBAfterSupersede = portalQuotesResponseSchema.parse(
      (await req(base, "/api/v1/portal/quotes", { cookie: customerA.cookie })).json,
    );
    const portalQuoteB = portalBAfterSupersede.quotes.find((entry) => entry.id === quoteB.id);
    const portalBRev1 = portalQuoteB?.revisions.find((revision) => revision.id === revisionB1.id);
    const portalBRev2 = portalQuoteB?.revisions.find((revision) => revision.id === revisionB2.id);
    const portalOldPdfB1 = await rawReq(
      base,
      `/api/v1/portal/quote-revisions/${revisionB1.id}/pdf`,
      { cookie: customerA.cookie },
    );
    const portalNewPdfB2 = await rawReq(
      base,
      `/api/v1/portal/quote-revisions/${revisionB2.id}/pdf`,
      { cookie: customerA.cookie },
    );
    check(
      portalQuoteB !== undefined &&
        portalBRev1?.state === "superseded" &&
        portalBRev1.templateSnapshot?.version === 2 &&
        portalBRev2?.state === "sent" &&
        portalBRev2.templateSnapshot?.version === 2 &&
        portalOldPdfB1.status === 200 &&
        bytesEqual(portalOldPdfB1.bytes, pdfB1.bytes) &&
        portalNewPdfB2.status === 200 &&
        bytesEqual(portalNewPdfB2.bytes, pdfB2.bytes),
      `portal superseded PDF mismatch: ${JSON.stringify({ portalQuoteB })}`,
    );
    pass(
      `M34.B-2 ${dialect}: private PDFs were stored outside public media with digest/revision headers, reused on repeat access, authorized per staff/portal contact, stayed frozen after template v2 changes, and distinct revisions/superseded links kept matching their reviewed content digests`,
    );

    // Configurable approval requirement: document_evidence on quote B, revision 2.
    expectError(
      await req(base, `/api/v1/quote-revisions/${revisionB2.id}/decision`, {
        method: "POST",
        cookie: customerA.cookie,
        body: { outcome: "accept" },
      }),
      409,
      "QUOTE_EVIDENCE_REQUIRED",
    );
    const decisionsBeforeEvidence = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM quote_decision",
    );
    check(Number(decisionsBeforeEvidence[0]?.count) === 0, "evidence requirement wrote a decision");

    const checklistRes = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contactA.id,
        ownerUserId: ownerId,
        items: [{ label: "Engagement letter", required: true, allowedTypes: ["application/pdf"] }],
      },
    });
    check(checklistRes.status === 201, `checklist failed: ${checklistRes.text}`);
    const checklist = documentChecklistCreateResponseSchema.parse(checklistRes.json).checklist;
    const checklistItem = checklist.items[0];
    check(checklistItem !== undefined, "checklist item missing");
    const evidencePdf = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Dialect (${dialect}-m34b-evidence) >>\nendobj\n%%EOF\n`,
    );
    const uploadEvidence = await rawReq(
      base,
      `/api/v1/portal/document-items/${checklistItem.id}/versions`,
      {
        method: "PUT",
        cookie: customerA.cookie,
        headers: {
          "content-type": "application/pdf",
          "x-document-filename": encodeURIComponent("engagement-letter.pdf"),
        },
        bytes: evidencePdf,
      },
    );
    check(uploadEvidence.status === 201, `evidence upload failed: ${uploadEvidence.text}`);
    const evidenceVersion = portalDocumentUploadResponseSchema.parse(uploadEvidence.json).version;
    runWorker();
    const evidenceReview = await req(
      base,
      `/api/v1/document-versions/${evidenceVersion.id}/review`,
      { method: "POST", cookie: ownerCookie, body: { decision: "accept" } },
    );
    check(evidenceReview.status === 200, `evidence review failed: ${evidenceReview.text}`);
    documentVersionReviewResponseSchema.parse(evidenceReview.json);

    const acceptBRes = await req(base, `/api/v1/quote-revisions/${revisionB2.id}/decision`, {
      method: "POST",
      cookie: customerA.cookie,
      body: { outcome: "accept", evidenceId: evidenceVersion.id },
    });
    check(acceptBRes.status === 200, `accept B2 with evidence failed: ${acceptBRes.text}`);
    const acceptedB = quoteDecisionResponseSchema.parse(acceptBRes.json);
    check(
      acceptedB.status === "accepted" &&
        acceptedB.replayed === false &&
        acceptedB.receipt.evidenceId === evidenceVersion.id &&
        acceptedB.receipt.revisionDigest === revisionB2.contentDigest,
      `accept B2 receipt mismatch: ${JSON.stringify(acceptedB)}`,
    );

    const quoteCRes = await req(base, "/api/v1/quotes", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contactA.id,
        currency: "USD",
        lines: [{ description: "Short advisory call", quantity: 1, unitPriceMinor: 50_000 }],
        templateId: template1.id,
        approvalRequirement: "none",
      },
    });
    check(quoteCRes.status === 201, `quote C create failed: ${quoteCRes.text}`);
    const quoteC = quoteResponseSchema.parse(quoteCRes.json).quote;
    const revisionC1 = quoteC.revisions.find((revision) => revision.number === 1);
    check(
      revisionC1?.templateSnapshot?.version === 2 &&
        revisionC1.approvalRequirement === "none" &&
        revisionC1.totalMinor === 50_000,
      `quote C override mismatch: ${JSON.stringify(quoteC)}`,
    );
    const sendC = await req(base, `/api/v1/quotes/${quoteC.id}/revisions/${revisionC1.id}/send`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(sendC.status === 200, `send C failed: ${sendC.text}`);
    quoteSendResponseSchema.parse(sendC.json);
    const acceptCRes = await req(base, `/api/v1/quote-revisions/${revisionC1.id}/decision`, {
      method: "POST",
      cookie: customerA.cookie,
      body: { outcome: "accept" },
    });
    check(acceptCRes.status === 200, `accept C without evidence failed: ${acceptCRes.text}`);
    const acceptedC = quoteDecisionResponseSchema.parse(acceptCRes.json);
    check(
      acceptedC.status === "accepted" && acceptedC.receipt.evidenceId === null,
      `accept C receipt mismatch: ${JSON.stringify(acceptedC)}`,
    );

    const sendA = await req(base, `/api/v1/quotes/${quoteA.id}/revisions/${revisionA1.id}/send`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(sendA.status === 200, `send A failed: ${sendA.text}`);
    const sentA = quoteSendResponseSchema.parse(sendA.json);
    const portalPdfA = await rawReq(base, `/api/v1/portal/quote-revisions/${revisionA1.id}/pdf`, {
      cookie: customerA.cookie,
    });
    expectError(
      await req(base, `/api/v1/quote-revisions/${revisionA1.id}/decision`, {
        method: "POST",
        cookie: customerA.cookie,
        headers: { "x-quote-approval-token": sentA.approvalToken },
        body: { outcome: "accept" },
      }),
      409,
      "QUOTE_EVIDENCE_REQUIRED",
    );
    expectError(
      await req(base, `/api/v1/quote-revisions/${revisionA1.id}/decision`, {
        method: "POST",
        cookie: customerA.cookie,
        headers: { "x-quote-approval-token": sentA.approvalToken },
        body: { outcome: "accept", evidenceId: evidenceVersion.id },
      }),
      409,
      "QUOTE_SIGNATURE_EVIDENCE_REQUIRED",
    );
    const decisionCountBeforeSign = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM quote_decision",
    );
    check(
      Number(decisionCountBeforeSign[0]?.count) === 2,
      "failed requirement checks wrote a decision",
    );
    const signEvidence = await req(
      base,
      `/api/v1/portal/document-versions/${evidenceVersion.id}/signatures`,
      {
        method: "POST",
        cookie: customerA.cookie,
        body: {
          versionNumber: evidenceVersion.number,
          digest: evidenceVersion.digest,
          intent: "sign_document",
          statement: "I explicitly sign the engagement letter for the advisory proposal.",
        },
      },
    );
    check(signEvidence.status === 201, `evidence signature failed: ${signEvidence.text}`);
    documentSignatureCreateResponseSchema.parse(signEvidence.json);
    const acceptARes = await req(base, `/api/v1/quote-revisions/${revisionA1.id}/decision`, {
      method: "POST",
      cookie: customerA.cookie,
      headers: { "x-quote-approval-token": sentA.approvalToken },
      body: { outcome: "accept", evidenceId: evidenceVersion.id },
    });
    check(acceptARes.status === 200, `accept A with signed evidence failed: ${acceptARes.text}`);
    const acceptedA = quoteDecisionResponseSchema.parse(acceptARes.json);
    const portalPdfAAfterAccept = await rawReq(
      base,
      `/api/v1/portal/quote-revisions/${revisionA1.id}/pdf`,
      { cookie: customerA.cookie },
    );
    check(
      acceptedA.status === "accepted" &&
        acceptedA.replayed === false &&
        acceptedA.receipt.evidenceId === evidenceVersion.id &&
        acceptedA.receipt.revisionDigest === revisionA1.contentDigest &&
        portalPdfA.status === 200 &&
        bytesEqual(portalPdfA.bytes, pdfA1.bytes) &&
        portalPdfAAfterAccept.status === 200 &&
        bytesEqual(portalPdfAAfterAccept.bytes, pdfA1.bytes),
      `signed accept/A PDF mismatch: ${JSON.stringify({ acceptedA, portalPdfAStatus: portalPdfA.status })}`,
    );

    const finalTemplate = await db.inspector.query<{
      count: number | string;
      version: number | string;
    }>("SELECT COUNT(*) AS count, MAX(version) AS version FROM quote_template");
    const finalQuotes = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM quote",
    );
    const finalRevisions = await db.inspector.query<{
      id: string;
      state: string;
      approval_requirement: string;
      template_snapshot: unknown;
      content_digest: string;
    }>(
      "SELECT id, state, approval_requirement, template_snapshot, content_digest FROM quote_revision ORDER BY created_at ASC, id ASC",
    );
    const finalDecisions = await db.inspector.query<{
      revision_id: string;
      outcome: string;
      evidence_id: string | null;
      revision_digest: string;
    }>(
      "SELECT revision_id, outcome, evidence_id, revision_digest FROM quote_decision ORDER BY revision_id ASC",
    );
    const finalPdfs = await db.inspector.query<{
      revision_id: string;
      revision_digest: string;
      template_version: number | string | null;
      approval_requirement: string;
      blob_key: string;
      digest: string;
    }>(
      "SELECT revision_id, revision_digest, template_version, approval_requirement, blob_key, digest FROM quote_pdf ORDER BY revision_id ASC",
    );
    const pdfIntegrityChecks: boolean[] = [];
    for (const row of finalPdfs) {
      const bytes = await storage.getObject(row.blob_key);
      pdfIntegrityChecks.push(
        row.blob_key === `quotes/${row.revision_id}/${row.digest}.pdf` &&
          sha256HexBytes(bytes) === row.digest &&
          bytes[0] === 0x25 &&
          bytes[1] === 0x50 &&
          bytes[2] === 0x44 &&
          bytes[3] === 0x46,
      );
    }
    const auditCountsRows = await db.inspector.query<{ action: string; count: number | string }>(
      "SELECT action, COUNT(*) AS count FROM audit WHERE action LIKE 'quote.%' GROUP BY action",
    );
    const auditCounts = new Map(
      auditCountsRows.map((row) => [row.action, Number(row.count)] as const),
    );
    const quoteAuditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'quote.%'",
    );
    const quoteOutboxRows = await db.inspector.query<{
      aggregate_type: string;
      aggregate_id: string;
      stream_sequence: number | string;
      event_type: string;
      payload: unknown;
    }>(
      "SELECT aggregate_type, aggregate_id, stream_sequence, event_type, payload FROM outbox WHERE event_type = 'quote.accepted'",
    );
    const auditText = JSON.stringify(quoteAuditRows);
    const outboxText = JSON.stringify(quoteOutboxRows);
    const revisionsBySnapshot = finalRevisions.map((row) => ({
      ...row,
      template_snapshot: parseJson<Record<string, unknown>>(row.template_snapshot),
    }));
    check(
      Number(finalTemplate[0]?.count) === 1 &&
        Number(finalTemplate[0]?.version) === 2 &&
        Number(finalQuotes[0]?.count) === 3 &&
        finalRevisions.length === 4 &&
        revisionsBySnapshot.some(
          (row) =>
            row.id === revisionA1.id &&
            row.state === "accepted" &&
            row.approval_requirement === "signed_document_evidence" &&
            row.template_snapshot.version === 1 &&
            row.template_snapshot.title === "Advisory Proposal",
        ) &&
        revisionsBySnapshot.some(
          (row) =>
            row.id === revisionB1.id &&
            row.state === "superseded" &&
            row.approval_requirement === "document_evidence" &&
            row.template_snapshot.version === 2,
        ) &&
        revisionsBySnapshot.some(
          (row) =>
            row.id === revisionB2.id &&
            row.state === "accepted" &&
            row.approval_requirement === "document_evidence" &&
            row.template_snapshot.version === 2,
        ) &&
        revisionsBySnapshot.some(
          (row) =>
            row.id === revisionC1.id &&
            row.state === "accepted" &&
            row.approval_requirement === "none" &&
            row.template_snapshot.version === 2,
        ) &&
        finalDecisions.length === 3 &&
        finalDecisions.every((row) => row.outcome === "accepted") &&
        finalDecisions.some(
          (row) =>
            row.revision_id === revisionA1.id &&
            row.evidence_id === evidenceVersion.id &&
            row.revision_digest === revisionA1.contentDigest,
        ) &&
        finalDecisions.some(
          (row) =>
            row.revision_id === revisionB2.id &&
            row.evidence_id === evidenceVersion.id &&
            row.revision_digest === revisionB2.contentDigest,
        ) &&
        finalDecisions.some(
          (row) =>
            row.revision_id === revisionC1.id &&
            row.evidence_id === null &&
            row.revision_digest === revisionC1.contentDigest,
        ) &&
        finalPdfs.length === 3 &&
        finalPdfs.every(
          (row) =>
            row.revision_digest ===
            finalRevisions.find((revision) => revision.id === row.revision_id)?.content_digest,
        ) &&
        finalPdfs.some(
          (row) =>
            row.revision_id === revisionA1.id &&
            row.revision_digest === revisionA1.contentDigest &&
            Number(row.template_version) === 1 &&
            row.approval_requirement === "signed_document_evidence",
        ) &&
        finalPdfs.some(
          (row) =>
            row.revision_id === revisionB1.id &&
            row.revision_digest === revisionB1.contentDigest &&
            Number(row.template_version) === 2 &&
            row.approval_requirement === "document_evidence",
        ) &&
        finalPdfs.some(
          (row) =>
            row.revision_id === revisionB2.id &&
            row.revision_digest === revisionB2.contentDigest &&
            Number(row.template_version) === 2 &&
            row.approval_requirement === "document_evidence",
        ) &&
        pdfIntegrityChecks.length === 3 &&
        pdfIntegrityChecks.every(Boolean) &&
        auditCounts.get("quote.template_created") === 1 &&
        auditCounts.get("quote.template_updated") === 1 &&
        auditCounts.get("quote.created") === 3 &&
        auditCounts.get("quote.revision_created") === 1 &&
        auditCounts.get("quote.revision_sent") === 4 &&
        auditCounts.get("quote.decision_recorded") === 3 &&
        auditCounts.get("quote.pdf_exported") === 3 &&
        (auditCounts.get("quote.pdf_downloaded") ?? 0) >= 8 &&
        quoteOutboxRows.length === 3 &&
        quoteOutboxRows.every(
          (row) =>
            row.aggregate_type === "quote" &&
            Number(row.stream_sequence) === 1 &&
            parseJson<{ quoteId?: unknown; revisionId?: unknown }>(row.payload).revisionId !==
              undefined,
        ) &&
        !auditText.includes("Advisory Proposal") &&
        !auditText.includes("Prepared for your advisory engagement") &&
        !auditText.includes("Payment due within 14 days") &&
        !auditText.includes("Advisory sprint") &&
        !auditText.includes("I explicitly sign the engagement letter") &&
        !auditText.includes(customerA.email) &&
        !outboxText.includes("Advisory Proposal") &&
        !outboxText.includes("Payment due within 14 days") &&
        !outboxText.includes(customerA.email),
      `M34.B persistence/audit mismatch: ${JSON.stringify({
        finalTemplate,
        finalQuotes,
        finalRevisions,
        finalDecisions,
        finalPdfs,
        pdfIntegrityChecks,
        auditCounts: Object.fromEntries(auditCounts),
        quoteOutboxRows,
      })}`,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 86, "schema level 86 not recorded");
    pass(
      `M34.B-3 ${dialect}: configurable approval requirements required accepted evidence for document_evidence and customer M38.C signature evidence for signed_document_evidence, allowed a template-requirement override of none, and persisted frozen snapshots/qualifications/private PDFs/audit/outbox at schema 86`,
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
  process.stdout.write("M34.B checks passed\n");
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
