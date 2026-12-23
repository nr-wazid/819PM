#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
  apiErrorResponseSchema,
  assetDetailResponseSchema,
  assetFinalizeResponseSchema,
  assetResponseSchema,
  brandRevisionCreateResponseSchema,
  brandRevisionListResponseSchema,
  bundleExportResponseSchema,
  bundleImportResponseSchema,
  claimOwnerResponseSchema,
  cmsEntryCreateResponseSchema,
  cmsEntryListResponseSchema,
  collectionResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  menuResponseSchema,
  menuRevisionCreateResponseSchema,
  sitePublicPageResponseSchema,
  siteReleaseCreateResponseSchema,
  templateCreateResponseSchema,
  templateDetailResponseSchema,
  templatePreviewResponseSchema,
  uploadResponseSchema,
} from "@sbp/contracts";
import { createObjectStorage } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M45B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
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
function pageTree(title: string, assetVersionId: string) {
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
          props: { title: "Hero" },
          children: [
            { id: "heading-1", type: "heading", props: { title }, children: [] },
            {
              id: "img-1",
              type: "image",
              props: { assetVersionId, alt: "Hero image" },
              children: [],
            },
          ],
        },
      ],
    },
  };
}
function menuTree() {
  return {
    items: [
      {
        id: "home",
        label: "Home",
        target: { kind: "subject", subject: "home" },
        children: [],
      },
    ],
  };
}
interface Inspector {
  query<T>(sqlText: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const read = new Database(path, { readonly: true });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return read.query(sqlText).all(...params) as T[];
    },
    async close() {
      read.close();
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
async function rawReq(
  baseUrl: string,
  path: string,
  options: { method: string; cookie?: string; bytes: Uint8Array; headers?: Record<string, string> },
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method,
    headers,
    body: options.bytes as unknown as BodyInit,
    redirect: "manual",
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { status: response.status, bytes };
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
const workDir = mkdtempSync(join(WORK_DIR, "m45b-"));
const cleanupPaths: string[] = [];
let databaseCounter = 0;

interface DbFixture {
  env: Record<string, string>;
  inspector: Inspector;
  handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
  workerArgs: string[];
  workerEnv: Record<string, string>;
}
async function createDb(dialect: "sqlite" | "postgres", label: string): Promise<DbFixture> {
  databaseCounter += 1;
  if (dialect === "sqlite") {
    const path = join(workDir, `m45b-${label}.sqlite`);
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: sqliteInspector(path),
      handle: openSqliteDatabase(path),
      workerArgs: ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m45b", "--once"],
      workerEnv: { ...STORAGE_ENV },
    };
  }
  const name = `svc_m45b_${label}_${process.pid}_${databaseCounter}`;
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
    workerArgs: ["--dialect=postgres", "--worker-id=w-m45b", "--once"],
    workerEnv: { DATABASE_URL: target, ...STORAGE_ENV },
  };
}
async function claimAndSignIn(base: string, email: string, token: string): Promise<string> {
  const claim = await req(base, "/api/v1/setup/claim", {
    method: "POST",
    body: { email, credential: PASSWORD, claimProof: token },
  });
  check(claim.status === 201, `claim failed: ${claim.text}`);
  claimOwnerResponseSchema.parse(claim.json);
  const signIn = await req(base, "/api/auth/sign-in/email", {
    method: "POST",
    body: { email, password: PASSWORD },
  });
  check(signIn.status === 200, `owner sign-in failed: ${signIn.text}`);
  return cookieHeader(signIn.response);
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const sourceDb = await createDb(dialect, "source");
  const target1Db = await createDb(dialect, "components");
  const target2Db = await createDb(dialect, "website");
  const sqliteDb = dialect === "sqlite";
  check(sqliteDb || target1Db.handle !== sourceDb.handle, "db fixtures");
  const storage = createObjectStorage({
    endpoint: STORAGE_ENV.S3_ENDPOINT,
    region: STORAGE_ENV.S3_REGION,
    accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
    secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
    bucket: STORAGE_ENV.S3_BUCKET,
  });
  const runWorker = (fixture: DbFixture) => {
    const result = spawnSync(process.execPath, [WORKER_CLI, ...fixture.workerArgs], {
      env: { ...process.env, ...fixture.workerEnv },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const baseEnv = {
    BETTER_AUTH_SECRET: `m45b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    ...STORAGE_ENV,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const sourcePort = await freePort();
  const sourceServer = await startServer(
    { ...sourceDb.env, ...baseEnv, INSTALL_CLAIM_TOKEN: `m45b-source-${dialect}-${process.pid}` },
    sourcePort,
  );
  const target1Port = await freePort();
  const target2Port = await freePort();
  const target1Server = await startServer(
    {
      ...target1Db.env,
      ...baseEnv,
      INSTALL_CLAIM_TOKEN: `m45b-target1-${dialect}-${process.pid}`,
    },
    target1Port,
  );
  const target2Server = await startServer(
    {
      ...target2Db.env,
      ...baseEnv,
      INSTALL_CLAIM_TOKEN: `m45b-target2-${dialect}-${process.pid}`,
    },
    target2Port,
  );
  try {
    const sourceCookie = await claimAndSignIn(
      sourceServer.baseUrl,
      `owner-m45b-src-${dialect}@example.test`,
      `m45b-source-${dialect}-${process.pid}`,
    );
    const sourceBase = sourceServer.baseUrl;

    // Seed source website, content, template and media.
    const asset = assetResponseSchema.parse(
      (
        await req(sourceBase, "/api/v1/assets", {
          method: "POST",
          cookie: sourceCookie,
          body: { title: "Bundle hero", alt: "Bundle hero image", visibility: "public" },
        })
      ).json,
    ).asset;
    const png = makePng(200, 120, 11);
    const upload = uploadResponseSchema.parse(
      (
        await req(sourceBase, `/api/v1/assets/${asset.id}/uploads`, {
          method: "POST",
          cookie: sourceCookie,
          body: { filename: "bundle.png", contentType: "image/png", size: png.length },
        })
      ).json,
    ).upload;
    const putContent = await rawReq(sourceBase, `/api/v1/uploads/${upload.id}/content`, {
      method: "PUT",
      cookie: sourceCookie,
      bytes: png,
      headers: { "content-type": "image/png" },
    });
    check(putContent.status === 200, "source upload content failed");
    const finalized = assetFinalizeResponseSchema.parse(
      (
        await req(sourceBase, `/api/v1/assets/${asset.id}/finalize`, {
          method: "POST",
          cookie: sourceCookie,
          body: { uploadId: upload.id, alt: "Bundle hero ready" },
        })
      ).json,
    );
    const oldVersionId = finalized.versionId;
    runWorker(sourceDb);
    const readyAsset = assetDetailResponseSchema.parse(
      (await req(sourceBase, `/api/v1/assets/${asset.id}`, { cookie: sourceCookie })).json,
    );
    check(
      readyAsset.asset.state === "ready" &&
        readyAsset.asset.currentVersionId === oldVersionId &&
        (readyAsset.versions[0]?.variants.length ?? 0) > 0,
      "source asset not ready",
    );

    const collection = collectionResponseSchema.parse(
      (
        await req(sourceBase, "/api/v1/collections", {
          method: "POST",
          cookie: sourceCookie,
          body: {
            key: "treatments",
            fields: [
              { key: "title", type: "text", required: true },
              { key: "image", type: "media" },
            ],
          },
        })
      ).json,
    ).collection;
    check(collection.activeSchema !== null, "source schema missing");
    const oldTitleFieldId = collection.activeSchema.fields.find(
      (field) => field.key === "title",
    )?.id;
    check(oldTitleFieldId !== undefined, "source title field missing");
    const sourceEntry = cmsEntryCreateResponseSchema.parse(
      (
        await req(sourceBase, "/api/v1/collections/treatments/entries", {
          method: "POST",
          cookie: sourceCookie,
          body: {
            values: { title: "Imported Facial", image: oldVersionId },
          },
        })
      ).json,
    );

    const template = templateCreateResponseSchema.parse(
      (
        await req(sourceBase, "/api/v1/templates", {
          method: "POST",
          cookie: sourceCookie,
          body: {
            key: "hero-card",
            kind: "section",
            title: "Hero card",
            rights: "owned",
            content: {
              schemaVersion: 1,
              node: {
                id: "root",
                type: "section",
                props: { title: "Hero" },
                children: [
                  {
                    id: "card-1",
                    type: "card",
                    props: { title: "Card" },
                    bindings: [
                      { prop: "title", fieldId: oldTitleFieldId, sourceKey: "treatments" },
                    ],
                    children: [
                      {
                        id: "img-1",
                        type: "image",
                        props: { assetVersionId: oldVersionId, alt: "Template image" },
                        children: [],
                      },
                    ],
                  },
                ],
              },
            },
            requires: {
              schemaVersion: 1,
              collections: ["treatments"],
              assets: [{ assetVersionId: oldVersionId }],
            },
          },
        })
      ).json,
    );
    const oldTemplateId = template.template.id;
    const oldTemplateVersionId = template.version.id;

    const brandRevision = brandRevisionCreateResponseSchema.parse(
      (
        await req(sourceBase, "/api/v1/brand/revisions", {
          method: "POST",
          cookie: sourceCookie,
          body: {
            parent: null,
            tokens: {
              "color.accent": { type: "color", value: "#1d4ed8" },
              "color.background": { type: "color", value: "#ffffff" },
              "color.text": { type: "color", value: "#111111" },
              "color.onAccent": { type: "color", value: "#ffffff" },
              "font.body": { type: "font", value: "sans-serif" },
              "font.heading": { type: "font", value: "sans-serif" },
              "button.background": { type: "alias", ref: "color.accent" },
            },
            logo: oldVersionId,
          },
        })
      ).json,
    );
    const oldBrandRevisionId = brandRevision.revisionId;
    const publishBrand = await req(
      sourceBase,
      `/api/v1/brand/revisions/${oldBrandRevisionId}/publish`,
      {
        method: "POST",
        cookie: sourceCookie,
        body: {},
      },
    );
    check(publishBrand.status === 200, `brand publish failed: ${publishBrand.text}`);

    for (const [path, body] of [
      ["/api/v1/translation-sources/home", { fields: { heading: "home" }, requiredFields: [] }],
      [
        "/api/v1/translations/home/en",
        { sourceVersion: 1, fields: { heading: "Home Page" }, path: "/home" },
      ],
    ] as const) {
      const saved = await req(sourceBase, path, {
        method: "PUT",
        cookie: sourceCookie,
        body,
      });
      check(saved.status === 200, `source localization ${path} failed: ${saved.text}`);
    }
    const design = designResponseSchema.parse(
      (
        await req(sourceBase, "/api/v1/designs", {
          method: "POST",
          cookie: sourceCookie,
          body: { pageKey: "home", locale: "en" },
        })
      ).json,
    ).design;
    const oldDesignId = design.id;
    const designRevision = designRevisionCreateResponseSchema.parse(
      (
        await req(sourceBase, `/api/v1/designs/${oldDesignId}/revisions`, {
          method: "POST",
          cookie: sourceCookie,
          body: { base: null, tree: pageTree("Home Page", oldVersionId) },
        })
      ).json,
    );
    const oldDesignRevisionId = designRevision.revisionId;
    const releasedDesign = await req(
      sourceBase,
      `/api/v1/designs/${oldDesignId}/revisions/${oldDesignRevisionId}/release`,
      { method: "POST", cookie: sourceCookie, body: {} },
    );
    check(releasedDesign.status === 200, `design release failed: ${releasedDesign.text}`);
    const pageConfig = await req(sourceBase, "/api/v1/site/pages/home", {
      method: "PUT",
      cookie: sourceCookie,
      body: { access: "public", layoutKey: "default" },
    });
    check(pageConfig.status === 200, `page config failed: ${pageConfig.text}`);
    const menu = menuResponseSchema.parse(
      (
        await req(sourceBase, "/api/v1/menus", {
          method: "POST",
          cookie: sourceCookie,
          body: { key: "header", locale: "en" },
        })
      ).json,
    ).menu;
    const oldMenuId = menu.id;
    const menuRevision = menuRevisionCreateResponseSchema.parse(
      (
        await req(sourceBase, `/api/v1/menus/${oldMenuId}/revisions`, {
          method: "POST",
          cookie: sourceCookie,
          body: { base: null, tree: menuTree(), layout: "dropdown" },
        })
      ).json,
    );
    const oldMenuRevisionId = menuRevision.revisionId;
    const menuPublished = await req(
      sourceBase,
      `/api/v1/menus/${oldMenuId}/revisions/${oldMenuRevisionId}/publish`,
      { method: "POST", cookie: sourceCookie, body: {} },
    );
    check(menuPublished.status === 200, `menu publish failed: ${menuPublished.text}`);
    const siteRelease = siteReleaseCreateResponseSchema.parse(
      (
        await req(sourceBase, "/api/v1/site/releases", {
          method: "POST",
          cookie: sourceCookie,
          body: { baseGeneration: 0, revisionIds: [oldDesignRevisionId, oldMenuRevisionId] },
        })
      ).json,
    );
    check(siteRelease.state === "active", "source site release not active");
    const oldReleaseId = siteRelease.releaseId;
    const sourcePage = sitePublicPageResponseSchema.parse(
      (await req(sourceBase, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      sourcePage.generation === 1 &&
        JSON.stringify(sourcePage.tree).includes(oldVersionId) &&
        sourcePage.brand?.revision.id === oldBrandRevisionId,
      "source public page setup mismatch",
    );
    pass(
      `M45.B-seed ${dialect}: source website, media, CMS entry, template, brand, localization and menu seeded`,
    );

    const sourceBlobRows = await sourceDb.inspector.query<{ blob_key: string }>(
      "SELECT blob_key FROM blob UNION SELECT blob_key FROM variant ORDER BY blob_key",
    );
    const sourceBlobKeys = new Set(sourceBlobRows.map((row) => row.blob_key));

    const componentsExport = await req(sourceBase, "/api/v1/bundles/export", {
      method: "POST",
      cookie: sourceCookie,
      body: { kind: "components" },
    });
    check(componentsExport.status === 200, `components export failed: ${componentsExport.text}`);
    const componentsBundle = bundleExportResponseSchema.parse(componentsExport.json).bundle;
    check(
      componentsBundle.kind === "components" &&
        (componentsBundle.content.templates as unknown[]).length === 1 &&
        (componentsBundle.content.collections as unknown[]).length === 1 &&
        (componentsBundle.content.assets as unknown[]).length === 1 &&
        componentsBundle.content.site === undefined &&
        componentsBundle.content.brand === undefined &&
        JSON.stringify(componentsBundle).includes(oldVersionId),
      "components bundle shape mismatch",
    );
    const websiteExport = await req(sourceBase, "/api/v1/bundles/export", {
      method: "POST",
      cookie: sourceCookie,
      body: { kind: "website" },
    });
    check(websiteExport.status === 200, `website export failed: ${websiteExport.text}`);
    const websiteBundle = bundleExportResponseSchema.parse(websiteExport.json).bundle;
    check(
      websiteBundle.kind === "website" &&
        websiteBundle.content.brand !== null &&
        websiteBundle.content.site !== null &&
        JSON.stringify(websiteBundle.content.site).includes(oldDesignRevisionId) &&
        JSON.stringify(websiteBundle.content.site).includes(oldMenuRevisionId) &&
        JSON.stringify(websiteBundle.content.brand).includes(oldBrandRevisionId),
      "website bundle shape mismatch",
    );
    pass(
      `M45.B-1 ${dialect}: components and website bundles exported with templates/collections/media/brand/site references`,
    );

    // Import components bundle into clean target 1.
    const target1Base = target1Server.baseUrl;
    const target1Token = `m45b-target1-${dialect}-${process.pid}`;
    const target1Cookie = await claimAndSignIn(
      target1Base,
      `owner-m45b-t1-${dialect}@example.test`,
      target1Token,
    );
    const staffSignUp = await req(target1Base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `staff-m45b-${dialect}@example.test`,
        password: PASSWORD,
        name: "Staff",
      },
    });
    check(staffSignUp.status === 200, "target staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);
    expectError(
      await req(target1Base, "/api/v1/bundles/import", {
        method: "POST",
        cookie: staffCookie,
        body: { bundle: componentsBundle },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(target1Base, "/api/v1/bundles/export", {
        method: "POST",
        cookie: staffCookie,
        body: { kind: "components" },
      }),
      403,
      "FORBIDDEN",
    );
    const componentsImport = await req(target1Base, "/api/v1/bundles/import", {
      method: "POST",
      cookie: target1Cookie,
      body: { bundle: componentsBundle },
    });
    check(componentsImport.status === 201, `components import failed: ${componentsImport.text}`);
    const componentsReport = bundleImportResponseSchema.parse(componentsImport.json).report;
    check(
      componentsReport.kind === "components" &&
        componentsReport.counts.templates === 1 &&
        componentsReport.counts.templateVersions === 1 &&
        componentsReport.counts.collections === 1 &&
        componentsReport.counts.entries === 1 &&
        componentsReport.counts.assets === 1 &&
        componentsReport.counts.assetVersions === 1 &&
        componentsReport.counts.blobs >= 2 &&
        componentsReport.mapped.templateIds[0] !== oldTemplateId &&
        componentsReport.mapped.templateVersionIds[0] !== oldTemplateVersionId &&
        componentsReport.mapped.entryIds[0] !== sourceEntry.entryId &&
        componentsReport.mapped.assetIds[0] !== asset.id &&
        componentsReport.mapped.assetVersionIds[0] !== oldVersionId &&
        componentsReport.mapped.siteReleaseId === null &&
        componentsReport.mapped.brandRevisionId === null,
      `components import report/mapping mismatch: ${JSON.stringify(componentsReport)}`,
    );
    const targetCollection = collectionResponseSchema.parse(
      (await req(target1Base, "/api/v1/collections/treatments", { cookie: target1Cookie })).json,
    ).collection;
    check(targetCollection.activeSchema !== null, "target collection schema missing");
    const newTitleFieldId = targetCollection.activeSchema.fields.find(
      (field) => field.key === "title",
    )?.id;
    check(
      newTitleFieldId !== undefined && newTitleFieldId !== oldTitleFieldId,
      "target field id was not regenerated",
    );
    const targetTemplate = templateDetailResponseSchema.parse(
      (
        await req(target1Base, `/api/v1/templates/${componentsReport.mapped.templateIds[0]}`, {
          cookie: target1Cookie,
        })
      ).json,
    );
    const targetVersion = targetTemplate.versions[0];
    check(
      targetVersion !== undefined &&
        targetVersion.id === componentsReport.mapped.templateVersionIds[0] &&
        JSON.stringify(targetVersion.content).includes(newTitleFieldId) &&
        !JSON.stringify(targetVersion.content).includes(oldTitleFieldId) &&
        JSON.stringify(targetVersion.content).includes(
          componentsReport.mapped.assetVersionIds[0] ?? "missing",
        ) &&
        !JSON.stringify(targetVersion.content).includes(oldVersionId) &&
        JSON.stringify(targetVersion.requires).includes(
          componentsReport.mapped.assetVersionIds[0] ?? "missing",
        ),
      "imported template references were not remapped",
    );
    const targetPreview = templatePreviewResponseSchema.parse(
      (
        await req(
          target1Base,
          `/api/v1/templates/${componentsReport.mapped.templateIds[0]}/versions/1/preview`,
          { cookie: target1Cookie },
        )
      ).json,
    );
    check(
      targetPreview.valid === true && targetPreview.missing.length === 0,
      `imported template preview invalid: ${JSON.stringify(targetPreview.missing)}`,
    );
    const targetEntries = cmsEntryListResponseSchema.parse(
      (
        await req(target1Base, "/api/v1/collections/treatments/entries", {
          cookie: target1Cookie,
        })
      ).json,
    );
    check(
      targetEntries.entries.length === 1 &&
        targetEntries.entries[0]?.entryId === componentsReport.mapped.entryIds[0] &&
        targetEntries.entries[0]?.fields.title === "Imported Facial" &&
        targetEntries.entries[0]?.fields.image === componentsReport.mapped.assetVersionIds[0],
      `imported CMS entry mismatch: ${JSON.stringify(targetEntries)}`,
    );
    const target1BlobKeys = (
      await target1Db.inspector.query<{ blob_key: string }>(
        "SELECT blob_key FROM blob UNION SELECT blob_key FROM variant ORDER BY blob_key",
      )
    ).map((row) => row.blob_key);
    check(
      target1BlobKeys.every((key) => !sourceBlobKeys.has(key) && key.includes("/imported/")) &&
        target1BlobKeys.length >= 2,
      `target1 storage keys were not fresh: ${JSON.stringify(target1BlobKeys)}`,
    );
    for (const key of target1BlobKeys) {
      const head = await storage.headObject(key);
      check(head.exists, `target1 object ${key} missing in storage`);
    }
    const target1Live = await target1Db.inspector.query<{
      generation: number | string;
      release_id: string | null;
    }>("SELECT generation, release_id FROM site_live LIMIT 1");
    const target1Designs = await target1Db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM design",
    );
    const target1Brands = await target1Db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM brand_revision",
    );
    check(
      Number(target1Live[0]?.generation) === 0 &&
        target1Live[0]?.release_id === null &&
        Number(target1Designs[0]?.count) === 0 &&
        Number(target1Brands[0]?.count) === 0,
      "components import created website/brand records",
    );
    expectError(
      await req(target1Base, "/api/v1/bundles/import", {
        method: "POST",
        cookie: target1Cookie,
        body: { bundle: componentsBundle },
      }),
      409,
      "BUNDLE_TARGET_NOT_EMPTY",
    );
    pass(
      `M45.B-2 ${dialect}: component bundle imported with fresh template/field/entry/media IDs and new storage keys; preview valid and dirty target rejected`,
    );

    // Import website bundle into clean target 2; corrupt digest fails before writes.
    const target2Base = target2Server.baseUrl;
    const target2Token = `m45b-target2-${dialect}-${process.pid}`;
    const target2Cookie = await claimAndSignIn(
      target2Base,
      `owner-m45b-t2-${dialect}@example.test`,
      target2Token,
    );
    const corruptBundle = JSON.parse(JSON.stringify(websiteBundle)) as {
      content: { blobs: Array<{ digest: string }> };
    };
    const firstBlob = corruptBundle.content.blobs[0];
    check(firstBlob !== undefined, "bundle blob missing");
    firstBlob.digest = "0".repeat(64);
    expectError(
      await req(target2Base, "/api/v1/bundles/import", {
        method: "POST",
        cookie: target2Cookie,
        body: { bundle: corruptBundle },
      }),
      400,
      "BUNDLE_INVALID",
    );
    const target2AfterCorrupt = await target2Db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM asset UNION ALL SELECT COUNT(*) FROM template UNION ALL SELECT COUNT(*) FROM cms_collection",
    );
    check(
      target2AfterCorrupt.every((row) => Number(row.count) === 0),
      "corrupt bundle wrote target records",
    );
    const missingDependencyBundle = JSON.parse(JSON.stringify(websiteBundle)) as {
      content: {
        templates: Array<{
          versions: Array<{ requires: { assets?: Array<{ assetVersionId: string }> } }>;
        }>;
      };
    };
    const missingTemplate = missingDependencyBundle.content.templates[0];
    const missingAsset = missingTemplate?.versions[0]?.requires.assets?.[0];
    check(missingAsset !== undefined, "template asset dependency missing from bundle");
    missingAsset.assetVersionId = "missing-asset-version-id";
    expectError(
      await req(target2Base, "/api/v1/bundles/import", {
        method: "POST",
        cookie: target2Cookie,
        body: { bundle: missingDependencyBundle },
      }),
      409,
      "BUNDLE_MISSING_DEPENDENCY",
    );
    const target2AfterMissing = await target2Db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM asset UNION ALL SELECT COUNT(*) FROM template UNION ALL SELECT COUNT(*) FROM cms_collection UNION ALL SELECT COUNT(*) FROM blob UNION ALL SELECT COUNT(*) FROM audit WHERE action = 'bundle.imported'",
    );
    check(
      target2AfterMissing.every((row) => Number(row.count) === 0),
      "missing-dependency bundle wrote target records or audit",
    );
    const websiteImport = await req(target2Base, "/api/v1/bundles/import", {
      method: "POST",
      cookie: target2Cookie,
      body: { bundle: websiteBundle },
    });
    check(websiteImport.status === 201, `website import failed: ${websiteImport.text}`);
    const parsedWebsiteImport = bundleImportResponseSchema.safeParse(websiteImport.json);
    if (!parsedWebsiteImport.success) {
      throw new Error(
        `website import response invalid: ${websiteImport.text} :: ${parsedWebsiteImport.error.message}`,
      );
    }
    const websiteReport = parsedWebsiteImport.data.report;
    check(
      websiteReport.kind === "website" &&
        websiteReport.counts.templates === 1 &&
        websiteReport.counts.collections === 1 &&
        websiteReport.counts.entries === 1 &&
        websiteReport.counts.assets === 1 &&
        websiteReport.counts.designs === 1 &&
        websiteReport.counts.designRevisions === 1 &&
        websiteReport.counts.menus === 1 &&
        websiteReport.counts.menuRevisions === 1 &&
        websiteReport.counts.translationSources >= 1 &&
        websiteReport.counts.translations >= 1 &&
        websiteReport.counts.localPaths >= 1 &&
        websiteReport.mapped.brandRevisionId !== null &&
        websiteReport.mapped.brandRevisionId !== oldBrandRevisionId &&
        websiteReport.mapped.siteReleaseId !== null &&
        websiteReport.mapped.siteReleaseId !== oldReleaseId &&
        websiteReport.mapped.designIds[0] !== oldDesignId &&
        websiteReport.mapped.designRevisionIds[0] !== oldDesignRevisionId &&
        websiteReport.mapped.menuIds[0] !== oldMenuId &&
        websiteReport.mapped.menuRevisionIds[0] !== oldMenuRevisionId,
      `website import report/mapping mismatch: ${JSON.stringify(websiteReport)}`,
    );
    const newVersionId = websiteReport.mapped.assetVersionIds[0];
    const newAssetId = websiteReport.mapped.assetIds[0];
    const newBrandRevisionId = websiteReport.mapped.brandRevisionId;
    const newReleaseId = websiteReport.mapped.siteReleaseId;
    check(
      newVersionId !== undefined &&
        newAssetId !== undefined &&
        newBrandRevisionId !== null &&
        newReleaseId !== null,
      "website mapped ids missing",
    );
    const importedPage = sitePublicPageResponseSchema.parse(
      (await req(target2Base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const importedTreeText = JSON.stringify(importedPage.tree);
    check(
      importedPage.generation === 1 &&
        importedPage.releaseId === newReleaseId &&
        importedPage.pageKey === "home" &&
        importedTreeText.includes("Home Page") &&
        importedTreeText.includes(newVersionId) &&
        !importedTreeText.includes(oldVersionId) &&
        importedPage.brand?.revision.id === newBrandRevisionId &&
        importedPage.brand?.logo?.versionId === newVersionId &&
        importedPage.brand?.logo?.assetId === newAssetId &&
        importedPage.menus.some(
          (menu) =>
            menu.menuKey === "header" &&
            menu.revisionId === websiteReport.mapped.menuRevisionIds[0],
        ),
      `imported public page mismatch: ${JSON.stringify(importedPage)}`,
    );
    const publicBrand = await req(target2Base, "/api/v1/public/brand");
    check(
      publicBrand.status === 200 &&
        (publicBrand.json as { revision?: { id?: string; logoVersionId?: string } }).revision
          ?.id === newBrandRevisionId &&
        (publicBrand.json as { logo?: { versionId?: string; assetId?: string } }).logo
          ?.versionId === newVersionId &&
        (publicBrand.json as { logo?: { assetId?: string } }).logo?.assetId === newAssetId,
      `imported public brand mismatch: ${publicBrand.text}`,
    );
    const brandListResponse = await req(target2Base, "/api/v1/brand", {
      cookie: target2Cookie,
    });
    check(brandListResponse.status === 200, `brand list failed: ${brandListResponse.text}`);
    const brandList = brandRevisionListResponseSchema.parse(brandListResponse.json);
    check(
      brandList.revisions.length === 1 &&
        brandList.revisions[0]?.id === newBrandRevisionId &&
        brandList.revisions[0]?.state === "published" &&
        brandList.revisions[0]?.logoVersionId === newVersionId,
      "imported brand revision list mismatch",
    );
    const target2Asset = assetDetailResponseSchema.parse(
      (await req(target2Base, `/api/v1/assets/${newAssetId}`, { cookie: target2Cookie })).json,
    );
    check(
      target2Asset.asset.state === "ready" && target2Asset.asset.currentVersionId === newVersionId,
      "imported media asset not ready",
    );
    const target2BlobKeys = (
      await target2Db.inspector.query<{ blob_key: string }>(
        "SELECT blob_key FROM blob UNION SELECT blob_key FROM variant ORDER BY blob_key",
      )
    ).map((row) => row.blob_key);
    check(
      target2BlobKeys.length >= 2 &&
        target2BlobKeys.every((key) => !sourceBlobKeys.has(key) && key.includes("/imported/")),
      `target2 storage keys were not fresh: ${JSON.stringify(target2BlobKeys)}`,
    );
    for (const key of target2BlobKeys) {
      const head = await storage.headObject(key);
      check(head.exists, `target2 object ${key} missing in storage`);
    }
    const target2Template = templatePreviewResponseSchema.parse(
      (
        await req(
          target2Base,
          `/api/v1/templates/${websiteReport.mapped.templateIds[0]}/versions/1/preview`,
          { cookie: target2Cookie },
        )
      ).json,
    );
    check(
      target2Template.valid === true && target2Template.missing.length === 0,
      "website-imported template preview invalid",
    );
    const target2Entries = cmsEntryListResponseSchema.parse(
      (
        await req(target2Base, "/api/v1/collections/treatments/entries", {
          cookie: target2Cookie,
        })
      ).json,
    );
    check(
      target2Entries.entries.length === 1 &&
        target2Entries.entries[0]?.fields.image === newVersionId,
      "website-imported CMS entry media reference not remapped",
    );
    const sourcePageAfter = sitePublicPageResponseSchema.parse(
      (await req(sourceBase, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      sourcePageAfter.releaseId === oldReleaseId &&
        JSON.stringify(sourcePageAfter.tree).includes(oldVersionId),
      "source website changed after bundle import",
    );
    const importAudit = await target2Db.inspector.query<{
      action: string;
      change: unknown;
    }>("SELECT action, change FROM audit WHERE action = 'bundle.imported'");
    const importOutbox = await target2Db.inspector.query<{
      event_type: string;
      payload: unknown;
    }>("SELECT event_type, payload FROM outbox WHERE event_type = 'bundle.imported'");
    check(
      importAudit.length === 1 && importOutbox.length === 1,
      "bundle import audit/outbox rows missing",
    );
    const normalizeJson = (value: unknown): string =>
      typeof value === "string" ? value : JSON.stringify(value);
    const auditText = normalizeJson(importAudit[0]?.change);
    const outboxText = normalizeJson(importOutbox[0]?.payload);
    for (const serialized of [auditText, outboxText]) {
      check(
        serialized.includes('"templates":1') &&
          serialized.includes('"collections":1') &&
          serialized.includes('"entries":1') &&
          !serialized.includes("bytesBase64") &&
          !serialized.includes("media/public/original/") &&
          !serialized.includes(oldTitleFieldId) &&
          !serialized.includes(oldVersionId),
        `bundle import audit/outbox is not counts/IDs only: ${serialized}`,
      );
    }
    pass(
      `M45.B-3 ${dialect}: website bundle imported into clean business with fresh IDs/storage keys and identical public page, brand, menu, template and CMS references; corrupt bundle changed nothing`,
    );
  } finally {
    await sourceServer.stop();
    await target1Server.stop();
    await target2Server.stop();
    await sourceDb.handle.close();
    await target1Db.handle.close();
    await target2Db.handle.close();
    await sourceDb.inspector.close();
    await target1Db.inspector.close();
    await target2Db.inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M45.B checks passed\n");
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
