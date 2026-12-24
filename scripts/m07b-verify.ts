#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  catalogCategoryResponseSchema,
  catalogOfferingUpsertResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  crmIntakeResponseSchema,
  documentChecklistCreateResponseSchema,
  locationResponseSchema,
  portalDocumentUploadResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalLinkRevokeResponseSchema,
  roleUpsertResponseSchema,
  searchClickResponseSchema,
  searchRefreshResponseSchema,
  searchReindexResponseSchema,
  searchResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase, schemaLevelFor } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};
const PG_ADMIN_URL =
  process.env.M07B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const EXPECTED_SCHEMA = 89;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson<T = unknown>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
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
async function rawReq(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    bytes: Uint8Array;
    headers?: Record<string, string>;
    cookie?: string;
  },
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "PUT",
    headers,
    body: options.bytes as unknown as BodyInit,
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
function expectError(
  result: { status: number; json: unknown; text: string },
  status: number,
  code: string,
): void {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
}
function termKey(query: string): string {
  return `t:${createHash("sha256")
    .update(query.trim().toLowerCase().replace(/\s+/g, " "))
    .digest("hex")
    .slice(0, 16)}`;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m07b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m07b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m07b_${process.pid}`;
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
  }
  const storageEnv = { ...STORAGE_ENV };
  const port = await freePort();
  const claimToken = `m07b-claim-token-${dialect}-${process.pid}`;
  const serverEnv: Record<string, string> = {
    ...env,
    ...storageEnv,
    BETTER_AUTH_SECRET: `m07b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  let workerRuns = 0;
  function runWorker(extraEnv: Record<string, string> = {}): void {
    workerRuns += 1;
    const args = [WORKER_ENTRY, "--once", "--batch-size=200", `--worker-id=m07b-w${workerRuns}`];
    if (dialect === "postgres") {
      args.push("--dialect=postgres", `--database-url=${env.DATABASE_URL ?? ""}`);
    } else {
      args.push("--dialect=sqlite", `--path=${env.SQLITE_PATH ?? ""}`);
    }
    const result = spawnSync(process.execPath, args, {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: {
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        TMPDIR: process.env.TMPDIR ?? "/tmp",
        NODE_ENV: "production",
        ...env,
        ...storageEnv,
        ...extraEnv,
      },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(
      result.status === 0,
      `worker failed (${result.status}): ${result.stderr.slice(0, 600)} ${result.stdout.slice(-400)}`,
    );
  }
  try {
    // Schema level and seeded portal audience.
    check(
      schemaLevelFor(dialect) === EXPECTED_SCHEMA,
      `schemaLevelFor(${dialect}) did not match ${EXPECTED_SCHEMA}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    const audienceSeed = await inspector.query<{ audience: string }>(
      "SELECT audience FROM search_index_state ORDER BY audience",
    );
    check(
      Number(schemaRow[0]?.schema_level) === EXPECTED_SCHEMA &&
        audienceSeed.map((row) => row.audience).join(",") === "portal,public,staff",
      `schema/audience seed mismatch: ${JSON.stringify({ schemaRow, audienceSeed })}`,
    );

    // Owner and user setup.
    const ownerEmail = `owner-m07b-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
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
      const email = `${label}-m07b-${dialect}@example.test`;
      const signUp = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `User ${label}` },
      });
      check(signUp.status === 200, `${label} signup failed: ${signUp.text}`);
      const user = (signUp.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} user id missing`);
      return { id: user.id, email, cookie: cookieHeader(signUp.response) };
    }
    const staffA = await makeUser("staff-a");
    const customerA = await makeUser("customer-a");
    const customerB = await makeUser("customer-b");
    const staffB = customerB;

    const frLocale = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(frLocale.status === 200, `fr locale setup failed: ${frLocale.text}`);

    const searchRole = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "search_user",
        rules: [{ ability: "search.query", scope: "installation" }],
      },
    });
    check(
      searchRole.status === 200 || searchRole.status === 201,
      `search role failed: ${searchRole.text}`,
    );
    roleUpsertResponseSchema.parse(searchRole.json);
    const agentRole = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "scoped_agent",
        rules: [
          { ability: "crm.manage", scope: "assigned" },
          { ability: "documents.review", scope: "assigned" },
        ],
      },
    });
    check(
      agentRole.status === 200 || agentRole.status === 201,
      `agent role failed: ${agentRole.text}`,
    );
    roleUpsertResponseSchema.parse(agentRole.json);
    for (const [user, label] of [
      [staffA, "A"],
      [staffB, "B"],
    ] as const) {
      const searchGrant = await req(base, "/api/v1/roles/search_user/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: user.id, scopeKey: "installation", enabled: true },
      });
      check(searchGrant.status === 200, `search grant ${label} failed: ${searchGrant.text}`);
      const grant = await req(base, "/api/v1/roles/scoped_agent/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: user.id, scopeKey: "assigned", enabled: true },
      });
      check(grant.status === 200, `agent grant ${label} failed: ${grant.text}`);
    }
    for (const customer of [customerA, customerB]) {
      const grant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: customer.id, scopeKey: "self", enabled: true },
      });
      check(grant.status === 200, `portal grant failed: ${grant.text}`);
    }

    // Validation/auth basics.
    expectError(await req(base, "/api/v1/search?q=test&scope=other"), 400, "INVALID_REQUEST");
    expectError(await req(base, "/api/v1/search?q=test&scope=staff"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/search?q=test&scope=portal"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/search?q=test&scope=staff", { cookie: customerA.cookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/search?q=test&scope=portal", { cookie: ownerCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/search?q=test&scope=portal", { cookie: customerA.cookie }),
      403,
      "PORTAL_LINK_REQUIRED",
    );
    const searchPage = await req(base, "/search");
    check(
      searchPage.status === 200 &&
        searchPage.text.includes("scope") &&
        searchPage.text.includes("portal") &&
        searchPage.text.includes("Portal search never expands into staff records") &&
        searchPage.text.includes("visible services"),
      "search UI missing portal/service scope copy",
    );

    // Catalog: services visible at active location, excluding invisible offerings.
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Search Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const loc = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Search Branch",
            zone: "UTC",
            address: { line1: "1 Search Way", city: "Metro" },
          },
        })
      ).json,
    ).location;
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Signature Menu", position: 1 },
        })
      ).json,
    ).category;
    async function createService(title: string, pricing: string) {
      const response = await req(base, "/api/v1/catalog/services", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          categoryId: category.id,
          title,
          kind: "service",
          pricing,
          bookable: false,
        },
      });
      check(response.status === 201, `service ${title} failed: ${response.text}`);
      return catalogServiceResponseSchema.parse(response.json).service;
    }
    async function setOffering(
      serviceId: string,
      body: { amount: number | null; currency: string; visible: boolean },
    ) {
      const response = await req(
        base,
        `/api/v1/catalog/services/${serviceId}/offerings/${loc.id}`,
        { method: "PUT", cookie: ownerCookie, body },
      );
      check(response.status === 200, `offering ${serviceId} failed: ${response.text}`);
      catalogOfferingUpsertResponseSchema.parse(response.json);
    }
    const serviceA = await createService("Signature Massage", "fixed");
    const serviceB = await createService("Signature Facial", "starting");
    const serviceHidden = await createService("Hidden Ritual", "free");
    const serviceQuote = await createService("Signature Consultation", "quote");
    await setOffering(serviceA.id, { amount: 5500, currency: "USD", visible: true });
    await setOffering(serviceB.id, { amount: 4500, currency: "USD", visible: true });
    await setOffering(serviceHidden.id, { amount: 0, currency: "USD", visible: false });
    await setOffering(serviceQuote.id, { amount: null, currency: "USD", visible: true });
    const queuedBeforeWorker = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM job WHERE kind = 'search.update'",
    );
    check(
      Number(queuedBeforeWorker[0]?.count) >= 6,
      "catalog mutations did not enqueue search updates",
    );
    runWorker();
    const serviceSearch = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Signature&locale=en&scope=public")).json,
    );
    const serviceSubjects = serviceSearch.items.map((item) => item.subject).sort();
    check(
      serviceSearch.items.length === 3 &&
        serviceSubjects.includes(`service:${serviceA.id}`) &&
        serviceSubjects.includes(`service:${serviceB.id}`) &&
        serviceSubjects.includes(`service:${serviceQuote.id}`) &&
        serviceSearch.items.every(
          (item) =>
            item.audience === "public" &&
            item.path.startsWith(`/catalog?location=${loc.id}`) &&
            item.path.includes("locale=en") &&
            item.matchedTerms.includes("signature"),
        ),
      `public service search mismatch: ${JSON.stringify(serviceSearch)}`,
    );
    const massageItem = serviceSearch.items.find(
      (item) => item.subject === `service:${serviceA.id}`,
    );
    const quoteItem = serviceSearch.items.find(
      (item) => item.subject === `service:${serviceQuote.id}`,
    );
    check(
      massageItem?.snippet.includes("USD 55.00") && quoteItem?.snippet.includes("Quote"),
      "service price display or hidden offering result mismatch",
    );
    const serviceFr = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Signature&locale=fr&scope=public")).json,
    );
    check(
      serviceFr.items.length === 3 &&
        serviceFr.items.every(
          (item) =>
            item.locale === "fr" &&
            item.path.startsWith(`/catalog?location=${loc.id}`) &&
            item.path.includes("locale=fr"),
        ),
      `service locale search mismatch: ${JSON.stringify(serviceFr)}`,
    );
    const hiddenSearch = await req(base, "/api/v1/search?q=Hidden&locale=en&scope=public");
    check(
      hiddenSearch.status === 200 &&
        searchResponseSchema.parse(hiddenSearch.json).items.length === 0 &&
        !hiddenSearch.text.includes("Hidden Ritual"),
      "invisible service leaked into public search",
    );
    const hiddenRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [`service:${serviceHidden.id}`],
    );
    check(Number(hiddenRows[0]?.count) === 0, "invisible service stored in public search rows");
    const catalogPage = await req(base, `/catalog?location=${loc.id}&locale=en`);
    check(
      catalogPage.status === 200 && catalogPage.text.includes("Catalog"),
      "catalog deep link page missing",
    );

    // Stale public service row dropped at query time and backfilled after hiding an offering.
    await setOffering(serviceB.id, { amount: 4500, currency: "USD", visible: false });
    const staleServiceRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [`service:${serviceB.id}`],
    );
    check(Number(staleServiceRows[0]?.count) === 2, "stale service row fixture missing");
    const staleService = await req(base, "/api/v1/search?q=Signature&locale=en&scope=public");
    const staleServiceBody = searchResponseSchema.parse(staleService.json);
    check(
      staleService.status === 200 &&
        staleServiceBody.items.length === 2 &&
        staleServiceBody.items.every((item) => item.subject !== `service:${serviceB.id}`) &&
        !staleService.text.includes("Signature Facial") &&
        !JSON.stringify(staleServiceBody.suggestions).includes("Signature Facial") &&
        !JSON.stringify(staleServiceBody.alternatives).includes("Signature Facial"),
      `stale hidden service leaked: ${staleService.text}`,
    );
    runWorker();
    const removedServiceRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [`service:${serviceB.id}`],
    );
    check(Number(removedServiceRows[0]?.count) === 0, "worker did not remove hidden service row");
    await setOffering(serviceB.id, { amount: 4500, currency: "USD", visible: true });
    runWorker();
    const restoredServiceRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [`service:${serviceB.id}`],
    );
    check(
      Number(restoredServiceRows[0]?.count) === 2,
      "worker did not refresh restored service row",
    );
    pass(
      `M07.B-services ${dialect}: active services indexed across locales with price display, hidden offering excluded, stale service hit dropped and backfilled before worker refresh, schema ${EXPECTED_SCHEMA}`,
    );

    // Contacts: create, assign, mask and merge.
    async function intake(label: string, email: string, display: string) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display,
          channels: [{ kind: "email", value: email, verified: true }],
          source: "reception",
          activity: { sourceKey: `m07b-contact-${label}-${dialect}`, kind: "enquiry" },
        },
      });
      check(response.status === 201, `contact ${label} failed: ${response.text}`);
      return crmIntakeResponseSchema.parse(response.json);
    }
    const contactA = await intake("a", customerA.email, "Ada Scope");
    const contactB = await intake("b", customerB.email, "Ben Scope");
    const contactC = await intake("c", `${dialect}-merge-target@example.test`, "Cara Merge");
    async function assignLead(leadId: string, userId: string) {
      const response = await req(base, `/api/v1/crm/leads/${leadId}/assign`, {
        method: "POST",
        cookie: ownerCookie,
        body: { assignedUserId: userId },
      });
      check(response.status === 200, `assign ${leadId} failed: ${response.text}`);
    }
    const leadA = contactA.leads[0]?.id;
    const leadB = contactB.leads[0]?.id;
    const leadC = contactC.leads[0]?.id;
    check(leadA && leadB && leadC, "contact leads missing");
    await assignLead(leadA, staffA.id);
    await assignLead(leadB, staffB.id);
    await assignLead(leadC, staffA.id);

    const emailMask = await req(base, "/api/v1/field-masks/contact/channel.email", {
      method: "PUT",
      cookie: ownerCookie,
      body: { masked: true, requiredAbility: "crm.private.read", mode: "omit" },
    });
    check(emailMask.status === 200, `email mask failed: ${emailMask.text}`);
    runWorker();
    const ownerAda = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Ada&locale=en&scope=staff", { cookie: ownerCookie })).json,
    );
    check(
      ownerAda.items.length === 1 &&
        ownerAda.items[0]?.subject === `contact:${contactA.contact.id}` &&
        ownerAda.items[0]?.title === "Ada Scope" &&
        ownerAda.items[0]?.path === `/admin/crm?contact=${contactA.contact.id}` &&
        !JSON.stringify(ownerAda).includes(customerA.email),
      `owner contact search/masking mismatch: ${JSON.stringify(ownerAda)}`,
    );
    const contactStored = await inspector.query<{ projection: unknown }>(
      "SELECT projection FROM search_row WHERE audience = 'staff' AND subject = ? LIMIT 1",
      [`contact:${contactA.contact.id}`],
    );
    check(
      contactStored.length === 1 &&
        JSON.stringify(parseJson(contactStored[0]?.projection)).includes(customerA.email),
      "contact search row fixture missing raw stored projection",
    );
    const staffAAda = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Ada&locale=en&scope=staff", { cookie: staffA.cookie }))
        .json,
    );
    const staffABen = await req(base, "/api/v1/search?q=Ben&locale=en&scope=staff", {
      cookie: staffA.cookie,
    });
    const staffBAda = await req(base, "/api/v1/search?q=Ada&locale=en&scope=staff", {
      cookie: staffB.cookie,
    });
    const staffBBen = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Ben&locale=en&scope=staff", { cookie: staffB.cookie }))
        .json,
    );
    check(
      staffAAda.items.length === 1 &&
        staffAAda.items[0]?.subject === `contact:${contactA.contact.id}` &&
        !staffAAda.items.some((item) => item.title === "Ben Scope") &&
        staffABen.status === 200 &&
        searchResponseSchema.parse(staffABen.json).items.length === 0 &&
        !staffABen.text.includes("Ben Scope") &&
        staffBAda.status === 200 &&
        searchResponseSchema.parse(staffBAda.json).items.length === 0 &&
        !staffBAda.text.includes("Ada Scope") &&
        staffBBen.items.length === 1 &&
        staffBBen.items[0]?.subject === `contact:${contactB.contact.id}`,
      "scoped assigned contact search mismatch",
    );

    // Display mask omission/redaction semantics (G1-04) via live search projection.
    const displayMask = await req(base, "/api/v1/field-masks/contact/display", {
      method: "PUT",
      cookie: ownerCookie,
      body: { masked: true, requiredAbility: "crm.private.read", mode: "omit" },
    });
    check(displayMask.status === 200, `display mask failed: ${displayMask.text}`);
    const maskedOriginal = await req(base, "/api/v1/search?q=Ada&locale=en&scope=staff", {
      cookie: ownerCookie,
    });
    const maskedDisplay = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Contact&locale=en&scope=staff", { cookie: ownerCookie }))
        .json,
    );
    check(
      maskedOriginal.status === 200 &&
        searchResponseSchema.parse(maskedOriginal.json).items.length === 0 &&
        !maskedOriginal.text.includes("Ada Scope") &&
        maskedDisplay.items.some((item) => item.subject === `contact:${contactA.contact.id}`) &&
        maskedDisplay.items.every((item) => item.title === "Contact") &&
        !JSON.stringify(maskedDisplay).includes("Ada Scope"),
      `display omit mask leaked display: ${maskedOriginal.text} ${JSON.stringify(maskedDisplay)}`,
    );
    const maskedContactsApi = await req(base, "/api/v1/contacts", { cookie: ownerCookie });
    check(
      maskedContactsApi.status === 200 &&
        maskedContactsApi.text.includes("Omitted contact") &&
        !maskedContactsApi.text.includes("Ada Scope"),
      `display omit mask broke/leaked contacts API: ${maskedContactsApi.status} ${maskedContactsApi.text.slice(0, 300)}`,
    );
    const unmaskDisplay = await req(base, "/api/v1/field-masks/contact/display", {
      method: "PUT",
      cookie: ownerCookie,
      body: { masked: false },
    });
    check(unmaskDisplay.status === 200, `display unmask failed: ${unmaskDisplay.text}`);

    // Stale merged contact row dropped immediately.
    const sourceDetail = await req(base, `/api/v1/contacts/${contactC.contact.id}`, {
      cookie: ownerCookie,
    });
    const sourceRevision = (sourceDetail.json as { contact?: { revision?: number } }).contact
      ?.revision;
    check(typeof sourceRevision === "number", "source contact revision missing");
    const merge = await req(base, `/api/v1/contacts/${contactA.contact.id}/merge`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceId: contactC.contact.id,
        sourceVersion: sourceRevision,
        choices: {},
      },
    });
    check(merge.status === 200, `merge failed: ${merge.text}`);
    const mergedStale = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'staff' AND subject = ?",
      [`contact:${contactC.contact.id}`],
    );
    const mergedSearch = await req(base, "/api/v1/search?q=Cara&locale=en&scope=staff", {
      cookie: ownerCookie,
    });
    check(
      Number(mergedStale[0]?.count) > 0 &&
        mergedSearch.status === 200 &&
        searchResponseSchema.parse(mergedSearch.json).items.length === 0 &&
        !mergedSearch.text.includes("Cara Merge"),
      "merged contact stale row leaked",
    );
    runWorker();
    const mergedAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'staff' AND subject = ?",
      [`contact:${contactC.contact.id}`],
    );
    check(Number(mergedAfter[0]?.count) === 0, "merged contact row survived worker refresh");

    // Reassignment scope drop (stale row still exists but caller no longer owns contact).
    await assignLead(leadA, staffB.id);
    const lostScope = await req(base, "/api/v1/search?q=Ada&locale=en&scope=staff", {
      cookie: staffA.cookie,
    });
    const gainedScope = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Ada&locale=en&scope=staff", { cookie: staffB.cookie }))
        .json,
    );
    check(
      lostScope.status === 200 &&
        searchResponseSchema.parse(lostScope.json).items.length === 0 &&
        !lostScope.text.includes("Ada Scope") &&
        gainedScope.items.length === 1 &&
        gainedScope.items[0]?.subject === `contact:${contactA.contact.id}`,
      "contact reassignment scope did not take effect immediately",
    );
    await assignLead(leadA, staffA.id);
    pass(
      `M07.B-contacts ${dialect}: assigned-scope contact search, field/channel/display masks, merged stale drop and reassignment isolation verified`,
    );

    // Portal links and documents.
    async function portalLink(contactId: string, customer: { cookie: string }) {
      const invite = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
      });
      check(invite.status === 201, `portal invite failed: ${invite.text}`);
      const parsedInvite = portalInviteCreateResponseSchema.parse(invite.json);
      const claimLink = await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie: customer.cookie,
        body: { actionToken: parsedInvite.actionToken },
      });
      check(claimLink.status === 201, `portal claim failed: ${claimLink.text}`);
      return portalLinkClaimResponseSchema.parse(claimLink.json).link;
    }
    const linkA = await portalLink(contactA.contact.id, customerA);
    await portalLink(contactB.contact.id, customerB);

    async function makeChecklist(contactId: string, itemLabel: string) {
      const response = await req(base, "/api/v1/document-checklists", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          contactId,
          ownerUserId: ownerId,
          dueAt: Date.now() + 24 * 60 * 60_000,
          items: [
            { label: itemLabel, required: true, allowedTypes: ["application/pdf", "image/png"] },
            { label: `${itemLabel} optional`, required: false, allowedTypes: ["image/jpeg"] },
          ],
        },
      });
      check(response.status === 201, `checklist create failed: ${response.text}`);
      return documentChecklistCreateResponseSchema.parse(response.json).checklist;
    }
    const checklistA = await makeChecklist(contactA.contact.id, "Passport copy");
    const checklistB = await makeChecklist(contactB.contact.id, "Tenancy agreement");
    const itemA = checklistA.items.find((item) => item.label === "Passport copy");
    const itemB = checklistB.items.find((item) => item.label === "Tenancy agreement");
    check(itemA && itemB, "checklist items missing");

    async function uploadDocument(itemId: string, customer: { cookie: string }, filename: string) {
      const contentMarker = `${filename.replaceAll(".", "_")}_SECRET_BYTES`;
      const bytes = new TextEncoder().encode(
        `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Marker (${contentMarker}) >>\nendobj\n%%EOF\n`,
      );
      const upload = await rawReq(base, `/api/v1/portal/document-items/${itemId}/versions`, {
        method: "PUT",
        cookie: customer.cookie,
        headers: {
          "content-type": "application/pdf",
          "x-document-filename": encodeURIComponent(filename),
        },
        bytes,
      });
      check(upload.status === 201, `document upload failed: ${upload.text}`);
      portalDocumentUploadResponseSchema.parse(upload.json);
      return contentMarker;
    }
    const markerA = await uploadDocument(itemA.id, customerA, "ada-passport-scan.pdf");
    const markerB = await uploadDocument(itemB.id, customerB, "ben-tenancy.pdf");
    runWorker();

    // Staff permitted document metadata.
    const ownerDoc = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Passport&locale=en&scope=staff", { cookie: ownerCookie }))
        .json,
    );
    const ownerDocFilename = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=ada-passport-scan&locale=en&scope=staff", {
          cookie: ownerCookie,
        })
      ).json,
    );
    const staffADoc = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=Passport&locale=en&scope=staff", {
          cookie: staffA.cookie,
        })
      ).json,
    );
    const staffBDoc = await req(base, "/api/v1/search?q=Passport&locale=en&scope=staff", {
      cookie: staffB.cookie,
    });
    const staffBTenancy = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=Tenancy&locale=en&scope=staff", {
          cookie: staffB.cookie,
        })
      ).json,
    );
    const ownerPassport = ownerDoc.items.find((item) => item.subject === `document:${itemA.id}`);
    const staffAPassport = staffADoc.items.find((item) => item.subject === `document:${itemA.id}`);
    const staffBTenancyItem = staffBTenancy.items.find(
      (item) => item.subject === `document:${itemB.id}`,
    );
    check(
      ownerPassport !== undefined &&
        ownerPassport.title === "Passport copy" &&
        ownerPassport.path === `/admin/documents?checklist=${checklistA.id}` &&
        ownerPassport.snippet.includes("ada-passport-scan.pdf") &&
        ownerDocFilename.items.some((item) => item.subject === `document:${itemA.id}`) &&
        staffAPassport !== undefined &&
        staffBDoc.status === 200 &&
        searchResponseSchema.parse(staffBDoc.json).items.length === 0 &&
        !staffBDoc.text.includes("Passport copy") &&
        !staffBDoc.text.includes("ada-passport-scan.pdf") &&
        staffBTenancyItem !== undefined,
      `permitted staff document metadata search mismatch: ${JSON.stringify({ ownerDoc, ownerDocFilename, staffADoc, staffBDoc: staffBDoc.json, staffBTenancy })}`,
    );
    // Removing documents.review from the scoped role hides the document immediately.
    const withoutReview = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "scoped_agent",
        rules: [{ ability: "crm.manage", scope: "assigned" }],
      },
    });
    check(
      withoutReview.status === 200 || withoutReview.status === 201,
      `role without documents.review failed: ${withoutReview.text}`,
    );
    const noReviewSearch = await req(base, "/api/v1/search?q=Tenancy&locale=en&scope=staff", {
      cookie: staffB.cookie,
    });
    check(
      noReviewSearch.status === 200 &&
        searchResponseSchema.parse(noReviewSearch.json).items.length === 0 &&
        !noReviewSearch.text.includes("Tenancy agreement") &&
        !noReviewSearch.text.includes("ben-tenancy.pdf"),
      "staff without documents.review saw document metadata",
    );
    const restoreReview = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "scoped_agent",
        rules: [
          { ability: "crm.manage", scope: "assigned" },
          { ability: "documents.review", scope: "assigned" },
        ],
      },
    });
    check(
      restoreReview.status === 200 || restoreReview.status === 201,
      `role restore documents.review failed: ${restoreReview.text}`,
    );
    const docRows = await inspector.query<{ audience: string; projection: unknown }>(
      "SELECT audience, projection FROM search_row WHERE subject = ? ORDER BY audience",
      [`document:${itemA.id}`],
    );
    const docRowText = docRows.map((row) => JSON.stringify(parseJson(row.projection))).join(" ");
    check(
      docRows.some((row) => row.audience === "staff") &&
        docRows.some((row) => row.audience === "portal") &&
        docRowText.includes("Passport copy") &&
        docRowText.includes("ada-passport-scan.pdf") &&
        !docRowText.includes(markerA) &&
        !docRowText.includes(markerB) &&
        !docRowText.includes("blobKey") &&
        !docRowText.includes('"digest"'),
      "document metadata index leaked content or missed staff/portal rows",
    );
    pass(
      `M07.B-documents ${dialect}: staff document metadata search restricted by documents.review and checklist access, filename indexed without bytes/digest`,
    );

    // Portal search isolation and stale revocation.
    const portalA = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=Passport&locale=en&scope=portal", {
          cookie: customerA.cookie,
        })
      ).json,
    );
    const portalBPassport = await req(base, "/api/v1/search?q=Passport&locale=en&scope=portal", {
      cookie: customerB.cookie,
    });
    const portalBTenancy = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=Tenancy&locale=en&scope=portal", {
          cookie: customerB.cookie,
        })
      ).json,
    );
    const portalAStaffTerm = await req(base, "/api/v1/search?q=cms&locale=en&scope=portal", {
      cookie: customerA.cookie,
    });
    const portalAServiceTerm = await req(
      base,
      "/api/v1/search?q=Signature&locale=en&scope=portal",
      {
        cookie: customerA.cookie,
      },
    );
    const portalAPassport = portalA.items.find((item) => item.subject === `document:${itemA.id}`);
    const portalBTenancyItem = portalBTenancy.items.find(
      (item) => item.subject === `document:${itemB.id}`,
    );
    check(
      portalAPassport !== undefined &&
        portalAPassport.audience === "portal" &&
        portalAPassport.path === "/portal/documents" &&
        portalAPassport.snippet.includes("ada-passport-scan.pdf") &&
        portalBPassport.status === 200 &&
        searchResponseSchema.parse(portalBPassport.json).items.length === 0 &&
        !portalBPassport.text.includes("Passport copy") &&
        !portalBPassport.text.includes("ada-passport-scan.pdf") &&
        portalBTenancyItem !== undefined &&
        portalAStaffTerm.status === 200 &&
        searchResponseSchema.parse(portalAStaffTerm.json).items.length === 0 &&
        !portalAStaffTerm.text.includes("CMS collections") &&
        portalAServiceTerm.status === 200 &&
        searchResponseSchema.parse(portalAServiceTerm.json).items.length === 0 &&
        !portalAServiceTerm.text.includes("Signature"),
      `portal document search isolation mismatch: ${JSON.stringify({ portalA, portalBPassport: portalBPassport.json, portalBTenancy, portalAStaffTerm: portalAStaffTerm.json, portalAServiceTerm: portalAServiceTerm.json })}`,
    );
    const portalRows = await inspector.query<{ subject: string; projection: unknown }>(
      "SELECT subject, projection FROM search_row WHERE audience = 'portal'",
    );
    check(
      portalRows.length > 0 &&
        portalRows.every(
          (row) =>
            row.subject.startsWith("document:") &&
            parseJson<Record<string, unknown>>(row.projection).channel === "portal",
        ) &&
        portalRows.every(
          (row) => !JSON.stringify(parseJson(row.projection)).includes("CMS collections"),
        ),
      "portal audience rows not isolated to portal document metadata",
    );
    pass(
      `M07.B-portal ${dialect}: portal scope returned only the linked contact's own document metadata, never staff destinations/contacts/admin or another customer's records`,
    );

    // Reassign contact A to B: staff A loses document metadata immediately while stale row stays.
    await assignLead(leadA, staffB.id);
    const staleDocAccess = await req(base, "/api/v1/search?q=Passport&locale=en&scope=staff", {
      cookie: staffA.cookie,
    });
    const gainedDocAccess = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=Passport&locale=en&scope=staff", {
          cookie: staffB.cookie,
        })
      ).json,
    );
    check(
      staleDocAccess.status === 200 &&
        searchResponseSchema.parse(staleDocAccess.json).items.length === 0 &&
        !staleDocAccess.text.includes("Passport copy") &&
        gainedDocAccess.items.some((item) => item.subject === `document:${itemA.id}`),
      `staff document access removal did not drop stale hit: ${staleDocAccess.text} ${JSON.stringify(gainedDocAccess)}`,
    );
    await assignLead(leadA, staffA.id);

    // Rebuild all audiences, replay updates, verify metrics/audit/outbox.
    const reindexAll = await req(base, "/api/v1/search/reindex", {
      method: "POST",
      cookie: ownerCookie,
      body: { audience: "all" },
    });
    check(reindexAll.status === 202, `reindex all failed: ${reindexAll.text}`);
    const reindexParsed = searchReindexResponseSchema.parse(reindexAll.json);
    check(
      reindexParsed.audience === "all" && reindexParsed.queued,
      "reindex all response mismatch",
    );
    runWorker();
    const statesAfterAll = await inspector.query<{
      audience: string;
      active_generation: number | string;
    }>("SELECT audience, active_generation FROM search_index_state ORDER BY audience");
    const stateMap = new Map(
      statesAfterAll.map((row) => [row.audience, Number(row.active_generation)]),
    );
    check(
      (stateMap.get("public") ?? 0) >= 2 &&
        (stateMap.get("staff") ?? 0) >= 2 &&
        (stateMap.get("portal") ?? 0) >= 2,
      `reindex all did not build portal/public/staff generations: ${JSON.stringify(statesAfterAll)}`,
    );
    const portalReplay1 = searchRefreshResponseSchema.parse(
      (
        await req(base, "/api/v1/search/refresh", {
          method: "POST",
          cookie: ownerCookie,
          body: { audience: "portal", subject: `document:${itemA.id}`, locale: "en" },
        })
      ).json,
    );
    const portalReplay2 = searchRefreshResponseSchema.parse(
      (
        await req(base, "/api/v1/search/refresh", {
          method: "POST",
          cookie: ownerCookie,
          body: { audience: "portal", subject: `document:${itemA.id}`, locale: "en" },
        })
      ).json,
    );
    const serviceReplay1 = searchRefreshResponseSchema.parse(
      (
        await req(base, "/api/v1/search/refresh", {
          method: "POST",
          cookie: ownerCookie,
          body: { audience: "public", subject: `service:${serviceA.id}`, locale: "en" },
        })
      ).json,
    );
    const serviceReplay2 = searchRefreshResponseSchema.parse(
      (
        await req(base, "/api/v1/search/refresh", {
          method: "POST",
          cookie: ownerCookie,
          body: { audience: "public", subject: `service:${serviceA.id}`, locale: "en" },
        })
      ).json,
    );
    check(
      portalReplay1.jobId !== portalReplay2.jobId && serviceReplay1.jobId !== serviceReplay2.jobId,
      "replayed refresh jobs were unexpectedly deduplicated",
    );
    runWorker();
    const portalGenAfterReplay = await inspector.query<{ active_generation: number | string }>(
      "SELECT active_generation FROM search_index_state WHERE audience = 'portal'",
    );
    const publicGenAfterReplay = await inspector.query<{ active_generation: number | string }>(
      "SELECT active_generation FROM search_index_state WHERE audience = 'public'",
    );
    const portalReplayRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'portal' AND subject = ? AND locale = 'en' AND generation = ?",
      [`document:${itemA.id}`, Number(portalGenAfterReplay[0]?.active_generation)],
    );
    const serviceReplayRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ? AND locale = 'en' AND generation = ?",
      [`service:${serviceA.id}`, Number(publicGenAfterReplay[0]?.active_generation)],
    );
    const afterReplaySearch = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=Passport&locale=en&scope=portal", {
          cookie: customerA.cookie,
        })
      ).json,
    );
    check(
      Number(portalReplayRows[0]?.count) === 1 &&
        Number(serviceReplayRows[0]?.count) === 1 &&
        afterReplaySearch.items.some((item) => item.subject === `document:${itemA.id}`) &&
        new Set(afterReplaySearch.items.map((item) => `${item.subject}:${item.locale}`)).size ===
          afterReplaySearch.items.length,
      `replayed refresh jobs duplicated rows/hits: ${JSON.stringify({ portalReplayRows, serviceReplayRows, afterReplaySearch })}`,
    );
    const portalQuery = "Passport";
    const portalKey = termKey(portalQuery);
    const portalMetric = await inspector.query<{
      day: string;
      term_key: string;
      results: number | string;
      clicks: number | string;
    }>(
      "SELECT day, term_key, results, clicks FROM search_metric WHERE scope = 'portal' AND term_key = ?",
      [portalKey],
    );
    check(
      portalMetric.length === 1 &&
        /^\d{4}-\d{2}-\d{2}$/.test(portalMetric[0]?.day ?? "") &&
        Number(portalMetric[0]?.results) >= 1 &&
        Number(portalMetric[0]?.clicks) === 0,
      `portal search metric mismatch: ${JSON.stringify(portalMetric)}`,
    );
    const click = await req(base, "/api/v1/search/clicks", {
      method: "POST",
      body: { termKey: portalKey, scope: "portal" },
    });
    check(
      click.status === 200 && searchClickResponseSchema.parse(click.json).recorded,
      "portal click failed",
    );
    const metricRows = await inspector.query<{
      term_key: string;
      scope: string;
    }>("SELECT term_key, scope FROM search_metric");
    check(
      metricRows.every((row) => /^t:[0-9a-f]{16}$/.test(row.term_key)) &&
        JSON.stringify(metricRows).match(/Passport|Signature|Ada|Ben/i) === null,
      "raw query persisted in search_metric",
    );
    const portalClicked = await inspector.query<{ clicks: number | string }>(
      "SELECT clicks FROM search_metric WHERE scope = 'portal' AND term_key = ?",
      [portalKey],
    );
    check(Number(portalClicked[0]?.clicks) === 1, "portal click metric was not incremented");
    const searchAudit = await inspector.query<{
      action: string;
      change: unknown;
      target_key: string;
    }>("SELECT action, change, target_key FROM audit WHERE action LIKE 'search.%'");
    const searchAuditText = searchAudit
      .map((row) => `${row.target_key} ${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      searchAudit.some((row) => row.action === "search.reindex.requested") &&
        searchAudit.some((row) => row.action === "search.refresh.requested") &&
        searchAudit.some((row) => row.action === "search.reindexed") &&
        !/Passport|ada-passport|Signature Massage|Ada Scope|@example\.test/i.test(searchAuditText),
      "search audit missing or leaked sensitive content",
    );
    const searchOutbox = await inspector.query<{
      aggregate_type: string;
      aggregate_id: string;
      event_type: string;
      event_version: number | string;
      stream_sequence: number | string;
      payload: unknown;
    }>(
      "SELECT aggregate_type, aggregate_id, event_type, event_version, stream_sequence, payload FROM outbox WHERE event_type = 'search.indexed' ORDER BY id",
    );
    const portalEvents = searchOutbox.filter((row) =>
      row.aggregate_id.startsWith("portal:document:"),
    );
    const outboxText = JSON.stringify(searchOutbox.map((row) => parseJson(row.payload)));
    check(
      portalEvents.length > 0 &&
        searchOutbox.every(
          (row) =>
            row.aggregate_type === "search_row" &&
            Number(row.event_version) === 1 &&
            typeof parseJson<Record<string, unknown>>(row.payload).subject === "string" &&
            typeof parseJson<Record<string, unknown>>(row.payload).generation === "number",
        ) &&
        !/Passport|ada-passport|Signature Massage|Ada Scope|@example\.test/i.test(outboxText),
      `search indexed outbox mismatch: count=${searchOutbox.length}`,
    );
    pass(
      `M07.B-replay ${dialect}: all-audience rebuild, replay idempotency, hashed portal metrics/click, redacted audit and search.indexed events verified`,
    );

    // Restart persistence before revocation.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const restartedService = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Signature&locale=en&scope=public")).json,
    );
    const restartedContact = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Ada&locale=en&scope=staff", { cookie: staffA.cookie }))
        .json,
    );
    const restartedDoc = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=Passport&locale=en&scope=staff", {
          cookie: staffA.cookie,
        })
      ).json,
    );
    const restartedPortal = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=Passport&locale=en&scope=portal", {
          cookie: customerA.cookie,
        })
      ).json,
    );
    const restartedMetric = await inspector.query<{ clicks: number | string }>(
      "SELECT clicks FROM search_metric WHERE scope = 'portal' AND term_key = ?",
      [portalKey],
    );
    check(
      restartedService.items.length === 3 &&
        restartedContact.items.some((item) => item.subject === `contact:${contactA.contact.id}`) &&
        restartedDoc.items.some((item) => item.subject === `document:${itemA.id}`) &&
        restartedPortal.items.some((item) => item.subject === `document:${itemA.id}`) &&
        Number(restartedMetric[0]?.clicks) === 1,
      `search results/scope/metrics did not persist after restart: ${JSON.stringify({ restartedService, restartedContact, restartedDoc, restartedPortal, restartedMetric })}`,
    );

    // Revoke portal link while portal index rows stay stale -> fail closed, no leak.
    const revokeA = await req(base, `/api/v1/portal/links/${linkA.id}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(revokeA.status === 200, `portal link revoke failed: ${revokeA.text}`);
    portalLinkRevokeResponseSchema.parse(revokeA.json);
    const stalePortalRow = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'portal' AND subject = ?",
      [`document:${itemA.id}`],
    );
    const revokedPortalSearch = await req(
      base,
      "/api/v1/search?q=Passport&locale=en&scope=portal",
      { cookie: customerA.cookie },
    );
    check(
      Number(stalePortalRow[0]?.count) > 0,
      "portal index row fixture disappeared before revocation test",
    );
    expectError(revokedPortalSearch, 401, "PORTAL_LINK_REVOKED");
    check(
      !revokedPortalSearch.text.includes("Passport copy") &&
        !revokedPortalSearch.text.includes("ada-passport-scan.pdf") &&
        !revokedPortalSearch.text.includes("Signature Massage"),
      "revoked portal search leaked title/count/suggestion",
    );
    const portalBStill = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=Tenancy&locale=en&scope=portal", {
          cookie: customerB.cookie,
        })
      ).json,
    );
    const portalPage = await req(base, "/portal/documents");
    check(
      portalBStill.items.some((item) => item.subject === `document:${itemB.id}`) &&
        portalBStill.items.every((item) => item.audience === "portal") &&
        portalPage.status === 200 &&
        portalPage.text.includes("Search your documents") &&
        portalPage.text.includes("never expands into staff"),
      `portal isolation page or other customer result failed after revocation: ${JSON.stringify(portalBStill)} page=${portalPage.status} hasSearch=${portalPage.text.includes("Search your documents")} hasCopy=${portalPage.text.includes("never expands into staff")}`,
    );
    const finalCounts = await inspector.query<{
      services: number | string;
      contacts: number | string;
      checklists: number | string;
      documents: number | string;
      staff_docs: number | string;
      portal_docs: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM catalog_service) AS services, (SELECT COUNT(*) FROM crm_contact) AS contacts, (SELECT COUNT(*) FROM document_checklist) AS checklists, (SELECT COUNT(*) FROM document_item) AS documents, (SELECT COUNT(*) FROM search_row WHERE audience = 'staff' AND subject LIKE 'document:%' AND generation = (SELECT active_generation FROM search_index_state WHERE audience='staff')) AS staff_docs, (SELECT COUNT(*) FROM search_row WHERE audience = 'portal' AND subject LIKE 'document:%' AND generation = (SELECT active_generation FROM search_index_state WHERE audience='portal')) AS portal_docs",
    );
    check(
      Number(finalCounts[0]?.services) === 4 &&
        Number(finalCounts[0]?.contacts) === 3 &&
        Number(finalCounts[0]?.checklists) === 2 &&
        Number(finalCounts[0]?.documents) === 4 &&
        Number(finalCounts[0]?.staff_docs) === 8 &&
        Number(finalCounts[0]?.portal_docs) === 8,
      `final persisted search/document counts mismatch: ${JSON.stringify(finalCounts)}`,
    );
    pass(
      `M07.B-restart ${dialect}: restart preserved service/contact/document/portal results and metrics; revoked portal link failed closed without title/count leaks and UI isolation copy verified`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M07.B checks passed\n");
} catch (error) {
  const issues = (error as { issues?: unknown } | null)?.issues;
  const message =
    error instanceof Error
      ? `${error.stack ?? error.message}${issues ? ` issues=${JSON.stringify(issues)}` : ""}`
      : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // best effort
    }
  }
  await adminPool.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
  for (const path of cleanupPaths) {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
  }
}
