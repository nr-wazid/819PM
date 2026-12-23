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
  loyaltyLedgerResponseSchema,
  loyaltyProgramResponseSchema,
  orderResponseSchema,
  orderTransitionResponseSchema,
  paymentCreateResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  referralAttributionResponseSchema,
  referralCreateResponseSchema,
  referralMeResponseSchema,
  referralOverviewResponseSchema,
  referralRuleResponseSchema,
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
  process.env.M31A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m31a-"));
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
    const path = join(workDir, `m31a-${databaseCounter}.sqlite`);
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
  const name = `svc_m31a_${process.pid}_${databaseCounter}`;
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
  const providerSecret = "whsec_m31a_provider_secret_0123456789";
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m31a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m31a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m31a-${dialect}@example.test`;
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
      const email = `${label}-m31a-${dialect}@example.test`;
      const response = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M31 ${label}` },
      });
      check(response.status === 200, `${label} signup failed: ${response.text}`);
      const user = (response.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} id missing`);
      return { id: user.id, email, cookie: cookieHeader(response.response) };
    }
    const customerA = await makeUser("customer-a");
    const viewer = await makeUser("viewer");
    const sharerRole = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "referral_sharers",
        rules: [{ ability: "referrals.create", scope: "installation" }],
      },
    });
    check(sharerRole.status === 200, `sharer role failed: ${sharerRole.text}`);
    const sharerGrant = await req(base, "/api/v1/roles/referral_sharers/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: customerA.id, scopeKey: "installation", enabled: true },
    });
    check(sharerGrant.status === 200, `sharer grant failed: ${sharerGrant.text}`);
    for (const user of [customerA, viewer]) {
      const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: user.id, scopeKey: "self", enabled: true },
      });
      check(portalGrant.status === 200, `portal grant failed: ${portalGrant.text}`);
    }

    async function createContact(label: string, email: string) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Referral ${label} ${dialect}`,
          verifiedSubject: email,
          channels: [{ kind: "email", value: email }],
          source: "reception",
          activity: { sourceKey: `m31a-contact-${label}-${dialect}`, kind: "phone_enquiry" },
        },
      });
      check(response.status === 201, `contact ${label} failed: ${response.text}`);
      return crmIntakeResponseSchema.parse(response.json).contact;
    }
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
    const contactAEmail = customerA.email;
    const contactA = await createContact("A", contactAEmail);
    await linkPortal(contactA.id, customerA);

    const programRes = await req(base, "/api/v1/loyalty/programs", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        version: 1,
        earnRules: { spendMinor: 1_000_000_000_000, points: 1, currency: "USD" },
        expiry: { mode: "never" },
      },
    });
    check(programRes.status === 201, `program create failed: ${programRes.text}`);
    const program = loyaltyProgramResponseSchema.parse(programRes.json).program;
    const activateRes = await req(base, `/api/v1/loyalty/programs/${program.id}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(activateRes.status === 200, `program activate failed: ${activateRes.text}`);

    expectError(await req(base, "/api/v1/referrals/me"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/referrals", { cookie: customerA.cookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, `/api/v1/referrals/programs/${program.id}/rule`, {
        method: "PUT",
        cookie: customerA.cookie,
        body: {
          referrerPoints: 9999,
          referredPoints: 9999,
          holdDays: 0,
          newCustomerOnly: false,
          expiresDays: 30,
        },
      }),
      403,
      "FORBIDDEN",
    );
    const adminPage = await req(base, "/admin/referrals");
    const sharePage = await req(base, "/referrals");
    check(
      adminPage.status === 200 &&
        adminPage.text.includes("Referrals") &&
        sharePage.status === 200 &&
        sharePage.text.includes("Share referrals") &&
        (await req(base, "/")).text.includes("/admin/referrals") &&
        (await req(base, "/portal")).text.includes("/referrals"),
      "referral pages or navigation missing",
    );

    const ruleRes = await req(base, `/api/v1/referrals/programs/${program.id}/rule`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        referrerPoints: 100,
        referredPoints: 50,
        holdDays: 0,
        newCustomerOnly: true,
        expiresDays: 30,
      },
    });
    check(ruleRes.status === 200, `rule configure failed: ${ruleRes.text}`);
    const initialRule = referralRuleResponseSchema.parse(ruleRes.json).rule;
    check(
      initialRule.programId === program.id &&
        initialRule.referrerPoints === 100 &&
        initialRule.referredPoints === 50 &&
        initialRule.holdSeconds === 0 &&
        initialRule.newCustomerOnly &&
        initialRule.expiresDays === 30,
      `initial referral rule mismatch: ${JSON.stringify(initialRule)}`,
    );
    const ruleRead = referralRuleResponseSchema.parse(
      (
        await req(base, `/api/v1/referrals/programs/${program.id}/rule`, {
          cookie: ownerCookie,
        })
      ).json,
    ).rule;
    check(JSON.stringify(ruleRead) === JSON.stringify(initialRule), "rule read mismatch");

    async function createInvite() {
      const response = await req(base, "/api/v1/referrals", {
        method: "POST",
        cookie: customerA.cookie,
        body: { programId: program.id },
      });
      check(response.status === 201, `create invite failed: ${response.text}`);
      return referralCreateResponseSchema.parse(response.json);
    }
    const invite1 = await createInvite();
    const invite2 = await createInvite();
    check(
      invite1.inviteId !== invite2.inviteId &&
        invite1.url.startsWith(`${base}/r/`) &&
        invite1.invite.slug !== invite2.invite.slug &&
        invite1.invite.rule.referrerPoints === 100 &&
        invite1.invite.rule.referredPoints === 50 &&
        invite1.invite.rule.holdSeconds === 0 &&
        invite1.invite.rule.newCustomerOnly &&
        invite1.invite.referrerContactId === contactA.id,
      `invite creation mismatch: ${JSON.stringify({ invite1, invite2 })}`,
    );
    for (const invite of [invite1, invite2]) {
      const click = await req(base, `/r/${invite.invite.slug}`);
      check(
        click.status === 302 &&
          (click.response.headers.get("location") ?? "").includes("utm_source=referral") &&
          (click.response.headers.get("set-cookie") ?? "").includes(
            `sbp_referral=${invite.inviteId}`,
          ),
        `referral link click mismatch: ${click.status} ${click.text} ${click.response.headers.get("set-cookie")}`,
      );
    }

    const contactBEmail = `referred-b-${dialect}@example.test`;
    const contactB = await createContact("B", contactBEmail);
    async function createOrder(
      contactId: string,
      key: string,
      totalMinor: number,
      currency = "USD",
    ) {
      const digest = createHash("sha256").update(`m31a-${key}-${dialect}`).digest("hex");
      const response = await req(base, "/api/v1/orders", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey: `m31a-${key}-${dialect}`,
          contactId,
          assignedUserId: ownerId,
          agreement: {
            type: "direct",
            description: `Referral qualifying order ${key}`,
            currency,
            totalMinor,
            revisionDigest: digest,
          },
          milestones: [{ title: "Delivery", required: false, customerVisible: true }],
        },
      });
      check(response.status === 201, `order ${key} failed: ${response.text}`);
      return { order: orderResponseSchema.parse(response.json).order, digest };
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
    async function ledgerFor(contactId: string) {
      const response = await req(base, `/api/v1/loyalty/contacts/${contactId}`, {
        cookie: ownerCookie,
      });
      check(response.status === 200, `ledger failed: ${response.text}`);
      return loyaltyLedgerResponseSchema.parse(response.json);
    }

    const orderB = await createOrder(contactB.id, "b", 5000);
    await transitionOrder(orderB.order.id, "active");
    const earlyConversion = await req(base, "/api/v1/referrals/conversions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        inviteId: invite1.inviteId,
        referredContactId: contactB.id,
        qualifying: { kind: "order", orderId: orderB.order.id },
      },
    });
    expectError(earlyConversion, 409, "REFERRAL_NOT_QUALIFIED");
    const attributionBefore = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM referral_attribution",
    );
    check(Number(attributionBefore[0]?.count) === 0, "unqualified conversion created attribution");
    await transitionOrder(orderB.order.id, "completed");
    const convert1Res = await req(base, "/api/v1/referrals/conversions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        inviteId: invite1.inviteId,
        referredContactId: contactB.id,
        qualifying: { kind: "order", orderId: orderB.order.id },
      },
    });
    check(convert1Res.status === 201, `conversion failed: ${convert1Res.text}`);
    const convert1 = referralAttributionResponseSchema.parse(convert1Res.json);
    const rewardReferrer = convert1.rewards.find((reward) => reward.side === "referrer");
    const rewardReferred = convert1.rewards.find((reward) => reward.side === "referred");
    check(
      convert1.replayed === false &&
        convert1.attribution.state === "qualified" &&
        convert1.attribution.conflictReason === null &&
        convert1.attribution.campaignKey === `program:${program.id}` &&
        convert1.attribution.referrerContactId === contactA.id &&
        convert1.attribution.referredContactId === contactB.id &&
        convert1.attribution.qualifyingKind === "order" &&
        convert1.attribution.qualifyingId === orderB.order.id &&
        convert1.rewards.length === 2 &&
        rewardReferrer?.points === 100 &&
        rewardReferrer.state === "granted" &&
        rewardReferrer.pointsEntryId !== null &&
        rewardReferred?.points === 50 &&
        rewardReferred.state === "granted" &&
        rewardReferred.pointsEntryId !== null,
      `primary conversion mismatch: ${JSON.stringify(convert1)}`,
    );
    const ledgerAAfterPrimary = await ledgerFor(contactA.id);
    const ledgerBAfterPrimary = await ledgerFor(contactB.id);
    check(
      ledgerAAfterPrimary.balance === 100 &&
        ledgerAAfterPrimary.entries.length === 1 &&
        ledgerAAfterPrimary.entries[0]?.kind === "adjust" &&
        ledgerAAfterPrimary.entries[0]?.sourceKey ===
          `referral_reward:${convert1.attribution.id}:referrer` &&
        ledgerAAfterPrimary.entries[0]?.reason === "Referral reward (referrer)" &&
        ledgerBAfterPrimary.balance === 50 &&
        ledgerBAfterPrimary.entries.length === 1 &&
        ledgerBAfterPrimary.entries[0]?.sourceKey ===
          `referral_reward:${convert1.attribution.id}:referred`,
      `primary reward ledger mismatch: ${JSON.stringify({
        ledgerAAfterPrimary,
        ledgerBAfterPrimary,
      })}`,
    );
    const convertSecondLink = await req(base, "/api/v1/referrals/conversions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        inviteId: invite2.inviteId,
        referredContactId: contactB.id,
        qualifying: { kind: "order", orderId: orderB.order.id },
      },
    });
    check(
      convertSecondLink.status === 200,
      `second-link conversion failed: ${convertSecondLink.text}`,
    );
    const convert2 = referralAttributionResponseSchema.parse(convertSecondLink.json);
    const dbAfterSecondLink = await db.inspector.query<{
      invitations: number | string;
      attributions: number | string;
      rewards: number | string;
      qualified_events: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM referral_invite) AS invitations, (SELECT COUNT(*) FROM referral_attribution) AS attributions, (SELECT COUNT(*) FROM referral_reward) AS rewards, (SELECT COUNT(*) FROM outbox WHERE event_type = 'referral.qualified') AS qualified_events",
    );
    check(
      convert2.replayed === true &&
        convert2.attribution.id === convert1.attribution.id &&
        convert2.attribution.inviteId === invite1.inviteId &&
        convert2.rewards
          .map((reward) => reward.id)
          .sort()
          .join(",") ===
          convert1.rewards
            .map((reward) => reward.id)
            .sort()
            .join(",") &&
        Number(dbAfterSecondLink[0]?.attributions) === 1 &&
        Number(dbAfterSecondLink[0]?.rewards) === 2 &&
        Number(dbAfterSecondLink[0]?.qualified_events) === 1,
      `second link duplicated referral rewards: ${JSON.stringify({ convert2, dbAfterSecondLink })}`,
    );
    check(
      (await ledgerFor(contactA.id)).balance === 100 &&
        (await ledgerFor(contactB.id)).balance === 50,
      "second link changed reward ledgers",
    );
    pass(
      `M31.A-1 ${dialect}: two referral links were clicked before the first purchase; the first verified conversion created one qualified attribution with one 100-point referrer and one 50-point referred reward, while converting the second link returned the same attribution/rewards without duplicates`,
    );

    const invite3 = await createInvite();
    const orderA = await createOrder(contactA.id, "self", 2000);
    await transitionOrder(orderA.order.id, "active");
    await transitionOrder(orderA.order.id, "completed");
    const beforeSelf = await ledgerFor(contactA.id);
    const selfRes = await req(base, "/api/v1/referrals/conversions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        inviteId: invite3.inviteId,
        referredContactId: contactA.id,
        qualifying: { kind: "order", orderId: orderA.order.id },
      },
    });
    check(selfRes.status === 201, `self conversion failed: ${selfRes.text}`);
    const selfConversion = referralAttributionResponseSchema.parse(selfRes.json);
    check(
      selfConversion.replayed === false &&
        selfConversion.attribution.state === "rejected" &&
        selfConversion.attribution.conflictReason === "self_referral" &&
        selfConversion.attribution.rewards.length === 0 &&
        selfConversion.rewards.length === 0,
      `self referral mismatch: ${JSON.stringify(selfConversion)}`,
    );
    const selfReplayRes = await req(base, "/api/v1/referrals/conversions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        inviteId: invite3.inviteId,
        referredContactId: contactA.id,
        qualifying: { kind: "order", orderId: orderA.order.id },
      },
    });
    check(selfReplayRes.status === 200, `self replay failed: ${selfReplayRes.text}`);
    const selfReplay = referralAttributionResponseSchema.parse(selfReplayRes.json);
    const afterSelf = await ledgerFor(contactA.id);
    const rejectedAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'referral.rejected'",
    );
    check(
      selfReplay.replayed === true &&
        selfReplay.attribution.id === selfConversion.attribution.id &&
        selfReplay.attribution.state === "rejected" &&
        afterSelf.balance === beforeSelf.balance &&
        afterSelf.entries.length === beforeSelf.entries.length &&
        Number(rejectedAudit[0]?.count) === 1,
      `self referral replay changed rewards: ${JSON.stringify({ selfReplay, beforeSelf, afterSelf })}`,
    );
    pass(
      `M31.A-2 ${dialect}: referring the same canonical customer on both sides was recorded once as rejected/self_referral with no reward rows and no points change`,
    );

    const [repeatA, repeatB] = await Promise.all([
      req(base, "/api/v1/referrals/conversions", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          inviteId: invite1.inviteId,
          referredContactId: contactB.id,
          qualifying: { kind: "order", orderId: orderB.order.id },
        },
      }),
      req(base, "/api/v1/referrals/conversions", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          inviteId: invite1.inviteId,
          referredContactId: contactB.id,
          qualifying: { kind: "order", orderId: orderB.order.id },
        },
      }),
    ]);
    check(repeatA.status === 200 && repeatB.status === 200, "parallel conversion replay failed");
    const repeatResults = [repeatA, repeatB].map((response) =>
      referralAttributionResponseSchema.parse(response.json),
    );
    const dbAfterReplay = await db.inspector.query<{
      attributions: number | string;
      rewards: number | string;
      points: number | string;
      qualified_events: number | string;
      qualified_audits: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM referral_attribution) AS attributions, (SELECT COUNT(*) FROM referral_reward) AS rewards, (SELECT COUNT(*) FROM loyalty_points) AS points, (SELECT COUNT(*) FROM outbox WHERE event_type = 'referral.qualified') AS qualified_events, (SELECT COUNT(*) FROM audit WHERE action = 'referral.qualified') AS qualified_audits",
    );
    check(
      repeatResults.every(
        (result) =>
          result.replayed === true &&
          result.attribution.id === convert1.attribution.id &&
          result.rewards.length === 2,
      ) &&
        Number(dbAfterReplay[0]?.attributions) === 2 &&
        Number(dbAfterReplay[0]?.rewards) === 2 &&
        Number(dbAfterReplay[0]?.points) === 2 &&
        Number(dbAfterReplay[0]?.qualified_events) === 1 &&
        Number(dbAfterReplay[0]?.qualified_audits) === 1 &&
        (await ledgerFor(contactA.id)).balance === 100 &&
        (await ledgerFor(contactB.id)).balance === 50,
      `repeated callbacks duplicated rewards: ${JSON.stringify({ repeatResults, dbAfterReplay })}`,
    );
    pass(
      `M31.A-3 ${dialect}: two parallel repeated conversion callbacks returned the existing attribution with replayed:true; attribution, reward, points entry and event counts stayed fixed`,
    );

    const updatedRuleRes = await req(base, `/api/v1/referrals/programs/${program.id}/rule`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        referrerPoints: 100,
        referredPoints: 50,
        holdDays: 0.000025,
        newCustomerOnly: true,
        expiresDays: 30,
      },
    });
    check(updatedRuleRes.status === 200, `rule update failed: ${updatedRuleRes.text}`);
    const updatedRule = referralRuleResponseSchema.parse(updatedRuleRes.json).rule;
    check(
      updatedRule.holdSeconds === 2,
      `updated holdSeconds mismatch: ${updatedRule.holdSeconds}`,
    );
    const overviewBeforeInvite4 = referralOverviewResponseSchema.parse(
      (await req(base, "/api/v1/referrals", { cookie: ownerCookie })).json,
    );
    check(
      overviewBeforeInvite4.invites.length === 3 &&
        overviewBeforeInvite4.invites.every((invite) => invite.rule.holdSeconds === 0) &&
        overviewBeforeInvite4.attributions.length === 2 &&
        overviewBeforeInvite4.attributions.some(
          (attribution) => attribution.conflictReason === "self_referral",
        ),
      `overview/frozen rule mismatch: ${JSON.stringify(overviewBeforeInvite4)}`,
    );
    const invite4 = await createInvite();
    check(
      invite4.invite.rule.holdSeconds === 2 && invite4.invite.rule.referrerPoints === 100,
      `new invite did not use updated rule: ${JSON.stringify(invite4.invite.rule)}`,
    );

    const contactCEmail = `referred-c-${dialect}@example.test`;
    const contactC = await createContact("C", contactCEmail);
    const orderC = await createOrder(contactC.id, "c", 3000);
    await transitionOrder(orderC.order.id, "active");
    await transitionOrder(orderC.order.id, "completed");
    const connectionRes = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "payments",
        provider: "test",
        label: "Referral test payments",
        config: { baseUrl: `http://127.0.0.1:${providerPort}`, paymentAccount: "acct_referral" },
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
    check(
      testConnection.status === 200 &&
        connectionTestResponseSchema.parse(testConnection.json).state === "connected",
      `connection test failed: ${testConnection.text}`,
    );
    const paymentRes = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m31a-payment-${dialect}`,
        purpose: `order_payment:${orderC.order.id}`,
        pricingVersion: `order:${orderC.digest}`,
      },
    });
    check(paymentRes.status === 201, `payment create failed: ${paymentRes.text}`);
    const paymentCreated = paymentCreateResponseSchema.parse(paymentRes.json);
    const attempts = await db.inspector.query<{ provider_ref: string }>(
      "SELECT provider_ref FROM payment_attempt_ref WHERE payment_id = ?",
      [paymentCreated.paymentId],
    );
    const providerRef = attempts[0]?.provider_ref ?? "";
    const rawInbound = JSON.stringify({
      providerId: `referral-paid-${dialect}`,
      type: "payment.settled",
      paymentId: paymentCreated.paymentId,
      providerRef,
      amountMinor: 3000,
      currency: "USD",
      accountRef: "acct_referral",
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
      `payment settlement failed: ${inboundText}`,
    );
    const holdConversionRes = await req(base, "/api/v1/referrals/conversions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        inviteId: invite4.inviteId,
        referredContactId: contactC.id,
        qualifying: { kind: "payment", paymentId: paymentCreated.paymentId },
      },
    });
    check(holdConversionRes.status === 201, `held conversion failed: ${holdConversionRes.text}`);
    const holdConversion = referralAttributionResponseSchema.parse(holdConversionRes.json);
    const ledgerCBeforeRelease = await ledgerFor(contactC.id);
    check(
      holdConversion.attribution.state === "qualified" &&
        holdConversion.attribution.qualifyingKind === "payment" &&
        holdConversion.attribution.qualifyingId === paymentCreated.paymentId &&
        holdConversion.rewards.length === 2 &&
        holdConversion.rewards.every(
          (reward) =>
            reward.state === "held" &&
            reward.pointsEntryId === null &&
            reward.releaseAt !== null &&
            reward.releaseAt > 0,
        ) &&
        (await ledgerFor(contactA.id)).balance === 100 &&
        ledgerCBeforeRelease.balance === 0,
      `held conversion mismatch: ${JSON.stringify({ holdConversion, ledgerCBeforeRelease })}`,
    );
    const summaryDuringHold = referralMeResponseSchema.parse(
      (await req(base, "/api/v1/referrals/me", { cookie: customerA.cookie })).json,
    );
    const summaryText = JSON.stringify(summaryDuringHold);
    check(
      summaryDuringHold.contactId === contactA.id &&
        summaryDuringHold.activeProgram?.id === program.id &&
        summaryDuringHold.rule?.holdSeconds === 2 &&
        summaryDuringHold.invites.length === 4 &&
        summaryDuringHold.pendingPoints === 100 &&
        summaryDuringHold.grantedPoints === 100 &&
        !summaryText.includes(contactB.display) &&
        !summaryText.includes(contactC.display) &&
        !summaryText.includes(contactBEmail) &&
        !summaryText.includes(contactCEmail),
      `customer summary mismatch/leak: ${summaryText}`,
    );
    expectError(
      await req(base, `/api/v1/referrals/attributions/${holdConversion.attribution.id}/release`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "REFERRAL_REWARD_NOT_RELEASABLE",
    );
    await new Promise((resolve) => setTimeout(resolve, 2300));
    const releaseRes = await req(
      base,
      `/api/v1/referrals/attributions/${holdConversion.attribution.id}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(releaseRes.status === 200, `release failed: ${releaseRes.text}`);
    const released = referralAttributionResponseSchema.parse(releaseRes.json);
    const ledgerAAfterRelease = await ledgerFor(contactA.id);
    const ledgerCAfterRelease = await ledgerFor(contactC.id);
    check(
      released.replayed === false &&
        released.rewards.length === 2 &&
        released.rewards.every(
          (reward) => reward.state === "granted" && reward.pointsEntryId !== null,
        ) &&
        ledgerAAfterRelease.balance === 200 &&
        ledgerCAfterRelease.balance === 50,
      `release mismatch: ${JSON.stringify({
        released,
        ledgerAAfterRelease,
        ledgerCAfterRelease,
      })}`,
    );
    const releaseReplayRes = await req(
      base,
      `/api/v1/referrals/attributions/${holdConversion.attribution.id}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(releaseReplayRes.status === 200, `release replay failed: ${releaseReplayRes.text}`);
    const releaseReplay = referralAttributionResponseSchema.parse(releaseReplayRes.json);
    const summaryAfterRelease = referralMeResponseSchema.parse(
      (await req(base, "/api/v1/referrals/me", { cookie: customerA.cookie })).json,
    );
    check(
      releaseReplay.replayed === true &&
        releaseReplay.rewards.map((reward) => reward.pointsEntryId).join(",") ===
          released.rewards.map((reward) => reward.pointsEntryId).join(",") &&
        (await ledgerFor(contactA.id)).balance === 200 &&
        (await ledgerFor(contactC.id)).balance === 50 &&
        summaryAfterRelease.pendingPoints === 0 &&
        summaryAfterRelease.grantedPoints === 200,
      `release replay/summary mismatch: ${JSON.stringify({
        releaseReplay,
        summaryAfterRelease,
      })}`,
    );
    pass(
      `M31.A-4 ${dialect}: settled payment conversion created two held rewards and made them visible as 100 pending points to the referrer without exposing the referred customer; early release failed, due release granted each reward once and replay changed nothing`,
    );

    const auditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'referral.%' OR action = 'loyalty.points_granted'",
    );
    const actionCounts = new Map<string, number>();
    for (const row of auditRows)
      actionCounts.set(row.action, (actionCounts.get(row.action) ?? 0) + 1);
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const dbState = await db.inspector.query<{
      invites: number | string;
      attributions: number | string;
      rejected: number | string;
      rewards: number | string;
      held: number | string;
      granted: number | string;
      points: number | string;
      qualified_events: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM referral_invite) AS invites, (SELECT COUNT(*) FROM referral_attribution) AS attributions, (SELECT COUNT(*) FROM referral_attribution WHERE state = 'rejected') AS rejected, (SELECT COUNT(*) FROM referral_reward) AS rewards, (SELECT COUNT(*) FROM referral_reward WHERE state = 'held') AS held, (SELECT COUNT(*) FROM referral_reward WHERE state = 'granted') AS granted, (SELECT COUNT(*) FROM loyalty_points) AS points, (SELECT COUNT(*) FROM outbox WHERE event_type = 'referral.qualified') AS qualified_events, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    const outboxRows = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'referral.qualified'",
    );
    const outboxKeys = outboxRows.map((row) =>
      Object.keys(parseJson<Record<string, unknown>>(row.payload)).sort().join(","),
    );
    check(
      Number(dbState[0]?.invites) === 4 &&
        Number(dbState[0]?.attributions) === 3 &&
        Number(dbState[0]?.rejected) === 1 &&
        Number(dbState[0]?.rewards) === 4 &&
        Number(dbState[0]?.held) === 0 &&
        Number(dbState[0]?.granted) === 4 &&
        Number(dbState[0]?.points) === 4 &&
        Number(dbState[0]?.qualified_events) === 2 &&
        Number(dbState[0]?.schema_level) === 79 &&
        actionCounts.get("referral.rule_configured") === 2 &&
        actionCounts.get("referral.invite_created") === 4 &&
        actionCounts.get("referral.qualified") === 2 &&
        actionCounts.get("referral.rejected") === 1 &&
        actionCounts.get("referral.reward_held") === 2 &&
        actionCounts.get("referral.reward_granted") === 4 &&
        actionCounts.get("referral.rewards_released") === 1 &&
        actionCounts.get("loyalty.points_granted") === 4 &&
        outboxKeys.every((keys) => keys === "attributionId") &&
        !auditText.includes(contactAEmail) &&
        !auditText.includes(contactBEmail) &&
        !auditText.includes(contactCEmail) &&
        !auditText.includes(contactB.display) &&
        !auditText.includes(contactC.display),
      `referral DB/audit invariants mismatch: ${JSON.stringify({
        dbState,
        actionCounts: Object.fromEntries(actionCounts),
      })}`,
    );
    pass(
      `M31.A-5 ${dialect}: 4 invites, 3 attributions (1 rejected self-referral), 4 granted rewards, 4 loyalty entries and 2 referral.qualified events persisted at schema 79 with frozen rules and no customer email/display in referral audit`,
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
  process.stdout.write("M31.A checks passed\n");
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
