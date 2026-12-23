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
  assetUsageListResponseSchema,
  claimOwnerResponseSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  siteActivateResponseSchema,
  sitePublicPageResponseSchema,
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
  process.env.M04C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
            {
              id: "hero-image",
              type: "image",
              props: { assetVersionId, alt: title },
              children: [],
            },
            { id: "card-1", type: "card", props: { title }, children: [] },
          ],
        },
      ],
    },
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m04c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector!: Inspector;
  let server: Server | null = null;
  try {
    if (dialect === "sqlite") {
      const path = join(workDir, "m04c.sqlite");
      cleanupPaths.push(path);
      const setup = openSqliteDatabase(path);
      await setup.migrate();
      await bootstrapInstallation(setup);
      await setup.close();
      env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
      inspector = sqliteInspector(path);
    } else {
      const name = `svc_m04c_${process.pid}`;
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
    const claimToken = `m04c-claim-token-${dialect}-${process.pid}`;
    const authSecret = `m04c-auth-secret-${dialect}-0123456789abcdef0123456789`;
    const serverEnv = {
      ...env,
      ...STORAGE_ENV,
      BETTER_AUTH_SECRET: authSecret,
      INSTALL_CLAIM_TOKEN: claimToken,
    };
    const workerEnv = { ...env, ...STORAGE_ENV, BETTER_AUTH_SECRET: authSecret };
    server = await startServer(serverEnv, port);
    let base = server.baseUrl;
    const ownerEmail = `owner-m04c-${dialect}@example.test`;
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
      body: { email: `staff-m04c-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);
    expectError(await req(base, "/api/v1/assets/missing/usages"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/assets/missing/usages", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );

    // Page fixture (five public pages) and asset V1 with crop/quality/responsive variants.
    const pageDefs = [
      { pageKey: "home", path: "/home", title: "Home Page" },
      { pageKey: "about", path: "/about", title: "About Page" },
      { pageKey: "services", path: "/services", title: "Services Page" },
      { pageKey: "contact", path: "/contact", title: "Contact Page" },
      { pageKey: "faq", path: "/faq", title: "FAQ Page" },
    ] as const;
    for (const page of pageDefs) {
      const source = await req(
        base,
        `/api/v1/translation-sources/${encodeURIComponent(page.pageKey)}`,
        {
          method: "PUT",
          cookie: ownerCookie,
          body: { fields: { heading: page.pageKey }, requiredFields: [] },
        },
      );
      check(source.status === 200, `source ${page.pageKey} failed: ${source.text}`);
      const translation = await req(
        base,
        `/api/v1/translations/${encodeURIComponent(page.pageKey)}/en`,
        {
          method: "PUT",
          cookie: ownerCookie,
          body: { sourceVersion: 1, fields: { heading: page.title }, path: page.path },
        },
      );
      check(translation.status === 200, `translation ${page.pageKey} failed: ${translation.text}`);
      translationSaveResponseSchema.parse(translation.json);
    }
    const asset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Shared hero", alt: "Seed", visibility: "public" },
        })
      ).json,
    ).asset;
    async function uploadImage(
      assetId: string,
      png: Uint8Array,
      filename: string,
      finalizeBody: Record<string, unknown>,
      trace: string,
    ) {
      const uploadSave = await req(base, `/api/v1/assets/${assetId}/uploads`, {
        method: "POST",
        cookie: ownerCookie,
        body: { filename, contentType: "image/png", size: png.length },
      });
      check(uploadSave.status === 201, `upload reserve failed: ${uploadSave.text}`);
      const upload = uploadResponseSchema.parse(uploadSave.json).upload;
      const put = await rawReq(base, `/api/v1/uploads/${upload.id}/content`, {
        method: "PUT",
        cookie: ownerCookie,
        bytes: png,
        headers: { "content-type": "image/png" },
      });
      check(put.status === 200, `upload content failed: ${put.text}`);
      const finalized = await req(base, `/api/v1/assets/${assetId}/finalize`, {
        method: "POST",
        cookie: ownerCookie,
        headers: { "x-trace-id": trace },
        body: { uploadId: upload.id, alt: "Hero alt", ...finalizeBody },
      });
      check(finalized.status === 202, `finalize failed: ${finalized.text}`);
      const parsed = assetFinalizeResponseSchema.parse(finalized.json);
      await runWorkerOnce(workerEnv);
      return parsed.versionId;
    }
    const pngV1 = makePng(400, 300, 11);
    const v1Id = await uploadImage(
      asset.id,
      pngV1,
      "hero-v1.png",
      {
        focus: { x: 0.4, y: 0.6 },
        crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
        quality: 65,
        responsiveWidths: [200, 320],
      },
      `m04c-v1-${dialect}`,
    );
    const detailV1 = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${asset.id}`, { cookie: ownerCookie })).json,
    );
    const versionV1 = detailV1.versions.find((version) => version.id === v1Id);
    check(
      versionV1 !== undefined &&
        versionV1.crop?.x === 0.1 &&
        versionV1.crop.width === 0.8 &&
        versionV1.processing.quality === 65 &&
        versionV1.processing.responsiveWidths?.join(",") === "200,320" &&
        versionV1.variants.length === 3,
      `V1 processing/crop mismatch: ${JSON.stringify(versionV1)}`,
    );
    const v1Thumb = versionV1.variants.find((variant) => variant.recipe === "thumb:256:webp:65");
    const v1w200 = versionV1.variants.find(
      (variant) => variant.recipe === "responsive:200:webp:65",
    );
    const v1w320 = versionV1.variants.find(
      (variant) => variant.recipe === "responsive:320:webp:65",
    );
    check(
      v1Thumb?.width === 256 &&
        v1Thumb.height === 192 &&
        v1w200?.width === 200 &&
        v1w200.height === 150 &&
        v1w320?.width === 320 &&
        v1w320.height === 240 &&
        versionV1.variants.every((variant) => variant.contentType === "image/webp") &&
        versionV1.variants.reduce((sum, variant) => sum + variant.size, 0) < pngV1.length,
      `V1 variant dimensions/compression mismatch: ${JSON.stringify(versionV1.variants)}`,
    );
    for (const variant of versionV1.variants) {
      const adminVariant = await rawReq(
        base,
        `/api/v1/assets/${asset.id}/variants/${encodeURIComponent(variant.recipe)}/content`,
        { method: "GET", cookie: ownerCookie },
      );
      const publicVariant = await rawReq(
        base,
        `/api/v1/public/assets/${asset.id}/variants/${encodeURIComponent(variant.recipe)}/content`,
        { method: "GET" },
      );
      check(
        adminVariant.status === 200 &&
          publicVariant.status === 200 &&
          adminVariant.response.headers.get("content-type") === "image/webp" &&
          sha256HexBytes(adminVariant.bytes) === variant.digest &&
          sha256HexBytes(publicVariant.bytes) === variant.digest,
        `variant content mismatch for ${variant.recipe}`,
      );
    }
    const invalidAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Invalid options", alt: "Seed", visibility: "public" },
        })
      ).json,
    ).asset;
    const invalidUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${invalidAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "bad-options.png", contentType: "image/png", size: pngV1.length },
        })
      ).json,
    ).upload;
    const invalidPut = await rawReq(base, `/api/v1/uploads/${invalidUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: pngV1,
      headers: { "content-type": "image/png" },
    });
    check(invalidPut.status === 200, `invalid fixture upload failed: ${invalidPut.text}`);
    for (const invalidBody of [
      { uploadId: invalidUpload.id, alt: "x", crop: { x: 0.6, width: 0.6, y: 0, height: 1 } },
      { uploadId: invalidUpload.id, alt: "x", quality: 0 },
      { uploadId: invalidUpload.id, alt: "x", responsiveWidths: [10] },
      { uploadId: invalidUpload.id, alt: "x", responsiveWidths: [64, 64] },
    ]) {
      expectError(
        await req(base, `/api/v1/assets/${invalidAsset.id}/finalize`, {
          method: "POST",
          cookie: ownerCookie,
          body: invalidBody,
        }),
        400,
        "INVALID_REQUEST",
      );
    }
    pass(
      `M04.C ${dialect}: crop 0.1/0.8 plus quality 65 and responsive 200/320 WebP variants produced deterministic 256x192, 200x150 and 320x240 outputs smaller than source, served via admin/public verified bytes; invalid crop/quality/width inputs rejected 400`,
    );

    // Release1 with five pages reusing V1 -> exactly five persisted usages.
    async function createReleasedDesign(
      pageKey: string,
      path: string,
      title: string,
      assetVersionId: string,
      baseRevision: string | null = null,
    ) {
      void path;
      const designSave = await req(base, "/api/v1/designs", {
        method: "POST",
        cookie: ownerCookie,
        body: { pageKey, locale: "en" },
      });
      check(designSave.status === 201, `design ${pageKey} failed: ${designSave.text}`);
      const designId = designResponseSchema.parse(designSave.json).design.id;
      const revSave = await req(base, `/api/v1/designs/${designId}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: baseRevision, tree: pageTree(title, assetVersionId) },
      });
      check(revSave.status === 201, `revision ${pageKey} failed: ${revSave.text}`);
      const revisionId = designRevisionCreateResponseSchema.parse(revSave.json).revisionId;
      const release = await req(
        base,
        `/api/v1/designs/${designId}/revisions/${revisionId}/release`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(release.status === 200, `design release ${pageKey} failed: ${release.text}`);
      designReleaseResponseSchema.parse(release.json);
      return { designId, revisionId };
    }
    const pageDesignIds = new Map<string, string>();
    const v1Revisions = [
      await createReleasedDesign("home", "/home", "Home Page", v1Id),
      await createReleasedDesign("about", "/about", "About Page", v1Id),
      await createReleasedDesign("services", "/services", "Services Page", v1Id),
      await createReleasedDesign("contact", "/contact", "Contact Page", v1Id),
      await createReleasedDesign("faq", "/faq", "FAQ Page", v1Id),
    ];
    for (let index = 0; index < pageDefs.length; index += 1) {
      const page = pageDefs[index];
      const design = v1Revisions[index];
      if (page && design) pageDesignIds.set(page.pageKey, design.designId);
    }
    const release1Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 0, revisionIds: v1Revisions.map((item) => item.revisionId) },
    });
    check(release1Save.status === 201, `release1 failed: ${release1Save.text}`);
    const release1 = siteReleaseCreateResponseSchema.parse(release1Save.json);
    check(release1.state === "active", "release1 not active");
    const usagesV1 = assetUsageListResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${asset.id}/usages?versionId=${encodeURIComponent(v1Id)}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      usagesV1.assetId === asset.id &&
        usagesV1.versionId === v1Id &&
        usagesV1.usages.length === 5 &&
        usagesV1.usages.every(
          (usage) =>
            usage.versionId === v1Id &&
            usage.consumer.startsWith(`site_release:${release1.releaseId}:page:`),
        ) &&
        pageDefs.every((page) =>
          usagesV1.usages.some(
            (usage) =>
              usage.consumer === `site_release:${release1.releaseId}:page:${page.pageKey}:en`,
          ),
        ),
      `V1 usages mismatch: ${JSON.stringify(usagesV1)}`,
    );
    const usagesAllBefore = assetUsageListResponseSchema.parse(
      (await req(base, `/api/v1/assets/${asset.id}/usages`, { cookie: ownerCookie })).json,
    );
    check(
      usagesAllBefore.versionId === null && usagesAllBefore.usages.length === 5,
      "all usages mismatch",
    );
    const publicV1 = await rawReq(
      base,
      `/api/v1/public/assets/${asset.id}/content?versionId=${encodeURIComponent(v1Id)}`,
      { method: "GET" },
    );
    check(
      publicV1.status === 200 && sha256HexBytes(publicV1.bytes) === sha256HexBytes(pngV1),
      "V1 public bytes mismatch",
    );
    pass(
      `M04.C ${dialect}: release1 with five pages referencing V1 recorded exactly five page-scoped asset usages, returned them via the usage API and served V1 bytes`,
    );

    // Replace asset with V2; old V1 bytes still addressable, current is V2.
    const pngV2 = makePng(400, 300, 23);
    const v2Id = await uploadImage(
      asset.id,
      pngV2,
      "hero-v2.png",
      {
        focus: { x: 0.5, y: 0.5 },
        crop: { x: 0, y: 0, width: 1, height: 1 },
        quality: 80,
        responsiveWidths: [320],
      },
      `m04c-v2-${dialect}`,
    );
    const detailV2 = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${asset.id}`, { cookie: ownerCookie })).json,
    );
    const versionV2 = detailV2.versions.find((version) => version.id === v2Id);
    check(
      detailV2.asset.currentVersionId === v2Id &&
        detailV2.versions.length === 2 &&
        versionV2 !== undefined &&
        versionV2.variants.length === 2 &&
        versionV2.variants.some((variant) => variant.recipe === "thumb:256:webp:80") &&
        versionV2.variants.some((variant) => variant.recipe === "responsive:320:webp:80"),
      `V2 replacement detail mismatch: ${JSON.stringify(detailV2)}`,
    );
    const publicCurrent = await rawReq(base, `/api/v1/public/assets/${asset.id}/content`, {
      method: "GET",
    });
    const publicV1Again = await rawReq(
      base,
      `/api/v1/public/assets/${asset.id}/content?versionId=${encodeURIComponent(v1Id)}`,
      { method: "GET" },
    );
    check(
      publicCurrent.status === 200 &&
        sha256HexBytes(publicCurrent.bytes) === sha256HexBytes(pngV2) &&
        publicV1Again.status === 200 &&
        sha256HexBytes(publicV1Again.bytes) === sha256HexBytes(pngV1),
      "current/pinned public bytes mismatch after replacement",
    );
    const usagesAfterReplace = assetUsageListResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${asset.id}/usages?versionId=${encodeURIComponent(v2Id)}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const oldUsagesStill = assetUsageListResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${asset.id}/usages?versionId=${encodeURIComponent(v1Id)}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      usagesAfterReplace.usages.length === 0 && oldUsagesStill.usages.length === 5,
      "usage counts changed unexpectedly on replacement",
    );
    pass(
      `M04.C ${dialect}: replacing the five-page asset created V2 as current, kept V1 pinning old bytes via versionId and preserved its five recorded usages while V2 had no page release yet`,
    );

    // Release2 with five fresh designs using V2 -> five V2 usages; rollback returns V1 manifest/bytes.
    const existingDesigns = pageDesignIds;
    const v2Revisions: string[] = [];
    for (const [index, page] of pageDefs.entries()) {
      const designId = existingDesigns.get(page.pageKey);
      check(designId !== undefined, `missing design for ${page.pageKey}`);
      const baseRevision = v1Revisions[index]?.revisionId ?? null;
      const revSave = await req(base, `/api/v1/designs/${designId}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: baseRevision, tree: pageTree(page.title, v2Id) },
      });
      check(revSave.status === 201, `V2 revision ${page.pageKey} failed: ${revSave.text}`);
      const revisionId = designRevisionCreateResponseSchema.parse(revSave.json).revisionId;
      const release = await req(
        base,
        `/api/v1/designs/${designId}/revisions/${revisionId}/release`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(release.status === 200, `V2 design release ${page.pageKey} failed: ${release.text}`);
      designReleaseResponseSchema.parse(release.json);
      v2Revisions.push(revisionId);
    }
    const release2Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 1, revisionIds: v2Revisions },
    });
    check(release2Save.status === 201, `release2 failed: ${release2Save.text}`);
    const release2 = siteReleaseCreateResponseSchema.parse(release2Save.json);
    const usagesV2 = assetUsageListResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${asset.id}/usages?versionId=${encodeURIComponent(v2Id)}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const page2 = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      release2.state === "active" &&
        usagesV2.usages.length === 5 &&
        usagesV2.usages.every((usage) => usage.versionId === v2Id) &&
        page2.releaseId === release2.releaseId &&
        page2.assets.length === 1 &&
        page2.assets[0]?.assetVersionId === v2Id,
      `release2 V2 usages/manifest mismatch: ${JSON.stringify(usagesV2)}`,
    );
    const rollback = await req(base, `/api/v1/site/releases/${release1.releaseId}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 2 },
    });
    check(rollback.status === 200, `rollback failed: ${rollback.text}`);
    const rollbackBody = siteActivateResponseSchema.parse(rollback.json);
    const pageRollback = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const rollbackVersionId = pageRollback.assets[0]?.assetVersionId;
    check(
      rollbackBody.generation === 3 &&
        pageRollback.generation === 3 &&
        pageRollback.releaseId === release1.releaseId &&
        rollbackVersionId === v1Id,
      "rollback did not return release1 V1 manifest",
    );
    const rollbackBytes = await rawReq(
      base,
      `/api/v1/public/assets/${asset.id}/content?versionId=${encodeURIComponent(rollbackVersionId ?? "")}`,
      { method: "GET" },
    );
    const rollbackVariant = await rawReq(
      base,
      `/api/v1/public/assets/${asset.id}/variants/${encodeURIComponent("thumb:256:webp:65")}/content?versionId=${encodeURIComponent(v1Id)}`,
      { method: "GET" },
    );
    const rollbackOriginalVersion = await rawReq(
      base,
      `/api/v1/public/assets/${asset.id}/content`,
      { method: "GET" },
    );
    check(
      rollbackBytes.status === 200 &&
        sha256HexBytes(rollbackBytes.bytes) === sha256HexBytes(pngV1) &&
        rollbackVariant.status === 200 &&
        sha256HexBytes(rollbackVariant.bytes) === v1Thumb?.digest &&
        rollbackOriginalVersion.status === 200 &&
        sha256HexBytes(rollbackOriginalVersion.bytes) === sha256HexBytes(pngV2),
      "rollback pinned bytes did not retrieve old V1 while current remains V2",
    );
    pass(
      `M04.C ${dialect}: release2 recorded five V2 usages; rollback restored V1 manifest and pinned original/variant bytes while current asset version remained V2`,
    );

    // DB/audit/outbox invariants.
    const usageRows = await inspector.query<{ version_id: string; count: number | string }>(
      "SELECT version_id, COUNT(*) AS count FROM asset_usage GROUP BY version_id ORDER BY version_id",
    );
    const variantRows = await inspector.query<{ version_id: string; count: number | string }>(
      "SELECT version_id, COUNT(*) AS count FROM variant WHERE version_id IN (?, ?) GROUP BY version_id",
      [v1Id, v2Id],
    );
    check(
      usageRows.length === 2 &&
        usageRows.some((row) => row.version_id === v1Id && Number(row.count) === 5) &&
        usageRows.some((row) => row.version_id === v2Id && Number(row.count) === 5) &&
        variantRows.some((row) => row.version_id === v1Id && Number(row.count) === 3) &&
        variantRows.some((row) => row.version_id === v2Id && Number(row.count) === 2),
      `asset usage/variant DB counts mismatch: usages=${JSON.stringify(usageRows)} variants=${JSON.stringify(variantRows)}`,
    );
    const readyAudits = await inspector.query<{ action: string; change: unknown; trace: string }>(
      "SELECT action, change, trace FROM audit WHERE action = 'media.ready' AND target_key = ? ORDER BY id",
      [`asset:${asset.id}`],
    );
    const auditText = readyAudits.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      readyAudits.length === 2 &&
        auditText.includes('"variantCount":3') &&
        auditText.includes('"variantCount":2') &&
        !auditText.includes("hero-v1.png") &&
        !auditText.includes("Hero alt"),
      `media.ready audit/variant counts mismatch: ${auditText}`,
    );
    const readyOutbox = await inspector.query<{
      payload: unknown;
      stream_sequence: number | string;
    }>(
      "SELECT payload, stream_sequence FROM outbox WHERE event_type = 'media.ready' AND aggregate_id = ? ORDER BY stream_sequence",
      [asset.id],
    );
    check(
      readyOutbox.length === 2 &&
        Number(readyOutbox[0]?.stream_sequence) === 1 &&
        Number(readyOutbox[1]?.stream_sequence) === 2 &&
        (parseJson(readyOutbox[0]?.payload) as Record<string, unknown>).versionId === v1Id &&
        (parseJson(readyOutbox[1]?.payload) as Record<string, unknown>).versionId === v2Id,
      `media.ready outbox mismatch: ${JSON.stringify(readyOutbox)}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 55, "schema level 55 not recorded");
    pass(
      `M04.C ${dialect}: asset_usage 5+5 rows, V1/V2 variant counts 3/2, media.ready audit/outbox streams and redaction plus schema 55 verified`,
    );

    // Restart persistence then reactivate release2.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const signInAgain = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signInAgain.status === 200, "restart sign-in failed");
    const ownerCookie2 = cookieHeader(signInAgain.response);
    const restartedPage = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const restartedV1 = await rawReq(
      base,
      `/api/v1/public/assets/${asset.id}/content?versionId=${encodeURIComponent(v1Id)}`,
      { method: "GET" },
    );
    const restartedUsages = assetUsageListResponseSchema.parse(
      (await req(base, `/api/v1/assets/${asset.id}/usages`, { cookie: ownerCookie2 })).json,
    );
    check(
      restartedPage.generation === 3 &&
        restartedPage.assets[0]?.assetVersionId === v1Id &&
        restartedV1.status === 200 &&
        sha256HexBytes(restartedV1.bytes) === sha256HexBytes(pngV1) &&
        restartedUsages.usages.length === 10,
      "restart lost rollback assets/usages",
    );
    const reactivate = await req(base, `/api/v1/site/releases/${release2.releaseId}/activate`, {
      method: "POST",
      cookie: ownerCookie2,
      body: { baseGeneration: 3 },
    });
    check(reactivate.status === 200, `reactivate release2 failed: ${reactivate.text}`);
    siteActivateResponseSchema.parse(reactivate.json);
    const restartedV2 = await rawReq(
      base,
      `/api/v1/public/assets/${asset.id}/content?versionId=${encodeURIComponent(v2Id)}`,
      { method: "GET" },
    );
    check(
      restartedV2.status === 200 && sha256HexBytes(restartedV2.bytes) === sha256HexBytes(pngV2),
      "reactivated release2 V2 bytes mismatch",
    );
    pass(
      `M04.C ${dialect}: after restart rollback still served V1 bytes/usages and reactivating release2 served V2 bytes`,
    );
  } finally {
    if (server) await server.stop();
    await inspector?.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M04.C checks passed\n");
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
