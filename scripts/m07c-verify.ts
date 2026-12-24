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
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalLinkRevokeResponseSchema,
  roleUpsertResponseSchema,
  searchRefreshResponseSchema,
  searchReindexResponseSchema,
  searchResponseSchema,
} from "@sbp/contracts";
import { searchProviderIndexName, searchProviderNamespace } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase, schemaLevelFor } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

type Dialect = "sqlite" | "postgres";
type ProviderName = "native" | "meilisearch" | "typesense";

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
  process.env.M07C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const EXPECTED_SCHEMA = 91;
const MEILI_IMAGE = "getmeili/meilisearch:v1.12.3";
const TYPESENSE_IMAGE = "typesense/typesense:27.1";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson<T = unknown>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}
function termKey(query: string): string {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, " ");
  return `t:${createHash("sha256").update(normalized).digest("hex").slice(0, 16)}`;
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
function expectError(
  result: { status: number; json: unknown; text: string },
  status: number,
  code: string,
) {
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(
    result.status === status && parsed.success && parsed.data.code === code,
    `expected ${status} ${code}, received ${result.status}: ${result.text.slice(0, 400)}`,
  );
}

interface ProviderService {
  readonly name: "meilisearch" | "typesense";
  readonly url: string;
  readonly apiKey: string;
  readonly containerName: string | null;
}
function dockerAvailable(): boolean {
  const result = spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], {
    encoding: "utf8",
    timeout: 10_000,
  });
  return result.status === 0;
}
function ensureImage(image: string): void {
  const inspect = spawnSync("docker", ["image", "inspect", image], { encoding: "utf8" });
  if (inspect.status === 0) return;
  const pull = spawnSync("docker", ["pull", image], {
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  check(
    pull.status === 0,
    `search provider image ${image} is unavailable and could not be pulled: ${(pull.stderr ?? "").slice(-300)}`,
  );
}
async function startProviderService(
  name: "meilisearch" | "typesense",
  existingUrl: string | undefined,
  existingKey: string | undefined,
): Promise<ProviderService> {
  if (existingUrl && existingKey) {
    const url = existingUrl.replace(/\/+$/, "");
    const health = await fetch(
      `${url}${name === "meilisearch" ? "/health" : "/health"}`,
      name === "meilisearch"
        ? { headers: { authorization: `Bearer ${existingKey}` } }
        : { headers: { "x-typesense-api-key": existingKey } },
    ).catch(() => null);
    check(health?.ok === true, `${name} configured by environment is not healthy`);
    return { name, url, apiKey: existingKey, containerName: null };
  }
  check(
    dockerAvailable(),
    "Docker is required to start the real Meilisearch/Typesense qualification services",
  );
  const image = name === "meilisearch" ? MEILI_IMAGE : TYPESENSE_IMAGE;
  ensureImage(image);
  const port = await freePort();
  const containerName = `m07c-${name}-${process.pid}-${Math.floor(Math.random() * 1_000_000)}`;
  const apiKey =
    name === "meilisearch"
      ? `m07c-meili-master-key-${process.pid}`
      : `m07c-typesense-key-${process.pid}`;
  const containerPort = name === "meilisearch" ? 7700 : 8108;
  const args =
    name === "meilisearch"
      ? [
          "run",
          "-d",
          "--rm",
          "--name",
          containerName,
          "-p",
          `127.0.0.1:${port}:${containerPort}`,
          "-e",
          `MEILI_MASTER_KEY=${apiKey}`,
          "-e",
          "MEILI_ENV=production",
          image,
        ]
      : [
          "run",
          "-d",
          "--rm",
          "--name",
          containerName,
          "-p",
          `127.0.0.1:${port}:${containerPort}`,
          "--tmpfs",
          "/data",
          image,
          "--data-dir",
          "/data",
          `--api-key=${apiKey}`,
          "--listen-port",
          String(containerPort),
          "--enable-cors",
        ];
  const started = spawnSync("docker", args, { encoding: "utf8", timeout: 30_000 });
  check(
    started.status === 0,
    `could not start ${name} container: ${(started.stderr ?? "").slice(-300)}`,
  );
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  let live = false;
  while (Date.now() < deadline) {
    try {
      const response =
        name === "meilisearch"
          ? await fetch(`${url}/health`, {
              headers: { authorization: `Bearer ${apiKey}` },
              signal: AbortSignal.timeout(700),
            })
          : await fetch(`${url}/health`, {
              headers: { "x-typesense-api-key": apiKey },
              signal: AbortSignal.timeout(700),
            });
      if (response.ok) {
        live = true;
        break;
      }
    } catch {
      // starting
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  if (!live) {
    spawnSync("docker", ["rm", "-f", containerName], { encoding: "utf8" });
    throw new Error(`${name} container did not become healthy`);
  }
  return { name, url, apiKey, containerName };
}
function stopProviderService(service: ProviderService): void {
  if (!service.containerName) return;
  spawnSync("docker", ["rm", "-f", service.containerName], { encoding: "utf8", timeout: 15_000 });
}

interface ProviderDocument {
  readonly id: string;
  readonly subject: string;
  readonly locale: string;
  readonly generation: number;
  readonly tokens: readonly string[];
}
async function providerDocuments(
  provider: ProviderName,
  service: ProviderService | null,
  namespace: string,
  audience: "public" | "staff" | "portal",
): Promise<ProviderDocument[]> {
  if (provider === "native" || !service) return [];
  const indexName = searchProviderIndexName(namespace, audience);
  if (service.name === "meilisearch") {
    const response = await fetch(
      `${service.url}/indexes/${encodeURIComponent(indexName)}/documents?limit=1000`,
      { headers: { authorization: `Bearer ${service.apiKey}` } },
    );
    if (response.status === 404) return [];
    check(response.ok, `meilisearch document inspection failed with ${response.status}`);
    const data = (await response.json()) as { results?: unknown };
    check(Array.isArray(data.results), "meilisearch document list missing results");
    return data.results as ProviderDocument[];
  }
  const response = await fetch(
    `${service.url}/collections/${encodeURIComponent(indexName)}/documents/export`,
    { headers: { "x-typesense-api-key": service.apiKey } },
  );
  if (response.status === 404) return [];
  check(response.ok, `typesense document inspection failed with ${response.status}`);
  const text = await response.text();
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as ProviderDocument);
}
function assertMinimizedProviderDocs(docs: readonly ProviderDocument[], label: string): void {
  const allowed = new Set(["id", "subject", "locale", "generation", "tokens"]);
  const text = JSON.stringify(docs);
  for (const doc of docs) {
    const record = doc as unknown as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    check(
      keys.length === allowed.size && keys.every((key) => allowed.has(key)),
      `${label}: provider document carried unexpected fields ${keys.join(",")}`,
    );
    check(
      typeof doc.id === "string" &&
        typeof doc.subject === "string" &&
        typeof doc.locale === "string" &&
        Number.isInteger(doc.generation) &&
        Array.isArray(doc.tokens) &&
        doc.tokens.every((token) => typeof token === "string" && /^[0-9a-f]{24}$/.test(token)),
      `${label}: provider document shape or token keys were invalid`,
    );
  }
  for (const forbidden of [
    "Signature Massage",
    "Signature Facial",
    "Signature Ritual",
    "Signature Consultation",
    "Signature Therapy",
    "Hidden Ritual",
    "Seasonal",
    "ada@example.test",
    "Passport copy",
    "ada-passport-scan.pdf",
    "Zeta Personal",
    "Zeta Private",
  ]) {
    check(
      !text.includes(forbidden),
      `${label}: raw content marker leaked to provider: ${forbidden}`,
    );
  }
}

interface PageResult {
  readonly items: ReturnType<typeof searchResponseSchema.parse>["items"];
  readonly next: string | null;
  readonly suggestions: readonly string[];
  readonly alternatives: ReturnType<typeof searchResponseSchema.parse>["alternatives"];
}
async function collectPages(
  base: string,
  query: string,
  locale: string,
  scope: "public" | "staff" | "portal",
  limit: number,
  cookie?: string,
): Promise<{ readonly pages: PageResult[]; readonly allText: string }> {
  const pages: PageResult[] = [];
  const texts: string[] = [];
  let cursor: string | null = null;
  for (let index = 0; index < 20; index += 1) {
    const params = new URLSearchParams({ q: query, locale, scope, limit: String(limit) });
    if (cursor) params.set("cursor", cursor);
    const response = await req(base, `/api/v1/search?${params.toString()}`, {
      ...(cookie ? { cookie } : {}),
    });
    check(response.status === 200, `paged search failed: ${response.text.slice(0, 300)}`);
    const parsed = searchResponseSchema.parse(response.json);
    pages.push({
      items: parsed.items,
      next: parsed.next,
      suggestions: parsed.suggestions,
      alternatives: parsed.alternatives,
    });
    texts.push(response.text);
    cursor = parsed.next;
    if (!cursor) return { pages, allText: texts.join("\n") };
  }
  throw new Error("search paging did not terminate");
}

const WORK_ROOT = mkdtempSync(join(WORK_DIR, "m07c-"));
const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const comparison = new Map<string, string>();
let meiliService: ProviderService | null = null;
let typesenseService: ProviderService | null = null;

async function runScenario(
  dialect: Dialect,
  provider: ProviderName,
  service: ProviderService | null,
): Promise<void> {
  const label = `${provider} ${dialect}`;
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(WORK_ROOT, `m07c-${provider}-${process.pid}.sqlite`);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m07c_${provider}_${process.pid}_${Math.floor(Math.random() * 1_000_000)}`;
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
  const providerEnv: Record<string, string> =
    provider === "native"
      ? { SEARCH_PROVIDER: "native" }
      : provider === "meilisearch" && meiliService
        ? {
            SEARCH_PROVIDER: "meilisearch",
            MEILISEARCH_URL: meiliService.url,
            MEILISEARCH_API_KEY: meiliService.apiKey,
          }
        : provider === "typesense" && typesenseService
          ? {
              SEARCH_PROVIDER: "typesense",
              TYPESENSE_URL: typesenseService.url,
              TYPESENSE_API_KEY: typesenseService.apiKey,
            }
          : {};
  check(
    provider === "native" || Object.keys(providerEnv).length > 0,
    `${label}: provider config missing`,
  );
  const authSecret = `m07c-auth-secret-${dialect}-${provider}-0123456789abcdef`;
  const serverEnv: Record<string, string> = {
    ...env,
    ...STORAGE_ENV,
    ...providerEnv,
    SEARCH_PROVIDER_PAGE_SIZE: "2",
    BETTER_AUTH_SECRET: authSecret,
    INSTALL_CLAIM_TOKEN: `m07c-claim-${dialect}-${provider}-${process.pid}`,
  };
  const port = await freePort();
  let server = await startServer(serverEnv, port);
  const base = server.baseUrl;
  let workerRuns = 0;
  function runWorker(extraEnv: Record<string, string> = {}): void {
    workerRuns += 1;
    const args = [
      WORKER_ENTRY,
      "--once",
      "--batch-size=200",
      `--worker-id=m07c-w${workerRuns}-${dialect}-${provider}`,
    ];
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
        ...STORAGE_ENV,
        ...providerEnv,
        BETTER_AUTH_SECRET: authSecret,
        ...extraEnv,
      },
      encoding: "utf8",
      timeout: 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    check(
      result.status === 0,
      `worker failed (${result.status}) for ${label}: ${result.stderr.slice(0, 900)} ${result.stdout.slice(-500)}`,
    );
  }
  try {
    check(
      schemaLevelFor(dialect) === EXPECTED_SCHEMA,
      `schemaLevelFor(${dialect}) did not match ${EXPECTED_SCHEMA}`,
    );
    const installationRows = await inspector.query<{ id: string; schema_level: number | string }>(
      "SELECT id, schema_level FROM installation LIMIT 1",
    );
    const installationId = String(installationRows[0]?.id ?? "");
    check(
      Number(installationRows[0]?.schema_level) === EXPECTED_SCHEMA && installationId.length > 0,
      `${label}: schema level or installation id missing`,
    );
    const zeroColumns = await inspector.query<{ name: string }>(
      dialect === "postgres"
        ? "SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'search_zero_result' ORDER BY column_name"
        : "SELECT name FROM pragma_table_info('search_zero_result') ORDER BY name",
    );
    check(
      zeroColumns.map((column) => column.name).join(",") === "count,day,scope,updated_at",
      `${label}: search_zero_result columns mismatch: ${JSON.stringify(zeroColumns)}`,
    );
    const namespace = searchProviderNamespace(installationId);

    // Owner setup and catalog fixtures.
    const ownerEmail = `owner-m07c-${dialect}-${provider}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: ownerEmail,
        credential: PASSWORD,
        claimProof: serverEnv.INSTALL_CLAIM_TOKEN,
      },
    });
    check(claim.status === 201, `${label}: claim failed ${claim.text}`);
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, `${label}: owner sign-in failed`);
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const frLocale = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(frLocale.status === 200, `${label}: fr locale setup failed ${frLocale.text}`);
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Provider Biz ${label}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `${label}: business save failed ${businessSave.text}`);
    const locationCreate = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Provider Branch",
        zone: "UTC",
        address: { line1: "1 Search Way", city: "Metro" },
      },
    });
    check(locationCreate.status === 201, `${label}: location failed ${locationCreate.text}`);
    const loc = locationResponseSchema.parse(locationCreate.json).location;
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Provider Menu", position: 1 },
        })
      ).json,
    ).category;
    interface ServiceFixture {
      readonly id: string;
      readonly title: string;
    }
    async function createService(title: string): Promise<ServiceFixture> {
      const response = await req(base, "/api/v1/catalog/services", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          categoryId: category.id,
          title,
          kind: "service",
          pricing: "fixed",
          bookable: false,
        },
      });
      check(response.status === 201, `${label}: create service ${title} failed ${response.text}`);
      return { id: catalogServiceResponseSchema.parse(response.json).service.id, title };
    }
    async function setOffering(serviceId: string, visible: boolean): Promise<void> {
      const response = await req(
        base,
        `/api/v1/catalog/services/${serviceId}/offerings/${loc.id}`,
        {
          method: "PUT",
          cookie: ownerCookie,
          body: { amount: 5500, currency: "USD", visible },
        },
      );
      check(response.status === 200, `${label}: offering ${serviceId} failed ${response.text}`);
      catalogOfferingUpsertResponseSchema.parse(response.json);
    }
    const serviceA = await createService("Signature Massage");
    const serviceB = await createService("Signature Facial");
    const serviceC = await createService("Signature Ritual");
    const serviceD = await createService("Signature Consultation");
    const serviceE = await createService("Signature Therapy");
    const serviceHidden = await createService("Hidden Ritual");
    const visibleServices = [serviceA, serviceB, serviceC, serviceD, serviceE];
    for (const service of visibleServices) await setOffering(service.id, true);
    await setOffering(serviceHidden.id, false);
    runWorker();

    const publicRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND generation = (SELECT active_generation FROM search_index_state WHERE audience = 'public')",
    );
    check(
      Number(publicRows[0]?.count) === 10,
      `${label}: public active rows expected 10, got ${JSON.stringify(publicRows)}`,
    );
    const hiddenRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [`service:${serviceHidden.id}`],
    );
    check(Number(hiddenRows[0]?.count) === 0, `${label}: hidden service was indexed`);
    if (provider !== "native") {
      const docsBeforeHide = await providerDocuments(provider, service, namespace, "public");
      check(
        docsBeforeHide.length === 10 &&
          docsBeforeHide.every((doc) => doc.generation === 1) &&
          docsBeforeHide.every((doc) => doc.subject.startsWith("service:")),
        `${label}: provider public documents count/generation mismatch: ${docsBeforeHide.length}`,
      );
      assertMinimizedProviderDocs(docsBeforeHide, label);
    }

    // Paging and deterministic result parity.
    const paged = await collectPages(base, "Signature", "en", "public", 2);
    check(paged.pages.length === 3, `${label}: expected 3 pages of limit 2`);
    const pageItems = paged.pages.flatMap((page) => page.items);
    check(
      paged.pages[0]?.items.length === 2 &&
        paged.pages[1]?.items.length === 2 &&
        paged.pages[2]?.items.length === 1 &&
        paged.pages[0]?.next !== null &&
        paged.pages[1]?.next !== null &&
        paged.pages[2]?.next === null &&
        new Set(pageItems.map((item) => item.subject)).size === 5 &&
        visibleServices.every((service) =>
          pageItems.some((item) => item.subject === `service:${service.id}`),
        ) &&
        pageItems.every(
          (item) =>
            item.audience === "public" &&
            item.locale === "en" &&
            item.matchedTerms.includes("signature") &&
            item.path.startsWith(`/catalog?location=${loc.id}&locale=en&service=`) &&
            item.title.startsWith("Signature "),
        ),
      `${label}: deterministic paging/items/path mismatch: ${JSON.stringify(paged)}`,
    );
    const titleBySubject = new Map(
      visibleServices.map((service) => [`service:${service.id}`, service.title]),
    );
    comparison.set(
      `${dialect}:${provider}`,
      JSON.stringify({
        pageLengths: paged.pages.map((page) => page.items.length),
        nextFlags: paged.pages.map((page) => page.next !== null),
        items: pageItems
          .map((item) => ({
            title: item.title,
            snippet: item.snippet,
            audience: item.audience,
            locale: item.locale,
            matchedTerms: item.matchedTerms,
            pathTemplate: item.path
              .replaceAll(loc.id, "{location}")
              .replaceAll(
                `service=${encodeURIComponent(item.subject.slice("service:".length))}`,
                `service={${titleBySubject.get(item.subject) ?? "unknown"}}`,
              ),
          }))
          .sort((left, right) => left.title.localeCompare(right.title)),
        suggestions: paged.pages.flatMap((page) => page.suggestions),
        alternatives: paged.pages.flatMap((page) => page.alternatives.map((entry) => entry.label)),
      }),
    );
    const frPaged = await collectPages(base, "Signature", "fr", "public", 10);
    const frItems = frPaged.pages.flatMap((page) => page.items);
    check(
      frItems.length === 5 &&
        frPaged.pages.length === 1 &&
        frItems.every(
          (item) =>
            item.locale === "fr" &&
            item.path.startsWith(`/catalog?location=${loc.id}&locale=fr&service=`),
        ),
      `${label}: fr locale provider search mismatch: ${JSON.stringify(frPaged)}`,
    );
    const hiddenSearch = await req(base, "/api/v1/search?q=Hidden&locale=en&scope=public");
    const zeroSearch = searchResponseSchema.parse(hiddenSearch.json);
    check(
      hiddenSearch.status === 200 &&
        zeroSearch.items.length === 0 &&
        !hiddenSearch.text.includes("Hidden Ritual") &&
        !JSON.stringify(zeroSearch.suggestions).includes("Hidden Ritual") &&
        !JSON.stringify(zeroSearch.alternatives).includes("Hidden Ritual"),
      `${label}: hidden service leaked: ${hiddenSearch.text}`,
    );
    const catalogPage = await req(
      base,
      `/catalog?location=${loc.id}&locale=en&service=${serviceA.id}`,
    );
    check(
      catalogPage.status === 200 && catalogPage.text.includes("Catalog"),
      `${label}: catalog service deep link page failed`,
    );

    // Opt-in zero-result aggregate counting without personal terms.
    const prefsGet = await req(base, "/api/v1/preferences");
    check(prefsGet.status === 200, `${label}: preferences GET failed ${prefsGet.text}`);
    const prefsJson = prefsGet.json as {
      policies?: Array<{ purpose?: string; version?: number }>;
      preferences?: Array<{ purpose?: string; channel?: string; effective?: string }>;
    };
    const analyticsPolicy = prefsJson.policies?.find((policy) => policy.purpose === "analytics");
    check(
      typeof analyticsPolicy?.version === "number" &&
        prefsJson.preferences?.some(
          (pref) =>
            pref.purpose === "analytics" && pref.channel === "web" && pref.effective === "denied",
        ),
      `${label}: analytics policy/default denied missing`,
    );
    const visitorCookie = cookieHeader(prefsGet.response);
    check(visitorCookie.includes("pref_subject="), `${label}: preference subject cookie missing`);
    const zeroMarker1 = "Zeta Private Zero Marker";
    const zeroMarker2 = "Zeta Personal Zero Alpha";
    const zeroMarker3 = "Zeta Personal Zero Beta";
    const zeroSearchBefore = await req(
      base,
      `/api/v1/search?q=${encodeURIComponent(zeroMarker1)}&locale=en&scope=public`,
      { cookie: visitorCookie },
    );
    check(
      zeroSearchBefore.status === 200 &&
        searchResponseSchema.parse(zeroSearchBefore.json).items.length === 0,
      `${label}: opt-out zero search failed`,
    );
    const zeroBefore = await inspector.query<{ total: number | string }>(
      "SELECT COALESCE(SUM(count), 0) AS total FROM search_zero_result WHERE scope = 'public'",
    );
    check(Number(zeroBefore[0]?.total) === 0, `${label}: opt-out zero search was counted`);
    const optIn = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: visitorCookie,
      body: { channel: "web", choice: "granted", policyVersion: analyticsPolicy.version },
    });
    check(
      optIn.status === 200 && (optIn.json as { effective?: string }).effective === "granted",
      `${label}: analytics opt-in failed ${optIn.text}`,
    );
    for (const marker of [zeroMarker2, zeroMarker3]) {
      const response = await req(
        base,
        `/api/v1/search?q=${encodeURIComponent(marker)}&locale=en&scope=public`,
        { cookie: visitorCookie },
      );
      check(
        response.status === 200 && searchResponseSchema.parse(response.json).items.length === 0,
        `${label}: opted-in zero search failed ${response.text.slice(0, 200)}`,
      );
    }
    const zeroAfterOptIn = await inspector.query<{
      day: string;
      scope: string;
      count: number | string;
    }>("SELECT day, scope, count FROM search_zero_result WHERE scope = 'public' ORDER BY day");
    check(
      zeroAfterOptIn.length === 1 &&
        /^\d{4}-\d{2}-\d{2}$/.test(zeroAfterOptIn[0]?.day ?? "") &&
        Number(zeroAfterOptIn[0]?.count) === 2,
      `${label}: opted-in zero-result aggregate mismatch: ${JSON.stringify(zeroAfterOptIn)}`,
    );
    for (const marker of [zeroMarker1, zeroMarker2, zeroMarker3]) {
      const metricRows = await inspector.query<{ term_key: string }>(
        "SELECT term_key FROM search_metric WHERE term_key = ?",
        [termKey(marker)],
      );
      check(metricRows.length === 0, `${label}: zero-result query persisted hash term key`);
    }
    for (const marker of [zeroMarker1, zeroMarker2, zeroMarker3]) {
      const auditHits = await inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM audit WHERE CAST(change AS TEXT) LIKE ? OR target_key LIKE ?",
        [`%${marker}%`, `%${marker}%`],
      );
      const outboxHits = await inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM outbox WHERE CAST(payload AS TEXT) LIKE ?",
        [`%${marker}%`],
      );
      check(
        Number(auditHits[0]?.count) === 0 && Number(outboxHits[0]?.count) === 0,
        `${label}: personal zero-result marker persisted in audit/outbox`,
      );
    }
    const withdraw = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: visitorCookie,
      body: { channel: "web", choice: "denied", policyVersion: analyticsPolicy.version },
    });
    check(withdraw.status === 200, `${label}: analytics withdrawal failed`);
    const zeroAfterWithdraw = await req(
      base,
      `/api/v1/search?q=${encodeURIComponent("Zeta Personal Zero Withdrawn")}&locale=en&scope=public`,
      { cookie: visitorCookie },
    );
    check(
      zeroAfterWithdraw.status === 200 &&
        searchResponseSchema.parse(zeroAfterWithdraw.json).items.length === 0,
      `${label}: withdrawn zero search failed`,
    );
    const zeroAfterWithdrawRows = await inspector.query<{ count: number | string }>(
      "SELECT count FROM search_zero_result WHERE scope = 'public'",
    );
    check(
      Number(zeroAfterWithdrawRows[0]?.count) === 2,
      `${label}: withdrawal did not stop zero-result counting`,
    );
    const ownerPrefs = await req(base, "/api/v1/preferences", { cookie: ownerCookie });
    const ownerAnalytics = (
      ownerPrefs.json as { policies?: Array<{ purpose?: string; version?: number }> }
    ).policies?.find((policy) => policy.purpose === "analytics");
    check(
      ownerPrefs.status === 200 && typeof ownerAnalytics?.version === "number",
      `${label}: owner preferences policy missing`,
    );
    const ownerOptIn = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: ownerCookie,
      body: { channel: "web", choice: "granted", policyVersion: ownerAnalytics.version },
    });
    check(ownerOptIn.status === 200, `${label}: owner analytics opt-in failed`);
    const staffZero = await req(
      base,
      `/api/v1/search?q=${encodeURIComponent("Zeta Staff Zero Delta")}&locale=en&scope=staff`,
      { cookie: ownerCookie },
    );
    check(
      staffZero.status === 200 && searchResponseSchema.parse(staffZero.json).items.length === 0,
      `${label}: staff zero search failed`,
    );
    const staffZeroRows = await inspector.query<{ scope: string; count: number | string }>(
      "SELECT scope, count FROM search_zero_result WHERE scope = 'staff'",
    );
    check(
      staffZeroRows.length === 1 && Number(staffZeroRows[0]?.count) === 1,
      `${label}: staff opt-in zero-result count mismatch: ${JSON.stringify(staffZeroRows)}`,
    );
    const searchPage = await req(base, "/search");
    check(
      searchPage.status === 200 &&
        searchPage.text.includes("scope") &&
        searchPage.text.includes("privacy preferences") &&
        searchPage.text.includes("Zero-result searches are counted only when you opt in") &&
        searchPage.text.includes("Portal search never expands into staff records"),
      `${label}: search page opt-in/portal copy missing`,
    );
    pass(
      `M07.C-privacy ${provider} ${dialect}: opt-in zero-result aggregate counted only granted analytics searches per scope, withdrawal/anonymous stored zero rows and no personal term/hash in metrics, audit or outbox`,
    );

    // Stale visibility: hide offering while stale DB/provider rows remain; drop and backfill.
    await setOffering(serviceB.id, false);
    const staleServiceRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [`service:${serviceB.id}`],
    );
    check(
      Number(staleServiceRows[0]?.count) === 2,
      `${label}: stale hidden service rows missing before query`,
    );
    if (provider !== "native") {
      const staleProviderDocs = await providerDocuments(provider, service, namespace, "public");
      check(
        staleProviderDocs.filter((doc) => doc.subject === `service:${serviceB.id}`).length === 2,
        `${label}: stale hidden service provider docs missing before query`,
      );
    }
    const stalePaged = await collectPages(base, "Signature", "en", "public", 2);
    const staleItems = stalePaged.pages.flatMap((page) => page.items);
    check(
      stalePaged.pages.length === 2 &&
        stalePaged.pages[0]?.items.length === 2 &&
        stalePaged.pages[1]?.items.length === 2 &&
        stalePaged.pages[1]?.next === null &&
        staleItems.length === 4 &&
        staleItems.every(
          (item) => item.subject !== `service:${serviceB.id}` && item.title !== "Signature Facial",
        ) &&
        !stalePaged.allText.includes("Signature Facial"),
      `${label}: stale hidden service leaked or page not backfilled: ${JSON.stringify(stalePaged)}`,
    );
    runWorker();
    const serviceBRemaining = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [`service:${serviceB.id}`],
    );
    check(
      Number(serviceBRemaining[0]?.count) === 0,
      `${label}: worker did not remove hidden service rows`,
    );
    if (provider !== "native") {
      const docsAfterRemove = await providerDocuments(provider, service, namespace, "public");
      check(
        docsAfterRemove.filter((doc) => doc.subject === `service:${serviceB.id}`).length === 0 &&
          docsAfterRemove.length === 8,
        `${label}: provider hidden service document was not deleted`,
      );
    }
    await setOffering(serviceB.id, true);
    runWorker();
    const restoredB = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [`service:${serviceB.id}`],
    );
    check(Number(restoredB[0]?.count) === 2, `${label}: restored service rows missing`);
    if (provider !== "native") {
      const docsRestored = await providerDocuments(provider, service, namespace, "public");
      check(docsRestored.length === 10, `${label}: restored provider document missing`);
    }

    // Staff destination visibility, stale revocation, cache header and staff reindex.
    const staffEmail = `staff-m07c-${dialect}-${provider}@example.test`;
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: staffEmail, password: PASSWORD, name: "Provider Staff" },
    });
    check(staffSignUp.status === 200, `${label}: staff signup failed ${staffSignUp.text}`);
    const staffId = (staffSignUp.json as { user?: { id?: string } }).user?.id;
    check(typeof staffId === "string", `${label}: staff id missing`);
    const staffCookie = cookieHeader(staffSignUp.response);
    const roleSave = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "provider_searcher",
        rules: [
          { ability: "search.query", scope: "installation" },
          { ability: "cms.write", scope: "installation" },
        ],
      },
    });
    check(
      roleSave.status === 200 || roleSave.status === 201,
      `${label}: role save failed ${roleSave.text}`,
    );
    roleUpsertResponseSchema.parse(roleSave.json);
    const grant = await req(base, "/api/v1/roles/provider_searcher/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `${label}: role grant failed ${grant.text}`);
    const staffReindex = await req(base, "/api/v1/search/reindex", {
      method: "POST",
      cookie: ownerCookie,
      body: { audience: "staff" },
    });
    check(
      staffReindex.status === 202,
      `${label}: staff reindex request failed ${staffReindex.text}`,
    );
    searchReindexResponseSchema.parse(staffReindex.json);
    runWorker();
    const staffCms = await req(base, "/api/v1/search?q=cms&locale=en&scope=staff", {
      cookie: staffCookie,
    });
    const staffCmsBody = searchResponseSchema.parse(staffCms.json);
    check(
      staffCms.status === 200 &&
        staffCms.response.headers.get("cache-control") === "private, no-store" &&
        staffCmsBody.items.length === 1 &&
        staffCmsBody.items[0]?.subject === "admin-cms" &&
        staffCmsBody.items[0]?.path === "/admin/cms" &&
        !JSON.stringify(staffCmsBody).includes("Website releases"),
      `${label}: staff destination search/cache header mismatch: ${staffCms.text}`,
    );
    const staffWebsite = await req(base, "/api/v1/search?q=website&locale=en&scope=staff", {
      cookie: staffCookie,
    });
    check(
      staffWebsite.status === 200 &&
        searchResponseSchema.parse(staffWebsite.json).items.length === 0 &&
        !staffWebsite.text.includes("Website releases"),
      `${label}: unpermitted staff destination leaked`,
    );
    const ownerWebsite = await req(base, "/api/v1/search?q=website&locale=en&scope=staff", {
      cookie: ownerCookie,
    });
    check(
      ownerWebsite.status === 200 &&
        searchResponseSchema
          .parse(ownerWebsite.json)
          .items.some((item) => item.subject === "admin-site"),
      `${label}: owner did not see permitted website destination`,
    );
    if (provider !== "native") {
      const staffDocs = await providerDocuments(provider, service, namespace, "staff");
      check(
        staffDocs.length === 28 &&
          staffDocs.every((doc) => doc.generation === 1) &&
          staffDocs.some((doc) => doc.subject === "admin-cms"),
        `${label}: staff provider docs expected 14 destinations x 2 locales`,
      );
      assertMinimizedProviderDocs(staffDocs, label);
    }
    const roleRevoke = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "provider_searcher",
        rules: [{ ability: "search.query", scope: "installation" }],
      },
    });
    check(
      roleRevoke.status === 200 || roleRevoke.status === 201,
      `${label}: role revoke failed ${roleRevoke.text}`,
    );
    const staleStaffRow = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'staff' AND subject = 'admin-cms'",
    );
    check(
      Number(staleStaffRow[0]?.count) === 2,
      `${label}: stale staff destination row fixture missing`,
    );
    const staffRevoked = await req(base, "/api/v1/search?q=cms&locale=en&scope=staff", {
      cookie: staffCookie,
    });
    check(
      staffRevoked.status === 200 &&
        searchResponseSchema.parse(staffRevoked.json).items.length === 0 &&
        !staffRevoked.text.includes("CMS collections") &&
        !JSON.stringify(searchResponseSchema.parse(staffRevoked.json).suggestions).includes(
          "CMS",
        ) &&
        !JSON.stringify(searchResponseSchema.parse(staffRevoked.json).alternatives).includes("CMS"),
      `${label}: revoked staff destination leaked from stale provider index`,
    );

    // Portal document metadata audience isolation and stale link revocation.
    const customerEmail = `customer-m07c-${dialect}-${provider}@example.test`;
    const customerSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: customerEmail, password: PASSWORD, name: "Provider Customer" },
    });
    check(customerSignUp.status === 200, `${label}: customer signup failed ${customerSignUp.text}`);
    const customerId = (customerSignUp.json as { user?: { id?: string } }).user?.id;
    check(typeof customerId === "string", `${label}: customer id missing`);
    const customerCookie = cookieHeader(customerSignUp.response);
    const intake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Provider Customer",
        channels: [{ kind: "email", value: customerEmail, verified: true }],
        source: "reception",
        activity: { sourceKey: `m07c-intake-${dialect}-${provider}`, kind: "enquiry" },
      },
    });
    check(intake.status === 201, `${label}: customer contact intake failed ${intake.text}`);
    const contactId = crmIntakeResponseSchema.parse(intake.json).contact.id;
    const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: customerId, scopeKey: "self", enabled: true },
    });
    check(portalGrant.status === 200, `${label}: portal grant failed ${portalGrant.text}`);
    const inviteResponse = await req(base, "/api/v1/portal/links/invites", {
      method: "POST",
      cookie: ownerCookie,
      body: { contactId, expiresInMinutes: 60 },
    });
    check(inviteResponse.status === 201, `${label}: portal invite failed ${inviteResponse.text}`);
    const invite = portalInviteCreateResponseSchema.parse(inviteResponse.json);
    const claimLinkResponse = await req(base, "/api/v1/portal/links/claim", {
      method: "POST",
      cookie: customerCookie,
      body: { actionToken: invite.actionToken },
    });
    check(
      claimLinkResponse.status === 201,
      `${label}: portal claim failed ${claimLinkResponse.text}`,
    );
    const portalLink = portalLinkClaimResponseSchema.parse(claimLinkResponse.json).link;
    const checklistResponse = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId,
        ownerUserId: ownerId,
        dueAt: Date.now() + 24 * 60 * 60_000,
        items: [{ label: "Passport copy", required: true, allowedTypes: ["application/pdf"] }],
      },
    });
    check(
      checklistResponse.status === 201,
      `${label}: portal checklist create failed ${checklistResponse.text}`,
    );
    const checklist = documentChecklistCreateResponseSchema.parse(checklistResponse.json).checklist;
    const portalItem = checklist.items.find((item) => item.label === "Passport copy");
    check(portalItem !== undefined, `${label}: portal checklist item missing`);
    runWorker();
    const portalSearch = await req(base, "/api/v1/search?q=Passport&locale=en&scope=portal", {
      cookie: customerCookie,
    });
    const portalSearchBody = searchResponseSchema.parse(portalSearch.json);
    check(
      portalSearch.status === 200 &&
        portalSearch.response.headers.get("cache-control") === "private, no-store" &&
        portalSearchBody.items.length === 1 &&
        portalSearchBody.items[0]?.subject === `document:${portalItem.id}` &&
        portalSearchBody.items[0]?.path === "/portal/documents" &&
        portalSearchBody.items[0]?.audience === "portal" &&
        !portalSearch.text.includes("CMS collections") &&
        !portalSearch.text.includes("Signature Massage"),
      `${label}: portal search isolation/cache mismatch: ${portalSearch.text}`,
    );
    const ownerDocSearch = await req(base, "/api/v1/search?q=Passport&locale=en&scope=staff", {
      cookie: ownerCookie,
    });
    const ownerDocBody = searchResponseSchema.parse(ownerDocSearch.json);
    check(
      ownerDocSearch.status === 200 &&
        ownerDocBody.items.some(
          (item) =>
            item.subject === `document:${portalItem.id}` &&
            item.path === `/admin/documents?checklist=${checklist.id}`,
        ) &&
        !ownerDocSearch.text.includes("Provider Customer"),
      `${label}: staff document metadata path/leak mismatch`,
    );
    const adminDocsPage = await req(base, `/admin/documents?checklist=${checklist.id}`);
    check(
      adminDocsPage.status === 200 && adminDocsPage.text.includes("Documents and checklists"),
      `${label}: admin documents checklist deep link page failed`,
    );
    if (provider !== "native") {
      const portalDocs = await providerDocuments(provider, service, namespace, "portal");
      check(
        portalDocs.length === 2 &&
          portalDocs.some((doc) => doc.subject === `document:${portalItem.id}`) &&
          portalDocs.every((doc) => doc.generation === 1),
        `${label}: portal provider documents missing or wrong generation`,
      );
      assertMinimizedProviderDocs(portalDocs, `${label} portal`);
    }

    // Reindex all audiences swaps generation, prunes old docs and replays without duplicates.
    const reindexAll = await req(base, "/api/v1/search/reindex", {
      method: "POST",
      cookie: ownerCookie,
      body: { audience: "all" },
    });
    check(reindexAll.status === 202, `${label}: all reindex failed ${reindexAll.text}`);
    searchReindexResponseSchema.parse(reindexAll.json);
    runWorker();
    const stateRows = await inspector.query<{
      audience: string;
      active_generation: number | string;
    }>("SELECT audience, active_generation FROM search_index_state ORDER BY audience");
    const state = new Map(stateRows.map((row) => [row.audience, Number(row.active_generation)]));
    check(
      (state.get("public") ?? 0) === 2 &&
        (state.get("staff") ?? 0) === 2 &&
        (state.get("portal") ?? 0) === 2,
      `${label}: generation swap mismatch ${JSON.stringify(stateRows)}`,
    );
    const dbActiveCounts = new Map<string, number>();
    for (const audience of ["public", "staff", "portal"] as const) {
      const counts = await inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM search_row WHERE audience = ? AND generation = ?",
        [audience, state.get(audience) ?? -1],
      );
      dbActiveCounts.set(audience, Number(counts[0]?.count));
      if (provider !== "native") {
        const docs = await providerDocuments(provider, service, namespace, audience);
        assertMinimizedProviderDocs(docs, `${label} ${audience}`);
        check(
          docs.length === Number(counts[0]?.count) &&
            docs.every((doc) => doc.generation === state.get(audience)) &&
            new Set(docs.map((doc) => doc.id)).size === docs.length,
          `${label}: provider ${audience} generation/prune count mismatch: docs=${docs.length} db=${JSON.stringify(counts)}`,
        );
      }
    }
    const portalAfterReindex = await req(base, "/api/v1/search?q=Passport&locale=en&scope=portal", {
      cookie: customerCookie,
    });
    check(
      portalAfterReindex.status === 200 &&
        searchResponseSchema
          .parse(portalAfterReindex.json)
          .items.some((item) => item.subject === `document:${portalItem.id}`),
      `${label}: portal search did not survive generation swap`,
    );
    const revokePortal = await req(base, `/api/v1/portal/links/${portalLink.id}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(revokePortal.status === 200, `${label}: portal link revoke failed ${revokePortal.text}`);
    portalLinkRevokeResponseSchema.parse(revokePortal.json);
    const stalePortalRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'portal' AND subject = ?",
      [`document:${portalItem.id}`],
    );
    check(
      Number(stalePortalRows[0]?.count) > 0,
      `${label}: stale portal row fixture missing before revocation query`,
    );
    const revokedPortalSearch = await req(
      base,
      "/api/v1/search?q=Passport&locale=en&scope=portal",
      { cookie: customerCookie },
    );
    expectError(revokedPortalSearch, 401, "PORTAL_LINK_REVOKED");
    check(
      !revokedPortalSearch.text.includes("Passport copy") &&
        !revokedPortalSearch.text.includes("CMS collections") &&
        !revokedPortalSearch.text.includes("Signature Massage"),
      `${label}: revoked portal link leaked stale provider content`,
    );
    const replayA1 = await req(base, "/api/v1/search/refresh", {
      method: "POST",
      cookie: ownerCookie,
      body: { audience: "public", subject: `service:${serviceA.id}`, locale: "en" },
    });
    const replayA2 = await req(base, "/api/v1/search/refresh", {
      method: "POST",
      cookie: ownerCookie,
      body: { audience: "public", subject: `service:${serviceA.id}`, locale: "en" },
    });
    const replayS1 = await req(base, "/api/v1/search/refresh", {
      method: "POST",
      cookie: ownerCookie,
      body: { audience: "staff", subject: "admin-cms", locale: "en" },
    });
    const replayS2 = await req(base, "/api/v1/search/refresh", {
      method: "POST",
      cookie: ownerCookie,
      body: { audience: "staff", subject: "admin-cms", locale: "en" },
    });
    for (const replay of [replayA1, replayA2, replayS1, replayS2]) {
      check(replay.status === 202, `${label}: replay refresh failed ${replay.text}`);
      searchRefreshResponseSchema.parse(replay.json);
    }
    check(
      (searchRefreshResponseSchema.parse(replayA1.json).jobId !==
        searchRefreshResponseSchema.parse(replayA2.json).jobId) ===
        true,
      `${label}: replayed refresh jobs were incorrectly deduplicated`,
    );
    runWorker();
    const stateAfterReplay = await inspector.query<{
      audience: string;
      active_generation: number | string;
    }>("SELECT audience, active_generation FROM search_index_state ORDER BY audience");
    check(
      stateAfterReplay.every((row) => state.get(row.audience) === Number(row.active_generation)),
      `${label}: replay changed active generation`,
    );
    if (provider !== "native") {
      const publicDocsAfterReplay = await providerDocuments(provider, service, namespace, "public");
      const staffDocsAfterReplay = await providerDocuments(provider, service, namespace, "staff");
      check(
        publicDocsAfterReplay.filter(
          (doc) => doc.subject === `service:${serviceA.id}` && doc.locale === "en",
        ).length === 1 &&
          staffDocsAfterReplay.filter((doc) => doc.subject === "admin-cms" && doc.locale === "en")
            .length === 1 &&
          publicDocsAfterReplay.length === dbActiveCounts.get("public") &&
          staffDocsAfterReplay.length === dbActiveCounts.get("staff"),
        `${label}: replayed updates duplicated provider documents`,
      );
    }
    const replayPaged = await collectPages(base, "Signature", "en", "public", 2);
    const replayItems = replayPaged.pages.flatMap((page) => page.items);
    check(
      replayItems.length === 5 &&
        new Set(replayItems.map((item) => `${item.subject}:${item.locale}`)).size === 5,
      `${label}: replayed updates duplicated hits`,
    );

    // Deletion after the swap removes the provider document and preserves counts.
    await setOffering(serviceE.id, false);
    const staleE = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [`service:${serviceE.id}`],
    );
    check(Number(staleE[0]?.count) === 2, `${label}: stale service E rows missing`);
    const afterHideE = await collectPages(base, "Signature", "en", "public", 2);
    check(
      afterHideE.pages.flatMap((page) => page.items).length === 4 &&
        !afterHideE.allText.includes("Signature Therapy"),
      `${label}: hidden service E leaked after reindex`,
    );
    runWorker();
    const finalPublicRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND generation = 2",
    );
    check(
      Number(finalPublicRows[0]?.count) === 8,
      `${label}: final public active rows expected 8, got ${JSON.stringify(finalPublicRows)}`,
    );
    if (provider !== "native") {
      const finalDocs = await providerDocuments(provider, service, namespace, "public");
      check(
        finalDocs.length === 8 &&
          finalDocs.every((doc) => doc.generation === 2) &&
          finalDocs.filter((doc) => doc.subject === `service:${serviceE.id}`).length === 0,
        `${label}: final provider deletion/prune mismatch`,
      );
    }
    const auditRows = await inspector.query<{
      action: string;
      change: unknown;
      target_key: string;
    }>("SELECT action, change, target_key FROM audit WHERE action LIKE 'search.%'");
    const auditText = auditRows
      .map((row) => `${row.target_key} ${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      auditRows.some((row) => row.action === "search.reindex.requested") &&
        auditRows.some((row) => row.action === "search.refresh.requested") &&
        auditRows.some((row) => row.action === "search.reindexed") &&
        auditRows.some((row) => row.action === "search.updated") &&
        auditRows
          .filter((row) => row.action === "search.reindexed")
          .every(
            (row) => (parseJson<Record<string, unknown>>(row.change).provider ?? "") === provider,
          ) &&
        !auditText.includes("Signature Massage") &&
        !auditText.includes("Zeta Personal") &&
        !auditText.includes("ada@example.test"),
      `${label}: search audit actions/provider/redaction mismatch`,
    );
    const outboxRows = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'search.indexed'",
    );
    const outboxText = JSON.stringify(outboxRows.map((row) => parseJson(row.payload)));
    check(
      outboxRows.length > 0 &&
        !outboxText.includes("Signature Massage") &&
        !outboxText.includes("Zeta Personal") &&
        !outboxText.includes("ada@example.test") &&
        outboxRows.every((row) => {
          const payload = parseJson<Record<string, unknown>>(row.payload);
          return (
            typeof payload.subject === "string" &&
            typeof payload.generation === "number" &&
            typeof payload.audience === "string" &&
            typeof payload.locale === "string" &&
            Object.keys(payload).sort().join(",") === "audience,generation,locale,subject"
          );
        }),
      `${label}: search.indexed outbox payloads overflowed or leaked content`,
    );

    // External provider outage fails honestly without fallback or metric writes.
    if (provider !== "native") {
      const metricsBeforeFailure = await inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM search_metric",
      );
      const failingProviderEnv: Record<string, string> =
        provider === "meilisearch"
          ? {
              SEARCH_PROVIDER: "meilisearch",
              MEILISEARCH_URL: "http://127.0.0.1:1",
              MEILISEARCH_API_KEY: meiliService?.apiKey ?? "unused",
            }
          : {
              SEARCH_PROVIDER: "typesense",
              TYPESENSE_URL: "http://127.0.0.1:1",
              TYPESENSE_API_KEY: typesenseService?.apiKey ?? "unused",
            };
      await server.stop();
      const failurePort = await freePort();
      const failureServer = await startServer(
        { ...serverEnv, ...failingProviderEnv, SEARCH_PROVIDER_PAGE_SIZE: "2" },
        failurePort,
      );
      try {
        const unavailable = await req(
          failureServer.baseUrl,
          "/api/v1/search?q=Signature&locale=en&scope=public",
        );
        expectError(unavailable, 502, "SEARCH_PROVIDER_UNAVAILABLE");
        check(
          !unavailable.text.includes("Signature Massage") && !unavailable.text.includes("items"),
          `${label}: provider outage leaked content`,
        );
        const metricsAfterFailure = await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM search_metric",
        );
        check(
          Number(metricsAfterFailure[0]?.count) === Number(metricsBeforeFailure[0]?.count),
          `${label}: failed provider search wrote a metric`,
        );
      } finally {
        await failureServer.stop();
      }
      server = failureServer;
    }
    pass(
      `M07.C-${provider} ${dialect}: provider visibility/paging/stale drop/delete/restore, minimized provider docs, staff cache/revocation, generation swap/prune/replay, deletions and audit/outbox redaction verified`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  meiliService = await startProviderService(
    "meilisearch",
    process.env.M07C_MEILISEARCH_URL,
    process.env.M07C_MEILISEARCH_API_KEY,
  );
  typesenseService = await startProviderService(
    "typesense",
    process.env.M07C_TYPESENSE_URL,
    process.env.M07C_TYPESENSE_API_KEY,
  );
  for (const dialect of ["sqlite", "postgres"] as const) {
    for (const provider of ["native", "meilisearch", "typesense"] as const) {
      const service =
        provider === "meilisearch"
          ? meiliService
          : provider === "typesense"
            ? typesenseService
            : null;
      await runScenario(dialect, provider, service);
    }
    const native = comparison.get(`${dialect}:native`);
    const meili = comparison.get(`${dialect}:meilisearch`);
    const typesense = comparison.get(`${dialect}:typesense`);
    if (!(native !== undefined && meili === native && typesense === native)) {
      throw new Error(
        `provider comparison mismatch for ${dialect}: native=${(native ?? "").slice(0, 600)} meili=${(meili ?? "").slice(0, 600)} typesense=${(typesense ?? "").slice(0, 600)}`,
      );
    }
    pass(
      `M07.C-compare ${dialect}: native, meilisearch and typesense returned equivalent fixture-normalized item sets, snippets, page lengths, next-cursor flags, suggestions and alternatives with deterministic per-fixture ordering`,
    );
  }
  process.stdout.write("M07.C checks passed\n");
} catch (error) {
  const issues = (error as { issues?: unknown } | null)?.issues;
  process.stderr.write(
    `FAIL M07.C: ${error instanceof Error ? error.message : String(error)}\n${
      issues ? JSON.stringify(issues).slice(0, 500) : ""
    }`,
  );
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => undefined);
  }
  await adminPool.end().catch(() => undefined);
  if (meiliService) stopProviderService(meiliService);
  if (typesenseService) stopProviderService(typesenseService);
  rmSync(WORK_ROOT, { recursive: true, force: true });
}
