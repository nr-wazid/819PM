#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  bookingConfirmResponseSchema,
  bookingDetailResponseSchema,
  bookingHoldCreateResponseSchema,
  bookingResponseSchema,
  catalogAvailabilityResponseSchema,
  catalogCategoryResponseSchema,
  catalogPublicResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  connectionSummarySchema,
  connectionTestResponseSchema,
  crmIntakeResponseSchema,
  hoursUpdateResponseSchema,
  locationResponseSchema,
  orderListResponseSchema,
  orderResponseSchema,
  paymentCreateResponseSchema,
  paymentResponseSchema,
  portalAppointmentResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalQuotesResponseSchema,
  quoteDecisionResponseSchema,
  quoteResponseSchema,
  quoteSendResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M14C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path, { readonly: true });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return db.query(sqlText).all(...params) as T[];
    },
    async close() {
      db.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      let index = 0;
      const converted = sqlText.replaceAll("?", () => `$${++index}`);
      return (await pool.query(converted, params)).rows as T[];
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
  return parsed.data;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m14c-"));
const cleanupPaths: string[] = [];
let databaseCounter = 0;

async function createFixture(dialect: "sqlite" | "postgres"): Promise<{
  env: Record<string, string>;
  inspector: Inspector;
}> {
  databaseCounter += 1;
  if (dialect === "sqlite") {
    const path = join(workDir, `m14c-${databaseCounter}.sqlite`);
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: sqliteInspector(path),
    };
  }
  const name = `svc_m14c_${process.pid}_${databaseCounter}`;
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
  };
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createFixture(dialect);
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
  const providerSecret = "whsec_m14c_provider_secret_0123456789";
  const port = await freePort();
  const env = {
    ...db.env,
    BETTER_AUTH_SECRET: `m14c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m14c-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  let server = await startServer(env, port);
  let base = server.baseUrl;
  try {
    const ownerEmail = `owner-m14c-${dialect}@example.test`;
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

    // SSR guidance before data loads.
    const catalogSsr = await req(base, "/catalog");
    const bookSsr = await req(base, "/book");
    const quotesSsr = await req(base, "/admin/quotes");
    check(
      catalogSsr.status === 200 &&
        catalogSsr.text.includes("appointment controls are not rendered") &&
        catalogSsr.text.includes("quote CTA") &&
        bookSsr.status === 200 &&
        bookSsr.text.includes("quote-only bookings never initiate an unpriced charge") &&
        quotesSsr.status === 200 &&
        quotesSsr.text.includes("Quote-priced catalog services require an explicit unit price"),
      "M14.C SSR guidance missing",
    );

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: `M14C Studio ${dialect}`,
        locale: "en",
        currency: "USD",
        contact: { email: `hello-m14c-${dialect}@example.test` },
      },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const branch = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Pricing Branch",
            zone: "UTC",
            address: { line1: "1 Main St", city: "Metro" },
          },
        })
      ).json,
    ).location;
    const week = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "09:00", end: "17:00" }],
    }));
    const hoursSave = await req(base, `/api/v1/locations/${branch.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week, exceptions: [], zone: "UTC" },
    });
    check(hoursSave.status === 200, `hours save failed: ${hoursSave.text}`);
    hoursUpdateResponseSchema.parse(hoursSave.json);

    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Pricing Modes", position: 1 },
        })
      ).json,
    ).category;
    async function createService(input: {
      title: string;
      kind: "menu_item" | "service" | "package";
      pricing: "fixed" | "starting" | "free" | "quote";
      durationMin?: number;
      bookable: boolean;
    }) {
      const response = await req(base, "/api/v1/catalog/services", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          categoryId: category.id,
          ...input,
          beforeMin: 0,
          afterMin: 0,
        },
      });
      check(response.status === 201, `service ${input.title} failed: ${response.text}`);
      return catalogServiceResponseSchema.parse(response.json).service;
    }
    const fixedService = await createService({
      title: "Fixed Consultation",
      kind: "service",
      pricing: "fixed",
      durationMin: 60,
      bookable: true,
    });
    const quoteService = await createService({
      title: "Custom Project",
      kind: "service",
      pricing: "quote",
      durationMin: 60,
      bookable: true,
    });
    const freeService = await createService({
      title: "Open House",
      kind: "service",
      pricing: "free",
      durationMin: 60,
      bookable: true,
    });
    const startingService = await createService({
      title: "Starter Package",
      kind: "package",
      pricing: "starting",
      bookable: false,
    });
    const quoteMenuService = await createService({
      title: "Bespoke Menu",
      kind: "menu_item",
      pricing: "quote",
      bookable: false,
    });
    async function saveOffering(
      serviceId: string,
      body: { amount?: number; currency: string; visible: boolean },
    ) {
      const response = await req(
        base,
        `/api/v1/catalog/services/${serviceId}/offerings/${branch.id}`,
        { method: "PUT", cookie: ownerCookie, body },
      );
      check(response.status === 200, `offering ${serviceId} failed: ${response.text}`);
    }
    await saveOffering(fixedService.id, { amount: 5000, currency: "USD", visible: true });
    await saveOffering(quoteService.id, { currency: "USD", visible: true });
    await saveOffering(freeService.id, { amount: 0, currency: "USD", visible: true });
    await saveOffering(startingService.id, { amount: 4500, currency: "USD", visible: true });
    await saveOffering(quoteMenuService.id, { currency: "USD", visible: true });

    // Booking resources exist for all three bookable services.
    const staffResource = resourceResponseSchema.parse(
      (
        await req(base, "/api/v1/resources", {
          method: "POST",
          cookie: ownerCookie,
          body: { kind: "staff", name: "Mode Practitioner", locationId: branch.id, capacity: 1 },
        })
      ).json,
    ).resource;
    const roomResource = resourceResponseSchema.parse(
      (
        await req(base, "/api/v1/resources", {
          method: "POST",
          cookie: ownerCookie,
          body: { kind: "room", name: "Mode Room", locationId: branch.id, capacity: 1 },
        })
      ).json,
    ).resource;
    for (const service of [fixedService, quoteService, freeService]) {
      const qualification = await req(
        base,
        `/api/v1/resources/${staffResource.id}/qualifications`,
        {
          method: "POST",
          cookie: ownerCookie,
          body: { serviceId: service.id },
        },
      );
      check(qualification.status === 201, `qualification failed: ${qualification.text}`);
      resourceQualificationResponseSchema.parse(qualification.json);
      const requirements = await req(
        base,
        `/api/v1/catalog/services/${service.id}/offerings/${branch.id}/requirements`,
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
    }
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

    const publicCatalog = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branch.id}&locale=en`)).json,
    );
    const items = publicCatalog.categories.flatMap((entry) => entry.items);
    const item = (id: string) => items.find((entry) => entry.serviceId === id);
    check(
      item(fixedService.id)?.price.pricing === "fixed" &&
        item(fixedService.id)?.price.amount === 5000 &&
        item(fixedService.id)?.price.display === "USD 50.00" &&
        item(quoteService.id)?.price.pricing === "quote" &&
        item(quoteService.id)?.price.amount === null &&
        item(quoteService.id)?.price.display === "Quote" &&
        item(quoteMenuService.id)?.price.pricing === "quote" &&
        item(quoteMenuService.id)?.price.amount === null &&
        item(quoteMenuService.id)?.price.display === "Quote" &&
        item(freeService.id)?.price.pricing === "free" &&
        item(freeService.id)?.price.amount === 0 &&
        item(freeService.id)?.price.display === "Free" &&
        item(startingService.id)?.price.pricing === "starting" &&
        item(startingService.id)?.price.amount === 4500 &&
        item(startingService.id)?.price.display === "From USD 45.00" &&
        items.every((entry) => entry.bookingAction === null),
      `public catalog pricing modes mismatch: ${JSON.stringify(items)}`,
    );
    const quoteAvailability = catalogAvailabilityResponseSchema.parse(
      (
        await req(base, "/api/v1/public/catalog/availability", {
          method: "POST",
          body: { locationId: branch.id, serviceId: quoteService.id, date: "2027-03-01" },
        })
      ).json,
    );
    check(
      quoteAvailability.basePrice.pricing === "quote" &&
        quoteAvailability.basePrice.amount === null &&
        quoteAvailability.basePrice.display === "Quote" &&
        quoteAvailability.totalAmount === null &&
        quoteAvailability.totalDisplay === "Quote" &&
        quoteAvailability.slots.length > 0,
      `quote availability mismatch: ${JSON.stringify(quoteAvailability)}`,
    );
    pass(
      `M14.C-1 ${dialect}: public catalog, availability and SSR distinguish fixed, starting, free and quote modes while keeping bookingAction null and quote CTA guidance`,
    );

    // Payment provider connection for real payment-intent creation.
    const connectionRes = await req(base, "/api/v1/connections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        kind: "payments",
        provider: "test",
        label: "M14C local payments",
        config: { baseUrl: `http://127.0.0.1:${providerPort}`, paymentAccount: "acct_m14c" },
        secret: providerSecret,
        scopes: ["payments.charge", "payments.refund"],
      },
    });
    check(connectionRes.status === 201, `connection create failed: ${connectionRes.text}`);
    const connection = connectionSummarySchema.parse(connectionRes.json);
    const connectionTest = await req(base, `/api/v1/connections/${connection.id}/test`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(connectionTest.status === 200, `connection test failed: ${connectionTest.text}`);
    check(
      connectionTestResponseSchema.parse(connectionTest.json).state === "connected",
      "payment provider did not connect",
    );

    // Customer user, contact and portal link for quote decisions.
    const customerEmail = `customer-m14c-${dialect}@example.test`;
    const customerSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: customerEmail, password: PASSWORD, name: "M14C Customer" },
    });
    check(customerSignUp.status === 200, `customer signup failed: ${customerSignUp.text}`);
    const customerId = (customerSignUp.json as { user?: { id?: string } }).user?.id ?? "";
    check(customerId.length > 0, "customer user id missing");
    const customerCookie = cookieHeader(customerSignUp.response);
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
        display: `M14C Client ${dialect}`,
        verifiedSubject: customerEmail,
        channels: [{ kind: "email", value: customerEmail }],
        source: "reception",
        activity: { sourceKey: `m14c-contact-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(contactRes.status === 201, `contact intake failed: ${contactRes.text}`);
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

    const validUntil = Date.now() + 7 * 24 * 60 * 60_000;
    // M34 catalog quote mode guards.
    expectError(
      await req(base, "/api/v1/quotes", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          contactId: contact.id,
          currency: "USD",
          lines: [{ serviceId: quoteService.id, locationId: branch.id, quantity: 1 }],
          validUntil,
          terms: "Missing quote price",
        },
      }),
      400,
      "QUOTE_PRICE_REQUIRED",
    );
    expectError(
      await req(base, "/api/v1/quotes", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          contactId: contact.id,
          currency: "USD",
          lines: [
            {
              serviceId: fixedService.id,
              locationId: branch.id,
              quantity: 1,
              unitPriceMinor: 6000,
            },
          ],
          validUntil,
          terms: "Mismatched fixed price",
        },
      }),
      400,
      "QUOTE_PRICE_MISMATCH",
    );
    expectError(
      await req(base, "/api/v1/quotes", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          contactId: contact.id,
          currency: "USD",
          lines: [
            {
              serviceId: freeService.id,
              locationId: branch.id,
              quantity: 1,
              unitPriceMinor: 100,
            },
          ],
          validUntil,
          terms: "Mismatched free price",
        },
      }),
      400,
      "QUOTE_PRICE_MISMATCH",
    );
    const failedQuoteRows = await db.inspector.query<{
      quotes: number | string;
      revisions: number | string;
      audits: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM quote) AS quotes, (SELECT COUNT(*) FROM quote_revision) AS revisions, (SELECT COUNT(*) FROM audit WHERE action = 'quote.created') AS audits",
    );
    check(
      Number(failedQuoteRows[0]?.quotes) === 0 &&
        Number(failedQuoteRows[0]?.revisions) === 0 &&
        Number(failedQuoteRows[0]?.audits) === 0,
      `invalid quote prices created rows: ${JSON.stringify(failedQuoteRows)}`,
    );

    async function createSendAcceptQuote(lines: Array<Record<string, unknown>>, terms: string) {
      const createRes = await req(base, "/api/v1/quotes", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId: contact.id, currency: "USD", lines, validUntil, terms },
      });
      check(createRes.status === 201, `quote create failed: ${createRes.text}`);
      const quote = quoteResponseSchema.parse(createRes.json).quote;
      const revision = quote.revisions[0];
      check(revision !== undefined, "quote revision missing");
      const sendRes = await req(base, `/api/v1/quotes/${quote.id}/revisions/${revision.id}/send`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      });
      check(sendRes.status === 200, `quote send failed: ${sendRes.text}`);
      const sent = quoteSendResponseSchema.parse(sendRes.json);
      const portal = portalQuotesResponseSchema.parse(
        (await req(base, "/api/v1/portal/quotes", { cookie: customerCookie })).json,
      );
      check(
        portal.quotes.some(
          (entry) =>
            entry.id === quote.id && entry.revisions[0]?.totalMinor === revision.totalMinor,
        ),
        "portal did not show sent quote",
      );
      const acceptRes = await req(base, `/api/v1/quote-revisions/${revision.id}/decision`, {
        method: "POST",
        cookie: customerCookie,
        headers: { "x-quote-approval-token": sent.approvalToken },
        body: { outcome: "accept" },
      });
      check(acceptRes.status === 200, `quote accept failed: ${acceptRes.text}`);
      const accepted = quoteDecisionResponseSchema.parse(acceptRes.json);
      check(
        accepted.status === "accepted" &&
          accepted.receipt.revisionDigest === revision.contentDigest,
        "quote acceptance receipt mismatch",
      );
      const orders = orderListResponseSchema.parse(
        (await req(base, `/api/v1/orders?contactId=${contact.id}`, { cookie: ownerCookie })).json,
      ).orders;
      const order = orders.find((entry) => entry.sourceKey === `quote:${quote.id}:${revision.id}`);
      check(order !== undefined, "accepted quote did not create an order");
      return { quote, revision, sent, accepted, order };
    }

    const mainQuote = await createSendAcceptQuote(
      [
        {
          serviceId: quoteService.id,
          locationId: branch.id,
          quantity: 2,
          unitPriceMinor: 12500,
          adjustmentMinor: -500,
        },
        { serviceId: fixedService.id, locationId: branch.id, quantity: 1 },
        { serviceId: freeService.id, locationId: branch.id, quantity: 1 },
        {
          serviceId: startingService.id,
          locationId: branch.id,
          quantity: 1,
          unitPriceMinor: 5500,
        },
      ],
      "M14C mixed modes terms",
    );
    const mainRevision = mainQuote.revision;
    check(
      mainRevision.totalMinor === 35000 &&
        mainRevision.currency === "USD" &&
        mainRevision.lines.length === 4 &&
        mainRevision.lines[0]?.serviceId === quoteService.id &&
        mainRevision.lines[0]?.description === "Custom Project" &&
        mainRevision.lines[0]?.unitPriceMinor === 12500 &&
        mainRevision.lines[0]?.adjustmentMinor === -500 &&
        mainRevision.lines[0]?.amountMinor === 24500 &&
        mainRevision.lines[1]?.description === "Fixed Consultation" &&
        mainRevision.lines[1]?.unitPriceMinor === 5000 &&
        mainRevision.lines[1]?.amountMinor === 5000 &&
        mainRevision.lines[2]?.description === "Open House" &&
        mainRevision.lines[2]?.unitPriceMinor === 0 &&
        mainRevision.lines[2]?.amountMinor === 0 &&
        mainRevision.lines[3]?.description === "Starter Package" &&
        mainRevision.lines[3]?.unitPriceMinor === 5500 &&
        mainRevision.lines[3]?.amountMinor === 5500 &&
        mainQuote.order.agreement.type === "quote" &&
        mainQuote.order.agreement.totalMinor === 35000 &&
        mainQuote.order.agreement.currency === "USD" &&
        mainQuote.order.agreement.lines?.length === 4 &&
        mainQuote.order.state === "planned" &&
        mainQuote.order.assignedUserId === ownerId,
      `mixed-mode quote/order mismatch: ${JSON.stringify({ mainQuote })}`,
    );
    const mainOrderPaymentRes = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m14c-quote-order-${dialect}`,
        purpose: `order_payment:${mainQuote.order.id}`,
        pricingVersion: `order:${mainQuote.order.agreement.revisionDigest ?? ""}`,
      },
    });
    check(mainOrderPaymentRes.status === 201, `order payment failed: ${mainOrderPaymentRes.text}`);
    const mainOrderPayment = paymentCreateResponseSchema.parse(mainOrderPaymentRes.json);
    check(
      mainOrderPayment.state === "pending" &&
        mainOrderPayment.checkoutUrl?.startsWith(`${base}/pay/`) === true,
      `order payment response mismatch: ${JSON.stringify(mainOrderPayment)}`,
    );
    const replayOrderPayment = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m14c-quote-order-${dialect}`,
        purpose: `order_payment:${mainQuote.order.id}`,
        pricingVersion: `order:${mainQuote.order.agreement.revisionDigest ?? ""}`,
      },
    });
    check(
      replayOrderPayment.status === 200 &&
        paymentCreateResponseSchema.parse(replayOrderPayment.json).paymentId ===
          mainOrderPayment.paymentId,
      "order payment replay duplicated payment",
    );

    // Catalog edit after acceptance must not mutate the quote or order.
    const quoteTitleEdit = await req(base, `/api/v1/catalog/services/${quoteService.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { title: "Edited Custom Project" },
    });
    check(quoteTitleEdit.status === 200, `quote service edit failed: ${quoteTitleEdit.text}`);
    const quoteAfterEdit = quoteResponseSchema.parse(
      (await req(base, `/api/v1/quotes/${mainQuote.quote.id}`, { cookie: ownerCookie })).json,
    ).quote;
    const orderAfterEdit = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${mainQuote.order.id}`, { cookie: ownerCookie })).json,
    ).order;
    const mainFrozen = quoteAfterEdit.revisions.find((revision) => revision.id === mainRevision.id);
    check(
      mainFrozen?.lines[0]?.description === "Custom Project" &&
        mainFrozen.totalMinor === 35000 &&
        mainFrozen.contentDigest === mainRevision.contentDigest &&
        orderAfterEdit.agreement.totalMinor === 35000 &&
        orderAfterEdit.agreement.lines?.[0]?.description === "Custom Project",
      "catalog edit mutated accepted quote or order",
    );
    pass(
      `M14.C-2 ${dialect}: M34 quote lines resolved fixed/free/starting/quote modes server-side, required an explicit quote price, froze the 35000 revision/order after catalog edits and created a 35000 priced order payment`,
    );

    const paymentRows = await db.inspector.query<{
      id: string;
      source_key: string;
      purpose: string;
      pricing_version: string;
      amount_minor: number | string;
      currency: string;
      state: string;
    }>(
      "SELECT id, source_key, purpose, pricing_version, amount_minor, currency, state FROM payment WHERE id = ?",
      [mainOrderPayment.paymentId],
    );
    check(
      Number(paymentRows[0]?.amount_minor) === 35000 &&
        paymentRows[0]?.currency === "USD" &&
        paymentRows[0]?.purpose === `order_payment:${mainQuote.order.id}`,
      `stored order payment mismatch: ${JSON.stringify(paymentRows)}`,
    );

    // M17 booking flows for fixed, quote and free pricing modes.
    async function createBooking(serviceId: string, start: number, key: string) {
      const holdRes = await req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `m14c-${key}-${dialect}` },
        body: {
          locationId: branch.id,
          serviceId,
          start,
          contact: {
            display: `Visitor ${key}`,
            email: `visitor-${key}-m14c-${dialect}@example.test`,
          },
        },
      });
      check(holdRes.status === 201, `hold ${key} failed: ${holdRes.text}`);
      const hold = bookingHoldCreateResponseSchema.parse(holdRes.json);
      const confirmRes = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
        method: "POST",
        body: { contactProof: hold.ownerKey, termsVersion: 1 },
      });
      check(confirmRes.status === 201, `confirm ${key} failed: ${confirmRes.text}`);
      const confirmed = bookingConfirmResponseSchema.parse(confirmRes.json);
      return { holdId: hold.hold.id, hold: hold.hold, bookingId: confirmed.bookingId };
    }
    const fixedBooking = await createBooking(
      fixedService.id,
      Date.UTC(2027, 2, 1, 10, 0, 0),
      "fixed",
    );
    check(
      fixedBooking.hold.terms.fee.pricing === "fixed" &&
        fixedBooking.hold.terms.fee.amount === 5000 &&
        fixedBooking.hold.terms.fee.currency === "USD",
      `fixed hold fee mismatch: ${JSON.stringify(fixedBooking.hold.terms.fee)}`,
    );
    const fixedBookingBefore = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${fixedBooking.bookingId}`, { cookie: ownerCookie })).json,
    );
    check(
      fixedBookingBefore.booking.policy.fee.pricing === "fixed" &&
        fixedBookingBefore.booking.policy.fee.amount === 5000 &&
        fixedBookingBefore.booking.status === "confirmed",
      "fixed booking snapshot mismatch",
    );

    const fixedOfferingEdit = await req(
      base,
      `/api/v1/catalog/services/${fixedService.id}/offerings/${branch.id}`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { amount: 7000, currency: "USD", visible: true },
      },
    );
    check(
      fixedOfferingEdit.status === 200,
      `fixed offering edit failed: ${fixedOfferingEdit.text}`,
    );
    const publicAfterEdit = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branch.id}&locale=en`)).json,
    );
    const fixedPublicAfterEdit = publicAfterEdit.categories
      .flatMap((categoryEntry) => categoryEntry.items)
      .find((entry) => entry.serviceId === fixedService.id);
    check(
      fixedPublicAfterEdit?.price.amount === 7000 &&
        fixedPublicAfterEdit.price.display === "USD 70.00",
      "public listing did not refresh edited price",
    );
    const fixedBookingAfterEdit = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${fixedBooking.bookingId}`, { cookie: ownerCookie })).json,
    );
    check(
      fixedBookingAfterEdit.booking.policy.fee.pricing === "fixed" &&
        fixedBookingAfterEdit.booking.policy.fee.amount === 5000 &&
        fixedBookingAfterEdit.booking.policy.fee.currency === "USD",
      "price edit changed booking fee snapshot",
    );

    // Staff move and portal reschedule must preserve the frozen fee/policy snapshot.
    const visitorEmail = `visitor-fixed-m14c-${dialect}@example.test`;
    const visitorSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: visitorEmail, password: PASSWORD, name: "M14C Visitor" },
    });
    check(visitorSignUp.status === 200, `visitor signup failed: ${visitorSignUp.text}`);
    const visitorId = (visitorSignUp.json as { user?: { id?: string } }).user?.id ?? "";
    check(visitorId.length > 0, "visitor user id missing");
    const visitorCookie = cookieHeader(visitorSignUp.response);
    const visitorPortalGrant = await req(base, "/api/v1/roles/portal/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: visitorId, scopeKey: "self", enabled: true },
    });
    check(
      visitorPortalGrant.status === 200,
      `visitor portal grant failed: ${visitorPortalGrant.text}`,
    );
    const visitorInviteRes = await req(base, "/api/v1/portal/links/invites", {
      method: "POST",
      cookie: ownerCookie,
      body: { contactId: fixedBookingBefore.booking.contactId, expiresInMinutes: 60 },
    });
    check(visitorInviteRes.status === 201, `visitor invite failed: ${visitorInviteRes.text}`);
    const visitorInvite = portalInviteCreateResponseSchema.parse(visitorInviteRes.json);
    const visitorClaimRes = await req(base, "/api/v1/portal/links/claim", {
      method: "POST",
      cookie: visitorCookie,
      body: { actionToken: visitorInvite.actionToken },
    });
    check(visitorClaimRes.status === 201, `visitor portal claim failed: ${visitorClaimRes.text}`);
    portalLinkClaimResponseSchema.parse(visitorClaimRes.json);

    const staffMoveStart = Date.UTC(2027, 2, 1, 14, 0, 0);
    const sameBookingPolicy = (
      left: { cancellation: string; reschedule: string; lateFeeMinor: number },
      right: { cancellation: string; reschedule: string; lateFeeMinor: number },
    ) =>
      left.cancellation === right.cancellation &&
      left.reschedule === right.reschedule &&
      left.lateFeeMinor === right.lateFeeMinor;
    const storedPolicyMatches = (
      value: unknown,
      expected: { cancellation: string; reschedule: string; lateFeeMinor: number },
    ) => {
      if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
      const entry = value as Record<string, unknown>;
      return (
        entry.cancellation === expected.cancellation &&
        entry.reschedule === expected.reschedule &&
        entry.lateFeeMinor === expected.lateFeeMinor
      );
    };
    const initialBookingPolicy = fixedBookingBefore.booking.policy.policy;
    const staffMoveRes = await req(base, `/api/v1/bookings/${fixedBooking.bookingId}/move`, {
      method: "POST",
      cookie: ownerCookie,
      body: { start: staffMoveStart, reason: "M14C staff move after price edit" },
    });
    check(staffMoveRes.status === 200, `staff move failed: ${staffMoveRes.text}`);
    const staffMoved = bookingResponseSchema.parse(staffMoveRes.json).booking;
    check(
      staffMoved.start === staffMoveStart &&
        staffMoved.end === staffMoveStart + 60 * 60_000 &&
        staffMoved.policy.fee.pricing === "fixed" &&
        staffMoved.policy.fee.amount === 5000 &&
        staffMoved.policy.fee.currency === "USD" &&
        sameBookingPolicy(staffMoved.policy.policy, initialBookingPolicy),
      `staff move overwrote booking fee/policy: ${JSON.stringify(staffMoved.policy)}`,
    );
    const portalMoveStart = Date.UTC(2027, 2, 1, 15, 0, 0);
    const portalMoveRes = await req(
      base,
      `/api/v1/portal/appointments/${fixedBooking.bookingId}/move`,
      {
        method: "POST",
        cookie: visitorCookie,
        body: { start: portalMoveStart, reason: "M14C portal reschedule after price edit" },
      },
    );
    check(portalMoveRes.status === 200, `portal move failed: ${portalMoveRes.text}`);
    const portalMoved = portalAppointmentResponseSchema.parse(portalMoveRes.json).appointment;
    check(
      portalMoved.start === portalMoveStart &&
        portalMoved.end === portalMoveStart + 60 * 60_000 &&
        portalMoved.policy.fee.pricing === "fixed" &&
        portalMoved.policy.fee.amount === 5000 &&
        portalMoved.policy.fee.currency === "USD" &&
        sameBookingPolicy(portalMoved.policy.policy, initialBookingPolicy),
      `portal reschedule overwrote booking fee/policy: ${JSON.stringify(portalMoved.policy)}`,
    );
    const movedFixedRows = await db.inspector.query<{ policy: unknown; terms: unknown }>(
      "SELECT b.policy AS policy, h.terms AS terms FROM booking b JOIN booking_hold h ON h.id = b.hold_id WHERE b.id = ?",
      [fixedBooking.bookingId],
    );
    const storedMovedPolicy = parseJson<Record<string, unknown>>(movedFixedRows[0]?.policy);
    const storedMovedTerms = parseJson<Record<string, unknown>>(movedFixedRows[0]?.terms);
    const storedFee = (value: Record<string, unknown> | undefined) =>
      value?.fee as Record<string, unknown> | undefined;
    check(
      storedFee(storedMovedPolicy)?.pricing === "fixed" &&
        storedFee(storedMovedPolicy)?.amount === 5000 &&
        storedFee(storedMovedTerms)?.pricing === "fixed" &&
        storedFee(storedMovedTerms)?.amount === 5000 &&
        storedMovedPolicy?.durationMinutes === 60 &&
        storedPolicyMatches(storedMovedPolicy?.policy, initialBookingPolicy),
      `stored move changed frozen fee/policy: ${JSON.stringify({ storedMovedPolicy, storedMovedTerms })}`,
    );
    expectError(
      await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey: `m14c-fixed-wrong-${dialect}`,
          purpose: `booking_full:${fixedBooking.bookingId}`,
          pricingVersion: "full:7000:USD",
        },
      }),
      400,
      "PAYMENT_AMOUNT_MISMATCH",
    );
    const fixedPaymentRes = await req(base, "/api/v1/payments", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m14c-fixed-full-${dialect}`,
        purpose: `booking_full:${fixedBooking.bookingId}`,
        pricingVersion: "full:5000:USD",
      },
    });
    check(fixedPaymentRes.status === 201, `fixed payment failed: ${fixedPaymentRes.text}`);
    const fixedPayment = paymentCreateResponseSchema.parse(fixedPaymentRes.json);
    const fixedPaymentRow = await db.inspector.query<{
      amount_minor: number | string;
      currency: string;
      purpose: string;
    }>("SELECT amount_minor, currency, purpose FROM payment WHERE id = ?", [
      fixedPayment.paymentId,
    ]);
    check(
      Number(fixedPaymentRow[0]?.amount_minor) === 5000 &&
        fixedPaymentRow[0]?.currency === "USD" &&
        fixedPaymentRow[0]?.purpose === `booking_full:${fixedBooking.bookingId}`,
      "fixed payment did not use frozen 5000 snapshot",
    );

    const retireRes = await req(base, `/api/v1/catalog/services/${fixedService.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { active: false },
    });
    check(retireRes.status === 200, `retire failed: ${retireRes.text}`);
    const publicAfterRetire = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branch.id}&locale=en`)).json,
    );
    check(
      !publicAfterRetire.categories
        .flatMap((categoryEntry) => categoryEntry.items)
        .some((entry) => entry.serviceId === fixedService.id),
      "retired service remained in public catalog",
    );
    expectError(
      await req(base, "/api/v1/public/catalog/availability", {
        method: "POST",
        body: { locationId: branch.id, serviceId: fixedService.id, date: "2027-03-01" },
      }),
      404,
      "CATALOG_SERVICE_NOT_FOUND",
    );
    const fixedBookingAfterRetire = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${fixedBooking.bookingId}`, { cookie: ownerCookie })).json,
    );
    check(
      fixedBookingAfterRetire.booking.policy.fee.pricing === "fixed" &&
        fixedBookingAfterRetire.booking.policy.fee.amount === 5000 &&
        fixedBookingAfterRetire.booking.status === "confirmed",
      "retired service booking lost original agreed price",
    );
    pass(
      `M14.C-3 ${dialect}: M17 fixed booking kept its 5000 fee/policy snapshot through offering edit 5000->7000, staff move, portal reschedule and service retirement; payment rejected 7000 and charged the frozen 5000`,
    );

    const quoteBooking = await createBooking(
      quoteService.id,
      Date.UTC(2027, 2, 1, 11, 0, 0),
      "quote",
    );
    check(
      quoteBooking.hold.terms.fee.pricing === "quote" &&
        quoteBooking.hold.terms.fee.amount === null &&
        quoteBooking.hold.terms.fee.currency === "USD",
      `quote hold fee mismatch: ${JSON.stringify(quoteBooking.hold.terms.fee)}`,
    );
    const quoteBookingDetail = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${quoteBooking.bookingId}`, { cookie: ownerCookie })).json,
    );
    check(
      quoteBookingDetail.booking.policy.fee.pricing === "quote" &&
        quoteBookingDetail.booking.policy.fee.amount === null &&
        quoteBookingDetail.booking.status === "confirmed",
      `quote booking snapshot mismatch: ${JSON.stringify(quoteBookingDetail.booking.policy.fee)}`,
    );
    // Catalog pricing mode switch must not make a prior quote booking chargeable or overwrite its fee.
    const quotePricingSwitch = await req(base, `/api/v1/catalog/services/${quoteService.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { pricing: "fixed" },
    });
    check(
      quotePricingSwitch.status === 200,
      `quote pricing switch failed: ${quotePricingSwitch.text}`,
    );
    const quoteOfferingSwitch = await req(
      base,
      `/api/v1/catalog/services/${quoteService.id}/offerings/${branch.id}`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { amount: 9000, currency: "USD", visible: true },
      },
    );
    check(
      quoteOfferingSwitch.status === 200,
      `quote offering switch failed: ${quoteOfferingSwitch.text}`,
    );
    const quoteMoveStart = Date.UTC(2027, 2, 1, 16, 0, 0);
    const quoteMoveRes = await req(base, `/api/v1/bookings/${quoteBooking.bookingId}/move`, {
      method: "POST",
      cookie: ownerCookie,
      body: { start: quoteMoveStart, reason: "M14C quote booking move after mode switch" },
    });
    check(quoteMoveRes.status === 200, `quote booking move failed: ${quoteMoveRes.text}`);
    const quoteMoved = bookingResponseSchema.parse(quoteMoveRes.json).booking;
    const quoteMovedRows = await db.inspector.query<{ policy: unknown; terms: unknown }>(
      "SELECT b.policy AS policy, h.terms AS terms FROM booking b JOIN booking_hold h ON h.id = b.hold_id WHERE b.id = ?",
      [quoteBooking.bookingId],
    );
    const storedQuotePolicy = parseJson<Record<string, unknown>>(quoteMovedRows[0]?.policy);
    const storedQuoteTerms = parseJson<Record<string, unknown>>(quoteMovedRows[0]?.terms);
    check(
      quoteMoved.start === quoteMoveStart &&
        quoteMoved.policy.fee.pricing === "quote" &&
        quoteMoved.policy.fee.amount === null &&
        storedFee(storedQuotePolicy)?.pricing === "quote" &&
        storedFee(storedQuotePolicy)?.amount === null &&
        storedFee(storedQuoteTerms)?.pricing === "quote" &&
        storedFee(storedQuoteTerms)?.amount === null,
      `pricing switch/move made quote booking chargeable: ${JSON.stringify({ quoteMoved, storedQuotePolicy })}`,
    );
    const freeBooking = await createBooking(freeService.id, Date.UTC(2027, 2, 1, 12, 0, 0), "free");
    check(
      freeBooking.hold.terms.fee.pricing === "free" &&
        freeBooking.hold.terms.fee.amount === 0 &&
        freeBooking.hold.terms.fee.currency === "USD",
      `free hold fee mismatch: ${JSON.stringify(freeBooking.hold.terms.fee)}`,
    );

    const beforeRejections = await db.inspector.query<{
      payments: number | string;
      attempts: number | string;
      audits: number | string;
      outbox: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM payment) AS payments, (SELECT COUNT(*) FROM payment_attempt_ref) AS attempts, (SELECT COUNT(*) FROM audit WHERE action = 'payment.created') AS audits, (SELECT COUNT(*) FROM outbox WHERE event_type = 'payment.posted') AS outbox",
    );
    const rejectedAttempts = [
      ["m14c-quote-dep-0", `booking_deposit:${quoteBooking.bookingId}`, "deposit:0:USD"],
      ["m14c-quote-dep-5000", `booking_deposit:${quoteBooking.bookingId}`, "deposit:5000:USD"],
      ["m14c-quote-full-0", `booking_full:${quoteBooking.bookingId}`, "full:0:USD"],
      ["m14c-quote-full-5000", `booking_full:${quoteBooking.bookingId}`, "full:5000:USD"],
    ] as const;
    for (const [sourceKey, purpose, pricingVersion] of rejectedAttempts) {
      expectError(
        await req(base, "/api/v1/payments", {
          method: "POST",
          cookie: ownerCookie,
          body: { sourceKey: `${sourceKey}-${dialect}`, purpose, pricingVersion },
        }),
        409,
        "PAYMENT_QUOTE_REQUIRED",
      );
    }
    for (const [sourceKey, purpose, pricingVersion] of [
      ["m14c-free-dep-0", `booking_deposit:${freeBooking.bookingId}`, "deposit:0:USD"],
      ["m14c-free-full-0", `booking_full:${freeBooking.bookingId}`, "full:0:USD"],
    ] as const) {
      expectError(
        await req(base, "/api/v1/payments", {
          method: "POST",
          cookie: ownerCookie,
          body: { sourceKey: `${sourceKey}-${dialect}`, purpose, pricingVersion },
        }),
        409,
        "PAYMENT_PAYABLE_INVALID",
      );
    }
    const afterRejections = await db.inspector.query<{
      payments: number | string;
      attempts: number | string;
      audits: number | string;
      outbox: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM payment) AS payments, (SELECT COUNT(*) FROM payment_attempt_ref) AS attempts, (SELECT COUNT(*) FROM audit WHERE action = 'payment.created') AS audits, (SELECT COUNT(*) FROM outbox WHERE event_type = 'payment.posted') AS outbox",
    );
    check(
      JSON.stringify(beforeRejections[0]) === JSON.stringify(afterRejections[0]) &&
        Number(afterRejections[0]?.payments) === 2 &&
        Number(afterRejections[0]?.attempts) === 2,
      `quote/free rejected payments wrote rows: ${JSON.stringify({ beforeRejections, afterRejections })}`,
    );

    // A zero-total accepted quote order cannot initiate an unpriced charge either.
    const freeQuote = await createSendAcceptQuote(
      [{ serviceId: freeService.id, locationId: branch.id, quantity: 1 }],
      "Free open house",
    );
    check(
      freeQuote.revision.totalMinor === 0 &&
        freeQuote.order.agreement.totalMinor === 0 &&
        freeQuote.order.state === "planned",
      `free quote/order total mismatch: ${JSON.stringify({ freeQuote })}`,
    );
    const beforeZeroOrderPayment = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM payment",
    );
    expectError(
      await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceKey: `m14c-free-order-${dialect}`,
          purpose: `order_payment:${freeQuote.order.id}`,
          pricingVersion: `order:${freeQuote.order.agreement.revisionDigest ?? ""}`,
        },
      }),
      409,
      "PAYMENT_PAYABLE_INVALID",
    );
    const afterZeroOrderPayment = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM payment",
    );
    check(
      Number(afterZeroOrderPayment[0]?.count) === Number(beforeZeroOrderPayment[0]?.count),
      "zero-total quote order created a payment row",
    );
    pass(
      `M14.C-4 ${dialect}: quote booking survived fixed-pricing switch and move with frozen quote/null fee; quote-only/free booking payments and zero-total quote order payment rejected with no payment/attempt rows`,
    );

    // Independently observe final DB state, redaction and schema level.
    const dbState = await db.inspector.query<{
      categories: number | string;
      services: number | string;
      offerings: number | string;
      offering_history: number | string;
      bookings: number | string;
      holds: number | string;
      booking_history: number | string;
      allocations: number | string;
      quotes: number | string;
      revisions: number | string;
      decisions: number | string;
      orders: number | string;
      payments: number | string;
      attempts: number | string;
      movements: number | string;
      schema_level: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM catalog_category) AS categories,
        (SELECT COUNT(*) FROM catalog_service) AS services,
        (SELECT COUNT(*) FROM catalog_offering) AS offerings,
        (SELECT COUNT(*) FROM catalog_offering_history) AS offering_history,
        (SELECT COUNT(*) FROM booking) AS bookings,
        (SELECT COUNT(*) FROM booking_hold) AS holds,
        (SELECT COUNT(*) FROM booking_history) AS booking_history,
        (SELECT COUNT(*) FROM booking_allocation) AS allocations,
        (SELECT COUNT(*) FROM quote) AS quotes,
        (SELECT COUNT(*) FROM quote_revision) AS revisions,
        (SELECT COUNT(*) FROM quote_decision) AS decisions,
        (SELECT COUNT(*) FROM service_order) AS orders,
        (SELECT COUNT(*) FROM payment) AS payments,
        (SELECT COUNT(*) FROM payment_attempt_ref) AS attempts,
        (SELECT COUNT(*) FROM payment_movement) AS movements,
        (SELECT schema_level FROM installation LIMIT 1) AS schema_level`,
    );
    check(
      Number(dbState[0]?.categories) === 1 &&
        Number(dbState[0]?.services) === 5 &&
        Number(dbState[0]?.offerings) === 5 &&
        Number(dbState[0]?.offering_history) === 7 &&
        Number(dbState[0]?.bookings) === 3 &&
        Number(dbState[0]?.holds) === 3 &&
        Number(dbState[0]?.booking_history) === 6 &&
        Number(dbState[0]?.allocations) === 18 &&
        Number(dbState[0]?.quotes) === 2 &&
        Number(dbState[0]?.revisions) === 2 &&
        Number(dbState[0]?.decisions) === 2 &&
        Number(dbState[0]?.orders) === 2 &&
        Number(dbState[0]?.payments) === 2 &&
        Number(dbState[0]?.attempts) === 2 &&
        Number(dbState[0]?.movements) === 0 &&
        Number(dbState[0]?.schema_level) === 91,
      `final DB state mismatch: ${JSON.stringify(dbState)}`,
    );
    const auditCounts = await db.inspector.query<{
      category_created: number | string;
      service_created: number | string;
      service_updated: number | string;
      offering_changed: number | string;
      quote_created: number | string;
      quote_sent: number | string;
      quote_decided: number | string;
      order_created: number | string;
      hold_created: number | string;
      booking_confirmed: number | string;
      booking_moved: number | string;
      payment_created: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM audit WHERE action = 'catalog.category.created') AS category_created,
        (SELECT COUNT(*) FROM audit WHERE action = 'catalog.service.created') AS service_created,
        (SELECT COUNT(*) FROM audit WHERE action = 'catalog.service.updated') AS service_updated,
        (SELECT COUNT(*) FROM audit WHERE action = 'offering.changed') AS offering_changed,
        (SELECT COUNT(*) FROM audit WHERE action = 'quote.created') AS quote_created,
        (SELECT COUNT(*) FROM audit WHERE action = 'quote.revision_sent') AS quote_sent,
        (SELECT COUNT(*) FROM audit WHERE action = 'quote.decision_recorded') AS quote_decided,
        (SELECT COUNT(*) FROM audit WHERE action = 'order.created') AS order_created,
        (SELECT COUNT(*) FROM audit WHERE action = 'booking.hold_created') AS hold_created,
        (SELECT COUNT(*) FROM audit WHERE action = 'booking.confirmed') AS booking_confirmed,
        (SELECT COUNT(*) FROM audit WHERE action = 'booking.moved') AS booking_moved,
        (SELECT COUNT(*) FROM audit WHERE action = 'payment.created') AS payment_created`,
    );
    check(
      Number(auditCounts[0]?.category_created) === 1 &&
        Number(auditCounts[0]?.service_created) === 5 &&
        Number(auditCounts[0]?.service_updated) === 3 &&
        Number(auditCounts[0]?.offering_changed) === 7 &&
        Number(auditCounts[0]?.quote_created) === 2 &&
        Number(auditCounts[0]?.quote_sent) === 2 &&
        Number(auditCounts[0]?.quote_decided) === 2 &&
        Number(auditCounts[0]?.order_created) === 2 &&
        Number(auditCounts[0]?.hold_created) === 3 &&
        Number(auditCounts[0]?.booking_confirmed) === 3 &&
        Number(auditCounts[0]?.booking_moved) === 3 &&
        Number(auditCounts[0]?.payment_created) === 2,
      `audit counts mismatch: ${JSON.stringify(auditCounts)}`,
    );
    const outboxCounts = await db.inspector.query<{
      offering_changed: number | string;
      quote_accepted: number | string;
      booking_confirmed: number | string;
      booking_moved: number | string;
      payment_posted: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'offering.changed') AS offering_changed,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'quote.accepted') AS quote_accepted,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'booking.confirmed') AS booking_confirmed,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'booking.moved') AS booking_moved,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'payment.posted') AS payment_posted`,
    );
    check(
      Number(outboxCounts[0]?.offering_changed) === 7 &&
        Number(outboxCounts[0]?.quote_accepted) === 2 &&
        Number(outboxCounts[0]?.booking_confirmed) === 3 &&
        Number(outboxCounts[0]?.booking_moved) === 3 &&
        Number(outboxCounts[0]?.payment_posted) === 0,
      `outbox counts mismatch: ${JSON.stringify(outboxCounts)}`,
    );
    const sensitiveAuditActions = [
      "catalog.service.created",
      "catalog.service.updated",
      "offering.changed",
      "quote.created",
      "quote.revision_sent",
      "quote.decision_recorded",
      "order.created",
      "booking.hold_created",
      "booking.confirmed",
      "booking.moved",
      "payment.created",
    ];
    const auditRows = await db.inspector.query<{ action: string; change: unknown }>(
      `SELECT action, change FROM audit WHERE action IN (${sensitiveAuditActions.map(() => "?").join(",")})`,
      sensitiveAuditActions,
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const outboxRows = await db.inspector.query<{ event_type: string; payload: unknown }>(
      "SELECT event_type, payload FROM outbox WHERE event_type IN ('offering.changed','quote.accepted','booking.confirmed','booking.moved','payment.posted')",
    );
    const outboxText = outboxRows.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    const paymentCreatedAudits = await db.inspector
      .query<{ change: unknown }>("SELECT change FROM audit WHERE action = 'payment.created'")
      .then((rows) =>
        rows.map((row) => parseJson<Record<string, unknown>>(row.change).amountMinor),
      );
    check(
      !auditText.includes("Custom Project") &&
        !auditText.includes("Fixed Consultation") &&
        !auditText.includes("Open House") &&
        !auditText.includes("Starter Package") &&
        !auditText.includes("M14C mixed modes terms") &&
        !auditText.includes(customerEmail) &&
        !outboxText.includes("Custom Project") &&
        !outboxText.includes("M14C mixed modes terms") &&
        !outboxText.includes(customerEmail) &&
        paymentCreatedAudits.some((amount) => amount === 5000) &&
        paymentCreatedAudits.some((amount) => amount === 35000),
      "audit/outbox redaction or payment audit amounts mismatch",
    );

    // Restart with the same durable database and verify persisted snapshots.
    await server.stop();
    server = await startServer(env, port);
    base = server.baseUrl;
    const restartSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(restartSignIn.status === 200, "restart sign-in failed");
    const restartCookie = cookieHeader(restartSignIn.response);
    const restartCatalog = catalogPublicResponseSchema.parse(
      (await req(base, `/api/v1/public/catalog?location=${branch.id}&locale=en`)).json,
    );
    const restartItems = restartCatalog.categories.flatMap((entry) => entry.items);
    const restartQuoteBooking = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${quoteBooking.bookingId}`, { cookie: restartCookie }))
        .json,
    );
    const restartFixedBooking = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${fixedBooking.bookingId}`, { cookie: restartCookie }))
        .json,
    );
    const restartOrder = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${mainQuote.order.id}`, { cookie: restartCookie })).json,
    ).order;
    const restartPayment = paymentResponseSchema.parse(
      (await req(base, `/api/v1/payments/${mainOrderPayment.paymentId}`, { cookie: restartCookie }))
        .json,
    ).payment;
    const restartQuote = quoteResponseSchema.parse(
      (await req(base, `/api/v1/quotes/${mainQuote.quote.id}`, { cookie: restartCookie })).json,
    ).quote;
    const beforeRestartReject = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM payment",
    );
    expectError(
      await req(base, "/api/v1/payments", {
        method: "POST",
        cookie: restartCookie,
        body: {
          sourceKey: `m14c-quote-restart-${dialect}`,
          purpose: `booking_full:${quoteBooking.bookingId}`,
          pricingVersion: "full:9000:USD",
        },
      }),
      409,
      "PAYMENT_QUOTE_REQUIRED",
    );
    const afterRestartReject = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM payment",
    );
    check(
      restartItems.every((entry) => {
        if (entry.serviceId === fixedService.id) return false;
        if (entry.serviceId === quoteService.id) {
          return (
            entry.price.pricing === "fixed" &&
            entry.price.amount === 9000 &&
            entry.price.display === "USD 90.00"
          );
        }
        if (entry.serviceId === quoteMenuService.id) {
          return entry.price.pricing === "quote" && entry.price.amount === null;
        }
        if (entry.serviceId === freeService.id) {
          return entry.price.pricing === "free" && entry.price.amount === 0;
        }
        if (entry.serviceId === startingService.id) {
          return entry.price.pricing === "starting" && entry.price.amount === 4500;
        }
        return true;
      }) &&
        restartQuoteBooking.booking.start === quoteMoveStart &&
        restartQuoteBooking.booking.policy.fee.pricing === "quote" &&
        restartQuoteBooking.booking.policy.fee.amount === null &&
        restartFixedBooking.booking.start === portalMoveStart &&
        restartFixedBooking.booking.policy.fee.pricing === "fixed" &&
        restartFixedBooking.booking.policy.fee.amount === 5000 &&
        restartOrder.agreement.totalMinor === 35000 &&
        restartOrder.agreement.lines?.[0]?.description === "Custom Project" &&
        restartPayment.amountMinor === 35000 &&
        restartPayment.state === "pending" &&
        restartQuote.revisions[0]?.contentDigest === mainRevision.contentDigest &&
        Number(afterRestartReject[0]?.count) === Number(beforeRestartReject[0]?.count),
      "restart lost pricing snapshots, moved times or quote/payment state",
    );
    pass(
      `M14.C-5 ${dialect}: restart preserved moved booking fee snapshots, quote booking non-chargeable after pricing switch, retired-service absence, quote/order 35000 agreement, pending payment and schema level 91 with redacted audit/outbox`,
    );
  } finally {
    await server.stop();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
    await db.inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M14.C checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // best effort cleanup
    }
  }
  await adminPool.end();
  for (const path of cleanupPaths) {
    try {
      rmSync(path, { force: true });
    } catch {
      // best effort cleanup
    }
  }
  try {
    rmSync(workDir, { recursive: true, force: true });
  } catch {
    // best effort cleanup
  }
}
