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
  publicAssetListResponseSchema,
  uploadResponseSchema,
} from "@sbp/contracts";
import {
  createMediaThumbnail,
  createObjectStorage,
  MEDIA_THUMBNAIL_RECIPE,
  type ObjectStorage,
  sha256HexBytes,
} from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M04A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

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
  const buffer = new Uint8Array(await response.arrayBuffer());
  const text = new TextDecoder().decode(buffer);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, response, bytes: buffer, text };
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m04a-"));
const cleanupPaths: string[] = [];
const storage: ObjectStorage = createObjectStorage({
  endpoint: STORAGE_ENV.S3_ENDPOINT,
  region: STORAGE_ENV.S3_REGION,
  accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
  secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
  bucket: STORAGE_ENV.S3_BUCKET,
});

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m04a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m04a_${process.pid}`;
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
  const claimToken = `m04a-claim-token-${dialect}-${process.pid}`;
  const authSecret = `m04a-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const serverEnv = {
    ...env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: authSecret,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  const workerEnv = {
    ...env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: authSecret,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const adminPage = await req(base, "/admin/media");
    check(
      adminPage.status === 200 && adminPage.text.includes("Media library"),
      "media admin page missing",
    );
    const publicPage = await req(base, "/media");
    check(
      publicPage.status === 200 && publicPage.text.includes("Public media"),
      "public media page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 &&
        homePage.text.includes("/admin/media") &&
        homePage.text.includes("/media"),
      "home page media links missing",
    );
    const ownerEmail = `owner-m04a-${dialect}@example.test`;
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
      body: { email: `staff-m04a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(
      await req(base, "/api/v1/assets", {
        method: "POST",
        body: { title: "Nope" },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/assets", {
        method: "POST",
        cookie: staffCookie,
        body: { title: "Nope" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(await req(base, "/api/v1/assets", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/assets/missing", { cookie: ownerCookie }),
      404,
      "ASSET_NOT_FOUND",
    );

    const createdAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            title: "Hero banner",
            alt: "Initial alt",
            tags: ["hero", "banner"],
            visibility: "public",
          },
        })
      ).json,
    ).asset;
    check(
      createdAsset.state === "draft" &&
        createdAsset.tags.join(",") === "hero,banner" &&
        createdAsset.visibility === "public" &&
        createdAsset.currentVersionId === null,
      "asset create response mismatch",
    );
    const png1 = makePng(300, 200, 1);
    const uploadCreate = await req(base, `/api/v1/assets/${createdAsset.id}/uploads`, {
      method: "POST",
      cookie: ownerCookie,
      body: { filename: "hero.png", contentType: "image/png", size: png1.length },
    });
    check(uploadCreate.status === 201, `upload create failed: ${uploadCreate.text}`);
    const upload1 = uploadResponseSchema.parse(uploadCreate.json).upload;
    check(
      upload1.state === "reserved" &&
        upload1.declaredSize === png1.length &&
        upload1.visibility === "public" &&
        upload1.versionId === null,
      "upload reservation mismatch",
    );
    expectError(
      await req(base, `/api/v1/assets/${createdAsset.id}/uploads`, {
        method: "POST",
        cookie: ownerCookie,
        body: { filename: "too-big.png", contentType: "image/png", size: MAX_UPLOAD_BYTES + 1 },
      }),
      413,
      "UPLOAD_TOO_LARGE",
    );
    const uploadCountAfterTooLarge = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM upload WHERE asset_id = ?",
      [createdAsset.id],
    );
    check(
      Number(uploadCountAfterTooLarge[0]?.count) === 1,
      "oversized reservation created upload row",
    );
    expectError(
      await req(base, `/api/v1/assets/${createdAsset.id}/uploads`, {
        method: "POST",
        cookie: ownerCookie,
        body: { filename: "bad.gif", contentType: "image/gif", size: 10 },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/assets/missing/uploads", {
        method: "POST",
        cookie: ownerCookie,
        body: { filename: "x.png", contentType: "image/png", size: 10 },
      }),
      404,
      "ASSET_NOT_FOUND",
    );

    const quarantineKey = `quarantine/${upload1.id}`;
    const contentPut = await rawReq(base, `/api/v1/uploads/${upload1.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png1,
      headers: { "content-type": "image/png" },
    });
    check(
      contentPut.status === 200,
      `upload content failed: ${new TextDecoder().decode(contentPut.bytes)}`,
    );
    const quarantinedUpload = uploadResponseSchema.parse(contentPut.json).upload;
    check(
      quarantinedUpload.state === "quarantined" &&
        quarantinedUpload.digest === sha256HexBytes(png1) &&
        quarantinedUpload.width === 300 &&
        quarantinedUpload.height === 200,
      "quarantined upload mismatch",
    );
    const quarantineObject = await storage.getObject(quarantineKey);
    check(
      sha256HexBytes(quarantineObject) === sha256HexBytes(png1),
      "quarantine object bytes mismatch",
    );

    const finalizeTrace = `m04a-finalize-${dialect}`;
    const finalize = await req(base, `/api/v1/assets/${createdAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": finalizeTrace },
      body: {
        uploadId: upload1.id,
        alt: "Hero hill",
        focus: { x: 0.4, y: 0.6 },
      },
    });
    check(finalize.status === 202, `finalize failed: ${finalize.text}`);
    const finalized = assetFinalizeResponseSchema.parse(finalize.json);
    check(finalized.state === "processing", "finalize state mismatch");
    const version1Id = finalized.versionId;
    const finalizeAgain = await req(base, `/api/v1/assets/${createdAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: upload1.id, alt: "Hero hill" },
    });
    check(finalizeAgain.status === 200, "idempotent finalize status mismatch");
    check(
      assetFinalizeResponseSchema.parse(finalizeAgain.json).versionId === version1Id,
      "idempotent finalize created different version",
    );
    const jobsForUpload = await inspector.query<{
      state: string;
      trace: string;
      count: number | string;
    }>("SELECT state, trace FROM job WHERE kind = 'media.process' AND dedupe_key = ?", [
      `media.process:${upload1.id}`,
    ]);
    check(
      jobsForUpload.length === 1 &&
        jobsForUpload[0]?.state === "pending" &&
        jobsForUpload[0]?.trace === finalizeTrace,
      "media process job dedupe/trace mismatch",
    );
    const detailBeforeWorker = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${createdAsset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      detailBeforeWorker.asset.state === "processing" &&
        detailBeforeWorker.asset.currentVersionId === version1Id &&
        detailBeforeWorker.asset.alt === "Hero hill" &&
        detailBeforeWorker.versions.length === 1 &&
        detailBeforeWorker.versions[0]?.variants.length === 0,
      "processing asset detail mismatch before worker",
    );
    const publicBeforeWorker = publicAssetListResponseSchema.parse(
      (await req(base, "/api/v1/public/assets")).json,
    );
    check(publicBeforeWorker.assets.length === 0, "processing asset was publicly selectable");
    expectError(
      await req(
        base,
        `/api/v1/public/assets/${createdAsset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
      ),
      404,
      "VARIANT_NOT_FOUND",
    );

    await runWorkerOnce(workerEnv);
    const jobAfterWorker = await inspector.query<{ state: string }>(
      "SELECT state FROM job WHERE dedupe_key = ?",
      [`media.process:${upload1.id}`],
    );
    check(jobAfterWorker[0]?.state === "completed", "media job not completed");
    const detailAfterWorker = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${createdAsset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      detailAfterWorker.asset.state === "ready" &&
        detailAfterWorker.asset.currentVersionId === version1Id &&
        detailAfterWorker.versions.length === 1 &&
        detailAfterWorker.versions[0]?.focus.x === 0.4 &&
        detailAfterWorker.versions[0]?.variants.length === 1 &&
        detailAfterWorker.versions[0]?.variants[0]?.recipe === MEDIA_THUMBNAIL_RECIPE &&
        detailAfterWorker.versions[0]?.variants[0]?.contentType === "image/webp" &&
        detailAfterWorker.versions[0]?.variants[0]?.width === 256 &&
        detailAfterWorker.versions[0]?.variants[0]?.height === 171,
      "ready asset detail/thumbnail mismatch",
    );
    const variant1 = detailAfterWorker.versions[0]?.variants[0];
    check(variant1 !== undefined, "variant missing");
    const variantBytes = await storage.getObject(variant1.blobKey);
    check(
      sha256HexBytes(variantBytes) === variant1.digest &&
        variant1.size === variantBytes.byteLength &&
        variant1.blobKey === `media/public/variants/thumb-256-webp-80/${variant1.digest}.webp`,
      "stored variant digest/key mismatch",
    );
    const originalBlobKey = `media/public/original/${sha256HexBytes(png1)}.png`;
    const originalBytes = await storage.getObject(originalBlobKey);
    check(sha256HexBytes(originalBytes) === sha256HexBytes(png1), "clean original bytes mismatch");
    const quarantineAfter = await storage.headObject(quarantineKey);
    check(!quarantineAfter.exists, "quarantine object was not cleaned after publish");
    const blobRows = await inspector.query<{
      digest: string;
      visibility: string;
      blob_key: string;
      size: number | string;
      state: string;
    }>(
      "SELECT digest, visibility, blob_key, size, state FROM blob WHERE digest IN (?, ?) ORDER BY blob_key",
      [sha256HexBytes(png1), variant1.digest],
    );
    check(
      blobRows.length === 2 &&
        blobRows.every((row) => row.state === "clean" && row.visibility === "public") &&
        blobRows.some(
          (row) =>
            row.digest === sha256HexBytes(png1) &&
            row.blob_key === originalBlobKey &&
            Number(row.size) === png1.length,
        ) &&
        blobRows.some(
          (row) =>
            row.digest === variant1.digest &&
            row.blob_key === variant1.blobKey &&
            Number(row.size) === variant1.size,
        ),
      "clean blob rows mismatch",
    );
    const adminVariant = await rawReq(
      base,
      `/api/v1/assets/${createdAsset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
      { method: "GET", headers: { cookie: ownerCookie } },
    );
    check(
      adminVariant.status === 200 &&
        adminVariant.response.headers.get("content-type") === "image/webp" &&
        sha256HexBytes(adminVariant.bytes) === variant1.digest,
      "admin variant content mismatch",
    );
    const publicVariant = await rawReq(
      base,
      `/api/v1/public/assets/${createdAsset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
      { method: "GET" },
    );
    check(
      publicVariant.status === 200 &&
        publicVariant.response.headers.get("content-type") === "image/webp" &&
        sha256HexBytes(publicVariant.bytes) === variant1.digest,
      "public variant content mismatch",
    );
    const publicAssets = publicAssetListResponseSchema.parse(
      (await req(base, "/api/v1/public/assets")).json,
    );
    check(
      publicAssets.assets.length === 1 &&
        publicAssets.assets[0]?.id === createdAsset.id &&
        publicAssets.assets[0]?.width === 300 &&
        publicAssets.assets[0]?.height === 200 &&
        publicAssets.assets[0]?.variants[0]?.recipe === MEDIA_THUMBNAIL_RECIPE,
      "public asset list mismatch",
    );
    const readyOutbox = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'media.ready' AND aggregate_id = ? ORDER BY stream_sequence",
      [createdAsset.id],
    );
    check(
      readyOutbox.length === 1 &&
        readyOutbox[0]?.trace === finalizeTrace &&
        Number(readyOutbox[0]?.stream_sequence) === 1 &&
        (parseJson(readyOutbox[0]?.payload) as Record<string, unknown>).assetId ===
          createdAsset.id &&
        (parseJson(readyOutbox[0]?.payload) as Record<string, unknown>).versionId === version1Id,
      "media.ready outbox mismatch",
    );
    pass(
      `M04-1 ${dialect}: real PNG uploaded, transformed to 256x171 WebP thumbnail in RustFS and fetched through admin/public routes`,
    );

    // M04-2 oversized or mismatched uploads never become selectable.
    const restrictedAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Restricted file", alt: "Private", visibility: "restricted" },
        })
      ).json,
    ).asset;
    const png2 = makePng(180, 120, 2);
    const jpegLikeUpload = await req(base, `/api/v1/assets/${restrictedAsset.id}/uploads`, {
      method: "POST",
      cookie: ownerCookie,
      body: { filename: "fake.jpg", contentType: "image/jpeg", size: png1.length },
    });
    check(jpegLikeUpload.status === 201, "jpeg-like upload reservation failed");
    const uploadMismatch = uploadResponseSchema.parse(jpegLikeUpload.json).upload;
    const magicMismatch = await rawReq(base, `/api/v1/uploads/${uploadMismatch.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png1,
      headers: { "content-type": "image/jpeg" },
    });
    expectError(magicMismatch, 400, "UPLOAD_INVALID");
    const rejectedRows = await inspector.query<{ state: string; error_code: string }>(
      "SELECT state, error_code FROM upload WHERE id = ?",
      [uploadMismatch.id],
    );
    check(
      rejectedRows[0]?.state === "rejected" &&
        rejectedRows[0]?.error_code === "media_type_mismatch",
      "magic mismatch upload not marked rejected",
    );
    const tooManyBytesUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${restrictedAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "short.png", contentType: "image/png", size: png2.length },
        })
      ).json,
    ).upload;
    const extended = new Uint8Array(png2.length + 1);
    extended.set(png2, 0);
    const sizeMismatch = await rawReq(base, `/api/v1/uploads/${tooManyBytesUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: extended,
      headers: { "content-type": "image/png" },
    });
    expectError(sizeMismatch, 400, "UPLOAD_INVALID");
    const headerMismatchUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${restrictedAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "h.png", contentType: "image/png", size: png2.length },
        })
      ).json,
    ).upload;
    const headerMismatch = await rawReq(
      base,
      `/api/v1/uploads/${headerMismatchUpload.id}/content`,
      {
        method: "PUT",
        cookie: ownerCookie,
        bytes: png2,
        headers: { "content-type": "image/jpeg" },
      },
    );
    expectError(headerMismatch, 400, "UPLOAD_INVALID");
    expectError(
      await req(base, `/api/v1/assets/${restrictedAsset.id}/finalize`, {
        method: "POST",
        cookie: ownerCookie,
        body: { uploadId: uploadMismatch.id, alt: "Should fail" },
      }),
      409,
      "UPLOAD_INVALID",
    );
    const detailRestrictedDraft = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${restrictedAsset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      detailRestrictedDraft.asset.state === "draft" && detailRestrictedDraft.versions.length === 0,
      "rejected uploads made asset selectable",
    );
    const reservedSum = await inspector.query<{ reserved: number | string }>(
      "SELECT COALESCE(SUM(declared_size), 0) AS reserved FROM upload WHERE asset_id = ? AND state IN ('reserved', 'quarantined')",
      [restrictedAsset.id],
    );
    check(Number(reservedSum[0]?.reserved) === 0, "rejected uploads kept quota reservations");
    pass(
      `M04-2 ${dialect}: magic/size/header mismatches were rejected, released reservations and left the asset draft with no versions`,
    );

    // Restricted asset valid upload; public visibility must not expose it.
    const restrictedUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${restrictedAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "private.png", contentType: "image/png", size: png2.length },
        })
      ).json,
    ).upload;
    const restrictedPut = await rawReq(base, `/api/v1/uploads/${restrictedUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png2,
      headers: { "content-type": "image/png" },
    });
    check(restrictedPut.status === 200, "restricted content upload failed");
    const restrictedFinalize = await req(base, `/api/v1/assets/${restrictedAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: restrictedUpload.id, alt: "Private hill" },
    });
    check(restrictedFinalize.status === 202, "restricted finalize failed");
    await runWorkerOnce(workerEnv);
    const detailRestricted = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${restrictedAsset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      detailRestricted.asset.state === "ready" &&
        detailRestricted.versions[0]?.variants.length === 1,
      "restricted asset not ready",
    );
    const restrictedVariant = detailRestricted.versions[0]?.variants[0];
    check(
      restrictedVariant?.blobKey.startsWith("media/restricted/") === true,
      "restricted variant key did not use restricted namespace",
    );
    expectError(
      await req(
        base,
        `/api/v1/public/assets/${restrictedAsset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
      ),
      404,
      "VARIANT_NOT_FOUND",
    );
    const publicAfterRestricted = publicAssetListResponseSchema.parse(
      (await req(base, "/api/v1/public/assets")).json,
    );
    check(
      publicAfterRestricted.assets.every((asset) => asset.id !== restrictedAsset.id),
      "restricted asset appeared in public list",
    );
    // Duplicate digest in a different visibility class gets a distinct blob/key.
    const publicSameBytes = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Public duplicate bytes", visibility: "public" },
        })
      ).json,
    ).asset;
    const publicDupUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${publicSameBytes.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "dup.png", contentType: "image/png", size: png2.length },
        })
      ).json,
    ).upload;
    const dupPut = await rawReq(base, `/api/v1/uploads/${publicDupUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png2,
      headers: { "content-type": "image/png" },
    });
    check(dupPut.status === 200, "duplicate visibility content failed");
    const dupFinalize = await req(base, `/api/v1/assets/${publicSameBytes.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: publicDupUpload.id, alt: "Dup public" },
    });
    check(dupFinalize.status === 202, "duplicate visibility finalize failed");
    await runWorkerOnce(workerEnv);
    const duplicateBlobs = await inspector.query<{ visibility: string; blob_key: string }>(
      "SELECT visibility, blob_key FROM blob WHERE digest = ? ORDER BY visibility",
      [sha256HexBytes(png2)],
    );
    check(
      duplicateBlobs.length === 2 &&
        duplicateBlobs.some(
          (row) => row.visibility === "restricted" && row.blob_key.startsWith("media/restricted/"),
        ) &&
        duplicateBlobs.some(
          (row) => row.visibility === "public" && row.blob_key.startsWith("media/public/"),
        ),
      "duplicate digest was not separated by visibility class",
    );
    pass(
      `M04.A ${dialect}: restricted visibility stays private and duplicate digests are stored separately per visibility class`,
    );

    // M04-3 interrupted transform: pre-existing partial clean/variant objects + worker replay yields one variant.
    const resumeAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Resume asset", visibility: "public" },
        })
      ).json,
    ).asset;
    const png3 = makePng(320, 180, 3);
    const resumeUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${resumeAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "resume.png", contentType: "image/png", size: png3.length },
        })
      ).json,
    ).upload;
    const resumePut = await rawReq(base, `/api/v1/uploads/${resumeUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png3,
      headers: { "content-type": "image/png" },
    });
    check(resumePut.status === 200, "resume content failed");
    const resumeFinalize = await req(base, `/api/v1/assets/${resumeAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: resumeUpload.id, alt: "Resumed" },
    });
    check(resumeFinalize.status === 202, "resume finalize failed");
    const resumeVersionId = assetFinalizeResponseSchema.parse(resumeFinalize.json).versionId;
    // Simulate an interrupted worker that wrote clean original + variant objects before failing to commit DB state.
    const thumb3 = await createMediaThumbnail(png3);
    const png3Digest = sha256HexBytes(png3);
    const thumb3Digest = sha256HexBytes(thumb3.bytes);
    await storage.putObject({
      key: `media/public/original/${png3Digest}.png`,
      bytes: png3,
      contentType: "image/png",
    });
    await storage.putObject({
      key: `media/public/variants/thumb-256-webp-80/${thumb3Digest}.webp`,
      bytes: thumb3.bytes,
      contentType: "image/webp",
    });
    await runWorkerOnce(workerEnv);
    const resumeVariants = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM variant WHERE version_id = ? AND recipe = ?",
      [resumeVersionId, MEDIA_THUMBNAIL_RECIPE],
    );
    const resumeOutbox = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'media.ready' AND aggregate_id = ?",
      [resumeAsset.id],
    );
    check(
      Number(resumeVariants[0]?.count) === 1 && Number(resumeOutbox[0]?.count) === 1,
      "resumed transform produced duplicate variant or ready event",
    );
    await runWorkerOnce(workerEnv);
    const resumeVariantsAfterRestart = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM variant WHERE version_id = ? AND recipe = ?",
      [resumeVersionId, MEDIA_THUMBNAIL_RECIPE],
    );
    const resumeOutboxAfterRestart = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'media.ready' AND aggregate_id = ?",
      [resumeAsset.id],
    );
    check(
      Number(resumeVariantsAfterRestart[0]?.count) === 1 &&
        Number(resumeOutboxAfterRestart[0]?.count) === 1,
      "worker restart duplicated variant/outbox entries",
    );
    // Real worker failure/retry with temporary storage outage, then restart with healthy storage.
    const retryAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Retry asset", visibility: "public" },
        })
      ).json,
    ).asset;
    const png4 = makePng(200, 150, 4);
    const retryUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${retryAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "retry.png", contentType: "image/png", size: png4.length },
        })
      ).json,
    ).upload;
    const retryPut = await rawReq(base, `/api/v1/uploads/${retryUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png4,
      headers: { "content-type": "image/png" },
    });
    check(retryPut.status === 200, "retry content failed");
    const retryFinalize = await req(base, `/api/v1/assets/${retryAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: retryUpload.id, alt: "Retry hill" },
    });
    check(retryFinalize.status === 202, "retry finalize failed");
    const retryVersionId = assetFinalizeResponseSchema.parse(retryFinalize.json).versionId;
    await runWorkerOnce({ ...workerEnv, S3_ENDPOINT: "http://127.0.0.1:1" });
    const retryJobState = await inspector.query<{ state: string; attempt: number | string }>(
      "SELECT state, attempt FROM job WHERE dedupe_key = ?",
      [`media.process:${retryUpload.id}`],
    );
    const retryDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${retryAsset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      retryJobState[0]?.state === "pending" &&
        Number(retryJobState[0]?.attempt) === 1 &&
        retryDetail.asset.state === "processing" &&
        retryDetail.versions[0]?.variants.length === 0,
      "failed transform retry state mismatch",
    );
    const failureAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'media.process_failed' AND target_key = ?",
      [`upload:${retryUpload.id}`],
    );
    check(Number(failureAudit[0]?.count) === 1, "media transform failure audit missing");
    await new Promise((resolve) => setTimeout(resolve, 1150));
    await runWorkerOnce(workerEnv);
    const retryJobDone = await inspector.query<{ state: string }>(
      "SELECT state FROM job WHERE dedupe_key = ?",
      [`media.process:${retryUpload.id}`],
    );
    const retryVariants = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM variant WHERE version_id = ? AND recipe = ?",
      [retryVersionId, MEDIA_THUMBNAIL_RECIPE],
    );
    check(
      retryJobDone[0]?.state === "completed" && Number(retryVariants[0]?.count) === 1,
      "retried transform did not complete once after worker restart",
    );
    pass(
      `M04-3 ${dialect}: partial transform objects and failed storage attempt recovered after worker restart with one ready variant per recipe`,
    );

    // Replacement creates a new version and retains old bytes/variants.
    const png5 = makePng(400, 100, 5);
    const replaceUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${createdAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "replace.png", contentType: "image/png", size: png5.length },
        })
      ).json,
    ).upload;
    const replacePut = await rawReq(base, `/api/v1/uploads/${replaceUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png5,
      headers: { "content-type": "image/png" },
    });
    check(replacePut.status === 200, "replacement content failed");
    const replaceFinalize = await req(base, `/api/v1/assets/${createdAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: replaceUpload.id, alt: "Hero hill v2" },
    });
    check(replaceFinalize.status === 202, "replacement finalize failed");
    const version2Id = assetFinalizeResponseSchema.parse(replaceFinalize.json).versionId;
    check(version2Id !== version1Id, "replacement reused version id");
    await runWorkerOnce(workerEnv);
    const detailTwoVersions = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${createdAsset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      detailTwoVersions.asset.state === "ready" &&
        detailTwoVersions.asset.currentVersionId === version2Id &&
        detailTwoVersions.asset.alt === "Hero hill v2" &&
        detailTwoVersions.versions.length === 2 &&
        detailTwoVersions.versions[0]?.id === version1Id &&
        detailTwoVersions.versions[1]?.id === version2Id &&
        detailTwoVersions.versions[0]?.variants.length === 1 &&
        detailTwoVersions.versions[1]?.variants.length === 1,
      "replacement version history mismatch",
    );
    const oldVariant = detailTwoVersions.versions[0]?.variants[0];
    const newVariant = detailTwoVersions.versions[1]?.variants[0];
    check(oldVariant !== undefined && newVariant !== undefined, "replacement variants missing");
    check(oldVariant.digest !== newVariant.digest, "replacement variant digest unchanged");
    const oldVariantBytes = await storage.getObject(oldVariant.blobKey);
    check(
      sha256HexBytes(oldVariantBytes) === oldVariant.digest,
      "old version bytes missing after replacement",
    );
    const oldVariantContent = await rawReq(
      base,
      `/api/v1/assets/${createdAsset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content?versionId=${encodeURIComponent(version1Id)}`,
      { method: "GET", headers: { cookie: ownerCookie } },
    );
    check(
      oldVariantContent.status === 200 &&
        sha256HexBytes(oldVariantContent.bytes) === oldVariant.digest,
      "old version content not retrievable after replacement",
    );
    const readyOutboxAfterReplace = await inspector.query<{
      payload: unknown;
      stream_sequence: number | string;
    }>(
      "SELECT payload, stream_sequence FROM outbox WHERE event_type = 'media.ready' AND aggregate_id = ? ORDER BY stream_sequence",
      [createdAsset.id],
    );
    check(
      readyOutboxAfterReplace.length === 2 &&
        Number(readyOutboxAfterReplace[0]?.stream_sequence) === 1 &&
        Number(readyOutboxAfterReplace[1]?.stream_sequence) === 2 &&
        (parseJson(readyOutboxAfterReplace[1]?.payload) as Record<string, unknown>).versionId ===
          version2Id,
      "replacement media.ready events mismatch",
    );
    pass(
      `M04.A ${dialect}: replacing an asset created a second version and retained old bytes/variant with ordered ready events`,
    );

    // Audit privacy and event traceability.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'asset.%' OR action LIKE 'upload.%' OR action LIKE 'media.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      auditRows.some((row) => row.action === "asset.created") &&
        auditRows.some((row) => row.action === "upload.created") &&
        auditRows.some((row) => row.action === "upload.quarantined") &&
        auditRows.some((row) => row.action === "upload.rejected") &&
        auditRows.some((row) => row.action === "media.finalize_requested") &&
        auditRows.some((row) => row.action === "media.ready") &&
        auditRows.some(
          (row) => row.action === "media.finalize_requested" && row.trace === finalizeTrace,
        ) &&
        auditRows.some((row) => row.action === "media.ready" && row.trace === finalizeTrace),
      "media audit trail/traces missing",
    );
    check(
      !auditText.includes("Hero banner") &&
        !auditText.includes("hero,banner") &&
        !auditText.includes("base64") &&
        !auditText.includes("contentType"),
      "media audit leaked title/tags/bytes or forbidden content key",
    );
    const auditWithForbiddenKeys = auditRows.filter((row) => {
      const text = JSON.stringify(parseJson(row.change)) ?? "";
      return /"content"\s*:|"body"\s*:/.test(text);
    });
    check(auditWithForbiddenKeys.length === 0, "media audit recorded content/body keys");
    pass(
      `M04.A ${dialect}: media audit/outbox traces match requests and redact titles, tags, bytes and content keys`,
    );

    // Persistence across server reload and quota rejection under reduced quota.
    await server.stop();
    server = await startServer({ ...serverEnv, STORAGE_QUOTA_BYTES: "100" }, port);
    base = server.baseUrl;
    const reloadedDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${createdAsset.id}`, { cookie: ownerCookie })).json,
    );
    const reloadedPublicVariant = await rawReq(
      base,
      `/api/v1/public/assets/${createdAsset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
      { method: "GET" },
    );
    check(
      reloadedDetail.asset.state === "ready" &&
        reloadedDetail.versions.length === 2 &&
        reloadedDetail.versions[1]?.variants[0]?.digest === newVariant.digest &&
        reloadedPublicVariant.status === 200 &&
        sha256HexBytes(reloadedPublicVariant.bytes) === newVariant.digest,
      "media state did not persist after server restart",
    );
    expectError(
      await req(base, `/api/v1/assets/${createdAsset.id}/uploads`, {
        method: "POST",
        cookie: ownerCookie,
        body: { filename: "quota.png", contentType: "image/png", size: png1.length },
      }),
      409,
      "STORAGE_QUOTA_EXCEEDED",
    );
    const quotaAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'upload.quota_rejected'",
    );
    check(Number(quotaAudit[0]?.count) === 1, "quota rejection audit missing");
    const uploadCounts = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM upload GROUP BY state ORDER BY state",
    );
    const countByState = new Map(uploadCounts.map((row) => [row.state, Number(row.count)]));
    check(
      (countByState.get("rejected") ?? 0) === 3 &&
        (countByState.get("finalized") ?? 0) === 6 &&
        (countByState.get("reserved") ?? 0) === 0,
      `upload state counts mismatch: ${JSON.stringify([...countByState])}`,
    );
    pass(
      `M04.A ${dialect}: assets/versions/variants persisted across reload and reduced storage quota rejected new reservations`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

await storage.ensureBucket();
try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M04.A checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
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
