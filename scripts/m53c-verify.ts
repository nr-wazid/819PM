#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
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
  crmIntakeResponseSchema,
  documentChecklistCreateResponseSchema,
  documentChecklistResponseSchema,
  documentGrantCreateResponseSchema,
  documentVersionReviewResponseSchema,
  portalDocumentsResponseSchema,
  portalDocumentUploadResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalSharedDocumentsResponseSchema,
  publicAssetListResponseSchema,
  uploadResponseSchema,
} from "@sbp/contracts";
import {
  createObjectStorage,
  documentObjectKey,
  MEDIA_THUMBNAIL_RECIPE,
  mediaOriginalObjectKey,
  mediaVariantObjectKey,
  quarantineObjectKey,
  sha256HexBytes,
} from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M53C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const MAX_UPLOAD_BYTES = 256 * 1024;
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
function parseJson<T = Record<string, unknown>>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}
function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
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
  const convert = (sqlText: string) => {
    let index = 0;
    return sqlText.replaceAll("?", () => `$${++index}`);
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
  const { spawn } = await import("node:child_process");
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
  check(parsed.success && parsed.data.code === code, `expected ${code}, got ${result.text}`);
}
function runWorker(env: Record<string, string>, extraEnv: Record<string, string> = {}): void {
  const args = [WORKER_ENTRY, "--once", `--worker-id=m53c-worker-${process.pid}`];
  if (env.DB_DIALECT === "postgres") {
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
      ...extraEnv,
    },
    encoding: "utf8",
    timeout: 60_000,
  });
  check(
    result.status === 0,
    `worker failed (${result.status}): ${result.stderr.slice(0, 500)} ${result.stdout.slice(-400)}`,
  );
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m53c-"));
const cleanupPaths: string[] = [];
const storage = createObjectStorage({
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
    const path = join(workDir, "m53c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m53c_${process.pid}`;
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
  const claimToken = `m53c-claim-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m53c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
    MEDIA_MAX_UPLOAD_BYTES: String(MAX_UPLOAD_BYTES),
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(serverEnv, port);
  const base = server.baseUrl;
  try {
    const adminMediaPage = await req(base, "/admin/media");
    check(
      adminMediaPage.status === 200 && adminMediaPage.text.includes("Media library"),
      `admin media page missing: ${adminMediaPage.status}`,
    );
    const publicMediaPage = await req(base, "/media");
    check(
      publicMediaPage.status === 200 && publicMediaPage.text.includes("Public media"),
      `public media page missing: ${publicMediaPage.status}`,
    );
    const adminDocumentsPage = await req(base, "/admin/documents");
    check(
      adminDocumentsPage.status === 200 &&
        adminDocumentsPage.text.includes("Documents and checklists"),
      `admin documents page missing: ${adminDocumentsPage.status}`,
    );
    const portalDocumentsPage = await req(base, "/portal/documents");
    check(
      portalDocumentsPage.status === 200 && portalDocumentsPage.text.includes("Document checklist"),
      `portal documents page missing: ${portalDocumentsPage.status}`,
    );

    const ownerEmail = `owner-m53c-${dialect}@example.test`;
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
    const ownerCookie = cookieHeader(ownerSignIn.response);

    async function makeUser(label: string) {
      const email = `${label}-m53c-${dialect}@example.test`;
      const signUp = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `User ${label}` },
      });
      check(signUp.status === 200, `${label} sign-up failed: ${signUp.text}`);
      const user = (signUp.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} user id missing`);
      return { id: user.id, email, cookie: cookieHeader(signUp.response) };
    }
    const staff = await makeUser("staff");
    const customerA = await makeUser("customer-a");
    const customerB = await makeUser("customer-b");
    const docRole = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "doc_reviewer",
        rules: [{ ability: "documents.review", scope: "installation" }],
      },
    });
    check(docRole.status === 200, `documents role failed: ${docRole.text}`);
    const docRoleGrant = await req(base, "/api/v1/roles/doc_reviewer/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staff.id, scopeKey: "installation", enabled: true },
    });
    check(docRoleGrant.status === 200, `documents role grant failed: ${docRoleGrant.text}`);
    for (const customer of [customerA, customerB]) {
      const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: customer.id, scopeKey: "self", enabled: true },
      });
      check(portalGrant.status === 200, `portal grant failed: ${portalGrant.text}`);
    }

    // ---------------- M04 media upload policy and quarantine ----------------
    const mainAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Policy hero", alt: "Policy hero image", visibility: "public" },
        })
      ).json,
    ).asset;

    expectError(
      await req(base, `/api/v1/assets/${mainAsset.id}/uploads`, {
        method: "POST",
        cookie: ownerCookie,
        body: { filename: "unsafe.html", contentType: "text/html", size: 10 },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/assets/${mainAsset.id}/uploads`, {
        method: "POST",
        cookie: ownerCookie,
        body: { filename: "huge.png", contentType: "image/png", size: MAX_UPLOAD_BYTES + 1 },
      }),
      413,
      "UPLOAD_TOO_LARGE",
    );
    const uploadsAfterReservationRejections = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM upload",
    );
    check(
      Number(uploadsAfterReservationRejections[0]?.count) === 0,
      "policy-rejected reservations created upload rows",
    );
    const oversizedAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'upload.rejected'",
    );
    check(
      oversizedAudit.length === 1 &&
        parseJson(oversizedAudit[0]?.change).policy === "media_public" &&
        parseJson(oversizedAudit[0]?.change).errorCode === "upload_too_large",
      `oversized reservation policy audit mismatch: ${JSON.stringify(oversizedAudit)}`,
    );

    const fakePng = new TextEncoder().encode("%PDF-1.4 not really a png");
    const mismatchUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${mainAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: {
            filename: "mismatch.png",
            contentType: "image/png",
            size: fakePng.length,
          },
        })
      ).json,
    ).upload;
    const mismatchPut = await rawReq(base, `/api/v1/uploads/${mismatchUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: fakePng,
      headers: { "content-type": "image/png" },
    });
    expectError(mismatchPut, 400, "UPLOAD_INVALID");
    const mismatchRow = await inspector.query<{ state: string; error_code: string }>(
      "SELECT state, error_code FROM upload WHERE id = ?",
      [mismatchUpload.id],
    );
    const mismatchCounts = await inspector.query<{
      versions: number | string;
      blobs: number | string;
      audits: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM asset_version) AS versions, (SELECT COUNT(*) FROM blob) AS blobs, (SELECT COUNT(*) FROM audit WHERE action = 'upload.rejected') AS audits",
    );
    check(
      mismatchRow[0]?.state === "rejected" &&
        mismatchRow[0]?.error_code === "media_type_mismatch" &&
        Number(mismatchCounts[0]?.versions) === 0 &&
        Number(mismatchCounts[0]?.blobs) === 0 &&
        Number(mismatchCounts[0]?.audits) === 2,
      `mismatched media upload policy mismatch: ${JSON.stringify({ mismatchRow, mismatchCounts })}`,
    );
    const mismatchPublic = await req(base, "/api/v1/public/assets");
    check(
      publicAssetListResponseSchema.parse(mismatchPublic.json).assets.length === 0,
      "rejected media became publicly selectable",
    );
    pass(
      `M53.C policy ${dialect}: shared upload policy rejected disallowed, oversized and mismatched M04 uploads before selectable rows or public URLs`,
    );

    const png1 = makePng(120, 80, 7);
    const niceUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${mainAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "hero.png", contentType: "image/png", size: png1.length },
        })
      ).json,
    ).upload;
    const quarantineKey = quarantineObjectKey(niceUpload.id);
    const quarantineRows = await inspector.query<{ quarantine_key: string; state: string }>(
      "SELECT quarantine_key, state FROM upload WHERE id = ?",
      [niceUpload.id],
    );
    check(
      quarantineRows[0]?.quarantine_key === quarantineKey &&
        quarantineKey === `quarantine/${niceUpload.id}`,
      "upload quarantine key is not derived by the upload policy",
    );
    const put1 = await rawReq(base, `/api/v1/uploads/${niceUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png1,
      headers: { "content-type": "image/png" },
    });
    check(put1.status === 200, `valid media content failed: ${put1.text}`);
    const quarantinedUpload = uploadResponseSchema.parse(put1.json).upload;
    check(
      quarantinedUpload.state === "quarantined" &&
        quarantinedUpload.digest === sha256HexBytes(png1),
      "valid upload did not enter quarantine with digest",
    );
    const quarantinedObject = await storage.getObject(quarantineKey);
    check(bytesEqual(quarantinedObject, png1), "quarantine object bytes mismatch");
    const publicBeforeFinalize = await req(base, "/api/v1/public/assets");
    check(
      publicAssetListResponseSchema.parse(publicBeforeFinalize.json).assets.length === 0,
      "quarantined upload listed publicly before finalize",
    );
    expectError(
      await req(base, `/api/v1/public/assets/${mainAsset.id}/content`),
      404,
      "ASSET_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/public/assets/${mainAsset.id}/variants/thumb:256:webp:80/content`),
      404,
      "VARIANT_NOT_FOUND",
    );

    const finalize = await req(base, `/api/v1/assets/${mainAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: niceUpload.id, alt: "Policy hero processed" },
    });
    check(finalize.status === 202, `media finalize failed: ${finalize.text}`);
    const version1Id = assetFinalizeResponseSchema.parse(finalize.json).versionId;
    const processingRows = await inspector.query<{
      asset_state: string;
      blob_state: string;
      blob_key: string;
      version_count: number | string;
    }>(
      "SELECT a.state AS asset_state, b.state AS blob_state, b.blob_key, (SELECT COUNT(*) FROM asset_version WHERE asset_id = a.id) AS version_count FROM asset a JOIN asset_version v ON v.asset_id = a.id JOIN blob b ON b.id = v.blob_id WHERE a.id = ?",
      [mainAsset.id],
    );
    check(
      processingRows.length === 1 &&
        processingRows[0]?.asset_state === "processing" &&
        processingRows[0]?.blob_state === "quarantined" &&
        processingRows[0]?.blob_key === quarantineKey &&
        Number(processingRows[0]?.version_count) === 1,
      `processing media quarantine rows mismatch: ${JSON.stringify(processingRows)}`,
    );
    const detailProcessing = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${mainAsset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      detailProcessing.asset.state === "processing" &&
        detailProcessing.versions.length === 1 &&
        detailProcessing.versions[0]?.id === version1Id &&
        detailProcessing.versions[0]?.contentAvailable === false &&
        detailProcessing.versions[0]?.variants.length === 0,
      `processing media detail exposed preview availability: ${JSON.stringify(detailProcessing)}`,
    );
    expectError(
      await req(base, `/api/v1/public/assets/${mainAsset.id}/content`),
      404,
      "ASSET_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/public/assets/${mainAsset.id}/variants/thumb:256:webp:80/content`),
      404,
      "VARIANT_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/assets/${mainAsset.id}/content`, { cookie: ownerCookie }),
      409,
      "ASSET_NOT_READY",
    );
    expectError(
      await req(base, `/api/v1/assets/${mainAsset.id}/variants/thumb:256:webp:80/content`, {
        cookie: ownerCookie,
      }),
      404,
      "VARIANT_NOT_FOUND",
    );

    runWorker(serverEnv, { S3_ENDPOINT: "http://127.0.0.1:1" });
    const failedJob = await inspector.query<{ state: string; attempt: number | string }>(
      "SELECT state, attempt FROM job WHERE dedupe_key = ?",
      [`media.process:${niceUpload.id}`],
    );
    check(
      failedJob[0]?.state === "pending" && Number(failedJob[0]?.attempt) === 1,
      `outage media job mismatch: ${JSON.stringify(failedJob)}`,
    );
    const afterOutage = await inspector.query<{ state: string; blob_state: string }>(
      "SELECT a.state, b.state AS blob_state FROM asset a JOIN asset_version v ON v.asset_id = a.id JOIN blob b ON b.id = v.blob_id WHERE a.id = ?",
      [mainAsset.id],
    );
    check(
      afterOutage[0]?.state === "processing" && afterOutage[0]?.blob_state === "quarantined",
      "outage published quarantined media",
    );
    expectError(
      await req(base, `/api/v1/assets/${mainAsset.id}/content`, { cookie: ownerCookie }),
      409,
      "ASSET_NOT_READY",
    );
    expectError(
      await req(base, `/api/v1/public/assets/${mainAsset.id}/content`),
      404,
      "ASSET_NOT_FOUND",
    );
    await inspector.run("UPDATE job SET due_at = ? WHERE dedupe_key = ?", [
      Date.now() - 1000,
      `media.process:${niceUpload.id}`,
    ]);
    runWorker(serverEnv);
    const readyRows = await inspector.query<{
      asset_state: string;
      blob_state: string;
      blob_key: string;
      job_state: string;
    }>(
      "SELECT a.state AS asset_state, b.state AS blob_state, b.blob_key, (SELECT state FROM job WHERE dedupe_key = ?) AS job_state FROM asset a JOIN asset_version v ON v.asset_id = a.id JOIN blob b ON b.id = v.blob_id WHERE a.id = ?",
      [`media.process:${niceUpload.id}`, mainAsset.id],
    );
    const png1Digest = sha256HexBytes(png1);
    const expectedOriginalKey = mediaOriginalObjectKey({
      policy: "media_public",
      digest: png1Digest,
      contentType: "image/png",
    });
    check(
      readyRows[0]?.asset_state === "ready" &&
        readyRows[0]?.blob_state === "clean" &&
        readyRows[0]?.blob_key === expectedOriginalKey &&
        readyRows[0]?.job_state === "completed",
      `clean media persistence mismatch: ${JSON.stringify(readyRows)}`,
    );
    const quarantineAfter = await storage.headObject(quarantineKey);
    check(!quarantineAfter.exists, "quarantine object survived clean publication");
    const detailReady = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${mainAsset.id}`, { cookie: ownerCookie })).json,
    );
    const readiness = detailReady.versions[0]?.variants[0];
    check(
      detailReady.versions[0]?.contentAvailable === true &&
        readiness !== undefined &&
        readiness.recipe === MEDIA_THUMBNAIL_RECIPE &&
        readiness.blobKey ===
          mediaVariantObjectKey({
            policy: "media_public",
            recipe: MEDIA_THUMBNAIL_RECIPE,
            digest: readiness.digest,
          }),
      `ready media detail mismatch: ${JSON.stringify(detailReady)}`,
    );
    const publicAfterReady = publicAssetListResponseSchema.parse(
      (await req(base, "/api/v1/public/assets")).json,
    );
    check(
      publicAfterReady.assets.length === 1 &&
        publicAfterReady.assets[0]?.id === mainAsset.id &&
        publicAfterReady.assets[0]?.contentPath ===
          `/api/v1/public/assets/${mainAsset.id}/content` &&
        publicAfterReady.assets[0]?.variants[0]?.contentPath ===
          `/api/v1/public/assets/${mainAsset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content` &&
        !(await req(base, "/api/v1/public/assets")).text.includes("quarantine"),
      `public media URL projection mismatch: ${JSON.stringify(publicAfterReady)}`,
    );
    const publicContent = await rawReq(base, publicAfterReady.assets[0]?.contentPath ?? "", {
      method: "GET",
    });
    const publicVariant = await rawReq(
      base,
      publicAfterReady.assets[0]?.variants[0]?.contentPath ?? "",
      { method: "GET" },
    );
    const staffContent = await rawReq(base, `/api/v1/assets/${mainAsset.id}/content`, {
      method: "GET",
      cookie: ownerCookie,
    });
    const staffVariant = await rawReq(
      base,
      `/api/v1/assets/${mainAsset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
      { method: "GET", cookie: ownerCookie },
    );
    check(
      publicContent.status === 200 &&
        bytesEqual(publicContent.bytes, png1) &&
        staffContent.status === 200 &&
        bytesEqual(staffContent.bytes, png1) &&
        publicVariant.status === 200 &&
        publicVariant.response.headers.get("content-type") === "image/webp" &&
        staffVariant.status === 200 &&
        bytesEqual(publicVariant.bytes, staffVariant.bytes),
      "clean media bytes were not served consistently",
    );
    pass(
      `M53.C M04 ${dialect}: quarantined and processing media had no public listing, URL or staff preview through outage/retry until inspection produced clean outputs`,
    );

    // Tamper clean state back to quarantine to prove every read path enforces the policy.
    await inspector.run(
      "UPDATE blob SET state = 'quarantined' WHERE digest = ? AND visibility = ?",
      [png1Digest, "public"],
    );
    const detailTampered = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${mainAsset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      detailTampered.versions[0]?.contentAvailable === false,
      "tampered quarantined media still reported preview available",
    );
    check(
      publicAssetListResponseSchema.parse((await req(base, "/api/v1/public/assets")).json).assets
        .length === 0,
      "tampered quarantined media kept public listing",
    );
    expectError(
      await req(base, `/api/v1/public/assets/${mainAsset.id}/content`),
      404,
      "ASSET_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/public/assets/${mainAsset.id}/variants/thumb:256:webp:80/content`),
      404,
      "VARIANT_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/assets/${mainAsset.id}/content`, { cookie: ownerCookie }),
      409,
      "ASSET_NOT_READY",
    );
    expectError(
      await req(base, `/api/v1/assets/${mainAsset.id}/variants/thumb:256:webp:80/content`, {
        cookie: ownerCookie,
      }),
      409,
      "ASSET_NOT_READY",
    );
    await inspector.run("UPDATE blob SET state = 'clean' WHERE digest = ? AND visibility = ?", [
      png1Digest,
      "public",
    ]);
    await inspector.run(
      "UPDATE blob SET state = 'quarantined' WHERE digest = ? AND visibility = ?",
      [readiness.digest, "public"],
    );
    const publicVariantTampered = publicAssetListResponseSchema.parse(
      (await req(base, "/api/v1/public/assets")).json,
    );
    check(
      publicVariantTampered.assets.length === 1 &&
        publicVariantTampered.assets[0]?.variants.length === 0 &&
        publicVariantTampered.assets[0]?.contentPath ===
          `/api/v1/public/assets/${mainAsset.id}/content`,
      `tampered quarantined variant kept public URL: ${JSON.stringify(publicVariantTampered)}`,
    );
    expectError(
      await req(base, `/api/v1/public/assets/${mainAsset.id}/variants/thumb:256:webp:80/content`),
      404,
      "VARIANT_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/assets/${mainAsset.id}/variants/thumb:256:webp:80/content`, {
        cookie: ownerCookie,
      }),
      409,
      "ASSET_NOT_READY",
    );
    await inspector.run("UPDATE blob SET state = 'clean' WHERE digest = ? AND visibility = ?", [
      readiness.digest,
      "public",
    ]);

    const restrictedAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Restricted policy asset", visibility: "restricted" },
        })
      ).json,
    ).asset;
    const png2 = makePng(96, 64, 19);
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
    check(restrictedPut.status === 200, `restricted content failed: ${restrictedPut.text}`);
    const restrictedFinalize = await req(base, `/api/v1/assets/${restrictedAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: restrictedUpload.id, alt: "Restricted processed" },
    });
    check(
      restrictedFinalize.status === 202,
      `restricted finalize failed: ${restrictedFinalize.text}`,
    );
    runWorker(serverEnv);
    const restrictedDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${restrictedAsset.id}`, { cookie: ownerCookie })).json,
    );
    const restrictedVariant = restrictedDetail.versions[0]?.variants[0];
    check(
      restrictedDetail.asset.state === "ready" &&
        restrictedDetail.versions[0]?.contentAvailable === true &&
        restrictedVariant?.blobKey.startsWith("media/restricted/") === true &&
        publicAssetListResponseSchema
          .parse((await req(base, "/api/v1/public/assets")).json)
          .assets.every((asset) => asset.id !== restrictedAsset.id),
      "restricted media policy projection mismatch",
    );
    expectError(
      await req(base, `/api/v1/public/assets/${restrictedAsset.id}/content`),
      404,
      "ASSET_NOT_FOUND",
    );
    expectError(
      await req(
        base,
        `/api/v1/public/assets/${restrictedAsset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
      ),
      404,
      "VARIANT_NOT_FOUND",
    );
    const restrictedStaff = await rawReq(base, `/api/v1/assets/${restrictedAsset.id}/content`, {
      method: "GET",
      cookie: ownerCookie,
    });
    check(
      restrictedStaff.status === 200 && bytesEqual(restrictedStaff.bytes, png2),
      "clean restricted media was not served to media.write staff",
    );
    pass(
      `M53.C M04 ${dialect}: clean public/restricted media served verified bytes and quarantined blob/variant tampering removed public URL and preview access`,
    );

    // ---------------- M38 private document upload policy and quarantine ----------------
    async function intake(label: string, email: string) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Policy client ${label}`,
          verifiedSubject: email,
          channels: [{ kind: "email", value: email }],
          source: "reception",
          activity: { sourceKey: `m53c-contact-${label}-${dialect}`, kind: "phone_enquiry" },
        },
      });
      check(response.status === 201, `contact ${label} failed: ${response.text}`);
      return crmIntakeResponseSchema.parse(response.json).contact;
    }
    const contactA = await intake("A", customerA.email);
    const contactB = await intake("B", customerB.email);
    async function claimPortal(contactId: string, customer: { cookie: string }) {
      const inviteResponse = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
      });
      check(inviteResponse.status === 201, `invite failed: ${inviteResponse.text}`);
      const invite = portalInviteCreateResponseSchema.parse(inviteResponse.json);
      const claimResponse = await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie: customer.cookie,
        body: { actionToken: invite.actionToken },
      });
      check(claimResponse.status === 201, `portal claim failed: ${claimResponse.text}`);
      return portalLinkClaimResponseSchema.parse(claimResponse.json).link;
    }
    await claimPortal(contactA.id, customerA);
    await claimPortal(contactB.id, customerB);

    const checklistResponse = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: staff.cookie,
      body: {
        contactId: contactA.id,
        ownerUserId: staff.id,
        dueAt: Date.now() + 24 * 60 * 60_000,
        items: [
          {
            label: "Policy passport",
            required: true,
            allowedTypes: ["application/pdf", "image/png"],
          },
          { label: "Optional identity photo", required: false, allowedTypes: ["image/png"] },
        ],
      },
    });
    check(checklistResponse.status === 201, `checklist create failed: ${checklistResponse.text}`);
    const checklist = documentChecklistCreateResponseSchema.parse(checklistResponse.json).checklist;
    const requiredItem = checklist.items.find((item) => item.label === "Policy passport");
    const optionalItem = checklist.items.find((item) => item.label === "Optional identity photo");
    check(requiredItem !== undefined && optionalItem !== undefined, "document items missing");
    const uploadUrl = `/api/v1/portal/document-items/${requiredItem.id}/versions`;
    const pdfV1 = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Policy (${dialect}-v1) >>\nendobj\n%%EOF\n`,
    );
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const wrongType = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "text/plain",
        "x-document-filename": encodeURIComponent("note.txt"),
      },
      bytes: pdfV1,
    });
    expectError(wrongType, 400, "DOCUMENT_TYPE_NOT_ALLOWED");
    const mismatched = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("mismatch.pdf"),
      },
      bytes: jpegBytes,
    });
    expectError(mismatched, 400, "INVALID_DOCUMENT");
    const oversizedBytes = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    oversizedBytes.set(new TextEncoder().encode("%PDF-"), 0);
    const oversized = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("oversized.pdf"),
      },
      bytes: oversizedBytes,
    });
    expectError(oversized, 400, "DOCUMENT_TOO_LARGE");
    const unsafeName = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("../escape.pdf"),
      },
      bytes: pdfV1,
    });
    expectError(unsafeName, 400, "INVALID_REQUEST");
    const afterInvalidDocuments = await inspector.query<{
      versions: number | string;
      audits: number | string;
      jobs: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM document_version) AS versions, (SELECT COUNT(*) FROM audit WHERE action = 'document.version_uploaded') AS audits, (SELECT COUNT(*) FROM job WHERE kind = 'document.scan') AS jobs",
    );
    check(
      Number(afterInvalidDocuments[0]?.versions) === 0 &&
        Number(afterInvalidDocuments[0]?.audits) === 0 &&
        Number(afterInvalidDocuments[0]?.jobs) === 0,
      `invalid document uploads created rows: ${JSON.stringify(afterInvalidDocuments)}`,
    );
    pass(
      `M53.C M38 ${dialect}: disallowed, oversized, unsafe-name and mismatched document uploads created no versions, jobs or audit URLs`,
    );

    const validDocument = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("passport-scan.pdf"),
      },
      bytes: pdfV1,
    });
    check(validDocument.status === 201, `valid document upload failed: ${validDocument.text}`);
    const uploadedV1 = portalDocumentUploadResponseSchema.parse(validDocument.json);
    const version1 = uploadedV1.version;
    const v1Digest = sha256HexBytes(pdfV1);
    const v1Rows = await inspector.query<{
      state: string;
      blob_key: string;
      digest: string;
      item_state: string;
      job_state: string;
    }>(
      "SELECT v.state, v.blob_key, v.digest, i.state AS item_state, (SELECT state FROM job WHERE dedupe_key = ?) AS job_state FROM document_version v JOIN document_item i ON i.id = v.item_id WHERE v.id = ?",
      [`document.scan:${version1.id}`, version1.id],
    );
    check(
      uploadedV1.itemState === "quarantined" &&
        version1.state === "quarantined" &&
        v1Rows[0]?.state === "quarantined" &&
        v1Rows[0]?.item_state === "quarantined" &&
        v1Rows[0]?.job_state === "pending" &&
        v1Rows[0]?.blob_key === documentObjectKey(version1.id, v1Digest) &&
        v1Rows[0]?.digest === v1Digest,
      `quarantined document persistence mismatch: ${JSON.stringify({ uploadedV1, v1Rows })}`,
    );
    const storedV1 = await storage.getObject(v1Rows[0]?.blob_key ?? "");
    check(bytesEqual(storedV1, pdfV1), "stored private document bytes mismatch");
    const portalQuarantinedResponse = await req(base, "/api/v1/portal/documents", {
      cookie: customerA.cookie,
    });
    const portalQuarantined = portalDocumentsResponseSchema.parse(portalQuarantinedResponse.json);
    const quarantinedView = portalQuarantined.checklists[0]?.items[0]?.versions[0];
    check(
      quarantinedView?.state === "quarantined" &&
        quarantinedView.canDownload === false &&
        quarantinedView.canSign === false &&
        !portalQuarantinedResponse.text.includes("/download") &&
        !portalQuarantinedResponse.text.includes("http"),
      `quarantined portal document exposed preview/download: ${portalQuarantinedResponse.text}`,
    );
    const staffChecklistQuarantined = documentChecklistResponseSchema.parse(
      (await req(base, `/api/v1/document-checklists/${checklist.id}`, { cookie: staff.cookie }))
        .json,
    );
    check(
      staffChecklistQuarantined.checklist.items[0]?.versions[0]?.state === "quarantined" &&
        !JSON.stringify(staffChecklistQuarantined).includes("/download"),
      "staff checklist exposed quarantined document URL",
    );
    const publicDocumentRoute = await req(
      base,
      `/api/v1/public/document-versions/${version1.id}/download`,
    );
    expectError(publicDocumentRoute, 404, "NOT_FOUND");
    const publicDocumentsRoute = await req(base, "/api/v1/public/documents");
    expectError(publicDocumentsRoute, 404, "NOT_FOUND");
    const staffQuarantinedDownload = await rawReq(
      base,
      `/api/v1/document-versions/${version1.id}/download`,
      { method: "GET", cookie: staff.cookie },
    );
    expectError(staffQuarantinedDownload, 409, "DOCUMENT_VERSION_QUARANTINED");
    const portalQuarantinedDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${version1.id}/download`,
      { method: "GET", cookie: customerA.cookie },
    );
    expectError(portalQuarantinedDownload, 409, "DOCUMENT_VERSION_QUARANTINED");
    expectError(
      await req(base, `/api/v1/document-versions/${version1.id}/grants`, {
        method: "POST",
        cookie: staff.cookie,
        body: { subject: `contact:${contactA.id}`, expiresAt: Date.now() + 60 * 60_000 },
      }),
      409,
      "DOCUMENT_VERSION_QUARANTINED",
    );
    expectError(
      await req(base, `/api/v1/portal/document-versions/${version1.id}/signatures`, {
        method: "POST",
        cookie: customerA.cookie,
        body: {
          versionNumber: version1.number,
          digest: version1.digest,
          intent: "sign_document",
          statement: "I intend to sign this document.",
        },
      }),
      409,
      "DOCUMENT_VERSION_QUARANTINED",
    );
    const noQuarantinedDownloadAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'document.version_downloaded'",
    );
    check(
      Number(noQuarantinedDownloadAudit[0]?.count) === 0,
      "quarantined document attempts appended download audit",
    );

    runWorker(serverEnv, { DOCUMENT_SCANNER_UNAVAILABLE: "1" });
    const afterScannerOutage = await inspector.query<{
      version_state: string;
      item_state: string;
      job_state: string;
    }>(
      "SELECT v.state AS version_state, i.state AS item_state, (SELECT state FROM job WHERE dedupe_key = ?) AS job_state FROM document_version v JOIN document_item i ON i.id = v.item_id WHERE v.id = ?",
      [`document.scan:${version1.id}`, version1.id],
    );
    check(
      afterScannerOutage[0]?.version_state === "quarantined" &&
        afterScannerOutage[0]?.item_state === "quarantined" &&
        afterScannerOutage[0]?.job_state !== "completed",
      `scanner outage released quarantine: ${JSON.stringify(afterScannerOutage)}`,
    );
    expectError(
      await rawReq(base, `/api/v1/document-versions/${version1.id}/download`, {
        method: "GET",
        cookie: staff.cookie,
      }),
      409,
      "DOCUMENT_VERSION_QUARANTINED",
    );
    const portalAfterOutage = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    check(
      portalAfterOutage.checklists[0]?.items[0]?.versions[0]?.canDownload === false,
      "scanner outage made quarantined document downloadable",
    );
    await inspector.run("UPDATE job SET due_at = ? WHERE dedupe_key = ?", [
      Date.now() - 1000,
      `document.scan:${version1.id}`,
    ]);
    runWorker(serverEnv);
    const afterScan = await inspector.query<{
      version_state: string;
      item_state: string;
      job_state: string;
    }>(
      "SELECT v.state AS version_state, i.state AS item_state, (SELECT state FROM job WHERE dedupe_key = ?) AS job_state FROM document_version v JOIN document_item i ON i.id = v.item_id WHERE v.id = ?",
      [`document.scan:${version1.id}`, version1.id],
    );
    check(
      afterScan[0]?.version_state === "ready_for_review" &&
        afterScan[0]?.item_state === "ready_for_review" &&
        afterScan[0]?.job_state === "completed",
      `document scan did not move clean version forward: ${JSON.stringify(afterScan)}`,
    );
    pass(
      `M53.C M38 ${dialect}: quarantined document had no preview, public URL, download, share or signature and scanner outage kept it pending`,
    );

    const portalReady = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    const readyView = portalReady.checklists[0]?.items[0]?.versions[0];
    check(
      readyView?.state === "ready_for_review" &&
        readyView.canDownload === false &&
        readyView.canSign === true &&
        !JSON.stringify(portalReady).includes("/download"),
      `ready document view exposed grantless download: ${JSON.stringify(readyView)}`,
    );
    const staffClean = await rawReq(base, `/api/v1/document-versions/${version1.id}/download`, {
      method: "GET",
      cookie: staff.cookie,
    });
    check(
      staffClean.status === 200 &&
        bytesEqual(staffClean.bytes, pdfV1) &&
        staffClean.response.headers.get("content-type") === "application/pdf" &&
        (staffClean.response.headers.get("content-disposition") ?? "").includes("attachment") &&
        (staffClean.response.headers.get("cache-control") ?? "").includes("no-store"),
      "clean staff document download mismatch",
    );
    const grantA = await req(base, `/api/v1/document-versions/${version1.id}/grants`, {
      method: "POST",
      cookie: staff.cookie,
      body: { subject: `contact:${contactA.id}`, expiresAt: Date.now() + 60 * 60_000 },
    });
    check(grantA.status === 201, `owner grant failed: ${grantA.text}`);
    documentGrantCreateResponseSchema.parse(grantA.json);
    const grantB = await req(base, `/api/v1/document-versions/${version1.id}/grants`, {
      method: "POST",
      cookie: staff.cookie,
      body: { subject: `contact:${contactB.id}`, expiresAt: Date.now() + 60 * 60_000 },
    });
    check(grantB.status === 201, `shared grant failed: ${grantB.text}`);
    documentGrantCreateResponseSchema.parse(grantB.json);
    const portalGranted = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    check(
      portalGranted.checklists[0]?.items[0]?.versions[0]?.canDownload === true,
      "active grant did not allow portal download",
    );
    const portalClean = await rawReq(
      base,
      `/api/v1/portal/document-versions/${version1.id}/download`,
      { method: "GET", cookie: customerA.cookie },
    );
    check(
      portalClean.status === 200 && bytesEqual(portalClean.bytes, pdfV1),
      "clean portal document download mismatch",
    );
    const sharedB = portalSharedDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/shared-documents", { cookie: customerB.cookie })).json,
    );
    check(
      sharedB.documents.length === 1 &&
        sharedB.documents[0]?.versionId === version1.id &&
        sharedB.documents[0]?.canDownload === true,
      `shared document view mismatch: ${JSON.stringify(sharedB)}`,
    );

    // Tamper the version state back to quarantine; all delivery paths must stop.
    await inspector.run("UPDATE document_version SET state = 'quarantined' WHERE id = ?", [
      version1.id,
    ]);
    const portalTampered = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    const sharedTampered = portalSharedDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/shared-documents", { cookie: customerB.cookie })).json,
    );
    check(
      portalTampered.checklists[0]?.items[0]?.versions[0]?.canDownload === false &&
        sharedTampered.documents[0]?.canDownload === false &&
        !JSON.stringify(portalTampered).includes("/download") &&
        !JSON.stringify(sharedTampered).includes("/download"),
      "tampered quarantined document kept portal download URLs",
    );
    expectError(
      await rawReq(base, `/api/v1/document-versions/${version1.id}/download`, {
        method: "GET",
        cookie: staff.cookie,
      }),
      409,
      "DOCUMENT_VERSION_QUARANTINED",
    );
    expectError(
      await rawReq(base, `/api/v1/portal/document-versions/${version1.id}/download`, {
        method: "GET",
        cookie: customerA.cookie,
      }),
      409,
      "DOCUMENT_VERSION_QUARANTINED",
    );
    expectError(
      await rawReq(base, `/api/v1/portal/document-versions/${version1.id}/download`, {
        method: "GET",
        cookie: customerB.cookie,
      }),
      409,
      "DOCUMENT_VERSION_QUARANTINED",
    );
    await inspector.run("UPDATE document_version SET state = 'ready_for_review' WHERE id = ?", [
      version1.id,
    ]);

    const review = await req(base, `/api/v1/document-versions/${version1.id}/review`, {
      method: "POST",
      cookie: staff.cookie,
      body: { decision: "accept" },
    });
    check(review.status === 200, `document review failed: ${review.text}`);
    const reviewed = documentVersionReviewResponseSchema.parse(review.json);
    check(
      reviewed.version.state === "accepted" &&
        reviewed.itemState === "accepted" &&
        reviewed.checklistState === "completed",
      `document review state mismatch: ${JSON.stringify(reviewed)}`,
    );

    // New upload cycle always starts quarantined and never inherits prior access.
    const pngDocument = makePng(64, 48, 31);
    const replacementUpload = await rawReq(
      base,
      `/api/v1/portal/document-items/${optionalItem.id}/versions`,
      {
        method: "PUT",
        cookie: customerA.cookie,
        headers: {
          "content-type": "image/png",
          "x-document-filename": encodeURIComponent("identity-photo.png"),
        },
        bytes: pngDocument,
      },
    );
    check(replacementUpload.status === 201, `replacement upload failed: ${replacementUpload.text}`);
    const replacement = portalDocumentUploadResponseSchema.parse(replacementUpload.json);
    const v2Digest = sha256HexBytes(pngDocument);
    const v2Rows = await inspector.query<{
      state: string;
      blob_key: string;
      number: number | string;
    }>("SELECT state, blob_key, number FROM document_version WHERE id = ?", [
      replacement.version.id,
    ]);
    check(
      replacement.version.number === 1 &&
        replacement.version.state === "quarantined" &&
        v2Rows[0]?.state === "quarantined" &&
        Number(v2Rows[0]?.number) === 1 &&
        v2Rows[0]?.blob_key === documentObjectKey(replacement.version.id, v2Digest),
      `replacement document quarantine mismatch: ${JSON.stringify({ replacement, v2Rows })}`,
    );
    expectError(
      await rawReq(base, `/api/v1/document-versions/${replacement.version.id}/download`, {
        method: "GET",
        cookie: staff.cookie,
      }),
      409,
      "DOCUMENT_VERSION_QUARANTINED",
    );
    expectError(
      await rawReq(base, `/api/v1/portal/document-versions/${replacement.version.id}/download`, {
        method: "GET",
        cookie: customerA.cookie,
      }),
      409,
      "DOCUMENT_VERSION_QUARANTINED",
    );
    const portalFinal = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    const photoItem = portalFinal.checklists[0]?.items.find(
      (item) => item.label === "Optional identity photo",
    );
    check(
      photoItem?.versions[0]?.state === "quarantined" &&
        photoItem.versions[0]?.canDownload === false &&
        photoItem.versions[0]?.canSign === false,
      "replacement quarantined document view mismatch",
    );

    // Independent persistence, audit/outbox redaction and schema assertions.
    const finalCounts = await inspector.query<{
      checklists: number | string;
      items: number | string;
      versions: number | string;
      accepted_versions: number | string;
      quarantined_versions: number | string;
      grants: number | string;
      scan_completed: number | string;
      scan_pending: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM document_checklist) AS checklists, (SELECT COUNT(*) FROM document_item) AS items, (SELECT COUNT(*) FROM document_version) AS versions, (SELECT COUNT(*) FROM document_version WHERE state = 'accepted') AS accepted_versions, (SELECT COUNT(*) FROM document_version WHERE state = 'quarantined') AS quarantined_versions, (SELECT COUNT(*) FROM document_file_grant) AS grants, (SELECT COUNT(*) FROM job WHERE kind = 'document.scan' AND state = 'completed') AS scan_completed, (SELECT COUNT(*) FROM job WHERE kind = 'document.scan' AND state = 'pending') AS scan_pending",
    );
    const mediaCounts = await inspector.query<{
      assets: number | string;
      uploads_finalized: number | string;
      uploads_rejected: number | string;
      versions: number | string;
      variants: number | string;
      clean_blobs: number | string;
      quarantined_blobs: number | string;
      media_ready_events: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM asset) AS assets, (SELECT COUNT(*) FROM upload WHERE state = 'finalized') AS uploads_finalized, (SELECT COUNT(*) FROM upload WHERE state = 'rejected') AS uploads_rejected, (SELECT COUNT(*) FROM asset_version) AS versions, (SELECT COUNT(*) FROM variant) AS variants, (SELECT COUNT(*) FROM blob WHERE state = 'clean') AS clean_blobs, (SELECT COUNT(*) FROM blob WHERE state = 'quarantined') AS quarantined_blobs, (SELECT COUNT(*) FROM outbox WHERE event_type = 'media.ready') AS media_ready_events",
    );
    const auditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'upload.%' OR action LIKE 'media.%' OR action LIKE 'document.%'",
    );
    const auditCounts = new Map<string, number>();
    for (const row of auditRows) {
      auditCounts.set(row.action, (auditCounts.get(row.action) ?? 0) + 1);
    }
    const auditText = auditRows
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    const outboxRows = await inspector.query<{ event_type: string; payload: unknown }>(
      "SELECT event_type, payload FROM outbox",
    );
    const outboxText = outboxRows
      .map((row) => `${row.event_type}:${JSON.stringify(parseJson(row.payload))}`)
      .join(" ");
    const downloadedAudits = auditRows.filter(
      (row) => row.action === "document.version_downloaded",
    );
    const schemaRows = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(
      Number(finalCounts[0]?.checklists) === 1 &&
        Number(finalCounts[0]?.items) === 2 &&
        Number(finalCounts[0]?.versions) === 2 &&
        Number(finalCounts[0]?.accepted_versions) === 1 &&
        Number(finalCounts[0]?.quarantined_versions) === 1 &&
        Number(finalCounts[0]?.grants) === 2 &&
        Number(finalCounts[0]?.scan_completed) === 1 &&
        Number(finalCounts[0]?.scan_pending) === 1 &&
        Number(mediaCounts[0]?.assets) === 2 &&
        Number(mediaCounts[0]?.uploads_finalized) === 2 &&
        Number(mediaCounts[0]?.uploads_rejected) === 1 &&
        Number(mediaCounts[0]?.versions) === 2 &&
        Number(mediaCounts[0]?.variants) === 2 &&
        Number(mediaCounts[0]?.clean_blobs) === 4 &&
        Number(mediaCounts[0]?.quarantined_blobs) === 0 &&
        Number(mediaCounts[0]?.media_ready_events) === 2 &&
        Number(schemaRows[0]?.schema_level) === 85 &&
        auditCounts.get("upload.quarantined") === 2 &&
        auditCounts.get("upload.rejected") === 2 &&
        auditCounts.get("media.finalize_requested") === 2 &&
        auditCounts.get("media.ready") === 2 &&
        auditCounts.get("media.process_failed") === 1 &&
        auditCounts.get("document.version_uploaded") === 2 &&
        auditCounts.get("document.scan_failed") === 1 &&
        auditCounts.get("document.scan_completed") === 1 &&
        auditCounts.get("document.reviewed") === 1 &&
        auditCounts.get("document.grant_created") === 2 &&
        downloadedAudits.length >= 2 &&
        downloadedAudits.some((row) => parseJson(row.change).channel === "staff") &&
        downloadedAudits.some((row) => parseJson(row.change).channel === "portal") &&
        !auditText.includes("passport-scan.pdf") &&
        !auditText.includes("identity-photo.png") &&
        !auditText.includes(ownerEmail) &&
        !auditText.includes(customerA.email) &&
        !auditText.includes(customerB.email) &&
        !auditText.includes('"content":') &&
        !auditText.includes('"body":') &&
        !outboxText.includes("passport-scan") &&
        !outboxText.includes("identity-photo") &&
        !outboxText.includes(ownerEmail),
      `M53.C final DB/audit/outbox/schema mismatch: ${JSON.stringify({
        finalCounts: finalCounts[0],
        mediaCounts: mediaCounts[0],
        auditCounts: Object.fromEntries(auditCounts),
        downloadedAudits: downloadedAudits.length,
        schemaRows: schemaRows[0],
      })}`,
    );
    pass(
      `M53.C M38 ${dialect}: clean document reads required clean state plus staff access or active portal grant, tampering blocked reads and replacement restarted quarantine; DB/audit/outbox/schema 85 verified`,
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
  process.stdout.write("M53.C checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
} finally {
  await adminPool.end();
  for (const name of createdDatabases) {
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => undefined);
  }
  for (const path of cleanupPaths) {
    rmSync(path, { force: true });
  }
  rmSync(workDir, { recursive: true, force: true });
}
