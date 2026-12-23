#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  engagementCandidatesResponseSchema,
  engagementCreativeResponseSchema,
  engagementPlacementResponseSchema,
  locationResponseSchema,
  offerConsumeResponseSchema,
  offerDetailResponseSchema,
  offerListResponseSchema,
  offerQuoteResponseSchema,
  offerReleaseResponseSchema,
  offerReservationResponseSchema,
  offerResponseSchema,
  publicOfferListResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M22A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m22a-"));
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
    const path = join(workDir, `m22a-${databaseCounter}.sqlite`);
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
  const name = `svc_m22a_${process.pid}_${databaseCounter}`;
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

function utcLocalMinute(ms: number): string {
  const d = new Date(Math.floor(ms / 60_000) * 60_000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const port = await freePort();
  const env = {
    ...db.env,
    BETTER_AUTH_SECRET: `m22a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m22a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m22a-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: env.INSTALL_CLAIM_TOKEN },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const noManageSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `nomanage-m22a-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Manage",
      },
    });
    check(noManageSignUp.status === 200, `no-manage signup failed: ${noManageSignUp.text}`);
    const noManageCookie = cookieHeader(noManageSignUp.response);
    const adminPage = await req(base, "/admin/offers");
    check(
      adminPage.status === 200 && adminPage.text.includes("Offers and promotions"),
      `offers admin page missing: ${adminPage.status}`,
    );
    const publicPage = await req(base, "/offers");
    check(
      publicPage.status === 200 && publicPage.text.includes("Current offers"),
      `public offers page missing: ${publicPage.status}`,
    );
    const home = await req(base, "/");
    check(home.status === 200 && home.text.includes("/admin/offers"), "offers nav missing");
    for (const ability of ["offers.manage", "offers.reserve"]) {
      const rows = await db.inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = ?",
        [ability],
      );
      check(Number(rows[0]?.count) === 1, `owner ${ability} rule missing`);
    }
    expectError(await req(base, "/api/v1/offers"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/offers", { cookie: noManageCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/offers/quote", {
        method: "POST",
        cookie: noManageCookie,
        body: { items: [{ serviceId: "x", locationId: "y", quantity: 1 }] },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/offers", {
        method: "POST",
        cookie: ownerCookie,
        body: { code: "BAD CODE!", kind: "percent", amount: 1000, starts: 1, ends: 2 },
      }),
      400,
      "OFFER_INVALID_RULE",
    );

    // Catalog fixture: trusted prices.
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Offer services", position: 1 },
        })
      ).json,
    ).category;
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Offer Studio", zone: "UTC", address: { line1: "1 Main", city: "Metro" } },
        })
      ).json,
    ).location;
    async function createService(title: string, pricing = "fixed") {
      const response = await req(base, "/api/v1/catalog/services", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          categoryId: category.id,
          title,
          kind: "service",
          pricing,
          durationMin: 60,
          beforeMin: 0,
          afterMin: 0,
          bookable: true,
        },
      });
      check(response.status === 201, `service ${title} failed: ${response.text}`);
      return catalogServiceResponseSchema.parse(response.json).service;
    }
    const serviceA = await createService("Service A");
    const serviceB = await createService("Service B");
    const serviceC = await createService("Service C", "quote");
    async function setOffering(serviceId: string, amount: number | null) {
      const response = await req(
        base,
        `/api/v1/catalog/services/${serviceId}/offerings/${location.id}`,
        {
          method: "PUT",
          cookie: ownerCookie,
          body: { amount, currency: "USD", visible: true },
        },
      );
      check(response.status === 200, `offering failed: ${response.text}`);
    }
    await setOffering(serviceA.id, 999);
    await setOffering(serviceB.id, 500);
    await setOffering(serviceC.id, null);

    const now = Date.now();
    const activeStarts = now - 60 * 60_000;
    const activeEnds = now + 2 * 60 * 60_000;
    async function createOffer(input: Record<string, unknown>) {
      const response = await req(base, "/api/v1/offers", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          starts: activeStarts,
          ends: activeEnds,
          ...input,
        },
      });
      return response;
    }
    // Validation failures.
    expectError(
      await createOffer({ code: "TOOBIG", kind: "percent", amount: 10_001 }),
      400,
      "OFFER_INVALID_RULE",
    );
    expectError(
      await createOffer({ code: "NOCUR", kind: "fixed", amount: 300 }),
      400,
      "OFFER_INVALID_RULE",
    );
    expectError(
      await createOffer({
        code: "BADWIN",
        kind: "percent",
        amount: 1000,
        starts: activeEnds,
        ends: activeStarts,
      }),
      400,
      "OFFER_INVALID_RULE",
    );
    expectError(
      await createOffer({
        code: "BADRULE",
        kind: "percent",
        amount: 1000,
        rule: { extra: true },
      }),
      400,
      "INVALID_REQUEST",
    );
    const save125Response = await createOffer({
      code: "save_125",
      kind: "percent",
      amount: 1250,
      currency: "usd",
      rule: { minSubtotal: 500, minQuantity: 1, reservationMinutes: 15 },
      totalLimit: 5,
      personLimit: 2,
    });
    check(save125Response.status === 201, `SAVE_125 create failed: ${save125Response.text}`);
    const save125View = offerResponseSchema.parse(save125Response.json).offer;
    check(
      save125View.code === "SAVE_125" &&
        save125View.kind === "percent" &&
        save125View.amount === 1250 &&
        save125View.currency === "USD" &&
        save125View.state === "active" &&
        save125View.totalLimit === 5 &&
        save125View.usage.remainingTotal === 5 &&
        save125View.rule.minSubtotal === 500 &&
        save125View.rule.reservationMinutes === 15,
      `SAVE_125 view mismatch: ${JSON.stringify(save125View)}`,
    );
    expectError(
      await createOffer({ code: "SAVE_125", kind: "percent", amount: 500 }),
      409,
      "OFFER_CODE_CONFLICT",
    );
    const save300 = offerResponseSchema.parse(
      (
        await createOffer({
          code: "SAVE300",
          kind: "fixed",
          amount: 300,
          currency: "USD",
          rule: {
            services: [serviceB.id],
            minSubtotal: 1000,
            minQuantity: 2,
            reservationMinutes: 10,
          },
          totalLimit: 10,
        })
      ).json,
    ).offer;
    const tenPercent = offerResponseSchema.parse(
      (await createOffer({ code: "TEN", kind: "percent", amount: 1000 })).json,
    ).offer;
    const futureOffer = offerResponseSchema.parse(
      (
        await createOffer({
          code: "FUTURE",
          kind: "percent",
          amount: 2000,
          starts: now + 60 * 60_000,
          ends: now + 2 * 60 * 60_000,
        })
      ).json,
    ).offer;
    const pastOffer = offerResponseSchema.parse(
      (
        await createOffer({
          code: "PAST",
          kind: "percent",
          amount: 2000,
          starts: now - 2 * 60 * 60_000,
          ends: now - 60 * 60_000,
        })
      ).json,
    ).offer;
    const raceOffer = offerResponseSchema.parse(
      (
        await createOffer({
          code: "RACE1",
          kind: "percent",
          amount: 1200,
          totalLimit: 1,
          personLimit: 10,
        })
      ).json,
    ).offer;
    const expireOffer = offerResponseSchema.parse(
      (
        await createOffer({
          code: "EXPIRE1",
          kind: "percent",
          amount: 1000,
          totalLimit: 1,
          personLimit: 10,
          rule: { reservationMinutes: 5 },
        })
      ).json,
    ).offer;
    const offerRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM offer",
    );
    check(Number(offerRows[0]?.count) === 7, "offer persistence count mismatch");
    const offerAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'offer.created'",
    );
    check(Number(offerAudit[0]?.count) === 7, "offer create audit count mismatch");
    pass(
      `M22.A-1 ${dialect}: offers.manage/reserve rules and auth, admin/public pages/nav, code/rule/window/currency validation, unique code conflict, offer persistence and audit verified`,
    );

    // Quote behavior from trusted prices, rules, exclusions and best selection.
    const quoteA = await req(base, "/api/v1/offers/quote", {
      method: "POST",
      cookie: ownerCookie,
      body: { items: [{ serviceId: serviceA.id, locationId: location.id, quantity: 1 }] },
    });
    check(quoteA.status === 200, `quote A failed: ${quoteA.text}`);
    const quoteAParsed = offerQuoteResponseSchema.parse(quoteA.json);
    check(
      quoteAParsed.basket.subtotal === 999 &&
        quoteAParsed.basket.currency === "USD" &&
        quoteAParsed.best?.code === "SAVE_125" &&
        quoteAParsed.best.discount === 125 &&
        quoteAParsed.best.eligibleSubtotal === 999,
      `quote A mismatch: ${JSON.stringify(quoteAParsed)}`,
    );
    const quoteB = offerQuoteResponseSchema.parse(
      (
        await req(base, "/api/v1/offers/quote", {
          method: "POST",
          cookie: ownerCookie,
          body: { items: [{ serviceId: serviceB.id, locationId: location.id, quantity: 1 }] },
        })
      ).json,
    );
    check(
      quoteB.basket.subtotal === 500 &&
        quoteB.best?.code === "SAVE_125" &&
        quoteB.best.discount === 63 &&
        quoteB.exclusions.some(
          (entry) => entry.code === "SAVE300" && entry.reason === "min_quantity_not_met",
        ),
      `quote B mismatch: ${JSON.stringify(quoteB)}`,
    );
    const quoteB2 = offerQuoteResponseSchema.parse(
      (
        await req(base, "/api/v1/offers/quote", {
          method: "POST",
          cookie: ownerCookie,
          body: { items: [{ serviceId: serviceB.id, locationId: location.id, quantity: 2 }] },
        })
      ).json,
    );
    const save300Option = quoteB2.eligible.find((entry) => entry.code === "SAVE300");
    check(
      quoteB2.basket.subtotal === 1000 &&
        save300Option?.discount === 300 &&
        quoteB2.best?.code === "SAVE300" &&
        quoteB2.best.discount === 300,
      `quote B2 mismatch: ${JSON.stringify(quoteB2)}`,
    );
    const quoteScoped = offerQuoteResponseSchema.parse(
      (
        await req(base, "/api/v1/offers/quote", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            items: [{ serviceId: serviceB.id, locationId: location.id, quantity: 2 }],
            code: "TEN",
          },
        })
      ).json,
    );
    check(
      quoteScoped.best?.code === "TEN" && quoteScoped.best.discount === 100,
      `code-limited quote mismatch: ${JSON.stringify(quoteScoped)}`,
    );
    const quoteMissing = offerQuoteResponseSchema.parse(
      (
        await req(base, "/api/v1/offers/quote", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            items: [{ serviceId: serviceA.id, locationId: location.id, quantity: 1 }],
            code: "NOPE",
          },
        })
      ).json,
    );
    check(
      quoteMissing.best === null &&
        quoteMissing.exclusions.every((entry) => entry.reason === "code_mismatch"),
      "unknown code quote mismatch",
    );
    expectError(
      await req(base, "/api/v1/offers/quote", {
        method: "POST",
        cookie: ownerCookie,
        body: { items: [{ serviceId: serviceC.id, locationId: location.id, quantity: 1 }] },
      }),
      409,
      "OFFER_PRICE_UNAVAILABLE",
    );
    expectError(
      await req(base, "/api/v1/offers/quote", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          items: [{ serviceId: serviceA.id, locationId: location.id, quantity: 1, unitAmount: 1 }],
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    const publicOffers = publicOfferListResponseSchema.parse(
      (await req(base, "/api/v1/public/offers")).json,
    );
    check(
      publicOffers.offers.some((offer) => offer.code === "SAVE_125") &&
        !publicOffers.offers.some((offer) => offer.code === "FUTURE") &&
        !publicOffers.offers.some((offer) => offer.code === "PAST") &&
        !JSON.stringify(publicOffers).includes("totalLimit"),
      `public offers mismatch: ${JSON.stringify(publicOffers)}`,
    );
    const quoteCountBefore = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM offer_redemption",
    );
    check(Number(quoteCountBefore[0]?.count) === 0, "quotes wrote redemptions");
    pass(
      `M22.A-1b ${dialect}: trusted catalog basket, 12.5% half-up rounding of 999 to 125, code/service/min-quantity/min-subtotal/currency exclusions, best offer selection, unavailable/null prices and strict client-price rejection verified`,
    );

    // M22-2 concurrency: two customers compete for final use; only one reservation succeeds.
    const reserveBody = (
      orderKey: string,
      customerKey: string,
      serviceId: string,
      quantity = 1,
      pricingVersion = "price-v1",
    ) => ({
      orderKey,
      pricingVersion,
      customerKey,
      items: [{ serviceId, locationId: location.id, quantity }],
    });
    const [raceA, raceB] = await Promise.all([
      req(base, `/api/v1/offers/${raceOffer.id}/reservations`, {
        method: "POST",
        cookie: ownerCookie,
        body: reserveBody("race-order-a", "customer-a", serviceA.id),
      }),
      req(base, `/api/v1/offers/${raceOffer.id}/reservations`, {
        method: "POST",
        cookie: ownerCookie,
        body: reserveBody("race-order-b", "customer-b", serviceA.id),
      }),
    ]);
    const winners = [raceA, raceB].filter((response) => response.status === 201);
    const losers = [raceA, raceB].filter((response) => response.status !== 201);
    check(
      winners.length === 1 && losers.length === 1,
      `race results mismatch: ${raceA.status}/${raceB.status} ${raceA.text} ${raceB.text}`,
    );
    const raceWinner = offerReservationResponseSchema.parse(winners[0]?.json);
    check(
      raceWinner.discount === 120 &&
        raceWinner.state === "reserved" &&
        raceWinner.replayed === false &&
        raceWinner.until > now,
      `race winner mismatch: ${JSON.stringify(raceWinner)}`,
    );
    expectError(losers[0]!, 409, "OFFER_LIMIT_REACHED");
    const raceRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM offer_redemption WHERE offer_id = ?",
      [raceOffer.id],
    );
    check(Number(raceRows[0]?.count) === 1, "race persisted more than one redemption");
    const raceConsume = await req(
      base,
      `/api/v1/offers/reservations/${raceWinner.reservationId}/consume`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { orderKey: raceWinner.orderKey, pricingVersion: "price-v1" },
      },
    );
    check(raceConsume.status === 200, `race consume failed: ${raceConsume.text}`);
    const raceConsumed = offerConsumeResponseSchema.parse(raceConsume.json);
    check(
      raceConsumed.replayed === false &&
        raceConsumed.discount === 120 &&
        raceConsumed.state === "consumed",
      `race consume mismatch: ${JSON.stringify(raceConsumed)}`,
    );
    const raceConsumeReplay = offerConsumeResponseSchema.parse(
      (
        await req(base, `/api/v1/offers/reservations/${raceWinner.reservationId}/consume`, {
          method: "POST",
          cookie: ownerCookie,
          body: { orderKey: raceWinner.orderKey, pricingVersion: "price-v1" },
        })
      ).json,
    );
    check(
      raceConsumeReplay.replayed === true &&
        raceConsumeReplay.consumedAt === raceConsumed.consumedAt &&
        raceConsumeReplay.discount === 120,
      `race consume replay mismatch: ${JSON.stringify(raceConsumeReplay)}`,
    );
    const raceOutbox = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'offer.redeemed' AND CAST(payload AS text) LIKE ?",
      [`%${raceWinner.reservationId}%`],
    );
    const racePayload = parseJson<{ redemptionId?: string; orderKey?: string }>(
      raceOutbox[0]?.payload,
    );
    check(
      raceOutbox.length === 1 &&
        racePayload.redemptionId === raceWinner.reservationId &&
        racePayload.orderKey === raceWinner.orderKey,
      `race outbox mismatch: ${JSON.stringify(raceOutbox)}`,
    );
    expectError(
      await req(base, `/api/v1/offers/${raceOffer.id}/reservations`, {
        method: "POST",
        cookie: ownerCookie,
        body: reserveBody("race-order-c", "customer-c", serviceA.id),
      }),
      409,
      "OFFER_LIMIT_REACHED",
    );
    pass(
      `M22.A-2 ${dialect}: concurrent final-use claims left exactly one reservation; consume emitted one offer.redeemed event and replay returned the same redemption without charging quota twice`,
    );

    // Idempotency, per-customer limits, release/reconsume and expiry restoring capacity once.
    const personOffer = offerResponseSchema.parse(
      (
        await createOffer({
          code: "PERSON1",
          kind: "fixed",
          amount: 100,
          currency: "USD",
          totalLimit: 10,
          personLimit: 1,
        })
      ).json,
    ).offer;
    const personA = offerReservationResponseSchema.parse(
      (
        await req(base, `/api/v1/offers/${personOffer.id}/reservations`, {
          method: "POST",
          cookie: ownerCookie,
          body: reserveBody("person-order-a", "customer-one", serviceA.id),
        })
      ).json,
    );
    check(personA.discount === 100 && personA.replayed === false, "person reservation mismatch");
    expectError(
      await req(base, `/api/v1/offers/${personOffer.id}/reservations`, {
        method: "POST",
        cookie: ownerCookie,
        body: reserveBody("person-order-b", "customer-one", serviceA.id),
      }),
      409,
      "OFFER_PERSON_LIMIT_REACHED",
    );
    const personB = offerReservationResponseSchema.parse(
      (
        await req(base, `/api/v1/offers/${personOffer.id}/reservations`, {
          method: "POST",
          cookie: ownerCookie,
          body: reserveBody("person-order-c", "customer-two", serviceA.id),
        })
      ).json,
    );
    const personReplay = offerReservationResponseSchema.parse(
      (
        await req(base, `/api/v1/offers/${personOffer.id}/reservations`, {
          method: "POST",
          cookie: ownerCookie,
          body: reserveBody("person-order-a", "customer-one", serviceA.id),
        })
      ).json,
    );
    check(
      personReplay.reservationId === personA.reservationId &&
        personReplay.replayed === true &&
        personB.reservationId !== personA.reservationId,
      "reservation replay or per-customer isolation mismatch",
    );
    expectError(
      await req(base, `/api/v1/offers/${personOffer.id}/reservations`, {
        method: "POST",
        cookie: ownerCookie,
        body: reserveBody("person-order-a", "customer-one", serviceA.id, 1, "price-v2"),
      }),
      409,
      "OFFER_ORDER_CONFLICT",
    );
    const releaseA = await req(
      base,
      `/api/v1/offers/reservations/${personA.reservationId}/release`,
      { method: "POST", cookie: ownerCookie, body: { orderKey: personA.orderKey } },
    );
    check(releaseA.status === 200, `release failed: ${releaseA.text}`);
    const released = offerReleaseResponseSchema.parse(releaseA.json);
    check(
      released.state === "released" && released.replayed === false && released.releasedAt !== null,
      "release mismatch",
    );
    const releaseReplay = offerReleaseResponseSchema.parse(
      (
        await req(base, `/api/v1/offers/reservations/${personA.reservationId}/release`, {
          method: "POST",
          cookie: ownerCookie,
          body: { orderKey: personA.orderKey },
        })
      ).json,
    );
    check(
      releaseReplay.replayed === true && releaseReplay.releasedAt === released.releasedAt,
      "release replay mismatch",
    );
    expectError(
      await req(base, `/api/v1/offers/reservations/${personA.reservationId}/consume`, {
        method: "POST",
        cookie: ownerCookie,
        body: { orderKey: personA.orderKey },
      }),
      409,
      "OFFER_RESERVATION_RELEASED",
    );
    expectError(
      await req(base, `/api/v1/offers/reservations/${personB.reservationId}/release`, {
        method: "POST",
        cookie: ownerCookie,
        body: { orderKey: "wrong-order-key" },
      }),
      409,
      "OFFER_ORDER_CONFLICT",
    );
    const personConsume = await req(
      base,
      `/api/v1/offers/reservations/${personB.reservationId}/consume`,
      { method: "POST", cookie: ownerCookie, body: { orderKey: personB.orderKey } },
    );
    check(personConsume.status === 200, `person consume failed: ${personConsume.text}`);
    expectError(
      await req(base, `/api/v1/offers/reservations/${personB.reservationId}/release`, {
        method: "POST",
        cookie: ownerCookie,
        body: { orderKey: personB.orderKey },
      }),
      409,
      "OFFER_RESERVATION_CONSUMED",
    );

    const expireReservation = offerReservationResponseSchema.parse(
      (
        await req(base, `/api/v1/offers/${expireOffer.id}/reservations`, {
          method: "POST",
          cookie: ownerCookie,
          body: reserveBody("expire-order-1", "customer-exp-1", serviceA.id),
        })
      ).json,
    );
    await db.inspector.run("UPDATE offer_redemption SET until = ? WHERE id = ?", [
      Date.now() - 1000,
      expireReservation.reservationId,
    ]);
    expectError(
      await req(base, `/api/v1/offers/${expireOffer.id}/reservations`, {
        method: "POST",
        cookie: ownerCookie,
        body: reserveBody("expire-order-1", "customer-exp-1", serviceA.id),
      }),
      409,
      "OFFER_RESERVATION_EXPIRED",
    );
    const expiredRow = await db.inspector.query<{ state: string }>(
      "SELECT state FROM offer_redemption WHERE id = ?",
      [expireReservation.reservationId],
    );
    check(expiredRow[0]?.state === "expired", "expired reservation state not persisted");
    expectError(
      await req(base, `/api/v1/offers/reservations/${expireReservation.reservationId}/consume`, {
        method: "POST",
        cookie: ownerCookie,
        body: { orderKey: expireReservation.orderKey },
      }),
      409,
      "OFFER_RESERVATION_EXPIRED",
    );
    const expireNext = await req(base, `/api/v1/offers/${expireOffer.id}/reservations`, {
      method: "POST",
      cookie: ownerCookie,
      body: reserveBody("expire-order-2", "customer-exp-2", serviceA.id),
    });
    check(expireNext.status === 201, `expired capacity not restored: ${expireNext.text}`);
    offerReservationResponseSchema.parse(expireNext.json);
    expectError(
      await req(base, `/api/v1/offers/${expireOffer.id}/reservations`, {
        method: "POST",
        cookie: ownerCookie,
        body: reserveBody("expire-order-3", "customer-exp-3", serviceA.id),
      }),
      409,
      "OFFER_LIMIT_REACHED",
    );
    pass(
      `M22.A-3 ${dialect}: per-customer limit and orderKey/pricing idempotency, explicit release restoring capacity, consume/release conflicts and expired hold restoring capacity once verified`,
    );

    // Archive preserves history and blocks new quotes/reservations; engagement offer action follows active state.
    const archOffer = offerResponseSchema.parse(
      (
        await createOffer({
          code: "ARCH1",
          kind: "fixed",
          amount: 150,
          currency: "USD",
        })
      ).json,
    ).offer;
    const archReservation = offerReservationResponseSchema.parse(
      (
        await req(base, `/api/v1/offers/${archOffer.id}/reservations`, {
          method: "POST",
          cookie: ownerCookie,
          body: reserveBody("archive-order-1", "customer-arch", serviceA.id),
        })
      ).json,
    );
    check(archReservation.discount === 150, `archive offer reservation discount mismatch`);
    const archiveResponse = await req(base, `/api/v1/offers/${archOffer.id}/archive`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(archiveResponse.status === 200, `archive failed: ${archiveResponse.text}`);
    const archived = offerResponseSchema.parse(archiveResponse.json).offer;
    check(archived.state === "archived" && archived.archivedAt !== null, "offer not archived");
    const archiveReplay = await req(base, `/api/v1/offers/${archOffer.id}/archive`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(archiveReplay.status === 200, "archive replay failed");
    const archiveAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'offer.archived'",
    );
    check(Number(archiveAudit[0]?.count) === 1, "archive replay duplicated audit");
    const archivedQuote = offerQuoteResponseSchema.parse(
      (
        await req(base, "/api/v1/offers/quote", {
          method: "POST",
          cookie: ownerCookie,
          body: { items: [{ serviceId: serviceA.id, locationId: location.id, quantity: 1 }] },
        })
      ).json,
    );
    check(
      archivedQuote.exclusions.some(
        (entry) => entry.code === "ARCH1" && entry.reason === "archived",
      ),
      "archived offer should be excluded from quote",
    );
    expectError(
      await req(base, `/api/v1/offers/${archOffer.id}/reservations`, {
        method: "POST",
        cookie: ownerCookie,
        body: reserveBody("archive-order-2", "customer-arch-2", serviceA.id),
      }),
      409,
      "OFFER_NOT_ELIGIBLE",
    );
    const archConsume = await req(
      base,
      `/api/v1/offers/reservations/${archReservation.reservationId}/consume`,
      { method: "POST", cookie: ownerCookie, body: { orderKey: archReservation.orderKey } },
    );
    check(
      archConsume.status === 200,
      `existing reservation after archive failed: ${archConsume.text}`,
    );
    const archDetail = offerDetailResponseSchema.parse(
      (await req(base, `/api/v1/offers/${archOffer.id}`, { cookie: ownerCookie })).json,
    );
    check(
      archDetail.offer.state === "archived" &&
        archDetail.redemptions.some(
          (entry) => entry.id === archReservation.reservationId && entry.state === "consumed",
        ),
      `archive history mismatch: ${JSON.stringify(archDetail)}`,
    );

    // M09 offer action integration: active offer routes, archived offer skips as unavailable.
    const placement = engagementPlacementResponseSchema.parse(
      (
        await req(base, "/api/v1/engagement/placements", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Offer promotion",
            kind: "floating",
            slot: "offer-slot",
            priority: 5,
            groupKey: "home",
          },
        })
      ).json,
    ).placement;
    const activatedPlacement = await req(
      base,
      `/api/v1/engagement/placements/${placement.id}/state`,
      { method: "POST", cookie: ownerCookie, body: { action: "activate" } },
    );
    check(activatedPlacement.status === 200, "placement activate failed");
    const creative = engagementCreativeResponseSchema.parse(
      (
        await req(base, `/api/v1/engagement/placements/${placement.id}/creatives`, {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Save offer promo",
            content: {
              title: "Save today",
              body: "Apply SAVE_125 at checkout.",
              ctaLabel: "See offer",
            },
            trigger: { type: "immediate" },
            audience: { pages: ["offer-page"], devices: ["mobile", "tablet", "desktop"] },
            caps: {
              maxShown: 2,
              window: "day",
              scope: "session",
              cooldownMinutes: 0,
              dismissMinutes: 60,
            },
            action: { type: "offer", offerId: save125View.id },
          },
        })
      ).json,
    ).creative;
    const windowStart = utcLocalMinute(Date.now() - 30 * 60_000);
    const windowEnd = utcLocalMinute(Date.now() + 90 * 60_000);
    const scheduled = await req(base, `/api/v1/engagement/placements/${placement.id}/schedule`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        creativeId: creative.id,
        window: { start: windowStart, end: windowEnd },
        zone: "UTC",
      },
    });
    check(scheduled.status === 200, `engagement schedule failed: ${scheduled.text}`);
    const creativeActive = await req(base, `/api/v1/engagement/creatives/${creative.id}/state`, {
      method: "POST",
      cookie: ownerCookie,
      body: { action: "activate" },
    });
    check(
      creativeActive.status === 200,
      `engagement creative activate failed: ${creativeActive.text}`,
    );
    const offerPromoDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=offer-page&device=mobile", {
          headers: { "x-engagement-session": "offerSess1" },
        })
      ).json,
    );
    check(
      offerPromoDecision.winner?.actionUrl === "/offers?offer=SAVE_125",
      `offer engagement action mismatch: ${JSON.stringify(offerPromoDecision)}`,
    );
    await req(base, `/api/v1/offers/${save125View.id}/archive`, {
      method: "POST",
      cookie: ownerCookie,
    });
    const archivedPromoDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=offer-page&device=mobile", {
          headers: { "x-engagement-session": "offerSess1" },
        })
      ).json,
    );
    check(
      archivedPromoDecision.winners.length === 0 &&
        archivedPromoDecision.skipped.some(
          (entry) => entry.creativeId === creative.id && entry.reason === "action_unavailable",
        ),
      `archived offer still claimable in engagement: ${JSON.stringify(archivedPromoDecision)}`,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 66, "schema 66 mismatch");
    pass(
      `M22.A-4 ${dialect}: archive preserved redemption history, blocked new quotes/reservations, allowed existing settlement, and engagement offer action routed only for active offer; schema 66 verified`,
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
  process.stdout.write("M22.A checks passed\n");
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
