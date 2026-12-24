#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  crmIntakeResponseSchema,
  documentChecklistCreateResponseSchema,
  documentVersionReviewResponseSchema,
  locationResponseSchema,
  portalDocumentUploadResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalQuotesResponseSchema,
  quoteDecisionResponseSchema,
  quoteResponseSchema,
  quoteSendResponseSchema,
} from "@sbp/contracts";
import { sha256HexBytes } from "@sbp/core";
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
  process.env.M34A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m34a-"));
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
    const path = join(workDir, `m34a-${databaseCounter}.sqlite`);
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
  const name = `svc_m34a_${process.pid}_${databaseCounter}`;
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
        ? ["--dialect=sqlite", `--path=${db.env.SQLITE_PATH ?? ""}`, "--worker-id=m34a", "--once"]
        : ["--dialect=postgres", "--worker-id=m34a", "--once"];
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
    BETTER_AUTH_SECRET: `m34a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m34a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m34a-${dialect}@example.test`;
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
      const email = `${label}-m34a-${dialect}@example.test`;
      const signUp = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M34 ${label}` },
      });
      check(signUp.status === 200, `${label} signup failed: ${signUp.text}`);
      const user = (signUp.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} user id missing`);
      return { id: user.id, email, cookie: cookieHeader(signUp.response) };
    }
    const staff = await makeUser("staff");
    const customerA = await makeUser("customer-a");
    const customerB = await makeUser("customer-b");

    const staffRole = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "quote_sales", rules: [{ ability: "quotes.decide", scope: "installation" }] },
    });
    check(staffRole.status === 200, `quote role failed: ${staffRole.text}`);
    const staffGrant = await req(base, "/api/v1/roles/quote_sales/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staff.id, scopeKey: "installation", enabled: true },
    });
    check(staffGrant.status === 200, `quote grant failed: ${staffGrant.text}`);
    for (const customer of [customerA, customerB]) {
      const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: customer.id, scopeKey: "self", enabled: true },
      });
      check(portalGrant.status === 200, `portal grant failed: ${portalGrant.text}`);
    }

    // Authorization and SSR pages.
    expectError(await req(base, "/api/v1/quotes"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/quotes", { cookie: customerB.cookie }), 403, "FORBIDDEN");
    const adminPage = await req(base, "/admin/quotes");
    check(
      adminPage.status === 200 && adminPage.text.includes("Quotes and estimates"),
      `admin quotes page missing: ${adminPage.status}`,
    );
    const portalPage = await req(base, "/portal/quotes");
    check(
      portalPage.status === 200 && portalPage.text.includes("Quote approvals"),
      `portal quotes page missing: ${portalPage.status}`,
    );
    check(
      (await req(base, "/")).text.includes("/admin/quotes") &&
        (await req(base, "/portal")).text.includes("/portal/quotes"),
      "quotes navigation links missing",
    );

    async function intake(label: string, email: string) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Quote Client ${label}`,
          verifiedSubject: email,
          channels: [{ kind: "email", value: email }],
          source: "reception",
          activity: { sourceKey: `m34a-contact-${label}-${dialect}`, kind: "phone_enquiry" },
        },
      });
      check(response.status === 201, `contact ${label} failed: ${response.text}`);
      return crmIntakeResponseSchema.parse(response.json).contact;
    }
    const contactA = await intake("A", customerA.email);
    const contactB = await intake("B", customerB.email);
    async function linkPortal(contactId: string, customer: { cookie: string }) {
      const inviteResponse = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
      });
      check(inviteResponse.status === 201, `invite failed: ${inviteResponse.text}`);
      const invite = portalInviteCreateResponseSchema.parse(inviteResponse.json);
      const claimResponse = await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie: customer.cookie,
        body: { actionToken: invite.actionToken },
      });
      check(claimResponse.status === 201, `portal claim failed: ${claimResponse.text}`);
      return portalLinkClaimResponseSchema.parse(claimResponse.json).link;
    }
    await linkPortal(contactA.id, customerA);
    await linkPortal(contactB.id, customerB);

    // Catalog fixture for frozen-price proof and accepted document evidence.
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Quote Studio", zone: "UTC", address: { line1: "1 Main", city: "Metro" } },
        })
      ).json,
    ).location;
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Quote Services", position: 1 },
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
            title: "Initial service",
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

    const checklistResponse = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contactA.id,
        ownerUserId: ownerId,
        items: [{ label: "Signed scope", required: true, allowedTypes: ["application/pdf"] }],
      },
    });
    check(checklistResponse.status === 201, `checklist failed: ${checklistResponse.text}`);
    const checklist = documentChecklistCreateResponseSchema.parse(checklistResponse.json).checklist;
    const checklistItem = checklist.items[0];
    check(checklistItem !== undefined, "checklist item missing");
    const pdf = new TextEncoder().encode("%PDF-1.4\nM34 evidence scope\n%%EOF\n");
    const uploadResponse = await rawReq(
      base,
      `/api/v1/portal/document-items/${checklistItem.id}/versions`,
      {
        method: "PUT",
        cookie: customerA.cookie,
        headers: {
          "content-type": "application/pdf",
          "x-document-filename": encodeURIComponent("scope.pdf"),
        },
        bytes: pdf,
      },
    );
    check(uploadResponse.status === 201, `evidence upload failed: ${uploadResponse.text}`);
    const uploaded = portalDocumentUploadResponseSchema.parse(uploadResponse.json);
    runWorker();
    const evidenceReview = await req(
      base,
      `/api/v1/document-versions/${uploaded.version.id}/review`,
      { method: "POST", cookie: ownerCookie, body: { decision: "accept" } },
    );
    check(evidenceReview.status === 200, `evidence review failed: ${evidenceReview.text}`);
    documentVersionReviewResponseSchema.parse(evidenceReview.json);
    const evidenceId = uploaded.version.id;

    const validUntil = Date.now() + 7 * 24 * 60 * 60_000;
    const quoteResponse = await req(base, "/api/v1/quotes", {
      method: "POST",
      cookie: staff.cookie,
      body: {
        contactId: contactA.id,
        currency: "USD",
        lines: [
          { serviceId: service.id, locationId: location.id, quantity: 2 },
          {
            description: "Custom onboarding",
            quantity: 1,
            unitPriceMinor: 2500,
            adjustmentMinor: -500,
          },
        ],
        validUntil,
        terms: "Initial terms v1",
      },
    });
    check(quoteResponse.status === 201, `quote create failed: ${quoteResponse.text}`);
    const quote1 = quoteResponseSchema.parse(quoteResponse.json).quote;
    const r1 = quote1.revisions[0];
    check(
      quote1.status === "draft" &&
        quote1.currentRevisionId === null &&
        quote1.currentRevision === null &&
        r1?.number === 1 &&
        r1.state === "draft" &&
        r1.lines.length === 2 &&
        r1.lines[0]?.description === "Initial service" &&
        r1.lines[0]?.quantity === 2 &&
        r1.lines[0]?.unitPriceMinor === 5000 &&
        r1.lines[0]?.amountMinor === 10000 &&
        r1.lines[1]?.description === "Custom onboarding" &&
        r1.lines[1]?.unitPriceMinor === 2500 &&
        r1.lines[1]?.adjustmentMinor === -500 &&
        r1.lines[1]?.amountMinor === 2000 &&
        r1.totalMinor === 12000 &&
        r1.currency === "USD" &&
        r1.contentDigest.length === 64 &&
        quote1.decisions.length === 0,
      `quote1 create mismatch: ${JSON.stringify(quote1)}`,
    );
    expectError(
      await req(base, "/api/v1/quotes", {
        method: "POST",
        cookie: staff.cookie,
        body: {
          contactId: contactA.id,
          currency: "USD",
          lines: [{ serviceId: "missing-service", locationId: location.id, quantity: 1 }],
          validUntil,
          terms: "Bad line",
        },
      }),
      404,
      "QUOTE_SERVICE_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/quotes", {
        method: "POST",
        cookie: staff.cookie,
        body: {
          contactId: contactA.id,
          currency: "USD",
          lines: [
            { description: "Negative", quantity: 1, unitPriceMinor: 100, adjustmentMinor: -200 },
          ],
          validUntil,
          terms: "Bad line",
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    const auditCreated = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'quote.created'",
    );
    check(Number(auditCreated[0]?.count) === 1, "quote.created audit mismatch");
    pass(
      `M34.A-1 ${dialect}: quote authoring required quotes.decide, computed catalog/custom line amounts and totals server-side, froze descriptions and rejected unavailable or negative lines without side effects`,
    );

    // Revision lifecycle: send, supersede, expired link, final active revision.
    const send1Response = await req(base, `/api/v1/quotes/${quote1.id}/revisions/${r1.id}/send`, {
      method: "POST",
      cookie: staff.cookie,
      body: {},
    });
    check(send1Response.status === 200, `send1 failed: ${send1Response.text}`);
    const sent1 = quoteSendResponseSchema.parse(send1Response.json);
    const token1 = sent1.approvalToken;
    const token1Hash = sha256HexBytes(Buffer.from(token1, "utf8"));
    const tokenRows1 = await db.inspector.query<{
      state: string;
      approval_token_hash: string | null;
    }>("SELECT state, approval_token_hash FROM quote_revision WHERE id = ?", [r1.id]);
    check(
      sent1.quote.status === "sent" &&
        sent1.quote.currentRevisionId === r1.id &&
        sent1.revision.state === "sent" &&
        token1.length >= 32 &&
        sent1.approvalPath.includes("/portal/quotes?revision=") &&
        tokenRows1[0]?.approval_token_hash === token1Hash &&
        tokenRows1[0]?.state === "sent",
      `send1 mismatch: ${JSON.stringify({ sent1, tokenRows1 })}`,
    );
    const portalAfterSend1 = portalQuotesResponseSchema.parse(
      (await req(base, "/api/v1/portal/quotes", { cookie: customerA.cookie })).json,
    );
    const portalOther = portalQuotesResponseSchema.parse(
      (await req(base, "/api/v1/portal/quotes", { cookie: customerB.cookie })).json,
    );
    check(
      portalAfterSend1.quotes.length === 1 &&
        portalAfterSend1.quotes[0]?.status === "sent" &&
        portalAfterSend1.quotes[0]?.revisions.length === 1 &&
        portalAfterSend1.quotes[0]?.revisions[0]?.totalMinor === 12000 &&
        portalAfterSend1.quotes[0]?.revisions[0]?.terms === "Initial terms v1" &&
        portalOther.quotes.length === 0,
      `portal after send1 mismatch: ${JSON.stringify({ portalAfterSend1, portalOther })}`,
    );

    const revision2Response = await req(base, `/api/v1/quotes/${quote1.id}/revisions`, {
      method: "POST",
      cookie: staff.cookie,
      body: {
        lines: [{ serviceId: service.id, locationId: location.id, quantity: 3 }],
        validUntil,
        terms: "Revised terms v2",
      },
    });
    check(revision2Response.status === 201, `revision2 failed: ${revision2Response.text}`);
    const quoteAfterRev2 = quoteResponseSchema.parse(revision2Response.json).quote;
    const r2 = quoteAfterRev2.revisions.find((revision) => revision.number === 2);
    check(
      r2?.state === "draft" &&
        r2.totalMinor === 15000 &&
        quoteAfterRev2.currentRevisionId === r1.id &&
        quoteAfterRev2.status === "sent" &&
        portalQuotesResponseSchema.parse(
          (await req(base, "/api/v1/portal/quotes", { cookie: customerA.cookie })).json,
        ).quotes[0]?.revisions.length === 1,
      `draft revision leaked or wrong totals: ${JSON.stringify(quoteAfterRev2)}`,
    );
    const send2Response = await req(base, `/api/v1/quotes/${quote1.id}/revisions/${r2.id}/send`, {
      method: "POST",
      cookie: staff.cookie,
      body: {},
    });
    check(send2Response.status === 200, `send2 failed: ${send2Response.text}`);
    const sent2 = quoteSendResponseSchema.parse(send2Response.json);
    const supersededRows = await db.inspector.query<{
      id: string;
      state: string;
      approval_token_hash: string | null;
    }>(
      "SELECT id, state, approval_token_hash FROM quote_revision WHERE id IN (?, ?) ORDER BY number",
      [r1.id, r2.id],
    );
    const portalAfterSend2 = portalQuotesResponseSchema.parse(
      (await req(base, "/api/v1/portal/quotes", { cookie: customerA.cookie })).json,
    );
    check(
      sent2.quote.currentRevisionId === r2.id &&
        sent2.revision.state === "sent" &&
        supersededRows[0]?.state === "superseded" &&
        supersededRows[0]?.approval_token_hash === null &&
        supersededRows[1]?.state === "sent" &&
        portalAfterSend2.quotes[0]?.revisions.length === 2 &&
        portalAfterSend2.quotes[0]?.revisions.some((revision) => revision.state === "superseded"),
      `revision2 supersede mismatch: ${JSON.stringify({ supersededRows, portalAfterSend2 })}`,
    );
    expectError(
      await req(base, `/api/v1/quote-revisions/${r1.id}/decision`, {
        method: "POST",
        cookie: customerA.cookie,
        headers: { "x-quote-approval-token": token1 },
        body: { outcome: "accept" },
      }),
      409,
      "QUOTE_SUPERSEDED",
    );
    expectError(
      await req(base, `/api/v1/quote-revisions/${r2.id}/decision`, {
        method: "POST",
        cookie: customerA.cookie,
        headers: { "x-quote-approval-token": token1 },
        body: { outcome: "accept" },
      }),
      409,
      "QUOTE_APPROVAL_LINK_INVALID",
    );

    const revision3Response = await req(base, `/api/v1/quotes/${quote1.id}/revisions`, {
      method: "POST",
      cookie: staff.cookie,
      body: {
        lines: [{ description: "Expiring line", quantity: 1, unitPriceMinor: 1000 }],
        validUntil,
        terms: "Expiring terms v3",
      },
    });
    check(revision3Response.status === 201, `revision3 failed: ${revision3Response.text}`);
    const r3 = quoteResponseSchema
      .parse(revision3Response.json)
      .quote.revisions.find((revision) => revision.number === 3);
    check(r3 !== undefined, "revision3 missing");
    const send3 = await req(base, `/api/v1/quotes/${quote1.id}/revisions/${r3.id}/send`, {
      method: "POST",
      cookie: staff.cookie,
      body: {},
    });
    check(send3.status === 200, `send3 failed: ${send3.text}`);
    const token3 = quoteSendResponseSchema.parse(send3.json).approvalToken;
    await db.inspector.run("UPDATE quote_revision SET valid_until = ? WHERE id = ?", [
      Date.now() - 1000,
      r3.id,
    ]);
    const portalExpired = portalQuotesResponseSchema.parse(
      (await req(base, "/api/v1/portal/quotes", { cookie: customerA.cookie })).json,
    );
    check(
      portalExpired.quotes[0]?.status === "expired" &&
        portalExpired.quotes[0]?.revisions[0]?.id === r3.id &&
        portalExpired.quotes[0]?.revisions[0]?.state === "expired",
      `expired portal state mismatch: ${JSON.stringify(portalExpired)}`,
    );
    expectError(
      await req(base, `/api/v1/quote-revisions/${r3.id}/decision`, {
        method: "POST",
        cookie: customerA.cookie,
        headers: { "x-quote-approval-token": token3 },
        body: { outcome: "accept" },
      }),
      409,
      "QUOTE_EXPIRED",
    );
    const decisionCountAfterExpired = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM quote_decision",
    );
    check(Number(decisionCountAfterExpired[0]?.count) === 0, "expired revision wrote a decision");
    pass(
      `M34.A-2 ${dialect}: sent revisions froze content and token hashes, a new draft stayed hidden, superseding invalidated the prior revision/token, and expired links could not commit a decision`,
    );

    const revision4Response = await req(base, `/api/v1/quotes/${quote1.id}/revisions`, {
      method: "POST",
      cookie: staff.cookie,
      body: {
        lines: [{ serviceId: service.id, locationId: location.id, quantity: 2 }],
        validUntil,
        terms: "Final terms v4",
      },
    });
    check(revision4Response.status === 201, `revision4 failed: ${revision4Response.text}`);
    const r4 = quoteResponseSchema
      .parse(revision4Response.json)
      .quote.revisions.find((revision) => revision.number === 4);
    check(r4 !== undefined, "revision4 missing");
    const send4 = await req(base, `/api/v1/quotes/${quote1.id}/revisions/${r4.id}/send`, {
      method: "POST",
      cookie: staff.cookie,
      body: {},
    });
    check(send4.status === 200, `send4 failed: ${send4.text}`);
    const sent4 = quoteSendResponseSchema.parse(send4.json);
    const token4 = sent4.approvalToken;

    // Evidence validation and recipient decision.
    expectError(
      await req(base, `/api/v1/quote-revisions/${r4.id}/decision`, {
        method: "POST",
        cookie: customerB.cookie,
        body: { outcome: "accept" },
      }),
      403,
      "QUOTE_FORBIDDEN",
    );
    expectError(
      await req(base, `/api/v1/quote-revisions/${r4.id}/decision`, {
        method: "POST",
        cookie: customerA.cookie,
        body: { outcome: "accept", evidenceId: "missing-evidence" },
      }),
      400,
      "QUOTE_EVIDENCE_INVALID",
    );
    const decisionResponse = await req(base, `/api/v1/quote-revisions/${r4.id}/decision`, {
      method: "POST",
      cookie: customerA.cookie,
      headers: { "x-quote-approval-token": token4 },
      body: { outcome: "accept", evidenceId },
    });
    check(decisionResponse.status === 200, `decision failed: ${decisionResponse.text}`);
    const decided = quoteDecisionResponseSchema.parse(decisionResponse.json);
    const decisionRows = await db.inspector.query<{
      revision_id: string;
      quote_id: string;
      actor_key: string;
      outcome: string;
      evidence_id: string | null;
      revision_digest: string;
    }>(
      "SELECT revision_id, quote_id, actor_key, outcome, evidence_id, revision_digest FROM quote_decision",
    );
    const acceptEvents = await db.inspector.query<{
      aggregate_id: string;
      event_version: number | string;
      stream_sequence: number | string;
      payload: unknown;
    }>(
      "SELECT aggregate_id, event_version, stream_sequence, payload FROM outbox WHERE event_type = 'quote.accepted' ORDER BY stream_sequence",
    );
    check(
      decided.quoteId === quote1.id &&
        decided.status === "accepted" &&
        decided.replayed === false &&
        decided.receipt.revisionId === r4.id &&
        decided.receipt.outcome === "accepted" &&
        decided.receipt.actorKey === `user:${customerA.id}` &&
        decided.receipt.evidenceId === evidenceId &&
        decided.receipt.revisionDigest === r4.contentDigest &&
        decisionRows.length === 1 &&
        decisionRows[0]?.revision_id === r4.id &&
        decisionRows[0]?.outcome === "accepted" &&
        decisionRows[0]?.evidence_id === evidenceId &&
        decisionRows[0]?.revision_digest === r4.contentDigest &&
        acceptEvents.length === 1 &&
        acceptEvents[0]?.aggregate_id === quote1.id &&
        Number(acceptEvents[0]?.event_version) === 1 &&
        Number(acceptEvents[0]?.stream_sequence) === 1 &&
        (parseJson(acceptEvents[0]?.payload) as { quoteId?: string; revisionId?: string })
          .quoteId === quote1.id &&
        (parseJson(acceptEvents[0]?.payload) as { revisionId?: string }).revisionId === r4.id,
      `accepted decision mismatch: ${JSON.stringify({ decided, decisionRows, acceptEvents })}`,
    );
    const replayDecision = await req(base, `/api/v1/quote-revisions/${r4.id}/decision`, {
      method: "POST",
      cookie: customerA.cookie,
      body: { outcome: "accept" },
    });
    check(replayDecision.status === 200, `decision replay failed: ${replayDecision.text}`);
    const replayParsed = quoteDecisionResponseSchema.parse(replayDecision.json);
    check(
      replayParsed.replayed === true &&
        replayParsed.status === "accepted" &&
        replayParsed.receipt.revisionDigest === r4.contentDigest,
      `decision replay response mismatch: ${JSON.stringify(replayParsed)}`,
    );
    expectError(
      await req(base, `/api/v1/quote-revisions/${r4.id}/decision`, {
        method: "POST",
        cookie: customerA.cookie,
        body: { outcome: "decline" },
      }),
      409,
      "QUOTE_ALREADY_DECIDED",
    );
    expectError(
      await req(base, `/api/v1/quotes/${quote1.id}/revisions`, {
        method: "POST",
        cookie: staff.cookie,
        body: {
          lines: [{ description: "Amendment", quantity: 1, unitPriceMinor: 100 }],
          validUntil,
          terms: "Amendment",
        },
      }),
      409,
      "QUOTE_AMENDMENT_REQUIRED",
    );

    // Catalog edits after acceptance must not alter the approved quote.
    const catalogEdit = await req(base, `/api/v1/catalog/services/${service.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { title: "Edited service" },
    });
    check(catalogEdit.status === 200, `catalog title edit failed: ${catalogEdit.text}`);
    const offeringEdit = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${location.id}`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { amount: 9999, currency: "USD", visible: true },
      },
    );
    check(offeringEdit.status === 200, `offering edit failed: ${offeringEdit.text}`);
    const staffDetail = quoteResponseSchema.parse(
      (await req(base, `/api/v1/quotes/${quote1.id}`, { cookie: staff.cookie })).json,
    ).quote;
    const portalDetail = portalQuotesResponseSchema.parse(
      (await req(base, "/api/v1/portal/quotes", { cookie: customerA.cookie })).json,
    ).quotes[0];
    const frozen = staffDetail.revisions.find((revision) => revision.id === r4.id);
    const portalFrozen = portalDetail?.revisions.find((revision) => revision.id === r4.id);
    const decisionAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'quote.decision_recorded'",
    );
    const auditText = decisionAudit.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      staffDetail.status === "accepted" &&
        frozen?.lines[0]?.description === "Initial service" &&
        frozen.lines[0]?.unitPriceMinor === 5000 &&
        frozen.totalMinor === 10000 &&
        frozen.terms === "Final terms v4" &&
        frozen.contentDigest === r4.contentDigest &&
        portalFrozen?.lines[0]?.description === "Initial service" &&
        portalFrozen.totalMinor === 10000 &&
        decisionAudit.length === 1 &&
        !auditText.includes("Initial service") &&
        !auditText.includes("Final terms") &&
        !auditText.includes("scope.pdf"),
      `frozen accepted quote mismatch: ${JSON.stringify({ staffDetail, portalDetail, auditText })}`,
    );
    pass(
      `M34.A-3 ${dialect}: accepted revision bound evidence and digest, replay returned the same receipt without duplicate events, catalog edits left approved description/price/total unchanged, and amendments required a separate quote`,
    );

    // Concurrent accept/decline on a second quote produces exactly one decision.
    const quote2Response = await req(base, "/api/v1/quotes", {
      method: "POST",
      cookie: staff.cookie,
      body: {
        contactId: contactA.id,
        currency: "USD",
        lines: [{ description: "Race service", quantity: 1, unitPriceMinor: 500 }],
        validUntil,
        terms: "Race terms",
      },
    });
    check(quote2Response.status === 201, `quote2 failed: ${quote2Response.text}`);
    const quote2 = quoteResponseSchema.parse(quote2Response.json).quote;
    const q2r1 = quote2.revisions[0];
    check(q2r1 !== undefined, "quote2 revision missing");
    const q2send = await req(base, `/api/v1/quotes/${quote2.id}/revisions/${q2r1.id}/send`, {
      method: "POST",
      cookie: staff.cookie,
      body: {},
    });
    check(q2send.status === 200, `quote2 send failed: ${q2send.text}`);
    const [acceptRace, declineRace] = await Promise.all([
      req(base, `/api/v1/quote-revisions/${q2r1.id}/decision`, {
        method: "POST",
        cookie: customerA.cookie,
        body: { outcome: "accept" },
      }),
      req(base, `/api/v1/quote-revisions/${q2r1.id}/decision`, {
        method: "POST",
        cookie: customerA.cookie,
        body: { outcome: "decline" },
      }),
    ]);
    const raceResponses = [acceptRace, declineRace];
    const raceWinner = raceResponses.find((entry) => entry.status === 200);
    const raceLoser = raceResponses.find((entry) => entry.status === 409);
    check(
      raceWinner !== undefined && raceLoser !== undefined,
      `concurrent decision statuses mismatch: ${acceptRace.status} ${acceptRace.text} | ${declineRace.status} ${declineRace.text}`,
    );
    expectError(raceLoser, 409, "QUOTE_ALREADY_DECIDED");
    const raceReceipt = quoteDecisionResponseSchema.parse(raceWinner.json);
    const quote2Rows = await db.inspector.query<{
      count: number | string;
      outcome: string;
    }>("SELECT COUNT(*) AS count, MIN(outcome) AS outcome FROM quote_decision WHERE quote_id = ?", [
      quote2.id,
    ]);
    const quote2State = await db.inspector.query<{ status: string }>(
      "SELECT status FROM quote WHERE id = ?",
      [quote2.id],
    );
    const acceptEventCount = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'quote.accepted'",
    );
    const decisionAuditCount = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'quote.decision_recorded'",
    );
    const expectedOutbox = raceReceipt.receipt.outcome === "accepted" ? 2 : 1;
    const expectedStatus = raceReceipt.receipt.outcome === "accepted" ? "accepted" : "declined";
    check(
      Number(quote2Rows[0]?.count) === 1 &&
        quote2Rows[0]?.outcome === raceReceipt.receipt.outcome &&
        quote2State[0]?.status === expectedStatus &&
        Number(acceptEventCount[0]?.count) === expectedOutbox &&
        Number(decisionAuditCount[0]?.count) === 2,
      `concurrent decision invariant mismatch: ${JSON.stringify({ raceReceipt, quote2Rows, quote2State, acceptEventCount, decisionAuditCount })}`,
    );
    pass(
      `M34.A-4 ${dialect}: concurrent accept and decline on the same sent revision produced one decision (${raceReceipt.receipt.outcome}), one audit and expected accepted event count`,
    );

    const dbState = await db.inspector.query<{
      quotes: number | string;
      revisions: number | string;
      decisions: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM quote) AS quotes, (SELECT COUNT(*) FROM quote_revision) AS revisions, (SELECT COUNT(*) FROM quote_decision) AS decisions, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    check(
      Number(dbState[0]?.quotes) === 2 &&
        Number(dbState[0]?.revisions) === 5 &&
        Number(dbState[0]?.decisions) === 2 &&
        Number(dbState[0]?.schema_level) === 88,
      `quote DB invariants mismatch: ${JSON.stringify(dbState)}`,
    );
    pass(
      `M34.A-5 ${dialect}: DB rows (2 quotes, 5 revisions, 2 decisions), audit/outbox counts and schema level 88 verified`,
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
  process.stdout.write("M34.A checks passed\n");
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
