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
  brandPreviewResponseSchema,
  brandRevisionCreateResponseSchema,
  brandRevisionListResponseSchema,
  brandRevisionResponseSchema,
  claimOwnerResponseSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  siteActivateResponseSchema,
  sitePublicPageResponseSchema,
  siteReleaseCreateResponseSchema,
  siteReleaseDetailResponseSchema,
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
  process.env.M44C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function pageTitle(tree: { root: Record<string, unknown> }): string | null {
  const children = (tree.root.children ?? []) as Array<Record<string, unknown>>;
  const section = children[0];
  if (!section) return null;
  const cards = (section.children ?? []) as Array<Record<string, unknown>>;
  return (cards[0]?.props as Record<string, string> | undefined)?.title ?? null;
}
const BASE_TOKENS = {
  "color.accent": { type: "color", value: "#2563eb" },
  "color.background": { type: "color", value: "#ffffff" },
  "color.text": { type: "color", value: "#111111" },
  "color.onAccent": { type: "color", value: "#ffffff" },
  "font.body": { type: "font", value: "sans-serif" },
  "font.heading": { type: "font", value: "sans-serif" },
  "button.background": { type: "alias", ref: "color.accent" },
  "button.border": { type: "alias", ref: "color.accent" },
  "card.background": { type: "alias", ref: "color.accent" },
};

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m44c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector!: Inspector;
  let server: Server | null = null;
  try {
    if (dialect === "sqlite") {
      const path = join(workDir, "m44c.sqlite");
      cleanupPaths.push(path);
      const setup = openSqliteDatabase(path);
      await setup.migrate();
      await bootstrapInstallation(setup);
      await setup.close();
      env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
      inspector = sqliteInspector(path);
    } else {
      const name = `svc_m44c_${process.pid}`;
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
    const claimToken = `m44c-claim-token-${dialect}-${process.pid}`;
    const authSecret = `m44c-auth-secret-${dialect}-0123456789abcdef0123456789`;
    const serverEnv = {
      ...env,
      ...STORAGE_ENV,
      BETTER_AUTH_SECRET: authSecret,
      INSTALL_CLAIM_TOKEN: claimToken,
    };
    const workerEnv = { ...env, ...STORAGE_ENV, BETTER_AUTH_SECRET: authSecret };
    server = await startServer(serverEnv, port);
    let base = server.baseUrl;
    const siteAdminPage = await req(base, "/admin/site");
    check(
      siteAdminPage.status === 200 &&
        siteAdminPage.text.includes("Website releases") &&
        siteAdminPage.text.includes("Loading website releases"),
      "site admin page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/site"),
      "home site link missing",
    );

    const ownerEmail = `owner-m44c-${dialect}@example.test`;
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
      body: { email: `staff-m44c-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    // Authorization and no-brand starting point.
    expectError(await req(base, "/api/v1/public/brand"), 404, "REVISION_NOT_FOUND");
    expectError(
      await req(base, "/api/v1/brand/revisions", {
        method: "POST",
        cookie: staffCookie,
        body: { parent: null, tokens: {} },
      }),
      403,
      "FORBIDDEN",
    );

    // Localized public page and two released designs (Home A / Home B).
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
    const rev1Save = await req(base, `/api/v1/designs/${designId}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: pageTree("Home A") },
    });
    check(rev1Save.status === 201, `design rev1 failed: ${rev1Save.text}`);
    const designRev1 = designRevisionCreateResponseSchema.parse(rev1Save.json).revisionId;
    const rev1Release = await req(
      base,
      `/api/v1/designs/${designId}/revisions/${designRev1}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(rev1Release.status === 200, `design rev1 release failed: ${rev1Release.text}`);
    designReleaseResponseSchema.parse(rev1Release.json);
    const rev2Save = await req(base, `/api/v1/designs/${designId}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: designRev1, tree: pageTree("Home B") },
    });
    check(rev2Save.status === 201, `design rev2 failed: ${rev2Save.text}`);
    const designRev2 = designRevisionCreateResponseSchema.parse(rev2Save.json).revisionId;
    const rev2Release = await req(
      base,
      `/api/v1/designs/${designId}/revisions/${designRev2}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(rev2Release.status === 200, `design rev2 release failed: ${rev2Release.text}`);
    designReleaseResponseSchema.parse(rev2Release.json);

    // Two real ready public logo assets via M04 + worker.
    async function createReadyLogo(
      filename: string,
      title: string,
      alt: string,
      png: Uint8Array,
    ): Promise<{ assetId: string; versionId: string; digest: string }> {
      const asset = assetResponseSchema.parse(
        (
          await req(base, "/api/v1/assets", {
            method: "POST",
            cookie: ownerCookie,
            body: { title, alt: "Seed alt", visibility: "public" },
          })
        ).json,
      ).asset;
      const upload = uploadResponseSchema.parse(
        (
          await req(base, `/api/v1/assets/${asset.id}/uploads`, {
            method: "POST",
            cookie: ownerCookie,
            body: { filename, contentType: "image/png", size: png.length },
          })
        ).json,
      ).upload;
      const put = await rawReq(base, `/api/v1/uploads/${upload.id}/content`, {
        method: "PUT",
        cookie: ownerCookie,
        bytes: png,
        headers: { "content-type": "image/png" },
      });
      check(put.status === 200, `logo upload failed: ${put.text}`);
      const finalize = await req(base, `/api/v1/assets/${asset.id}/finalize`, {
        method: "POST",
        cookie: ownerCookie,
        body: { uploadId: upload.id, alt, focus: { x: 0.5, y: 0.5 } },
      });
      check(finalize.status === 202, `logo finalize failed: ${finalize.text}`);
      const finalized = assetFinalizeResponseSchema.parse(finalize.json);
      await runWorkerOnce(workerEnv);
      const detail = assetDetailResponseSchema.parse(
        (await req(base, `/api/v1/assets/${asset.id}`, { cookie: ownerCookie })).json,
      );
      check(
        detail.asset.state === "ready" &&
          detail.asset.visibility === "public" &&
          detail.asset.currentVersionId === finalized.versionId,
        "logo asset not ready",
      );
      return {
        assetId: asset.id,
        versionId: finalized.versionId,
        digest: sha256HexBytes(png),
      };
    }
    const logoPngA = makePng(120, 120, 4);
    const logoPngB = makePng(120, 160, 7);
    const logoA = await createReadyLogo("logo-a.png", "Logo A", "Logo A alt", logoPngA);
    const logoB = await createReadyLogo("logo-b.png", "Logo B", "Logo B alt", logoPngB);

    async function createBrand(
      parent: string | null,
      tokens: Record<string, unknown>,
      logoVersionId: string,
    ) {
      const created = await req(base, "/api/v1/brand/revisions", {
        method: "POST",
        cookie: ownerCookie,
        body: { parent, tokens, logo: logoVersionId },
      });
      check(created.status === 201, `brand revision failed: ${created.text}`);
      const parsed = brandRevisionCreateResponseSchema.parse(created.json);
      check(parsed.issues.length === 0, `unexpected brand issues: ${created.text}`);
      return parsed.revisionId;
    }
    async function publishBrand(revisionId: string, trace: string) {
      const published = await req(base, `/api/v1/brand/revisions/${revisionId}/publish`, {
        method: "POST",
        cookie: ownerCookie,
        headers: { "x-trace-id": trace },
        body: {},
      });
      check(published.status === 200, `brand publish failed: ${published.text}`);
      brandRevisionResponseSchema.parse(published.json);
    }

    // Brand A publishes, then no live release yet: public brand uses published fallback.
    const brandAId = await createBrand(null, BASE_TOKENS, logoA.versionId);
    const brandAPublishTrace = `m44c-brand-a-${dialect}`;
    await publishBrand(brandAId, brandAPublishTrace);
    const publicBeforeRelease = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    check(
      publicBeforeRelease.revision.id === brandAId &&
        publicBeforeRelease.logo?.versionId === logoA.versionId &&
        publicBeforeRelease.revision.resolvedTokens["button.background"] === "#2563eb",
      "fallback public brand A mismatch",
    );

    // Release 1 freezes brand A + Home A.
    const release1Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 0, revisionIds: [designRev1] },
    });
    check(release1Save.status === 201, `release1 failed: ${release1Save.text}`);
    const release1 = siteReleaseCreateResponseSchema.parse(release1Save.json);
    check(release1.state === "active", "release1 not active");
    const release1Detail = siteReleaseDetailResponseSchema.parse(
      (await req(base, `/api/v1/site/releases/${release1.releaseId}`, { cookie: ownerCookie }))
        .json,
    );
    check(
      release1Detail.manifest?.brand?.revision.id === brandAId &&
        release1Detail.manifest.brand.logo?.versionId === logoA.versionId &&
        release1Detail.manifest.brand.revision.resolvedTokens["button.background"] === "#2563eb" &&
        release1Detail.manifest.brand.revision.components.button.background === "#2563eb" &&
        release1Detail.manifest.brand.logo?.assetId === logoA.assetId &&
        release1Detail.manifest.brand.fonts.length === 0 &&
        release1Detail.manifest.brand.icons.length === 0 &&
        release1Detail.manifest.dependencies.some(
          (dependency) =>
            dependency.sourceKey === `brand_revision:${brandAId}` &&
            dependency.consumer === "brand",
        ),
      `release1 brand snapshot mismatch: ${JSON.stringify(release1Detail.manifest?.brand)}`,
    );
    async function readPublicPage() {
      const response = await req(base, "/api/v1/public/site/page?locale=en&path=/home");
      check(response.status === 200, `public page failed: ${response.text}`);
      return sitePublicPageResponseSchema.parse(response.json);
    }
    const page1 = await readPublicPage();
    check(
      page1.generation === 1 &&
        page1.releaseId === release1.releaseId &&
        pageTitle(page1.tree) === "Home A" &&
        page1.brand?.revision.id === brandAId &&
        page1.brand.logo?.versionId === logoA.versionId &&
        page1.brand.logo?.assetId === logoA.assetId &&
        page1.brand.revision.resolvedTokens["color.accent"] === "#2563eb" &&
        page1.brand.revision.components.button.background === "#2563eb",
      `release1 public page brand mismatch: ${JSON.stringify(page1.brand)}`,
    );
    const publicBrand1 = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    check(
      publicBrand1.revision.id === brandAId &&
        publicBrand1.logo?.versionId === logoA.versionId &&
        publicBrand1.logo?.assetId === logoA.assetId,
      "public brand after release1 did not use frozen snapshot",
    );
    const publicLogoA = await rawReq(base, `/api/v1/public/assets/${logoA.assetId}/content`, {
      method: "GET",
    });
    check(
      publicLogoA.status === 200 && sha256HexBytes(publicLogoA.bytes) === logoA.digest,
      "public logo A bytes mismatch",
    );
    pass(
      `M44.C ${dialect}: active release1 froze brand A tokens, logo A identity and dependency; public page and public brand both returned brand A/logo A with reachable matching PNG bytes`,
    );

    // Publish brand B, but live release1 keeps frozen brand A; admin sees current B.
    const brandBId = await createBrand(
      brandAId,
      { "color.accent": { type: "color", value: "#dc2626" } },
      logoB.versionId,
    );
    const brandBPublishTrace = `m44c-brand-b-${dialect}`;
    await publishBrand(brandBId, brandBPublishTrace);
    const adminBrandB = brandRevisionListResponseSchema.parse(
      (await req(base, "/api/v1/brand", { cookie: ownerCookie })).json,
    );
    check(
      adminBrandB.latest?.id === brandBId &&
        adminBrandB.published?.id === brandBId &&
        adminBrandB.published.logoVersionId === logoB.versionId &&
        adminBrandB.published.resolvedTokens["button.background"] === "#dc2626" &&
        adminBrandB.revisions.length === 2 &&
        adminBrandB.revisions.find((revision) => revision.id === brandAId)?.state === "superseded",
      "admin brand B state mismatch",
    );
    const publicBrandWhileRelease1 = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    const pageWhileRelease1 = await readPublicPage();
    check(
      publicBrandWhileRelease1.revision.id === brandAId &&
        publicBrandWhileRelease1.logo?.versionId === logoA.versionId &&
        publicBrandWhileRelease1.revision.resolvedTokens["button.background"] === "#2563eb" &&
        pageWhileRelease1.brand?.revision.id === brandAId &&
        pageWhileRelease1.brand.logo?.versionId === logoA.versionId &&
        pageTitle(pageWhileRelease1.tree) === "Home A",
      "brand B leaked into live release1 before new site release",
    );

    // Release 2 captures brand B + Home B.
    const release2Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 1, revisionIds: [designRev2] },
    });
    check(release2Save.status === 201, `release2 failed: ${release2Save.text}`);
    const release2 = siteReleaseCreateResponseSchema.parse(release2Save.json);
    check(release2.state === "active", "release2 not active");
    const release2Detail = siteReleaseDetailResponseSchema.parse(
      (await req(base, `/api/v1/site/releases/${release2.releaseId}`, { cookie: ownerCookie }))
        .json,
    );
    check(
      release2Detail.manifest?.brand?.revision.id === brandBId &&
        release2Detail.manifest.brand.logo?.versionId === logoB.versionId &&
        release2Detail.manifest.brand.logo?.assetId === logoB.assetId &&
        release2Detail.manifest.brand.revision.resolvedTokens["color.accent"] === "#dc2626" &&
        release2Detail.manifest.dependencies.some(
          (dependency) =>
            dependency.sourceKey === `brand_revision:${brandBId}` &&
            dependency.consumer === "brand",
        ),
      "release2 brand snapshot mismatch",
    );
    const page2 = await readPublicPage();
    const publicBrand2 = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    check(
      page2.generation === 2 &&
        page2.releaseId === release2.releaseId &&
        pageTitle(page2.tree) === "Home B" &&
        page2.brand?.revision.id === brandBId &&
        page2.brand.logo?.versionId === logoB.versionId &&
        page2.brand.revision.components.button.background === "#dc2626" &&
        publicBrand2.revision.id === brandBId &&
        publicBrand2.logo?.versionId === logoB.versionId &&
        publicBrand2.logo?.assetId === logoB.assetId,
      "release2 brand B public mismatch",
    );
    const publicLogoB = await rawReq(base, `/api/v1/public/assets/${logoB.assetId}/content`, {
      method: "GET",
    });
    check(
      publicLogoB.status === 200 && sha256HexBytes(publicLogoB.bytes) === logoB.digest,
      "public logo B bytes mismatch",
    );
    pass(
      `M44.C ${dialect}: publishing brand B left live release1 on brand A/logo A while admin showed B; release2 then captured Home B plus brand B/logo B with distinct PNG bytes`,
    );

    // Rollback release1 restores Home A + brand A/logo A together while admin remains B.
    const rollback = await req(base, `/api/v1/site/releases/${release1.releaseId}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 2 },
    });
    check(rollback.status === 200, `rollback failed: ${rollback.text}`);
    const rollbackBody = siteActivateResponseSchema.parse(rollback.json);
    check(
      rollbackBody.releaseId === release1.releaseId &&
        rollbackBody.generation === 3 &&
        rollbackBody.state === "active",
      "rollback activation mismatch",
    );
    const pageRollback = await readPublicPage();
    const publicBrandRollback = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    const adminAfterRollback = brandRevisionListResponseSchema.parse(
      (await req(base, "/api/v1/brand", { cookie: ownerCookie })).json,
    );
    check(
      pageRollback.generation === 3 &&
        pageRollback.releaseId === release1.releaseId &&
        pageTitle(pageRollback.tree) === "Home A" &&
        pageRollback.brand?.revision.id === brandAId &&
        pageRollback.brand.logo?.versionId === logoA.versionId &&
        pageRollback.brand.revision.resolvedTokens["button.background"] === "#2563eb" &&
        publicBrandRollback.revision.id === brandAId &&
        publicBrandRollback.logo?.versionId === logoA.versionId &&
        publicBrandRollback.logo?.assetId === logoA.assetId &&
        adminAfterRollback.latest?.id === brandBId &&
        adminAfterRollback.published?.id === brandBId &&
        adminAfterRollback.published.logoVersionId === logoB.versionId,
      `rollback brand/page mismatch: pageBrand=${pageRollback.brand?.revision.id} publicBrand=${publicBrandRollback.revision.id} adminPublished=${adminAfterRollback.published?.id}`,
    );
    const rollbackLogoA = await rawReq(base, `/api/v1/public/assets/${logoA.assetId}/content`, {
      method: "GET",
    });
    check(
      rollbackLogoA.status === 200 && sha256HexBytes(rollbackLogoA.bytes) === logoA.digest,
      "rollback logo A bytes mismatch",
    );
    // Re-activate release2 returns Home B/brand B at gen4.
    const reactivate = await req(base, `/api/v1/site/releases/${release2.releaseId}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 3 },
    });
    check(reactivate.status === 200, `reactivate failed: ${reactivate.text}`);
    const reactivateBody = siteActivateResponseSchema.parse(reactivate.json);
    const pageReactivate = await readPublicPage();
    const brandReactivate = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    check(
      reactivateBody.releaseId === release2.releaseId &&
        reactivateBody.generation === 4 &&
        pageTitle(pageReactivate.tree) === "Home B" &&
        pageReactivate.brand?.revision.id === brandBId &&
        brandReactivate.revision.id === brandBId &&
        brandReactivate.logo?.versionId === logoB.versionId,
      "reactivated release2 brand mismatch",
    );
    pass(
      `M44.C ${dialect}: rollback to release1 restored Home A plus brand A/logo A and bytes together at gen3 while admin remained on current published B; reactivating release2 restored B at gen4`,
    );

    // DB snapshot/audit/outbox and restart rollback proof.
    const releaseRows = await inspector.query<{ id: string; state: string; manifest: unknown }>(
      "SELECT id, state, manifest FROM site_release ORDER BY created_at, id",
    );
    check(releaseRows.length === 2, `site release row count mismatch: ${releaseRows.length}`);
    const manifest1 = parseJson(
      releaseRows.find((row) => row.id === release1.releaseId)?.manifest,
    ) as { brand?: { revision?: { id?: string }; logo?: { versionId?: string } } };
    const manifest2 = parseJson(
      releaseRows.find((row) => row.id === release2.releaseId)?.manifest,
    ) as { brand?: { revision?: { id?: string }; logo?: { versionId?: string } } };
    check(
      manifest1.brand?.revision?.id === brandAId &&
        manifest1.brand.logo?.versionId === logoA.versionId &&
        manifest2.brand?.revision?.id === brandBId &&
        manifest2.brand.logo?.versionId === logoB.versionId &&
        releaseRows.find((row) => row.id === release2.releaseId)?.state === "active" &&
        releaseRows.find((row) => row.id === release1.releaseId)?.state === "superseded",
      `release manifest brand snapshots mismatch: ${JSON.stringify(releaseRows)}`,
    );
    const brandRevisionRows = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM brand_revision GROUP BY state ORDER BY state",
    );
    check(
      brandRevisionRows.length === 2 &&
        Number(brandRevisionRows.find((row) => row.state === "published")?.count) === 1 &&
        Number(brandRevisionRows.find((row) => row.state === "superseded")?.count) === 1,
      `brand revision states mismatch: ${JSON.stringify(brandRevisionRows)}`,
    );
    const brandAudits = await inspector.query<{ action: string; change: unknown; trace: string }>(
      "SELECT action, change, trace FROM audit WHERE action LIKE 'brand.%' ORDER BY id",
    );
    const brandAuditText = brandAudits
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      brandAudits.filter((row) => row.action === "brand.revised").length === 2 &&
        brandAudits.filter((row) => row.action === "brand.published").length === 2 &&
        brandAudits.some(
          (row) => row.action === "brand.published" && row.trace === brandAPublishTrace,
        ) &&
        brandAudits.some(
          (row) => row.action === "brand.published" && row.trace === brandBPublishTrace,
        ) &&
        !brandAuditText.includes("#2563eb") &&
        !brandAuditText.includes("#dc2626") &&
        !brandAuditText.includes("Logo A") &&
        !brandAuditText.includes("Logo B"),
      `brand audit mismatch/redaction: ${brandAuditText}`,
    );
    const brandOutbox = await inspector.query<{
      event_type: string;
      aggregate_id: string;
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT event_type, aggregate_id, payload, trace, stream_sequence FROM outbox WHERE event_type IN ('brand.published','site.published') ORDER BY occurred_at, id",
    );
    const brandOutboxText = brandOutbox
      .map((row) => JSON.stringify(parseJson(row.payload)))
      .join(" ");
    check(
      brandOutbox.filter((row) => row.event_type === "brand.published").length === 2 &&
        brandOutbox.some(
          (row) =>
            row.aggregate_id === brandAId &&
            row.trace === brandAPublishTrace &&
            (parseJson(row.payload) as Record<string, unknown>).revisionId === brandAId,
        ) &&
        brandOutbox.some(
          (row) =>
            row.aggregate_id === brandBId &&
            row.trace === brandBPublishTrace &&
            (parseJson(row.payload) as Record<string, unknown>).revisionId === brandBId,
        ) &&
        brandOutbox.filter((row) => row.event_type === "site.published").length === 4 &&
        !brandOutboxText.includes("#2563eb") &&
        !brandOutboxText.includes("#dc2626") &&
        !brandOutboxText.includes("Logo A") &&
        !brandOutboxText.includes("Logo B"),
      `brand/site outbox mismatch: ${brandOutboxText.slice(0, 400)}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 64, "schema level 64 not recorded");
    pass(
      `M44.C ${dialect}: both release manifests persisted frozen brand revisions/logo snapshots; brand rows/audit/outbox redacted and schemas 47 verified`,
    );

    // Restart then rollback old release again after restart.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const signInAgain = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signInAgain.status === 200, "restart sign-in failed");
    const ownerCookie2 = cookieHeader(signInAgain.response);
    const restartedPage = await readPublicPage();
    const restartedBrand = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    check(
      restartedPage.generation === 4 &&
        pageTitle(restartedPage.tree) === "Home B" &&
        restartedPage.brand?.revision.id === brandBId &&
        restartedPage.brand.logo?.versionId === logoB.versionId &&
        restartedBrand.revision.id === brandBId &&
        restartedBrand.logo?.versionId === logoB.versionId,
      "restart did not preserve frozen release2 brand/page",
    );
    const restartRollback = await req(
      base,
      `/api/v1/site/releases/${release1.releaseId}/activate`,
      {
        method: "POST",
        cookie: ownerCookie2,
        body: { baseGeneration: 4 },
      },
    );
    check(restartRollback.status === 200, `post-restart rollback failed: ${restartRollback.text}`);
    const restartRollbackBody = siteActivateResponseSchema.parse(restartRollback.json);
    const pageAfterRestartRollback = await readPublicPage();
    const brandAfterRestartRollback = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    const adminAfterRestartRollback = brandRevisionListResponseSchema.parse(
      (await req(base, "/api/v1/brand", { cookie: ownerCookie2 })).json,
    );
    check(
      restartRollbackBody.generation === 5 &&
        restartRollbackBody.releaseId === release1.releaseId &&
        pageAfterRestartRollback.generation === 5 &&
        pageTitle(pageAfterRestartRollback.tree) === "Home A" &&
        pageAfterRestartRollback.brand?.revision.id === brandAId &&
        pageAfterRestartRollback.brand.logo?.versionId === logoA.versionId &&
        brandAfterRestartRollback.revision.id === brandAId &&
        brandAfterRestartRollback.logo?.versionId === logoA.versionId &&
        adminAfterRestartRollback.latest?.id === brandBId &&
        adminAfterRestartRollback.published?.id === brandBId,
      "post-restart rollback did not restore brand A/page A while admin stayed B",
    );
    pass(
      `M44.C ${dialect}: after restart live release2 still served Home B/brand B; rolling back to release1 restored brand A/logo A and page A while admin brand stayed B`,
    );
  } finally {
    if (server) await server.stop();
    await inspector?.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M44.C checks passed\n");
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
