#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  bookingConfirmResponseSchema,
  bookingHoldCreateResponseSchema,
  brandRevisionCreateResponseSchema,
  brandRevisionResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  connectionSummarySchema,
  connectionTestResponseSchema,
  designDetailResponseSchema,
  designListResponseSchema,
  designReleaseResponseSchema,
  locationResponseSchema,
  paymentCreateResponseSchema,
  presetApplyResponseSchema,
  publicPaymentResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
  setupCheckResponseSchema,
  setupOverviewResponseSchema,
  sitePublicPageResponseSchema,
  siteReleaseCreateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M47C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const PROVIDER_SECRET = "m47c-provider-secret-token-0123456789";
const SCHEMA_LEVEL = 89;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
interface Inspector {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path, { readonly: true });
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return db.query(s).all(...p) as T[];
    },
    async close() {
      db.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  return {
    async query<T>(s: string, p: unknown[] = []) {
      let index = 0;
      const converted = s.replaceAll("?", () => `$${++index}`);
      return (await pool.query(converted, p)).rows as T[];
    },
    async close() {
      await pool.end();
    },
  };
}
function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const values =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  return values
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => value.length > 0)
    .join("; ");
}
function parseJson(value: unknown): unknown {
  if (
    typeof value === "string" &&
    (value.startsWith("{") || value.startsWith("[") || value.startsWith('"'))
  ) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}
function parseObject(value: unknown): Record<string, unknown> {
  const parsed = parseJson(value);
  return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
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
  result: { status: number; json: unknown; text: string },
  status: number,
  code: string,
): string {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
  return parsed.data.message;
}
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m47c-"));

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  const cleanupPaths: string[] = [];
  if (dialect === "sqlite") {
    const path = join(workDir, "m47c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m47c", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m47c_${process.pid}`;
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
    env = { DB_DIALECT: "postgres", DATABASE_URL: target };
    inspector = pgInspector(target);
    workerArgs = ["--dialect=postgres", "--worker-id=w-m47c", "--once"];
    workerEnv = { DATABASE_URL: target };
  }

  const providerPort = await freePort();
  let providerHits = 0;
  const providerHitCount = () => providerHits;
  const provider = createHttpServer((request, response) => {
    if (request.method === "GET" && request.url === "/scopes") {
      providerHits += 1;
      if (request.headers.authorization !== `Bearer ${PROVIDER_SECRET}`) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ scopes: ["payments.charge", "payments.refund"] }));
      return;
    }
    response.writeHead(404);
    response.end("not found");
  });
  await new Promise<void>((resolve) => provider.listen(providerPort, "127.0.0.1", resolve));

  const port = await freePort();
  const claimToken = `m47c-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m47c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const setupPage = await req(base, "/admin/setup");
    check(
      setupPage.status === 200 &&
        setupPage.text.includes("Setup and readiness") &&
        setupPage.text.includes("live badge") &&
        setupPage.text.includes("Unverified hostnames cannot be associated") &&
        setupPage.text.includes("Provider recovery") &&
        setupPage.text.includes("Readiness reopened") &&
        setupPage.text.includes("existing pages stay available"),
      `setup page missing provider recovery/reopened guidance: ${setupPage.text.slice(0, 400)}`,
    );
    const paymentsPage = await req(base, "/admin/payments");
    check(
      paymentsPage.status === 200 &&
        paymentsPage.text.includes("Payments and deposits") &&
        paymentsPage.text.includes("required payment provider connection expires") &&
        paymentsPage.text.includes("existing published pages remain available"),
      `payments page missing provider recovery guidance`,
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 &&
        homePage.text.includes("/admin/setup") &&
        homePage.text.includes("/admin/payments"),
      "home links missing",
    );

    const ownerEmail = `owner-m47c-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, `owner sign-in failed: ${ownerSignIn.text}`);
    let ownerCookie = cookieHeader(ownerSignIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m47c-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, `staff sign-up failed: ${staffSignUp.text}`);
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(
      await req(base, "/api/v1/connections/missing/renew", {
        method: "POST",
        cookie: staffCookie,
        body: { expiresAt: Date.now() + 60_000 },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/connections/missing/renew", {
        method: "POST",
        body: { expiresAt: Date.now() + 60_000 },
      }),
      401,
      "UNAUTHENTICATED",
    );

    // Complete setup with a live cafe page before introducing the required provider.
    const presetApply = await req(base, "/api/v1/presets/cafe/apply", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 1 },
    });
    check(presetApply.status === 201, `cafe preset failed: ${presetApply.text}`);
    presetApplyResponseSchema.parse(presetApply.json);
    const skipConnections = await req(base, "/api/v1/setup/skip", {
      method: "POST",
      cookie: ownerCookie,
      body: { step: "connections" },
    });
    check(skipConnections.status === 200, `optional skip failed: ${skipConnections.text}`);
    setupOverviewResponseSchema.parse(skipConnections.json);
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: `Cafe M47C ${dialect}`,
        locale: "en",
        currency: "USD",
        contact: { phone: "+15550199", email: `cafe-m47c-${dialect}@example.test` },
      },
    });
    check(businessSave.status === 200, `business profile failed: ${businessSave.text}`);
    const baseTokens = {
      "color.accent": { type: "color", value: "#0f766e" },
      "color.background": { type: "color", value: "#ffffff" },
      "color.text": { type: "color", value: "#111111" },
      "color.onAccent": { type: "color", value: "#ffffff" },
      "font.body": { type: "font", value: "sans-serif" },
      "font.heading": { type: "font", value: "sans-serif" },
      "button.background": { type: "alias", ref: "color.accent" },
      "button.border": { type: "alias", ref: "color.accent" },
      "card.background": { type: "alias", ref: "color.accent" },
    };
    const brandCreate = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: { parent: null, tokens: baseTokens, logo: null },
    });
    check(brandCreate.status === 201, `brand create failed: ${brandCreate.text}`);
    const brandRevId = brandRevisionCreateResponseSchema.parse(brandCreate.json).revisionId;
    const brandPublish = await req(base, `/api/v1/brand/revisions/${brandRevId}/publish`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(brandPublish.status === 200, `brand publish failed: ${brandPublish.text}`);
    brandRevisionResponseSchema.parse(brandPublish.json);
    for (const page of [
      { key: "home", title: "Cafe home", path: "/home" },
      { key: "menu", title: "Menu", path: "/menu" },
    ]) {
      const sourceSave = await req(base, `/api/v1/translation-sources/${page.key}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields: { heading: page.key }, requiredFields: [] },
      });
      check(sourceSave.status === 200, `source ${page.key} failed: ${sourceSave.text}`);
      const translationSave = await req(base, `/api/v1/translations/${page.key}/en`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: { heading: page.title }, path: page.path },
      });
      check(
        translationSave.status === 200,
        `translation ${page.key} failed: ${translationSave.text}`,
      );
    }
    const previewPassed = setupCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/setup/checks", {
          method: "POST",
          cookie: ownerCookie,
          body: { target: "preview" },
        })
      ).json,
    );
    check(
      previewPassed.blocking.length === 0 && previewPassed.next?.key === "release",
      `preview check mismatch: ${JSON.stringify(previewPassed)}`,
    );
    const designs = designListResponseSchema.parse(
      (await req(base, "/api/v1/designs", { cookie: ownerCookie })).json,
    );
    const revisionIds: string[] = [];
    for (const pageKey of ["home", "menu"]) {
      const design = designs.designs.find((entry) => entry.pageKey === pageKey);
      check(design !== undefined, `design ${pageKey} missing`);
      const detail = designDetailResponseSchema.parse(
        (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
      );
      check(detail.headRevision !== null, `design ${pageKey} has no head revision`);
      revisionIds.push(detail.headRevision.id);
      const studioRelease = await req(
        base,
        `/api/v1/designs/${design.id}/revisions/${detail.headRevision.id}/release`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(
        studioRelease.status === 200,
        `studio revision release failed ${pageKey}: ${studioRelease.text}`,
      );
      designReleaseResponseSchema.parse(studioRelease.json);
    }
    const publishTrace = `m47c-publish-${dialect}`;
    const publish1 = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": publishTrace },
      body: { baseGeneration: 0, revisionIds },
    });
    check(publish1.status === 201, `site publish failed: ${publish1.text}`);
    const release1 = siteReleaseCreateResponseSchema.parse(publish1.json);
    const release1Id = release1.releaseId;
    const publicBefore = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      release1.state === "active" &&
        publicBefore.releaseId === release1Id &&
        publicBefore.generation === 1 &&
        JSON.stringify(publicBefore.tree).includes("Fresh coffee"),
      "live cafe page was not available before provider setup",
    );

    // Configure a required payments provider with explicit expiry and test it.
    const longExpiry = Date.now() + 3_600_000;
    const createdRes = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "payments",
        provider: "test",
        label: "Local payments",
        config: {
          baseUrl: `http://127.0.0.1:${providerPort}`,
          paymentAccount: "acct_m47c",
        },
        secret: PROVIDER_SECRET,
        scopes: ["payments.charge", "payments.refund"],
        expiresAt: longExpiry,
      },
    });
    check(createdRes.status === 201, `connection create failed: ${createdRes.text}`);
    check(!createdRes.text.includes(PROVIDER_SECRET), "connection response leaked secret");
    const connection = connectionSummarySchema.parse(createdRes.json);
    check(
      connection.state === "configured" &&
        connection.expiresAt === longExpiry &&
        connection.config.paymentAccount === "acct_m47c",
      `connection summary mismatch: ${JSON.stringify(connection)}`,
    );
    const connectionId = connection.id;
    expectError(
      await req(base, "/api/v1/connections", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          kind: "payments",
          provider: "test",
          label: "Bad expiry",
          config: { baseUrl: `http://127.0.0.1:${providerPort}`, paymentAccount: "acct_bad" },
          secret: PROVIDER_SECRET,
          expiresAt: 0,
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    const testedInitial = await req(base, `/api/v1/connections/${connectionId}/test`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(testedInitial.status === 200, `initial connection test failed: ${testedInitial.text}`);
    const initialTest = connectionTestResponseSchema.parse(testedInitial.json);
    check(
      initialTest.state === "connected" &&
        initialTest.capabilities.includes("payments.charge") &&
        initialTest.capabilities.includes("payments.refund") &&
        providerHitCount() === 1,
      "initial provider test did not report actual scopes",
    );
    const afterProvider = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    const providerViewInitial = afterProvider.providers.find(
      (entry) => entry.connectionId === connectionId,
    );
    check(
      afterProvider.setup.completed === true &&
        afterProvider.setup.reopened === false &&
        afterProvider.setup.version === 2 &&
        typeof afterProvider.setup.completedAt === "number" &&
        afterProvider.steps.find((step) => step.key === "connections")?.required === true &&
        afterProvider.steps.find((step) => step.key === "connections")?.status === "complete" &&
        providerViewInitial?.required === true &&
        providerViewInitial?.state === "connected" &&
        providerViewInitial?.expiresAt === longExpiry &&
        afterProvider.live.active === true,
      `configured provider overview mismatch: ${JSON.stringify(afterProvider)}`,
    );
    const completedAtOriginal = afterProvider.setup.completedAt;

    // Real booking/payment fixture makes the provider required for affected payment actions.
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "M47C Studio",
            zone: "UTC",
            address: { line1: "1 Main", city: "Metro" },
          },
        })
      ).json,
    ).location;
    const week = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "09:00", end: "17:00" }],
    }));
    const hours = await req(base, `/api/v1/locations/${location.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week, exceptions: [], zone: "UTC" },
    });
    check(hours.status === 200, `hours failed: ${hours.text}`);
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Payments", position: 1 },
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
            title: "Deposit Service",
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
    async function createResource(kind: "staff" | "room", name: string) {
      const response = await req(base, "/api/v1/resources", {
        method: "POST",
        cookie: ownerCookie,
        body: { kind, name, locationId: location.id, capacity: 1 },
      });
      check(response.status === 201, `resource failed: ${response.text}`);
      return resourceResponseSchema.parse(response.json).resource;
    }
    const staffResource = await createResource("staff", "M47C Practitioner");
    const roomResource = await createResource("room", "M47C Room");
    const qualification = await req(base, `/api/v1/resources/${staffResource.id}/qualifications`, {
      method: "POST",
      cookie: ownerCookie,
      body: { serviceId: service.id },
    });
    check(qualification.status === 201, `qualification failed: ${qualification.text}`);
    resourceQualificationResponseSchema.parse(qualification.json);
    const requirements = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${location.id}/requirements`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          requirements: [
            { kind: "staff", units: 1 },
            { kind: "room", units: 1 },
          ],
        },
      },
    );
    check(requirements.status === 200, `requirements failed: ${requirements.text}`);
    const rule = {
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      start: "09:00",
      end: "17:00",
      effectiveFrom: "2027-01-01",
      effectiveTo: "2027-12-31",
    };
    for (const resourceId of [staffResource.id, roomResource.id]) {
      const roster = await req(base, `/api/v1/resources/${resourceId}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { zone: "UTC", rules: [rule] },
      });
      check(roster.status === 200, `roster failed: ${roster.text}`);
      resourceRosterResponseSchema.parse(roster.json);
    }
    const start = Date.UTC(2027, 2, 7, 10, 0, 0);
    const holdRes = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `m47c-booking-${dialect}` },
      body: {
        locationId: location.id,
        serviceId: service.id,
        start,
        contact: { display: "Payer M47C", email: `payer-m47c-${dialect}@example.test` },
      },
    });
    check(holdRes.status === 201, `hold failed: ${holdRes.text}`);
    const hold = bookingHoldCreateResponseSchema.parse(holdRes.json);
    const confirmRes = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: hold.ownerKey, termsVersion: 1 },
    });
    check(confirmRes.status === 201, `confirm failed: ${confirmRes.text}`);
    const bookingId = bookingConfirmResponseSchema.parse(confirmRes.json).bookingId;
    const paymentRes = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m47c-dep-${dialect}`,
        purpose: `booking_deposit:${bookingId}`,
        pricingVersion: "deposit:5000:USD",
      },
    });
    check(paymentRes.status === 201, `initial payment failed: ${paymentRes.text}`);
    const createdPayment = paymentCreateResponseSchema.parse(paymentRes.json);
    const checkoutToken = createdPayment.checkoutUrl?.split("/pay/")[1] ?? "";
    check(createdPayment.state === "pending" && checkoutToken.length > 0, "payment link missing");
    const paymentAttempts = await inspector.query<{ connection_id: string }>(
      "SELECT connection_id FROM payment_attempt_ref WHERE payment_id = ?",
      [createdPayment.paymentId],
    );
    check(
      paymentAttempts.length === 1 &&
        paymentAttempts[0]?.connection_id === connectionId &&
        providerHitCount() === 1,
      "payment attempt did not bind required provider",
    );
    const publicPaymentBefore = publicPaymentResponseSchema.parse(
      (await req(base, `/api/v1/public/payments/${encodeURIComponent(checkoutToken)}`)).json,
    ).payment;
    check(
      publicPaymentBefore.paymentId === createdPayment.paymentId &&
        publicPaymentBefore.state === "pending",
      "existing payment link unavailable before expiry",
    );

    // Queue a delivery while connected, then renew expiry near-term and retest.
    const queuedDelivery = await req(base, `/api/v1/connections/${connectionId}/deliveries`, {
      method: "POST",
      cookie: ownerCookie,
      body: { eventId: "m47c-queued" },
    });
    check(queuedDelivery.status === 202, `queue delivery failed: ${queuedDelivery.text}`);
    const shortExpiry = Date.now() + 4000;
    const renewed = await req(base, `/api/v1/connections/${connectionId}/renew`, {
      method: "POST",
      cookie: ownerCookie,
      body: { expiresAt: shortExpiry },
    });
    check(renewed.status === 200, `renew failed: ${renewed.text}`);
    const renewedConnection = connectionSummarySchema.parse(renewed.json);
    check(
      renewedConnection.state === "configured" &&
        renewedConnection.expiresAt === shortExpiry &&
        renewedConnection.config.paymentAccount === "acct_m47c" &&
        providerHitCount() === 1,
      `renewed connection mismatch: ${JSON.stringify(renewedConnection)}`,
    );
    const testedBeforeExpiry = await req(base, `/api/v1/connections/${connectionId}/test`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(testedBeforeExpiry.status === 200, `renewed test failed: ${testedBeforeExpiry.text}`);
    check(
      connectionTestResponseSchema.parse(testedBeforeExpiry.json).state === "connected",
      "renewed test not connected",
    );
    const waitMs = Math.max(0, shortExpiry - Date.now() + 120);
    await sleep(waitMs);

    // M47.C: readiness reopened, existing pages stay available.
    const reopened = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    const connectionsStep = reopened.steps.find((step) => step.key === "connections");
    const expiredProvider = reopened.providers.find((entry) => entry.connectionId === connectionId);
    check(
      reopened.setup.completed === false &&
        reopened.setup.reopened === true &&
        reopened.setup.version === 2 &&
        reopened.setup.completedAt === completedAtOriginal &&
        reopened.setup.step === "connections" &&
        reopened.next?.key === "connections" &&
        reopened.next?.required === true &&
        reopened.next?.href === "/admin/setup#provider-recovery" &&
        reopened.next?.why.includes("expired") &&
        reopened.next?.why.includes("Local payments") &&
        reopened.next?.fix.toLowerCase().includes("renew") &&
        reopened.next?.fix.toLowerCase().includes("test") &&
        connectionsStep?.required === true &&
        connectionsStep?.status === "pending" &&
        reopened.blocking.some(
          (issue) =>
            issue.step === "connections" &&
            issue.severity === "blocking" &&
            issue.why.includes("expired") &&
            issue.href === "/admin/setup#provider-recovery",
        ) &&
        reopened.warnings.length === 0 &&
        expiredProvider?.required === true &&
        expiredProvider?.state === "expired" &&
        expiredProvider?.expiresAt === shortExpiry &&
        expiredProvider?.recovery !== null &&
        expiredProvider?.href === "/admin/setup#provider-recovery" &&
        reopened.live.active === true &&
        reopened.live.releaseId === release1Id &&
        reopened.live.generation === 1 &&
        reopened.siteAddress === base,
      `reopened overview mismatch: ${JSON.stringify(reopened)}`,
    );
    const publicDuring = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const publicPaymentDuring = publicPaymentResponseSchema.parse(
      (await req(base, `/api/v1/public/payments/${encodeURIComponent(checkoutToken)}`)).json,
    ).payment;
    const liveRow = await inspector.query<{ release_id: string; generation: number | string }>(
      "SELECT release_id, generation FROM site_live LIMIT 1",
    );
    check(
      publicDuring.releaseId === release1Id &&
        publicDuring.generation === 1 &&
        JSON.stringify(publicDuring.tree).includes("Fresh coffee") &&
        publicPaymentDuring.paymentId === createdPayment.paymentId &&
        publicPaymentDuring.state === "pending" &&
        liveRow[0]?.release_id === release1Id &&
        Number(liveRow[0]?.generation) === 1,
      "existing pages or live release changed during provider expiry",
    );
    const publishCheckBlocked = setupCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/setup/checks", {
          method: "POST",
          cookie: ownerCookie,
          body: { target: "publish" },
        })
      ).json,
    );
    check(
      publishCheckBlocked.blocking.some(
        (issue) => issue.step === "connections" && issue.why.includes("expired"),
      ) &&
        publishCheckBlocked.warnings.length === 0 &&
        publishCheckBlocked.next?.key === "connections",
      `blocked publish check mismatch: ${JSON.stringify(publishCheckBlocked)}`,
    );
    const blockedCheckRows = await inspector.query<{ status: string; reason: string }>(
      "SELECT status, reason FROM setup_check WHERE key = 'publish'",
    );
    check(
      blockedCheckRows[0]?.status === "blocked" && blockedCheckRows[0]?.reason.includes("expired"),
      "blocked publish check was not persisted",
    );
    expectError(
      await req(base, "/api/v1/setup/skip", {
        method: "POST",
        cookie: ownerCookie,
        body: { step: "connections" },
      }),
      409,
      "SETUP_STEP_REQUIRED",
    );
    pass(
      `M47.C-1/2 ${dialect}: required provider expiry reopened setup (completed=false,reopened=true,next=connections) while public page/payment link stayed live and required skip was rejected`,
    );

    // Affected actions explain recovery and create no duplicate business effects.
    const paymentCountBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM payment",
    );
    const attemptCountBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM payment_attempt_ref",
    );
    const blockedPaymentMessage = expectError(
      await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey: `m47c-dep-blocked-${dialect}`,
          purpose: `booking_deposit:${bookingId}`,
          pricingVersion: "deposit:5000:USD",
        },
      }),
      409,
      "PAYMENT_PROVIDER_EXPIRED",
    );
    check(
      blockedPaymentMessage.includes("Local payments") &&
        blockedPaymentMessage.toLowerCase().includes("expired") &&
        blockedPaymentMessage.toLowerCase().includes("renew") &&
        blockedPaymentMessage.includes("/admin/setup#provider-recovery"),
      `blocked payment recovery message mismatch: ${blockedPaymentMessage}`,
    );
    const testExpiredMessage = expectError(
      await req(base, `/api/v1/connections/${connectionId}/test`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "CONNECTION_EXPIRED",
    );
    check(
      testExpiredMessage.toLowerCase().includes("renew") &&
        testExpiredMessage.toLowerCase().includes("test"),
      `expired test recovery message mismatch: ${testExpiredMessage}`,
    );
    const jobCountBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM job",
    );
    const deliveryExpiredMessage = expectError(
      await req(base, `/api/v1/connections/${connectionId}/deliveries`, {
        method: "POST",
        cookie: ownerCookie,
        body: { eventId: "m47c-blocked-new" },
      }),
      409,
      "CONNECTION_EXPIRED",
    );
    check(
      deliveryExpiredMessage.toLowerCase().includes("renew"),
      `expired delivery recovery message mismatch: ${deliveryExpiredMessage}`,
    );
    const paymentCountAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM payment",
    );
    const attemptCountAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM payment_attempt_ref",
    );
    const jobCountAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM job",
    );
    check(
      providerHitCount() === 2 &&
        Number(paymentCountBefore[0]?.count) === 1 &&
        Number(paymentCountAfter[0]?.count) === 1 &&
        Number(attemptCountBefore[0]?.count) === 1 &&
        Number(attemptCountAfter[0]?.count) === 1 &&
        Number(jobCountBefore[0]?.count) === Number(jobCountAfter[0]?.count),
      "expired provider actions leaked provider calls, payments or jobs",
    );
    const worker = spawnSync(process.execPath, [WORKER_CLI, ...workerArgs], {
      env: {
        ...process.env,
        ...serverEnv,
        ...workerEnv,
        BETTER_AUTH_SECRET: serverEnv.BETTER_AUTH_SECRET,
      },
      encoding: "utf8",
      timeout: 30_000,
    });
    check(worker.status === 0, `worker failed: ${worker.stderr || worker.stdout}`);
    const blockedDeliveries = await inspector.query<{ status: string }>(
      "SELECT status FROM delivery WHERE connection_id = ? AND event_id = 'm47c-queued'",
      [connectionId],
    );
    const blockedAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'integration.delivery_blocked' AND target_key = ?",
      [`connection:${connectionId}`],
    );
    const deliveredOutbox = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'integration.delivered'",
    );
    check(
      blockedDeliveries.length === 1 &&
        blockedDeliveries[0]?.status === "blocked" &&
        blockedAudit.length === 1 &&
        parseObject(blockedAudit[0]?.change).reason === "connection_expired" &&
        Number(deliveredOutbox[0]?.count) === 0,
      "expired queued delivery was not blocked without outbound effect",
    );
    pass(
      `M47.C-3 ${dialect}: expired provider rejected payment/test/delivery actions with recovery guidance, no extra payments/jobs/provider calls, and blocked queued worker delivery`,
    );

    // Recovery: renew expiry with a future timestamp, retest, verify restored readiness without duplicate completion.
    const recoveredExpiry = Date.now() + 3_600_000;
    const renewRecovered = await req(base, `/api/v1/connections/${connectionId}/renew`, {
      method: "POST",
      cookie: ownerCookie,
      body: { expiresAt: recoveredExpiry },
    });
    check(renewRecovered.status === 200, `recovery renew failed: ${renewRecovered.text}`);
    const recoveredConnectionBeforeTest = connectionSummarySchema.parse(renewRecovered.json);
    const afterRenewBeforeTest = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    check(
      recoveredConnectionBeforeTest.state === "configured" &&
        recoveredConnectionBeforeTest.expiresAt === recoveredExpiry &&
        afterRenewBeforeTest.setup.completed === false &&
        afterRenewBeforeTest.setup.reopened === true &&
        afterRenewBeforeTest.providers.find((entry) => entry.connectionId === connectionId)
          ?.state === "configured" &&
        afterRenewBeforeTest.next?.key === "connections",
      "renewal before retest did not keep readiness reopened",
    );
    const testedRecovered = await req(base, `/api/v1/connections/${connectionId}/test`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(testedRecovered.status === 200, `recovery test failed: ${testedRecovered.text}`);
    check(
      connectionTestResponseSchema.parse(testedRecovered.json).state === "connected" &&
        providerHitCount() === 3,
      "recovered provider test failed",
    );
    const recoveredOverview = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    const recoveredProvider = recoveredOverview.providers.find(
      (entry) => entry.connectionId === connectionId,
    );
    check(
      recoveredOverview.setup.completed === true &&
        recoveredOverview.setup.reopened === false &&
        recoveredOverview.setup.version === 2 &&
        recoveredOverview.setup.completedAt === completedAtOriginal &&
        recoveredOverview.setup.step === "complete" &&
        recoveredOverview.next === null &&
        recoveredOverview.blocking.length === 0 &&
        recoveredOverview.warnings.length === 0 &&
        recoveredOverview.steps.find((step) => step.key === "connections")?.status === "complete" &&
        recoveredProvider?.state === "connected" &&
        recoveredProvider?.required === true &&
        recoveredProvider?.expiresAt === recoveredExpiry &&
        recoveredOverview.live.active === true &&
        recoveredOverview.live.releaseId === release1Id &&
        recoveredOverview.live.generation === 1,
      `recovered overview mismatch: ${JSON.stringify(recoveredOverview)}`,
    );
    const recoveredPayment = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m47c-dep-recovered-${dialect}`,
        purpose: `booking_deposit:${bookingId}`,
        pricingVersion: "deposit:5000:USD",
      },
    });
    check(recoveredPayment.status === 201, `recovered payment failed: ${recoveredPayment.text}`);
    const recoveredPaymentView = paymentCreateResponseSchema.parse(recoveredPayment.json);
    check(
      recoveredPaymentView.paymentId !== createdPayment.paymentId &&
        recoveredPaymentView.state === "pending",
      "recovered payment did not create a new intent",
    );
    const publishCheckAfter = setupCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/setup/checks", {
          method: "POST",
          cookie: ownerCookie,
          body: { target: "publish" },
        })
      ).json,
    );
    check(
      publishCheckAfter.blocking.length === 0 &&
        publishCheckAfter.warnings.length === 0 &&
        publishCheckAfter.next === null,
      `publish check after recovery mismatch: ${JSON.stringify(publishCheckAfter)}`,
    );

    // Audit/outbox/secret redaction and persistence.
    const auditRows = await inspector.query<{ action: string; change: unknown; trace: string }>(
      "SELECT action, change, trace FROM audit WHERE action LIKE 'setup.%' OR action LIKE 'integration.%' OR action LIKE 'payment.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const setupCompletedAudit = auditRows.filter((row) => row.action === "setup.completed");
    const renewedAudit = auditRows.filter((row) => row.action === "integration.renewed");
    const testedAudit = auditRows.filter((row) => row.action === "integration.tested");
    check(
      setupCompletedAudit.length === 1 &&
        setupCompletedAudit[0]?.trace === publishTrace &&
        parseObject(setupCompletedAudit[0]?.change).releaseId === release1Id &&
        renewedAudit.length === 2 &&
        renewedAudit.every((row) => {
          const change = parseObject(row.change);
          return (
            change.authReplaced === false &&
            change.provider === "test" &&
            typeof change.expiresAt === "number"
          );
        }) &&
        testedAudit.length === 3 &&
        !auditText.includes(PROVIDER_SECRET) &&
        !auditText.includes("/scopes") &&
        !auditText.includes(`127.0.0.1:${providerPort}`),
      `audit redaction/completion mismatch: ${auditText}`,
    );
    const outboxRows = await inspector.query<{
      event_type: string;
      event_version: number | string;
      aggregate_id: string;
      stream_sequence: number | string;
      trace: string;
      payload: unknown;
    }>(
      "SELECT event_type, event_version, aggregate_id, stream_sequence, trace, payload FROM outbox",
    );
    const outboxText = outboxRows.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    const setupOutbox = outboxRows.filter((row) => row.event_type === "setup.completed");
    check(
      setupOutbox.length === 1 &&
        Number(setupOutbox[0]?.event_version) === 1 &&
        setupOutbox[0]?.aggregate_id === "singleton" &&
        Number(setupOutbox[0]?.stream_sequence) === 2 &&
        setupOutbox[0]?.trace === publishTrace &&
        parseObject(setupOutbox[0]?.payload).releaseId === release1Id &&
        !outboxText.includes(PROVIDER_SECRET) &&
        !outboxText.includes("/scopes"),
      `setup completed outbox/redaction mismatch: ${JSON.stringify(setupOutbox)}`,
    );
    const setupRow = await inspector.query<{ completed: unknown; version: number | string }>(
      "SELECT completed, version FROM setup LIMIT 1",
    );
    const storedSetup = parseObject(setupRow[0]?.completed);
    const connectionRow = await inspector.query<{
      state: string;
      config: unknown;
      secret_ref: string | null;
      revision: number | string;
    }>("SELECT state, config, secret_ref, revision FROM connection WHERE id = ?", [connectionId]);
    const secretRows = await inspector.query<{ ciphertext: string }>(
      "SELECT ciphertext FROM connection_secret WHERE id = ?",
      [connectionRow[0]?.secret_ref ?? ""],
    );
    const schemaRows = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    const connectionConfig = parseObject(connectionRow[0]?.config);
    check(
      Number(setupRow[0]?.version) === 2 &&
        storedSetup.completedAt === completedAtOriginal &&
        storedSetup.releaseId === release1Id &&
        connectionRow[0]?.state === "connected" &&
        connectionConfig.expiresAt === recoveredExpiry &&
        connectionConfig.paymentAccount === "acct_m47c" &&
        connectionRow[0]?.secret_ref !== null &&
        secretRows.length === 1 &&
        !secretRows[0]?.ciphertext.includes(PROVIDER_SECRET) &&
        Number(connectionRow[0]?.revision) >= 5 &&
        Number(schemaRows[0]?.schema_level) === SCHEMA_LEVEL,
      "setup/connection/secret/schema persistence mismatch",
    );
    pass(
      `M47.C-4 ${dialect}: renew+test restored readiness without duplicate setup completion/version, new payment succeeded, audit/outbox redacted, schema level ${SCHEMA_LEVEL}`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const resumeSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(resumeSignIn.status === 200, `resume sign-in failed: ${resumeSignIn.text}`);
    ownerCookie = cookieHeader(resumeSignIn.response);
    const persisted = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    const persistedPage = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const finalOutbox = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'setup.completed'",
    );
    check(
      persisted.setup.completed === true &&
        persisted.setup.reopened === false &&
        persisted.setup.version === 2 &&
        persisted.providers.find((entry) => entry.connectionId === connectionId)?.state ===
          "connected" &&
        persisted.live.active === true &&
        persisted.live.releaseId === release1Id &&
        persisted.live.generation === 1 &&
        persistedPage.releaseId === release1Id &&
        persistedPage.generation === 1 &&
        Number(finalOutbox[0]?.count) === 1,
      "recovered readiness/live page/single completion did not persist after restart",
    );
    const restartPage = await req(base, "/admin/setup");
    check(
      restartPage.status === 200 && restartPage.text.includes("Provider recovery"),
      "setup UI unavailable after restart",
    );
    pass(
      `M47.C-5 ${dialect}: recovered provider readiness, live page and single setup completion survived restart`,
    );
  } finally {
    await server.stop();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
    await inspector.close();
    for (const path of cleanupPaths) {
      try {
        rmSync(path, { force: true });
      } catch {
        // Ignore cleanup failure; next run creates fresh files.
      }
    }
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M47.C checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // Best-effort cleanup of disposable database.
    }
  }
  await adminPool.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
}
