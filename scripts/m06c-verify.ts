#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
  apiErrorResponseSchema,
  assetDetailResponseSchema,
  assetFinalizeResponseSchema,
  assetResponseSchema,
  claimOwnerResponseSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  seoMetaOverviewResponseSchema,
  seoMetaUpdateResponseSchema,
  seoPreviewProviderListResponseSchema,
  seoPreviewProviderResponseSchema,
  seoPreviewsResponseSchema,
  siteReleaseCreateResponseSchema,
  translationSaveResponseSchema,
  uploadResponseSchema,
} from "@sbp/contracts";
import { sha256HexBytes } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M06C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};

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
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const output = new Uint8Array(12 + data.length);
  const length = data.length;
  output[0] = (length >>> 24) & 255;
  output[1] = (length >>> 16) & 255;
  output[2] = (length >>> 8) & 255;
  output[3] = length & 255;
  output.set(new TextEncoder().encode(type), 4);
  output.set(data, 8);
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(new TextEncoder().encode(type), 0);
  crcInput.set(data, 4);
  const crc = crc32(crcInput);
  output[8 + data.length] = (crc >>> 24) & 255;
  output[9 + data.length] = (crc >>> 16) & 255;
  output[10 + data.length] = (crc >>> 8) & 255;
  output[11 + data.length] = crc & 255;
  return output;
}
function makePng(width: number, height: number, seed: number): Uint8Array {
  const signature = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  ihdr[0] = (width >>> 24) & 255;
  ihdr[1] = (width >>> 16) & 255;
  ihdr[2] = (width >>> 8) & 255;
  ihdr[3] = width & 255;
  ihdr[4] = (height >>> 24) & 255;
  ihdr[5] = (height >>> 16) & 255;
  ihdr[6] = (height >>> 8) & 255;
  ihdr[7] = height & 255;
  ihdr[8] = 8;
  ihdr[9] = 2;
  const stride = 1 + width * 3;
  const raw = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = y * stride + 1 + x * 3;
      raw[offset] = (x * 37 + seed * 53) % 256;
      raw[offset + 1] = (y * 41 + seed * 67) % 256;
      raw[offset + 2] = (seed * 97 + x + y) % 256;
    }
  }
  const chunks = [
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", new Uint8Array(deflateSync(raw))),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const total = signature.length + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const png = new Uint8Array(total);
  png.set(signature, 0);
  let offset = signature.length;
  for (const chunk of chunks) {
    png.set(chunk, offset);
    offset += chunk.length;
  }
  return png;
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
async function runWorkerOnce(env: Record<string, string>): Promise<void> {
  const args = [WORKER_ENTRY, "--once", `--worker-id=verify-worker-${process.pid}`];
  if (env.DB_DIALECT === "postgres") {
    args.push("--dialect=postgres", `--database-url=${env.DATABASE_URL ?? ""}`);
  } else {
    args.push("--dialect=sqlite", `--path=${env.SQLITE_PATH ?? ""}`);
  }
  const child = spawn(process.execPath, args, {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      NODE_ENV: "production",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const exitCode = await new Promise<number>((resolve) => {
    child.once("exit", (code) => resolve(code ?? 1));
  });
  check(
    exitCode === 0,
    `worker failed (${exitCode}): ${stderr.slice(0, 500)} ${stdout.slice(-400)}`,
  );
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
    bytes?: Uint8Array;
    headers?: Record<string, string>;
    cookie?: string;
  } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "PUT",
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
function expectError(
  result: { status: number; json: unknown; response: Response; text: string },
  status: number,
  code: string,
) {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status}: ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
  check(result.response.headers.get("x-trace-id") === parsed.data.traceId, "trace mismatch");
  return parsed.data;
}
function pageTree(title: string) {
  return {
    schemaVersion: 1,
    root: {
      id: "root",
      type: "page",
      props: { title },
      children: [
        {
          id: "sec-1",
          type: "section",
          props: { title: "Section" },
          children: [{ id: "card-1", type: "card", props: { title }, children: [] }],
        },
      ],
    },
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m06c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector!: Inspector;
  let server: Server | null = null;
  try {
    if (dialect === "sqlite") {
      const path = join(workDir, "m06c.sqlite");
      cleanupPaths.push(path);
      const setup = openSqliteDatabase(path);
      await setup.migrate();
      await bootstrapInstallation(setup);
      await setup.close();
      env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
      inspector = sqliteInspector(path);
    } else {
      const name = `svc_m06c_${process.pid}`;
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
    const port = await freePort();
    const claimToken = `m06c-claim-token-${dialect}-${process.pid}`;
    const authSecret = `m06c-auth-secret-${dialect}-0123456789abcdef0123456789`;
    const serverEnv = {
      ...env,
      ...STORAGE_ENV,
      BETTER_AUTH_SECRET: authSecret,
      INSTALL_CLAIM_TOKEN: claimToken,
    };
    const workerEnv = { ...env, ...STORAGE_ENV, BETTER_AUTH_SECRET: authSecret };
    server = await startServer(serverEnv, port);
    let base = server.baseUrl;
    const seoPage = await req(base, "/admin/seo");
    check(
      seoPage.status === 200 &&
        seoPage.text.includes("Search and link previews") &&
        seoPage.text.includes("previews, bounded external destinations and link findings"),
      "SEO admin page loading capability text missing",
    );
    const homePage = await req(base, "/");
    check(homePage.status === 200 && homePage.text.includes("/admin/seo"), "home SEO link missing");

    const ownerEmail = `owner-m06c-${dialect}@example.test`;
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
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m06c-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    // Authorization on provider and preview routes.
    expectError(await req(base, "/api/v1/seo/providers"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/seo/providers", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/seo/providers/google", {
        method: "PUT",
        body: { state: "revoked" },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/seo/providers/google", {
        method: "PUT",
        cookie: staffCookie,
        body: { state: "revoked" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/seo/previews?subject=home&locale=en"),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/seo/previews?subject=home&locale=en", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );

    // Public home release and business name for previews.
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: "Acme Services",
        locale: "en",
        currency: "USD",
        contact: { phone: "+15550000", email: "hello@acme.test" },
      },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const sourceSave = await req(base, "/api/v1/translation-sources/home", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "home" }, requiredFields: [] },
    });
    check(sourceSave.status === 200, `source failed: ${sourceSave.text}`);
    const translationSave = await req(base, "/api/v1/translations/home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: { heading: "Home" }, path: "/home" },
    });
    check(translationSave.status === 200, `translation failed: ${translationSave.text}`);
    translationSaveResponseSchema.parse(translationSave.json);
    const designSave = await req(base, "/api/v1/designs", {
      method: "POST",
      cookie: ownerCookie,
      body: { pageKey: "home", locale: "en" },
    });
    check(designSave.status === 201, `design failed: ${designSave.text}`);
    const designId = designResponseSchema.parse(designSave.json).design.id;
    const revisionSave = await req(base, `/api/v1/designs/${designId}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: pageTree("Home") },
    });
    check(revisionSave.status === 201, `revision failed: ${revisionSave.text}`);
    const revisionId = designRevisionCreateResponseSchema.parse(revisionSave.json).revisionId;
    const released = await req(
      base,
      `/api/v1/designs/${designId}/revisions/${revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(released.status === 200, `design release failed: ${released.text}`);
    designReleaseResponseSchema.parse(released.json);
    const releaseSave = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 0, revisionIds: [revisionId] },
    });
    check(releaseSave.status === 201, `site release failed: ${releaseSave.text}`);
    const release = siteReleaseCreateResponseSchema.parse(releaseSave.json);
    check(release.state === "active", "site release not active");

    // Real public ready image asset for the social preview.
    const png = makePng(300, 200, 3);
    const pngDigest = sha256HexBytes(png);
    const createdAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Social card", alt: "Seed alt", visibility: "public" },
        })
      ).json,
    ).asset;
    const uploadCreate = await req(base, `/api/v1/assets/${createdAsset.id}/uploads`, {
      method: "POST",
      cookie: ownerCookie,
      body: { filename: "social-card.png", contentType: "image/png", size: png.length },
    });
    check(uploadCreate.status === 201, `upload reserve failed: ${uploadCreate.text}`);
    const upload = uploadResponseSchema.parse(uploadCreate.json).upload;
    const contentPut = await rawReq(base, `/api/v1/uploads/${upload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png,
      headers: { "content-type": "image/png" },
    });
    check(contentPut.status === 200, `upload content failed: ${contentPut.text}`);
    uploadResponseSchema.parse(contentPut.json);
    const finalize = await req(base, `/api/v1/assets/${createdAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: upload.id, alt: "Social card alt", focus: { x: 5 / 6, y: 1 / 3 } },
    });
    check(finalize.status === 202, `finalize failed: ${finalize.text}`);
    const finalized = assetFinalizeResponseSchema.parse(finalize.json);
    const versionId = finalized.versionId;
    await runWorkerOnce(workerEnv);
    const assetDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${createdAsset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      assetDetail.asset.state === "ready" &&
        assetDetail.asset.visibility === "public" &&
        assetDetail.asset.currentVersionId === versionId &&
        assetDetail.asset.alt === "Social card alt",
      "social image asset not ready",
    );
    const publicOriginal = await rawReq(base, `/api/v1/public/assets/${createdAsset.id}/content`, {
      method: "GET",
    });
    check(
      publicOriginal.status === 200 &&
        publicOriginal.response.headers.get("content-type") === "image/png" &&
        sha256HexBytes(publicOriginal.bytes) === pngDigest,
      "public social image bytes mismatch",
    );

    const longTitle = "Handcrafted tea ceremonies and seasonal tasting workshops ".repeat(3).trim();
    const longDescription =
      "Discover small-batch teas, guided tastings and seasonal pairing workshops in our downtown studio. "
        .repeat(4)
        .trim();
    check(longTitle.length > 100 && longDescription.length > 300, "fixture copy not long enough");
    async function saveMeta(socialImageAssetVersionId: string | null) {
      const response = await req(base, "/api/v1/seo/home/en", {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          title: longTitle,
          description: longDescription,
          canonical: "/home",
          socialImageAssetVersionId,
          indexable: true,
          schema: { "@context": "https://schema.org", "@type": "WebPage", name: "Home" },
        },
      });
      check(response.status === 200, `metadata save failed: ${response.text}`);
      seoMetaUpdateResponseSchema.parse(response.json);
    }
    async function getPreviews(query: string, cookie = ownerCookie) {
      const response = await req(base, `/api/v1/seo/previews?${query}`, { cookie });
      check(response.status === 200, `preview request failed: ${response.status} ${response.text}`);
      return seoPreviewsResponseSchema.parse(response.json);
    }

    // Local previews without social image/provider dependency.
    await saveMeta(null);
    const baselineAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action LIKE 'seo.%'",
    );
    const baselineOutbox = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'seo.provider.changed'",
    );
    const missing = await getPreviews("subject=home&locale=en");
    const hostname = new URL(base).hostname;
    check(
      missing.subject === "home" &&
        missing.locale === "en" &&
        missing.releaseId === release.releaseId &&
        missing.generation === 1 &&
        missing.resolved.source === "override" &&
        missing.resolved.canonical === `${base}/home` &&
        missing.resolved.socialImageAssetVersionId === null &&
        missing.socialImage.status === "missing" &&
        missing.socialImage.url === null &&
        missing.socialImage.issues.length === 1 &&
        missing.socialImage.issues[0]?.code === "social_image_missing" &&
        missing.local.search.title.length === 60 &&
        missing.local.search.truncatedTitle &&
        missing.local.search.description.length === 160 &&
        missing.local.search.truncatedDescription &&
        missing.local.search.url === `${base}/home` &&
        missing.local.search.displayUrl === `${hostname}/home` &&
        missing.local.search.siteName === "Acme Services" &&
        missing.local.social.title.length === 70 &&
        missing.local.social.description.length === 200 &&
        missing.local.social.card === "summary" &&
        missing.local.social.imageUrl === null &&
        missing.local.social.truncatedTitle &&
        missing.local.social.truncatedDescription &&
        missing.providers.length === 4 &&
        missing.providers.every(
          (provider) =>
            provider.state === "connected" &&
            provider.revision === 0 &&
            provider.updatedAt === null &&
            provider.preview !== null &&
            provider.reason === null,
        ) &&
        missing.providers.find((provider) => provider.key === "google")?.preview?.richResult ===
          true &&
        missing.providers.find((provider) => provider.key === "google")?.preview?.card === null &&
        missing.providers.find((provider) => provider.key === "google")?.preview?.maxTitle === 60 &&
        missing.providers.find((provider) => provider.key === "facebook")?.preview?.card ===
          "summary" &&
        missing.providers.find((provider) => provider.key === "bing")?.preview?.maxTitle === 65 &&
        missing.diagnostics.issues.some((issue) => issue.code === "social_image_missing") &&
        missing.diagnostics.issues.some((issue) => issue.code === "title_too_long") &&
        missing.diagnostics.issues.some((issue) => issue.code === "description_too_long"),
      `missing-image preview mismatch: ${JSON.stringify(missing)}`,
    );
    pass(
      `M06.C ${dialect}: local search/social previews truncated per provider limits, flagged missing social image, and exposed all four connected search/social providers without writes`,
    );

    // Invalid image reference still keeps local previews/diagnostics.
    await saveMeta("missing-version");
    const invalid = await getPreviews("subject=home&locale=en");
    check(
      invalid.socialImage.status === "invalid" &&
        invalid.socialImage.assetVersionId === "missing-version" &&
        invalid.socialImage.assetId === null &&
        invalid.socialImage.issues[0]?.code === "social_image_invalid" &&
        invalid.local.social.card === "summary" &&
        invalid.local.social.imageUrl === null &&
        invalid.diagnostics.issues.some((issue) => issue.code === "social_image_invalid"),
      `invalid social image preview mismatch: ${JSON.stringify(invalid.socialImage)}`,
    );

    // Ready public social image produces card/image previews.
    await saveMeta(versionId);
    const ready = await getPreviews("subject=home&locale=en");
    const expectedImageUrl = `${base}/api/v1/public/assets/${createdAsset.id}/content`;
    check(
      ready.socialImage.status === "ready" &&
        ready.socialImage.assetId === createdAsset.id &&
        ready.socialImage.assetVersionId === versionId &&
        ready.socialImage.url === expectedImageUrl &&
        ready.socialImage.width === 300 &&
        ready.socialImage.height === 200 &&
        ready.socialImage.contentType === "image/png" &&
        ready.socialImage.alt === "Social card alt" &&
        ready.socialImage.issues.length === 0 &&
        ready.local.social.card === "summary_large_image" &&
        ready.local.social.imageUrl === expectedImageUrl &&
        ready.local.social.imageAlt === "Social card alt" &&
        ready.providers.find((provider) => provider.key === "google")?.preview?.imageUrl === null &&
        ready.providers.find((provider) => provider.key === "google")?.preview?.richResult ===
          true &&
        ready.providers.find((provider) => provider.key === "facebook")?.preview?.imageUrl ===
          expectedImageUrl &&
        ready.providers.find((provider) => provider.key === "facebook")?.preview?.card ===
          "summary_large_image" &&
        ready.providers.find((provider) => provider.key === "x")?.preview?.imageUrl ===
          expectedImageUrl &&
        ready.providers.find((provider) => provider.key === "x")?.preview?.richResult === false &&
        ready.diagnostics.issues.every((issue) => issue.code !== "social_image_missing") &&
        ready.diagnostics.issues.every((issue) => issue.code !== "social_image_invalid"),
      `ready social image preview mismatch: ${JSON.stringify(ready)}`,
    );
    const previewImageFetch = await rawReq(base, new URL(expectedImageUrl).pathname, {
      method: "GET",
    });
    check(
      previewImageFetch.status === 200 &&
        previewImageFetch.response.headers.get("content-type") === "image/png" &&
        sha256HexBytes(previewImageFetch.bytes) === pngDigest,
      "preview social image URL did not serve PNG bytes",
    );
    pass(
      `M06.C ${dialect}: ready public PNG produced summary_large_image card with reachable public URL/alt/dimensions and validated search rich-result previews; invalid reference stayed local and diagnostic`,
    );

    // Provider list validation, revocation and reconnection.
    const initialProviders = seoPreviewProviderListResponseSchema.parse(
      (await req(base, "/api/v1/seo/providers", { cookie: ownerCookie })).json,
    );
    check(
      initialProviders.providers.length === 4 &&
        initialProviders.providers.every(
          (provider) => provider.state === "connected" && provider.revision === 0,
        ),
      `initial providers mismatch: ${JSON.stringify(initialProviders)}`,
    );
    expectError(
      await req(base, "/api/v1/seo/providers/google", {
        method: "PUT",
        cookie: ownerCookie,
        body: { state: "disabled" },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/seo/providers/unknown", {
        method: "PUT",
        cookie: ownerCookie,
        body: { state: "revoked" },
      }),
      404,
      "SEO_PROVIDER_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/seo/previews?subject=home&locale=en&provider=unknown", {
        cookie: ownerCookie,
      }),
      404,
      "SEO_PROVIDER_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/seo/previews?subject=Bad%20Subject&locale=en", {
        cookie: ownerCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/seo/previews?subject=home&locale=zz", { cookie: ownerCookie }),
      404,
      "LOCALE_NOT_FOUND",
    );

    const googleRevokeTrace = `m06c-google-revoke-${dialect}`;
    const googleRevoked = seoPreviewProviderResponseSchema.parse(
      (
        await req(base, "/api/v1/seo/providers/google", {
          method: "PUT",
          cookie: ownerCookie,
          headers: { "x-trace-id": googleRevokeTrace },
          body: { state: "revoked" },
        })
      ).json,
    ).provider;
    check(
      googleRevoked.key === "google" &&
        googleRevoked.kind === "search" &&
        googleRevoked.state === "revoked" &&
        googleRevoked.revision === 1 &&
        googleRevoked.updatedAt !== null,
      `google revoke mismatch: ${JSON.stringify(googleRevoked)}`,
    );
    const afterGoogleRevoke = await getPreviews("subject=home&locale=en");
    const googleResult = afterGoogleRevoke.providers.find((provider) => provider.key === "google");
    check(
      googleResult?.state === "revoked" &&
        googleResult.revision === 1 &&
        googleResult.preview === null &&
        googleResult.reason === "provider_revoked" &&
        afterGoogleRevoke.providers.find((provider) => provider.key === "bing")?.preview !== null &&
        afterGoogleRevoke.providers.find((provider) => provider.key === "facebook")?.preview !==
          null &&
        JSON.stringify(afterGoogleRevoke.local) === JSON.stringify(ready.local) &&
        JSON.stringify(afterGoogleRevoke.diagnostics) === JSON.stringify(ready.diagnostics),
      `revoked provider preview mismatch: ${JSON.stringify(afterGoogleRevoke.providers)}`,
    );
    const googleOnly = await getPreviews("subject=home&locale=en&provider=google");
    check(
      googleOnly.providers.length === 1 &&
        googleOnly.providers[0]?.key === "google" &&
        googleOnly.providers[0]?.preview === null &&
        googleOnly.providers[0]?.reason === "provider_revoked" &&
        googleOnly.local.social.card === "summary_large_image" &&
        googleOnly.local.social.imageUrl === expectedImageUrl &&
        googleOnly.diagnostics.issues.length === ready.diagnostics.issues.length,
      "single revoked provider preview mismatch",
    );
    const bingOnly = await getPreviews("subject=home&locale=en&provider=bing");
    check(
      bingOnly.providers.length === 1 &&
        bingOnly.providers[0]?.key === "bing" &&
        bingOnly.providers[0]?.preview !== null &&
        bingOnly.providers[0]?.reason === null,
      "single connected provider preview mismatch",
    );

    const facebookRevokeTrace = `m06c-facebook-revoke-${dialect}`;
    const facebookRevoked = seoPreviewProviderResponseSchema.parse(
      (
        await req(base, "/api/v1/seo/providers/facebook", {
          method: "PUT",
          cookie: ownerCookie,
          headers: { "x-trace-id": facebookRevokeTrace },
          body: { state: "revoked" },
        })
      ).json,
    ).provider;
    const bothRevoked = await getPreviews("subject=home&locale=en");
    check(
      facebookRevoked.revision === 1 &&
        bothRevoked.providers.find((provider) => provider.key === "google")?.preview === null &&
        bothRevoked.providers.find((provider) => provider.key === "facebook")?.preview === null &&
        bothRevoked.providers.find((provider) => provider.key === "x")?.preview !== null &&
        bothRevoked.local.social.card === "summary_large_image" &&
        bothRevoked.local.social.imageUrl === expectedImageUrl &&
        bothRevoked.diagnostics.issues.length === ready.diagnostics.issues.length,
      "multi-provider revocation affected local previews",
    );
    const googleConnectTrace = `m06c-google-connect-${dialect}`;
    const googleConnected = seoPreviewProviderResponseSchema.parse(
      (
        await req(base, "/api/v1/seo/providers/google", {
          method: "PUT",
          cookie: ownerCookie,
          headers: { "x-trace-id": googleConnectTrace },
          body: { state: "connected" },
        })
      ).json,
    ).provider;
    const finalPreview = await getPreviews("subject=home&locale=en");
    check(
      googleConnected.state === "connected" &&
        googleConnected.revision === 2 &&
        finalPreview.providers.find((provider) => provider.key === "google")?.preview !== null &&
        finalPreview.providers.find((provider) => provider.key === "google")?.reason === null &&
        finalPreview.providers.find((provider) => provider.key === "facebook")?.state ===
          "revoked" &&
        finalPreview.local.social.imageUrl === expectedImageUrl,
      `google reconnect mismatch: ${JSON.stringify(finalPreview.providers)}`,
    );
    // Existing local SEO endpoints keep working after revocation.
    const metaAfter = seoMetaOverviewResponseSchema.parse(
      (await req(base, "/api/v1/seo/meta", { cookie: ownerCookie })).json,
    );
    check(
      metaAfter.entries.some(
        (entry) =>
          entry.subject === "home" &&
          entry.locale === "en" &&
          entry.socialImageAssetVersionId === versionId,
      ),
      "SEO meta endpoint broken after provider revocation",
    );
    check(
      (await req(base, "/api/v1/seo/diagnostics", { cookie: ownerCookie })).status === 200 &&
        (await req(base, "/api/v1/seo/links", { cookie: ownerCookie })).status === 200,
      "SEO diagnostics endpoints broken after provider revocation",
    );
    pass(
      `M06.C ${dialect}: revoking Google/Facebook excluded only their provider previews with provider_revoked while local search/social previews, diagnostics, meta and link endpoints stayed identical; reconnecting Google restored its preview at revision 2`,
    );

    // Audit/outbox/DB and preview read-only invariants.
    const auditAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action LIKE 'seo.%'",
    );
    const outboxAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'seo.provider.changed'",
    );
    check(
      Number(auditAfter[0]?.count) === Number(baselineAudit[0]?.count) + 5 &&
        Number(outboxAfter[0]?.count) === Number(baselineOutbox[0]?.count) + 3,
      `preview reads or provider updates wrote unexpected audit/outbox: audit=${JSON.stringify(auditAfter)} outbox=${JSON.stringify(outboxAfter)}`,
    );
    const providerRows = await inspector.query<{
      key: string;
      kind: string;
      label: string;
      state: string;
      revision: number | string;
    }>("SELECT key, kind, label, state, revision FROM seo_preview_provider ORDER BY key");
    check(
      providerRows.length === 2 &&
        providerRows[0]?.key === "facebook" &&
        providerRows[0]?.state === "revoked" &&
        Number(providerRows[0]?.revision) === 1 &&
        providerRows[1]?.key === "google" &&
        providerRows[1]?.kind === "search" &&
        providerRows[1]?.label === "Google Search" &&
        providerRows[1]?.state === "connected" &&
        Number(providerRows[1]?.revision) === 2,
      `provider DB rows mismatch: ${JSON.stringify(providerRows)}`,
    );
    const providerAudits = await inspector.query<{
      action: string;
      change: unknown;
      trace: string;
    }>("SELECT action, change, trace FROM audit WHERE action = 'seo.provider.updated' ORDER BY id");
    const auditText = providerAudits.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      providerAudits.length === 3 &&
        providerAudits.some(
          (row) =>
            row.trace === googleRevokeTrace &&
            (parseJson(row.change) as Record<string, unknown>).state === "revoked",
        ) &&
        providerAudits.some(
          (row) =>
            row.trace === facebookRevokeTrace &&
            (parseJson(row.change) as Record<string, unknown>).providerKey === "facebook",
        ) &&
        providerAudits.some(
          (row) =>
            row.trace === googleConnectTrace &&
            (parseJson(row.change) as Record<string, unknown>).revision === 2,
        ) &&
        !auditText.includes(longTitle) &&
        !auditText.includes(longDescription) &&
        !auditText.includes("Social card alt") &&
        !auditText.includes(expectedImageUrl),
      `provider audit mismatch/redaction: ${auditText}`,
    );
    const providerOutbox = await inspector.query<{
      aggregate_type: string;
      aggregate_id: string;
      stream_sequence: number | string;
      event_version: number | string;
      payload: unknown;
      trace: string;
    }>(
      "SELECT aggregate_type, aggregate_id, stream_sequence, event_version, payload, trace FROM outbox WHERE event_type = 'seo.provider.changed' ORDER BY occurred_at, id",
    );
    const outboxText = providerOutbox
      .map((row) => JSON.stringify(parseJson(row.payload)))
      .join(" ");
    check(
      providerOutbox.length === 3 &&
        providerOutbox.every(
          (row) =>
            row.aggregate_type === "seo_provider" &&
            Number(row.event_version) === 1 &&
            (parseJson(row.payload) as Record<string, unknown>).providerKey === row.aggregate_id,
        ) &&
        providerOutbox.some(
          (row) =>
            row.aggregate_id === "google" &&
            Number(row.stream_sequence) === 1 &&
            row.trace === googleRevokeTrace &&
            (parseJson(row.payload) as Record<string, unknown>).state === "revoked",
        ) &&
        providerOutbox.some(
          (row) =>
            row.aggregate_id === "google" &&
            Number(row.stream_sequence) === 2 &&
            row.trace === googleConnectTrace &&
            (parseJson(row.payload) as Record<string, unknown>).state === "connected",
        ) &&
        providerOutbox.some(
          (row) =>
            row.aggregate_id === "facebook" &&
            Number(row.stream_sequence) === 1 &&
            row.trace === facebookRevokeTrace,
        ) &&
        !outboxText.includes(longTitle) &&
        !outboxText.includes(longDescription) &&
        !outboxText.includes("Social card alt") &&
        !outboxText.includes(expectedImageUrl),
      `provider outbox mismatch: ${outboxText}`,
    );
    const metaRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM seo_meta",
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(
      Number(metaRows[0]?.count) === 1 && Number(schemaRow[0]?.schema_level) === 91,
      "seo_meta or schema level 91 mismatch",
    );
    pass(
      `M06.C ${dialect}: provider state rows, redacted audit/outbox revisions and sequence numbers, read-only preview calls and schema 91 verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const signInAgain = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signInAgain.status === 200, "restart sign-in failed");
    const ownerCookie2 = cookieHeader(signInAgain.response);
    const reloadedProviders = seoPreviewProviderListResponseSchema.parse(
      (await req(base, "/api/v1/seo/providers", { cookie: ownerCookie2 })).json,
    );
    const reloadedPreview = await getPreviews("subject=home&locale=en", ownerCookie2);
    check(
      reloadedProviders.providers.find((provider) => provider.key === "google")?.state ===
        "connected" &&
        reloadedProviders.providers.find((provider) => provider.key === "google")?.revision === 2 &&
        reloadedProviders.providers.find((provider) => provider.key === "facebook")?.state ===
          "revoked" &&
        reloadedPreview.socialImage.status === "ready" &&
        reloadedPreview.socialImage.url === expectedImageUrl &&
        reloadedPreview.local.social.card === "summary_large_image" &&
        reloadedPreview.providers.find((provider) => provider.key === "google")?.preview !== null &&
        reloadedPreview.providers.find((provider) => provider.key === "facebook")?.preview ===
          null &&
        reloadedPreview.providers.find((provider) => provider.key === "facebook")?.reason ===
          "provider_revoked",
      "M06.C provider/preview state did not persist after restart",
    );
    pass(
      `M06.C ${dialect}: provider revocation/reconnection, ready social image preview and local diagnostics persisted after restart`,
    );
  } finally {
    if (server) await server.stop();
    await inspector?.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M06.C checks passed\n");
} catch (error) {
  const message =
    error instanceof Error
      ? `${error.stack ?? error.message} ${JSON.stringify((error as { issues?: unknown }).issues ?? null)}`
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
