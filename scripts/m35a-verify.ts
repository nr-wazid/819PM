#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  crmIntakeResponseSchema,
  documentChecklistCreateResponseSchema,
  orderListResponseSchema,
  orderProgressResponseSchema,
  orderResponseSchema,
  orderTransitionResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalOrderResponseSchema,
  portalOrdersResponseSchema,
  quoteDecisionResponseSchema,
  quoteResponseSchema,
  quoteSendResponseSchema,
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
  process.env.M35A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m35a-"));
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
    const path = join(workDir, `m35a-${databaseCounter}.sqlite`);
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
  const name = `svc_m35a_${process.pid}_${databaseCounter}`;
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
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m35a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m35a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m35a-${dialect}@example.test`;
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
      const email = `${label}-m35a-${dialect}@example.test`;
      const res = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M35 ${label}` },
      });
      check(res.status === 200, `${label} signup failed: ${res.text}`);
      const user = (res.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} id missing`);
      return { id: user.id, email, cookie: cookieHeader(res.response) };
    }
    const staff = await makeUser("staff");
    const customerA = await makeUser("customer-a");
    const customerB = await makeUser("customer-b");
    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "order_ops", rules: [{ ability: "orders.advance", scope: "installation" }] },
    });
    check(role.status === 200, `order role failed: ${role.text}`);
    const grant = await req(base, "/api/v1/roles/order_ops/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staff.id, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `order grant failed: ${grant.text}`);
    for (const customer of [customerA, customerB]) {
      const pg = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: customer.id, scopeKey: "self", enabled: true },
      });
      check(pg.status === 200, `portal grant failed: ${pg.text}`);
    }
    expectError(await req(base, "/api/v1/orders"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/orders", { cookie: customerB.cookie }), 403, "FORBIDDEN");
    check(
      (await req(base, "/admin/orders")).text.includes("Service orders") &&
        (await req(base, "/portal/orders")).text.includes("Service progress") &&
        (await req(base, "/")).text.includes("/admin/orders") &&
        (await req(base, "/portal")).text.includes("/portal/orders"),
      "orders pages or navigation missing",
    );

    async function intake(label: string, email: string) {
      const res = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Order Client ${label}`,
          verifiedSubject: email,
          channels: [{ kind: "email", value: email }],
          source: "reception",
          activity: { sourceKey: `m35a-contact-${label}-${dialect}`, kind: "phone_enquiry" },
        },
      });
      check(res.status === 201, `contact ${label} failed: ${res.text}`);
      return crmIntakeResponseSchema.parse(res.json).contact;
    }
    const contactA = await intake("A", customerA.email);
    const contactB = await intake("B", customerB.email);
    async function linkPortal(contactId: string, customer: { cookie: string }) {
      const inviteRes = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
      });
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

    // M35-1: quote acceptance creates exactly one order with original terms.
    const validUntil = Date.now() + 7 * 24 * 60 * 60_000;
    const quoteRes = await req(base, "/api/v1/quotes", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contactA.id,
        currency: "USD",
        lines: [{ description: "Discovery package", quantity: 1, unitPriceMinor: 10000 }],
        validUntil,
        terms: "Original quoted terms",
      },
    });
    check(quoteRes.status === 201, `quote create failed: ${quoteRes.text}`);
    const quote = quoteResponseSchema.parse(quoteRes.json).quote;
    const qr1 = quote.revisions[0];
    check(qr1 !== undefined, "quote revision missing");
    const sendRes = await req(base, `/api/v1/quotes/${quote.id}/revisions/${qr1.id}/send`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(sendRes.status === 200, `quote send failed: ${sendRes.text}`);
    quoteSendResponseSchema.parse(sendRes.json);
    const acceptRes = await req(base, `/api/v1/quote-revisions/${qr1.id}/decision`, {
      method: "POST",
      cookie: customerA.cookie,
      body: { outcome: "accept" },
    });
    check(acceptRes.status === 200, `quote accept failed: ${acceptRes.text}`);
    quoteDecisionResponseSchema.parse(acceptRes.json);
    const replayAccept = await req(base, `/api/v1/quote-revisions/${qr1.id}/decision`, {
      method: "POST",
      cookie: customerA.cookie,
      body: { outcome: "accept" },
    });
    check(
      replayAccept.status === 200 && quoteDecisionResponseSchema.parse(replayAccept.json).replayed,
      "quote decision replay failed",
    );
    const ordersAfterQuote = orderListResponseSchema.parse(
      (await req(base, "/api/v1/orders", { cookie: ownerCookie })).json,
    ).orders;
    const orderA = ordersAfterQuote[0];
    check(
      ordersAfterQuote.length === 1 &&
        orderA?.sourceKey === `quote:${quote.id}:${qr1.id}` &&
        orderA.contactId === contactA.id &&
        orderA.assignedUserId === ownerId &&
        orderA.state === "planned" &&
        orderA.version === 1 &&
        orderA.agreement.type === "quote" &&
        orderA.agreement.quoteId === quote.id &&
        orderA.agreement.revisionId === qr1.id &&
        orderA.agreement.revisionDigest === qr1.contentDigest &&
        orderA.agreement.totalMinor === 10000 &&
        orderA.agreement.currency === "USD" &&
        orderA.agreement.terms === "Original quoted terms" &&
        orderA.milestones.length === 1 &&
        orderA.milestones[0]?.title === "Kickoff" &&
        orderA.milestones[0]?.required === true &&
        orderA.milestones[0]?.customerVisible === true &&
        orderA.history.length === 1 &&
        orderA.history[0]?.kind === "created",
      `quote order mismatch: ${JSON.stringify({ ordersAfterQuote })}`,
    );
    const quoteOrderCount = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM service_order WHERE source_key = ?",
      [`quote:${quote.id}:${qr1.id}`],
    );
    check(Number(quoteOrderCount[0]?.count) === 1, "quote replay duplicated order");
    pass(
      `M35.A-1 ${dialect}: quote acceptance (including replay) created one planned order assigned to the quote author with the frozen agreement snapshot, digest and default Kickoff milestone`,
    );

    // Direct order with milestones and document checklist.
    const checklistRes = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contactB.id,
        ownerUserId: ownerId,
        items: [{ label: "Signed contract", required: true, allowedTypes: ["application/pdf"] }],
      },
    });
    check(checklistRes.status === 201, `checklist failed: ${checklistRes.text}`);
    const checklist = documentChecklistCreateResponseSchema.parse(checklistRes.json).checklist;
    const directOrderBody = {
      sourceKey: `direct-${dialect}`,
      contactId: contactB.id,
      assignedUserId: staff.id,
      agreement: { type: "direct", description: "Monthly retainer" },
      checklistId: checklist.id,
      milestones: [
        { title: "Kickoff", required: true, customerVisible: true },
        { title: "Internal QA", required: true, customerVisible: false },
        { title: "Optional add-on", required: false, customerVisible: true },
      ],
    };
    const directRes = await req(base, "/api/v1/orders", {
      method: "POST",
      cookie: staff.cookie,
      body: directOrderBody,
    });
    check(directRes.status === 201, `direct order failed: ${directRes.text}`);
    const orderB = orderResponseSchema.parse(directRes.json).order;
    check(
      orderB.state === "planned" &&
        orderB.version === 1 &&
        orderB.checklistId === checklist.id &&
        orderB.milestones.length === 3 &&
        orderB.milestones.map((m) => m.position).join(",") === "0,1,2" &&
        orderB.portalPreview.milestones.map((m) => m.title).join(",") ===
          "Kickoff,Optional add-on" &&
        orderB.portalPreview.milestones.every((m) => !("required" in m)),
      `direct order mismatch: ${JSON.stringify(orderB)}`,
    );
    const replayDirect = await req(base, "/api/v1/orders", {
      method: "POST",
      cookie: staff.cookie,
      body: directOrderBody,
    });
    check(
      replayDirect.status === 200 &&
        orderResponseSchema.parse(replayDirect.json).order.id === orderB.id,
      "direct order sourceKey replay duplicated order",
    );
    const activateB = await req(base, `/api/v1/orders/${orderB.id}/transitions`, {
      method: "POST",
      cookie: staff.cookie,
      body: { target: "active" },
    });
    check(activateB.status === 200, `activate B failed: ${activateB.text}`);
    const activatedB = orderTransitionResponseSchema.parse(activateB.json);
    check(activatedB.state === "active" && activatedB.version === 2, "activate B state mismatch");
    const kickoffB = orderB.milestones.find((m) => m.title === "Kickoff");
    const internalB = orderB.milestones.find((m) => m.title === "Internal QA");
    check(kickoffB !== undefined && internalB !== undefined, "orderB milestones missing");
    const completeKickoffB = await req(
      base,
      `/api/v1/orders/${orderB.id}/milestones/${kickoffB.id}/complete`,
      { method: "POST", cookie: staff.cookie, body: {} },
    );
    check(completeKickoffB.status === 200, `complete Kickoff B failed: ${completeKickoffB.text}`);
    const replayKickoffB = await req(
      base,
      `/api/v1/orders/${orderB.id}/milestones/${kickoffB.id}/complete`,
      { method: "POST", cookie: staff.cookie, body: {} },
    );
    check(replayKickoffB.status === 200, "milestone replay failed");
    const completedAttempt = await req(base, `/api/v1/orders/${orderB.id}/transitions`, {
      method: "POST",
      cookie: staff.cookie,
      body: { target: "completed" },
    });
    expectError(completedAttempt, 409, "ORDER_MILESTONE_INCOMPLETE");
    check(
      completedAttempt.text.includes("Internal QA"),
      `incomplete milestone error did not name milestone: ${completedAttempt.text}`,
    );
    const orderBAfterBlock = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${orderB.id}`, { cookie: staff.cookie })).json,
    ).order;
    check(
      orderBAfterBlock.state === "active" &&
        orderBAfterBlock.version === activatedB.version + 1 &&
        orderBAfterBlock.history.filter((h) => h.kind === "milestone_completed").length === 1,
      `blocked completion mutated order: ${JSON.stringify(orderBAfterBlock)}`,
    );
    pass(
      `M35.A-2 ${dialect}: direct order replay stayed single, milestone completion was idempotent, and completing with unmet required milestone named "Internal QA" without changing state/version`,
    );

    // Quote order progress, portal projection, completion event and reopen history.
    const kickoffA = orderA.milestones[0];
    check(kickoffA !== undefined, "orderA milestone missing");
    const completeA = await req(
      base,
      `/api/v1/orders/${orderA.id}/milestones/${kickoffA.id}/complete`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(completeA.status === 200, `complete A milestone failed: ${completeA.text}`);
    for (const target of ["active", "waiting"]) {
      const tr = await req(base, `/api/v1/orders/${orderA.id}/transitions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { target },
      });
      check(tr.status === 200, `transition A ${target} failed: ${tr.text}`);
      orderTransitionResponseSchema.parse(tr.json);
    }
    const publicFactRes = await req(base, `/api/v1/orders/${orderA.id}/progress`, {
      method: "POST",
      cookie: ownerCookie,
      body: { summary: "Work started", public: true },
    });
    const privateFactRes = await req(base, `/api/v1/orders/${orderA.id}/progress`, {
      method: "POST",
      cookie: ownerCookie,
      body: { summary: "Internal risk note", public: false },
    });
    check(publicFactRes.status === 201 && privateFactRes.status === 201, "progress facts failed");
    const publicFact = orderProgressResponseSchema.parse(publicFactRes.json).fact;
    const privateFact = orderProgressResponseSchema.parse(privateFactRes.json).fact;
    check(
      publicFact.seq === 1 &&
        publicFact.public === true &&
        privateFact.seq === 2 &&
        privateFact.public === false,
      "progress fact sequencing mismatch",
    );
    const staffDetailA = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${orderA.id}`, { cookie: ownerCookie })).json,
    ).order;
    check(
      staffDetailA.progressFacts.length === 2 &&
        staffDetailA.portalPreview.progressFacts.length === 1 &&
        staffDetailA.portalPreview.progressFacts[0]?.summary === "Work started" &&
        !JSON.stringify(staffDetailA.portalPreview).includes("Internal risk note"),
      `portal preview leaked private fact: ${JSON.stringify(staffDetailA.portalPreview)}`,
    );
    const portalOrdersA = portalOrdersResponseSchema.parse(
      (await req(base, "/api/v1/portal/orders", { cookie: customerA.cookie })).json,
    ).orders;
    const portalOrdersB = portalOrdersResponseSchema.parse(
      (await req(base, "/api/v1/portal/orders", { cookie: customerB.cookie })).json,
    ).orders;
    check(
      portalOrdersA.length === 1 &&
        portalOrdersA[0]?.id === orderA.id &&
        portalOrdersA[0]?.state === "waiting" &&
        portalOrdersA[0]?.progressFacts.length === 1 &&
        portalOrdersA[0]?.progressFacts[0]?.summary === "Work started" &&
        !JSON.stringify(portalOrdersA).includes("Internal risk note") &&
        portalOrdersB.length === 1 &&
        portalOrdersB[0]?.id === orderB.id &&
        portalOrdersB[0]?.milestones.map((m) => m.title).join(",") === "Kickoff,Optional add-on" &&
        !JSON.stringify(portalOrdersB).includes("Internal QA"),
      `portal orders projection mismatch: ${JSON.stringify({ portalOrdersA, portalOrdersB })}`,
    );
    expectError(
      await req(base, `/api/v1/portal/orders/${orderA.id}`, { cookie: customerB.cookie }),
      404,
      "ORDER_NOT_FOUND",
    );
    const portalDetailA = portalOrderResponseSchema.parse(
      (await req(base, `/api/v1/portal/orders/${orderA.id}`, { cookie: customerA.cookie })).json,
    ).order;
    check(
      portalDetailA.id === orderA.id &&
        portalDetailA.milestones.length === 1 &&
        portalDetailA.progressFacts.length === 1,
      "portal order detail mismatch",
    );
    const completeOrderA = await req(base, `/api/v1/orders/${orderA.id}/transitions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "completed" },
    });
    check(completeOrderA.status === 200, `complete A failed: ${completeOrderA.text}`);
    const completedA = orderTransitionResponseSchema.parse(completeOrderA.json);
    const completedOutbox = await db.inspector.query<{
      aggregate_id: string;
      event_version: number | string;
      payload: unknown;
    }>(
      "SELECT aggregate_id, event_version, payload FROM outbox WHERE event_type = 'order.completed'",
    );
    check(
      completedA.state === "completed" &&
        completedOutbox.length === 1 &&
        completedOutbox[0]?.aggregate_id === orderA.id &&
        Number(completedOutbox[0]?.event_version) === 1 &&
        (parseJson(completedOutbox[0]?.payload) as { orderId?: string }).orderId === orderA.id &&
        (parseJson(completedOutbox[0]?.payload) as { version?: number }).version ===
          completedA.version,
      `order completion event mismatch: ${JSON.stringify({ completedA, completedOutbox })}`,
    );
    expectError(
      await req(base, `/api/v1/orders/${orderA.id}/transitions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { target: "active" },
      }),
      400,
      "ORDER_REASON_REQUIRED",
    );
    const reopenA = await req(base, `/api/v1/orders/${orderA.id}/transitions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", reason: "Customer requested extra work" },
    });
    check(reopenA.status === 200, `reopen A failed: ${reopenA.text}`);
    const reopenedA = orderTransitionResponseSchema.parse(reopenA.json);
    const reopenedDetail = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${orderA.id}`, { cookie: ownerCookie })).json,
    ).order;
    const portalReopened = portalOrdersResponseSchema.parse(
      (await req(base, "/api/v1/portal/orders", { cookie: customerA.cookie })).json,
    ).orders[0];
    check(
      reopenedA.state === "active" &&
        reopenedA.version === completedA.version + 1 &&
        reopenedDetail.milestones[0]?.completedAt !== null &&
        reopenedDetail.history.some(
          (h) => h.kind === "transitioned" && h.toState === "completed",
        ) &&
        reopenedDetail.history.some(
          (h) =>
            h.kind === "reopened" &&
            h.fromState === "completed" &&
            h.toState === "active" &&
            h.reason === "Customer requested extra work",
        ) &&
        reopenedDetail.portalPreview.progressFacts.length === 1 &&
        !JSON.stringify(portalReopened).includes("Internal risk note") &&
        portalReopened?.state === "active",
      `reopen history/projection mismatch: ${JSON.stringify({ reopenedA, reopenedDetail, portalReopened })}`,
    );
    pass(
      `M35.A-3 ${dialect}: private notes stayed off portal projections, public progress/milestones projected correctly, completion emitted one order.completed event, and reasoned reopen preserved completion history and milestone state`,
    );

    // Order B document checklist gate.
    const completeInternalB = await req(
      base,
      `/api/v1/orders/${orderB.id}/milestones/${internalB.id}/complete`,
      { method: "POST", cookie: staff.cookie, body: {} },
    );
    check(
      completeInternalB.status === 200,
      `complete Internal QA failed: ${completeInternalB.text}`,
    );
    const blockedByDocs = await req(base, `/api/v1/orders/${orderB.id}/transitions`, {
      method: "POST",
      cookie: staff.cookie,
      body: { target: "completed" },
    });
    expectError(blockedByDocs, 409, "ORDER_DOCUMENTS_INCOMPLETE");
    const orderBAfterDocs = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${orderB.id}`, { cookie: staff.cookie })).json,
    ).order;
    check(
      orderBAfterDocs.state === "active" &&
        orderBAfterDocs.history.filter((h) => h.kind === "milestone_completed").length === 2,
      `document gate mutated orderB: ${JSON.stringify(orderBAfterDocs)}`,
    );
    const auditChanges = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'order.%'",
    );
    const auditText = auditChanges.map((r) => JSON.stringify(parseJson(r.change))).join(" ");
    check(
      !auditText.includes("Work started") &&
        !auditText.includes("Internal risk note") &&
        !auditText.includes("Internal QA") &&
        !auditText.includes("Signed contract") &&
        auditChanges.filter((r) => r.action === "order.created").length === 2 &&
        auditChanges.filter((r) => r.action === "order.progress_recorded").length === 2,
      `order audit redaction/count mismatch: ${auditText}`,
    );
    const dbState = await db.inspector.query<{
      orders: number | string;
      milestones: number | string;
      facts: number | string;
      completed_events: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM service_order) AS orders, (SELECT COUNT(*) FROM service_order_milestone) AS milestones, (SELECT COUNT(*) FROM order_progress_fact) AS facts, (SELECT COUNT(*) FROM outbox WHERE event_type = 'order.completed') AS completed_events, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    check(
      Number(dbState[0]?.orders) === 2 &&
        Number(dbState[0]?.milestones) === 4 &&
        Number(dbState[0]?.facts) === 2 &&
        Number(dbState[0]?.completed_events) === 1 &&
        Number(dbState[0]?.schema_level) === 81,
      `order DB invariants mismatch: ${JSON.stringify(dbState)}`,
    );
    pass(
      `M35.A-4 ${dialect}: incomplete required document checklist blocked completion without mutation, audit kept notes/titles out, and DB counts/schema 81 verified`,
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
  process.stdout.write("M35.A checks passed\n");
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
