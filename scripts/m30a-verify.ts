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
  inboundResponseSchema,
  loyaltyAdjustmentResponseSchema,
  loyaltyLedgerResponseSchema,
  loyaltyProgramListResponseSchema,
  loyaltyProgramResponseSchema,
  loyaltyQualificationPreviewSchema,
  loyaltyRedeemResponseSchema,
  loyaltyRewardListResponseSchema,
  loyaltyRewardResponseSchema,
  orderResponseSchema,
  orderTransitionResponseSchema,
  paymentCreateResponseSchema,
  paymentRefundResponseSchema,
  paymentResponseSchema,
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
  process.env.M30A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m30a-"));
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
    const path = join(workDir, `m30a-${databaseCounter}.sqlite`);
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
  const name = `svc_m30a_${process.pid}_${databaseCounter}`;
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
  const providerSecret = "whsec_m30a_provider_secret_0123456789";
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m30a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m30a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m30a-${dialect}@example.test`;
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
      const email = `${label}-m30a-${dialect}@example.test`;
      const response = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M30 ${label}` },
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
        name: "loyalty_ops",
        rules: [{ ability: "loyalty.redeem", scope: "installation" }],
      },
    });
    check(role.status === 200, `loyalty role failed: ${role.text}`);
    const grant = await req(base, "/api/v1/roles/loyalty_ops/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staff.id, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `loyalty grant failed: ${grant.text}`);
    expectError(await req(base, "/api/v1/loyalty/programs"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/loyalty/programs", { cookie: viewer.cookie }),
      403,
      "FORBIDDEN",
    );
    const loyaltyPage = await req(base, "/admin/loyalty");
    check(
      loyaltyPage.status === 200 &&
        loyaltyPage.text.includes("Loyalty points") &&
        (await req(base, "/")).text.includes("/admin/loyalty"),
      "loyalty page or navigation missing",
    );

    const connectionRes = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "payments",
        provider: "test",
        label: "Loyalty refund test payments",
        config: { baseUrl: `http://127.0.0.1:${providerPort}`, paymentAccount: "acct_loyalty" },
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

    const customerEmail = `loyalty-customer-m30a-${dialect}@example.test`;
    const contactRes = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: `Loyalty Customer ${dialect}`,
        verifiedSubject: customerEmail,
        channels: [{ kind: "email", value: customerEmail }],
        source: "reception",
        activity: { sourceKey: `m30a-contact-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(contactRes.status === 201, `contact failed: ${contactRes.text}`);
    const contact = crmIntakeResponseSchema.parse(contactRes.json).contact;

    async function createProgram(body: Record<string, unknown>) {
      const response = await req(base, "/api/v1/loyalty/programs", {
        method: "POST",
        cookie: staff.cookie,
        body,
      });
      check(response.status === 201, `program create failed: ${response.text}`);
      return loyaltyProgramResponseSchema.parse(response.json).program;
    }
    async function activateProgram(programId: string) {
      const response = await req(base, `/api/v1/loyalty/programs/${programId}/activate`, {
        method: "POST",
        cookie: staff.cookie,
        body: {},
      });
      check(response.status === 200, `program activate failed: ${response.text}`);
      return loyaltyProgramResponseSchema.parse(response.json).program;
    }
    const program1 = await createProgram({
      version: 1,
      earnRules: { spendMinor: 100, points: 1, currency: "USD" },
      expiry: { mode: "never" },
    });
    check(
      !program1.active &&
        program1.version === 1 &&
        program1.earnRules.currency === "USD" &&
        program1.expiry.mode === "never",
      `program 1 mismatch: ${JSON.stringify(program1)}`,
    );
    expectError(
      await req(base, "/api/v1/loyalty/programs", {
        method: "POST",
        cookie: staff.cookie,
        body: {
          version: 1,
          earnRules: { spendMinor: 100, points: 1 },
          expiry: { mode: "never" },
        },
      }),
      409,
      "LOYALTY_PROGRAM_VERSION_EXISTS",
    );
    const activated1 = await activateProgram(program1.id);
    check(activated1.active, "program 1 not active");
    const program2 = await createProgram({
      version: 2,
      earnRules: { spendMinor: 200, points: 1, currency: "USD" },
      expiry: { mode: "days", days: 30 },
    });
    const programList = loyaltyProgramListResponseSchema.parse(
      (await req(base, "/api/v1/loyalty/programs", { cookie: staff.cookie })).json,
    ).programs;
    check(
      programList.length === 2 &&
        programList.filter((program) => program.active).length === 1 &&
        programList.find((program) => program.id === program1.id)?.active === true,
      `program list mismatch: ${JSON.stringify(programList)}`,
    );

    async function createOrder(key: string, totalMinor: number, currency: string) {
      const digest = createHash("sha256").update(`m30a-${key}-${dialect}`).digest("hex");
      const response = await req(base, "/api/v1/orders", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey: `m30a-${key}-${dialect}`,
          contactId: contact.id,
          assignedUserId: ownerId,
          agreement: {
            type: "direct",
            description: `Loyalty order ${key}`,
            currency,
            totalMinor,
            revisionDigest: digest,
          },
          milestones: [{ title: "Delivery", required: false, customerVisible: true }],
        },
      });
      check(response.status === 201, `order ${key} failed: ${response.text}`);
      return orderResponseSchema.parse(response.json).order;
    }
    async function transitionOrder(orderId: string, target: string, reason?: string) {
      const response = await req(base, `/api/v1/orders/${orderId}/transitions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { target, ...(reason ? { reason } : {}) },
      });
      check(response.status === 200, `order transition ${target} failed: ${response.text}`);
      return orderTransitionResponseSchema.parse(response.json);
    }
    async function getLedger() {
      const response = await req(base, `/api/v1/loyalty/contacts/${contact.id}`, {
        cookie: staff.cookie,
      });
      check(response.status === 200, `ledger failed: ${response.text}`);
      return loyaltyLedgerResponseSchema.parse(response.json);
    }

    const order1 = await createOrder("one", 60000, "USD");
    await transitionOrder(order1.id, "active");
    const complete1 = await transitionOrder(order1.id, "completed");
    check(complete1.state === "completed", "order 1 not completed");
    const ledgerAfter1 = await getLedger();
    const earn1 = ledgerAfter1.entries[0];
    check(
      ledgerAfter1.balance === 600 &&
        ledgerAfter1.earnedPoints === 600 &&
        ledgerAfter1.entries.length === 1 &&
        earn1?.kind === "earn" &&
        earn1.change === 600 &&
        earn1.programVersion === 1 &&
        earn1.sourceKey === `order_completed:${order1.id}` &&
        earn1.balanceAfter === 600 &&
        ledgerAfter1.activeProgram?.version === 1,
      `order1 earning mismatch: ${JSON.stringify(ledgerAfter1)}`,
    );
    await transitionOrder(order1.id, "completed");
    await transitionOrder(order1.id, "active", "Reopen order to test earning replay");
    await transitionOrder(order1.id, "completed");
    const ledgerAfterReplay = await getLedger();
    check(
      ledgerAfterReplay.balance === 600 &&
        ledgerAfterReplay.entries.length === 1 &&
        ledgerAfterReplay.earnedPoints === 600,
      `order completion replay duplicated points: ${JSON.stringify(ledgerAfterReplay)}`,
    );
    const preview1 = loyaltyQualificationPreviewSchema.parse(
      (
        await req(base, "/api/v1/loyalty/qualification-preview", {
          method: "POST",
          cookie: staff.cookie,
          body: { orderId: order1.id },
        })
      ).json,
    );
    const earnAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'loyalty.points_earned' AND target_key = ?",
      [`contact:${contact.id}`],
    );
    check(
      preview1.qualifies &&
        preview1.points === 600 &&
        preview1.programVersion === 1 &&
        Number(earnAudit[0]?.count) === 1,
      `earning replay/explanation mismatch: ${JSON.stringify({ preview1, earnAudit })}`,
    );
    pass(
      `M30.A-1 ${dialect}: completed 60000 USD order earned 600 points once under program v1 even after completed replay plus reopen/re-complete; qualification preview explained the award and audit had one earning`,
    );

    const activated2 = await activateProgram(program2.id);
    check(activated2.active, "program 2 not active");
    const afterPrograms = loyaltyProgramListResponseSchema.parse(
      (await req(base, "/api/v1/loyalty/programs", { cookie: staff.cookie })).json,
    ).programs;
    check(
      afterPrograms.find((program) => program.id === program1.id)?.active === false &&
        afterPrograms.find((program) => program.id === program2.id)?.active === true,
      "program activation did not switch active version",
    );
    const rewardRes = await req(base, "/api/v1/loyalty/rewards", {
      method: "POST",
      cookie: staff.cookie,
      body: {
        programId: program2.id,
        cost: 500,
        benefit: { label: "Free follow-up", description: "One 30 minute session" },
      },
    });
    check(rewardRes.status === 201, `reward create failed: ${rewardRes.text}`);
    const reward = loyaltyRewardResponseSchema.parse(rewardRes.json).reward;
    check(
      reward.cost === 500 &&
        reward.programId === program2.id &&
        reward.benefit.label === "Free follow-up",
      `reward mismatch: ${JSON.stringify(reward)}`,
    );
    const rewardList = loyaltyRewardListResponseSchema.parse(
      (
        await req(base, `/api/v1/loyalty/rewards?programId=${program2.id}`, {
          cookie: staff.cookie,
        })
      ).json,
    ).rewards;
    check(rewardList.length === 1 && rewardList[0]?.id === reward.id, "reward list mismatch");

    const order2 = await createOrder("two", 50000, "USD");
    await transitionOrder(order2.id, "active");
    await transitionOrder(order2.id, "completed");
    const ledgerAfter2 = await getLedger();
    const earn2 = ledgerAfter2.entries[1];
    check(
      ledgerAfter2.balance === 850 &&
        ledgerAfter2.earnedPoints === 850 &&
        ledgerAfter2.entries.length === 2 &&
        earn2?.kind === "earn" &&
        earn2.change === 250 &&
        earn2.programVersion === 2 &&
        earn2.expiresAt !== null &&
        earn2.expiresAt > Date.now() &&
        ledgerAfter2.expiringPoints === 250 &&
        ledgerAfter2.rewards.length === 1,
      `order2 earning/expiry mismatch: ${JSON.stringify(ledgerAfter2)}`,
    );

    const order3 = await createOrder("three", 10000, "EUR");
    await transitionOrder(order3.id, "active");
    await transitionOrder(order3.id, "completed");
    const preview3 = loyaltyQualificationPreviewSchema.parse(
      (
        await req(base, "/api/v1/loyalty/qualification-preview", {
          method: "POST",
          cookie: staff.cookie,
          body: { orderId: order3.id },
        })
      ).json,
    );
    const ledgerAfter3 = await getLedger();
    const skippedAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'loyalty.award_skipped' AND target_key = ?",
      [`order:${order3.id}`],
    );
    check(
      !preview3.qualifies &&
        preview3.reason === "currency_mismatch" &&
        preview3.points === 0 &&
        preview3.programVersion === 2 &&
        ledgerAfter3.balance === 850 &&
        ledgerAfter3.entries.length === 2 &&
        skippedAudit.length === 1 &&
        parseJson<Record<string, unknown>>(skippedAudit[0]?.change).reason === "currency_mismatch",
      `non-qualifying order mismatch: ${JSON.stringify({ preview3, ledgerAfter3, skippedAudit })}`,
    );
    pass(
      `M30.A-2 ${dialect}: activating v2 kept historical v1 entries and awarded a new 250-point expiring lot for a 50000 order; a EUR order was skipped with currency_mismatch and an explainable qualification result`,
    );

    const [redeemA, redeemB] = await Promise.all([
      req(base, `/api/v1/loyalty/rewards/${reward.id}/redeem`, {
        method: "POST",
        cookie: staff.cookie,
        body: { contactId: contact.id, sourceKey: `race-a-${dialect}` },
      }),
      req(base, `/api/v1/loyalty/rewards/${reward.id}/redeem`, {
        method: "POST",
        cookie: staff.cookie,
        body: { contactId: contact.id, sourceKey: `race-b-${dialect}` },
      }),
    ]);
    const redeemWinner = [redeemA, redeemB].find((response) => response.status === 201);
    const redeemLoser = [redeemA, redeemB].find((response) => response.status === 409);
    check(
      redeemWinner !== undefined && redeemLoser !== undefined,
      "competing redemptions did not serialize",
    );
    expectError(redeemLoser, 409, "LOYALTY_INSUFFICIENT_POINTS");
    const redeemResult = loyaltyRedeemResponseSchema.parse(redeemWinner.json);
    check(
      redeemResult.entry.kind === "redeem" &&
        redeemResult.entry.change === -500 &&
        redeemResult.balance === 350 &&
        redeemResult.deficit === false &&
        redeemResult.replayed === false,
      `redemption result mismatch: ${JSON.stringify(redeemResult)}`,
    );
    const winningSourceKey = redeemResult.entry.sourceKey;
    const replayRedeem = await req(base, `/api/v1/loyalty/rewards/${reward.id}/redeem`, {
      method: "POST",
      cookie: staff.cookie,
      body: { contactId: contact.id, sourceKey: winningSourceKey },
    });
    check(replayRedeem.status === 200, `redeem replay status mismatch: ${replayRedeem.text}`);
    const replayResult = loyaltyRedeemResponseSchema.parse(replayRedeem.json);
    check(
      replayResult.replayed === true &&
        replayResult.entry.id === redeemResult.entry.id &&
        replayResult.balance === 350,
      `redeem replay mismatch: ${JSON.stringify(replayResult)}`,
    );
    const ledgerAfterRace = await getLedger();
    const consumptionRows = await db.inspector.query<{
      source_key: string;
      points: number | string;
    }>(
      "SELECT e.source_key AS source_key, c.points AS points FROM loyalty_points_consumption c JOIN loyalty_points e ON e.id = c.earn_entry_id WHERE c.redeem_entry_id = ? ORDER BY e.source_key ASC",
      [redeemResult.entry.id],
    );
    const consumedBySource = new Map(
      consumptionRows.map((row) => [row.source_key, Number(row.points)]),
    );
    check(
      ledgerAfterRace.balance === 350 &&
        ledgerAfterRace.redeemedPoints === 500 &&
        ledgerAfterRace.entries.filter((entry) => entry.kind === "redeem").length === 1 &&
        ledgerAfterRace.expiringPoints === 0 &&
        consumedBySource.get(`order_completed:${order2.id}`) === 250 &&
        consumedBySource.get(`order_completed:${order1.id}`) === 250,
      `redemption allocation mismatch: ${JSON.stringify({
        ledgerAfterRace,
        consumptionRows,
      })}`,
    );
    pass(
      `M30.A-3 ${dialect}: two parallel 500-point redemptions against 850 produced one redeem entry and one 409; replay returned the original entry and earliest-expiring lot allocation consumed 250 from v2 then 250 from v1`,
    );

    const order1Digest = createHash("sha256").update(`m30a-one-${dialect}`).digest("hex");
    const paymentRes = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m30a-order1-payment-${dialect}`,
        purpose: `order_payment:${order1.id}`,
        pricingVersion: `order:${order1Digest}`,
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
    const settleRes = await signedInbound({
      providerId: `loyalty-paid-${dialect}`,
      type: "payment.settled",
      paymentId: paymentCreated.paymentId,
      providerRef,
      amountMinor: 60000,
      currency: "USD",
      accountRef: "acct_loyalty",
    });
    check(
      settleRes.status === 200 && inboundResponseSchema.parse(settleRes.json).status === "accepted",
      `settlement failed: ${settleRes.text}`,
    );
    const refundKey = `full-refund-${dialect}`;
    const refundRes = await req(base, `/api/v1/payments/${paymentCreated.paymentId}/refunds`, {
      method: "POST",
      cookie: ownerCookie,
      body: { requestKey: refundKey, amountMinor: 60000 },
    });
    check(refundRes.status === 201, `refund request failed: ${refundRes.text}`);
    paymentRefundResponseSchema.parse(refundRes.json);
    const refundEvent = {
      providerId: `loyalty-refund-${dialect}`,
      type: "refund.succeeded",
      paymentId: paymentCreated.paymentId,
      providerRef,
      amountMinor: 60000,
      currency: "USD",
      accountRef: "acct_loyalty",
      refundRequestKey: refundKey,
    };
    const refundSettled = await signedInbound(refundEvent);
    check(refundSettled.status === 200, `refund settlement failed: ${refundSettled.text}`);
    const paymentDetail = paymentResponseSchema.parse(
      (
        await req(base, `/api/v1/payments/${paymentCreated.paymentId}`, {
          cookie: ownerCookie,
        })
      ).json,
    ).payment;
    check(paymentDetail.state === "refunded", `payment not refunded: ${paymentDetail.state}`);
    const ledgerAfterRefund = await getLedger();
    const reverseEntry = ledgerAfterRefund.entries.find((entry) => entry.kind === "reverse");
    check(
      ledgerAfterRefund.balance === -250 &&
        ledgerAfterRefund.reversedPoints === 600 &&
        ledgerAfterRefund.deficit === true &&
        ledgerAfterRefund.availablePoints === 0 &&
        reverseEntry?.change === -600 &&
        reverseEntry.programVersion === 1 &&
        reverseEntry.reversesId === earn1?.id &&
        reverseEntry.sourceKey === `order_refund:${paymentCreated.paymentId}` &&
        reverseEntry.balanceAfter === -250,
      `refund reversal mismatch: ${JSON.stringify({ ledgerAfterRefund, reverseEntry })}`,
    );
    const replayRefund = await signedInbound(refundEvent);
    check(replayRefund.status === 200, `refund replay failed: ${replayRefund.text}`);
    const ledgerAfterRefundReplay = await getLedger();
    check(
      ledgerAfterRefundReplay.entries.filter((entry) => entry.kind === "reverse").length === 1 &&
        ledgerAfterRefundReplay.balance === -250,
      "refund replay duplicated reversal",
    );
    pass(
      `M30.A-4 ${dialect}: full refund settled once and appended a single -600 reversal linked to the original v1 earning, leaving a -250 deficit and replaying without a second reversal`,
    );

    expectError(
      await req(base, `/api/v1/loyalty/rewards/${reward.id}/redeem`, {
        method: "POST",
        cookie: staff.cookie,
        body: { contactId: contact.id, sourceKey: `blocked-${dialect}` },
      }),
      409,
      "LOYALTY_DEFICIT",
    );
    const adjustmentBody = {
      sourceKey: `adjust-${dialect}`,
      points: 800,
      reason: "Service recovery",
    };
    const adjustmentRes = await req(base, `/api/v1/loyalty/contacts/${contact.id}/adjustments`, {
      method: "POST",
      cookie: staff.cookie,
      body: adjustmentBody,
    });
    check(adjustmentRes.status === 201, `adjustment failed: ${adjustmentRes.text}`);
    const adjustment = loyaltyAdjustmentResponseSchema.parse(adjustmentRes.json);
    check(
      adjustment.entry.kind === "adjust" &&
        adjustment.entry.change === 800 &&
        adjustment.entry.reason === "Service recovery" &&
        adjustment.entry.programVersion === 2 &&
        adjustment.balance === 550 &&
        adjustment.deficit === false &&
        adjustment.replayed === false,
      `adjustment mismatch: ${JSON.stringify(adjustment)}`,
    );
    const adjustmentReplay = await req(base, `/api/v1/loyalty/contacts/${contact.id}/adjustments`, {
      method: "POST",
      cookie: staff.cookie,
      body: adjustmentBody,
    });
    check(adjustmentReplay.status === 200, `adjustment replay failed: ${adjustmentReplay.text}`);
    const adjustmentReplayBody = loyaltyAdjustmentResponseSchema.parse(adjustmentReplay.json);
    check(
      adjustmentReplayBody.replayed === true &&
        adjustmentReplayBody.entry.id === adjustment.entry.id &&
        adjustmentReplayBody.balance === 550,
      `adjustment replay mismatch: ${JSON.stringify(adjustmentReplayBody)}`,
    );
    const recoveredRedeem = await req(base, `/api/v1/loyalty/rewards/${reward.id}/redeem`, {
      method: "POST",
      cookie: staff.cookie,
      body: { contactId: contact.id, sourceKey: `after-recovery-${dialect}` },
    });
    check(recoveredRedeem.status === 201, `recovered redeem failed: ${recoveredRedeem.text}`);
    const recoveredResult = loyaltyRedeemResponseSchema.parse(recoveredRedeem.json);
    check(
      recoveredResult.balance === 50 &&
        recoveredResult.entry.change === -500 &&
        recoveredResult.replayed === false,
      `recovered redemption mismatch: ${JSON.stringify(recoveredResult)}`,
    );
    const ledgerAfterRecovery = await getLedger();
    check(
      ledgerAfterRecovery.balance === 50 &&
        !ledgerAfterRecovery.deficit &&
        ledgerAfterRecovery.adjustedPoints === 800 &&
        ledgerAfterRecovery.redeemedPoints === 1000 &&
        ledgerAfterRecovery.reversedPoints === 600,
      `post-recovery ledger mismatch: ${JSON.stringify(ledgerAfterRecovery)}`,
    );
    pass(
      `M30.A-5 ${dialect}: deficit blocked redemption with LOYALTY_DEFICIT; a reasoned +800 adjustment replayed once, covered the deficit and allowed a 500-point reward redemption leaving 50`,
    );

    const auditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'loyalty.%'",
    );
    const actionCounts = new Map<string, number>();
    for (const row of auditRows)
      actionCounts.set(row.action, (actionCounts.get(row.action) ?? 0) + 1);
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const dbState = await db.inspector.query<{
      programs: number | string;
      rewards: number | string;
      points: number | string;
      consumptions: number | string;
      redeemed_events: number | string;
      active_programs: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM loyalty_program) AS programs, (SELECT COUNT(*) FROM loyalty_reward) AS rewards, (SELECT COUNT(*) FROM loyalty_points) AS points, (SELECT COUNT(*) FROM loyalty_points_consumption) AS consumptions, (SELECT COUNT(*) FROM outbox WHERE event_type = 'reward.redeemed') AS redeemed_events, (SELECT COUNT(*) FROM loyalty_program WHERE active) AS active_programs, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    const outboxRows = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'reward.redeemed'",
    );
    const outboxKeys = outboxRows.map((row) =>
      Object.keys(parseJson<Record<string, unknown>>(row.payload)).sort().join(","),
    );
    check(
      Number(dbState[0]?.programs) === 2 &&
        Number(dbState[0]?.rewards) === 1 &&
        Number(dbState[0]?.points) === 6 &&
        Number(dbState[0]?.consumptions) === 3 &&
        Number(dbState[0]?.redeemed_events) === 2 &&
        Number(dbState[0]?.active_programs) === 1 &&
        Number(dbState[0]?.schema_level) === 81 &&
        actionCounts.get("loyalty.program_created") === 2 &&
        actionCounts.get("loyalty.program_activated") === 2 &&
        actionCounts.get("loyalty.reward_created") === 1 &&
        actionCounts.get("loyalty.points_earned") === 2 &&
        actionCounts.get("loyalty.award_skipped") === 1 &&
        actionCounts.get("loyalty.redeemed") === 2 &&
        actionCounts.get("loyalty.points_reversed") === 1 &&
        actionCounts.get("loyalty.points_adjusted") === 1 &&
        outboxKeys.every((keys) => keys === "entryId,rewardId") &&
        !auditText.includes(customerEmail) &&
        !auditText.includes("@example.test"),
      `loyalty DB/audit invariants mismatch: ${JSON.stringify({
        dbState,
        actionCounts: Object.fromEntries(actionCounts),
      })}`,
    );
    pass(
      `M30.A-6 ${dialect}: 2 programs, 1 reward, 6 immutable points entries, 3 lot-consumption rows and 2 reward.redeemed events persisted at schema 81 with one active program and no customer email in audit`,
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
  process.stdout.write("M30.A checks passed\n");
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
