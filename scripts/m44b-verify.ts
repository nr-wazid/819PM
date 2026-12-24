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
  brandFontFaceDeleteResponseSchema,
  brandFontFaceListResponseSchema,
  brandFontFaceResponseSchema,
  brandIconDeleteResponseSchema,
  brandIconListResponseSchema,
  brandIconResponseSchema,
  brandPreviewResponseSchema,
  brandRevisionCreateResponseSchema,
  brandRevisionResponseSchema,
  claimOwnerResponseSchema,
  uploadResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M44B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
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
      raw[offset] = (x * 19 + seed * 29) % 256;
      raw[offset + 1] = (y * 23 + seed * 31) % 256;
      raw[offset + 2] = (seed * 43 + x + y) % 256;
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
    method: options.method ?? "GET",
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
async function runWorkerOnce(env: Record<string, string>): Promise<void> {
  const args = [WORKER_ENTRY, "--once", `--worker-id=verify-worker-m44b-${process.pid}`];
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
) {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status}: ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
  return parsed.data;
}
async function prepareMediaAsset(
  baseUrl: string,
  cookie: string,
  input: {
    title: string;
    kind: "image" | "file";
    visibility: "public" | "restricted";
    filename: string;
    contentType: string;
    bytes: Uint8Array;
    alt: string;
  },
): Promise<{ assetId: string; versionId: string; uploadId: string }> {
  const created = await req(baseUrl, "/api/v1/assets", {
    method: "POST",
    cookie,
    body: {
      title: input.title,
      alt: input.alt,
      kind: input.kind,
      visibility: input.visibility,
    },
  });
  check(created.status === 201, `asset create failed: ${created.text}`);
  const asset = assetResponseSchema.parse(created.json).asset;
  const reservation = await req(baseUrl, `/api/v1/assets/${asset.id}/uploads`, {
    method: "POST",
    cookie,
    body: {
      filename: input.filename,
      contentType: input.contentType,
      size: input.bytes.length,
    },
  });
  check(
    reservation.status === 201,
    `upload reserve failed for ${input.title}: ${reservation.text}`,
  );
  const upload = uploadResponseSchema.parse(reservation.json).upload;
  const content = await rawReq(baseUrl, `/api/v1/uploads/${upload.id}/content`, {
    method: "PUT",
    cookie,
    bytes: input.bytes,
    headers: { "content-type": input.contentType },
  });
  check(content.status === 200, `upload content failed for ${input.title}: ${content.text}`);
  const finalized = await req(baseUrl, `/api/v1/assets/${asset.id}/finalize`, {
    method: "POST",
    cookie,
    body: { uploadId: upload.id, alt: input.alt },
  });
  check(finalized.status === 202, `finalize failed for ${input.title}: ${finalized.text}`);
  const final = assetFinalizeResponseSchema.parse(finalized.json);
  return { assetId: asset.id, versionId: final.versionId, uploadId: upload.id };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m44b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m44b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m44b_${process.pid}`;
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
  const claimToken = `m44b-claim-token-${dialect}-${process.pid}`;
  const authSecret = `m44b-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const serverEnv = {
    ...env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: authSecret,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  const workerEnv = { ...env, ...STORAGE_ENV, BETTER_AUTH_SECRET: authSecret };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const adminPage = await req(base, "/admin/brand");
    check(
      adminPage.status === 200 &&
        adminPage.text.includes("Brand management") &&
        adminPage.text.includes("approved font families, weights, icons"),
      "brand admin page loading capability text missing",
    );
    const publicPage = await req(base, "/brand");
    check(
      publicPage.status === 200 && publicPage.text.includes("Brand preview"),
      "public brand page missing",
    );
    const ownerEmail = `owner-m44b-${dialect}@example.test`;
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
      body: { email: `staff-m44b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    // Prepare real public font/icon media assets through APIs and worker.
    const regularFont = new TextEncoder().encode("wOF2-cafe-display-regular-v1");
    const boldFont = new TextEncoder().encode("wOF2-cafe-display-bold-v1-unique");
    const iconPng = makePng(48, 48, 7);
    const fontRegular = await prepareMediaAsset(base, ownerCookie, {
      title: "Cafe Display Regular",
      alt: "Font file",
      kind: "file",
      visibility: "public",
      filename: "cafe-regular.woff2",
      contentType: "font/woff2",
      bytes: regularFont,
    });
    const fontBold = await prepareMediaAsset(base, ownerCookie, {
      title: "Cafe Display Bold",
      alt: "Font file",
      kind: "file",
      visibility: "public",
      filename: "cafe-bold.woff2",
      contentType: "font/woff2",
      bytes: boldFont,
    });
    const iconAsset = await prepareMediaAsset(base, ownerCookie, {
      title: "Coffee Icon",
      alt: "Coffee cup",
      kind: "image",
      visibility: "public",
      filename: "coffee.png",
      contentType: "image/png",
      bytes: iconPng,
    });
    const restrictedIconAsset = await prepareMediaAsset(base, ownerCookie, {
      title: "Restricted Icon",
      alt: "Private icon",
      kind: "image",
      visibility: "restricted",
      filename: "restricted-icon.png",
      contentType: "image/png",
      bytes: makePng(32, 32, 11),
    });
    await runWorkerOnce(workerEnv);
    const regularDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${fontRegular.assetId}`, { cookie: ownerCookie })).json,
    );
    const boldDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${fontBold.assetId}`, { cookie: ownerCookie })).json,
    );
    const iconDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${iconAsset.assetId}`, { cookie: ownerCookie })).json,
    );
    check(
      regularDetail.asset.state === "ready" &&
        regularDetail.asset.kind === "file" &&
        boldDetail.asset.state === "ready" &&
        iconDetail.asset.state === "ready" &&
        iconDetail.versions[0]?.variants.length === 1,
      "media assets for brand fonts/icons not ready",
    );

    // Font face authorization, validation, weights, review/license lifecycle.
    expectError(await req(base, "/api/v1/brand/fonts"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/brand/fonts", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/brand/fonts", {
        method: "POST",
        cookie: staffCookie,
        body: {
          family: "Blocked",
          weight: 400,
          assetVersionId: fontRegular.versionId,
        },
      }),
      403,
      "FORBIDDEN",
    );
    const emptyFonts = brandFontFaceListResponseSchema.parse(
      (await req(base, "/api/v1/brand/fonts", { cookie: ownerCookie })).json,
    );
    check(emptyFonts.fonts.length === 0, "font list should start empty");
    expectError(
      await req(base, "/api/v1/brand/fonts", {
        method: "POST",
        cookie: ownerCookie,
        body: { family: "   ", weight: 400, assetVersionId: fontRegular.versionId },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/brand/fonts", {
        method: "POST",
        cookie: ownerCookie,
        body: { family: "Bad Weight", weight: 0, assetVersionId: fontRegular.versionId },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/brand/fonts", {
        method: "POST",
        cookie: ownerCookie,
        body: { family: "Missing", weight: 400, assetVersionId: "missing-version" },
      }),
      404,
      "ASSET_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/brand/fonts", {
        method: "POST",
        cookie: ownerCookie,
        body: { family: "Wrong Source", weight: 400, assetVersionId: iconAsset.versionId },
      }),
      400,
      "INVALID_REQUEST",
    );
    const regularFaceResponse = await req(base, "/api/v1/brand/fonts", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        family: "Cafe Display",
        weight: 400,
        assetVersionId: fontRegular.versionId,
        rightsRef: "",
        reviewed: false,
      },
    });
    check(
      regularFaceResponse.status === 201,
      `regular font register failed: ${regularFaceResponse.text}`,
    );
    const regularFace = brandFontFaceResponseSchema.parse(regularFaceResponse.json).font;
    check(
      regularFace.family === "Cafe Display" &&
        regularFace.weight === 400 &&
        regularFace.assetVersionId === fontRegular.versionId &&
        regularFace.assetId === fontRegular.assetId &&
        regularFace.reviewed === false &&
        regularFace.available === false &&
        regularFace.rightsRef === "",
      "regular font face mismatch",
    );
    expectError(
      await req(base, "/api/v1/brand/fonts", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          family: "cafe display",
          weight: 400,
          assetVersionId: fontBold.versionId,
          rightsRef: "license-duplicate",
          reviewed: true,
        },
      }),
      409,
      "BRAND_FONT_CONFLICT",
    );
    const boldFace = brandFontFaceResponseSchema.parse(
      (
        await req(base, "/api/v1/brand/fonts", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            family: "Cafe Display",
            weight: 700,
            assetVersionId: fontBold.versionId,
            rightsRef: "license-2026-bold",
            reviewed: true,
          },
        })
      ).json,
    ).font;
    check(
      boldFace.available === true && boldFace.rightsRef === "license-2026-bold",
      "bold font mismatch",
    );
    const pendingFace = brandFontFaceResponseSchema.parse(
      (
        await req(base, "/api/v1/brand/fonts", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            family: "Pending Display",
            weight: 400,
            assetVersionId: fontRegular.versionId,
            rightsRef: "",
            reviewed: true,
          },
        })
      ).json,
    ).font;
    const disabledFace = brandFontFaceResponseSchema.parse(
      (
        await req(base, "/api/v1/brand/fonts", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            family: "Disabled Display",
            weight: 400,
            assetVersionId: fontBold.versionId,
            rightsRef: "license-disabled",
            reviewed: false,
          },
        })
      ).json,
    ).font;
    check(
      pendingFace.available === false && pendingFace.reviewed === true,
      "unlicensed pending font should be unavailable",
    );
    check(
      disabledFace.available === false && disabledFace.reviewed === false,
      "disabled font should be unavailable",
    );
    const approvedRegular = brandFontFaceResponseSchema.parse(
      (
        await req(base, `/api/v1/brand/fonts/${regularFace.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { reviewed: true, rightsRef: "license-2026-regular" },
        })
      ).json,
    ).font;
    check(
      approvedRegular.reviewed === true &&
        approvedRegular.rightsRef === "license-2026-regular" &&
        approvedRegular.available === true,
      "regular font approval mismatch",
    );
    expectError(
      await req(base, `/api/v1/brand/fonts/${regularFace.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: {},
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/brand/fonts/missing-font", {
        method: "PUT",
        cookie: ownerCookie,
        body: { reviewed: true },
      }),
      404,
      "BRAND_FONT_NOT_FOUND",
    );
    const fontList = brandFontFaceListResponseSchema.parse(
      (await req(base, "/api/v1/brand/fonts", { cookie: ownerCookie })).json,
    );
    check(
      fontList.fonts.length === 4 &&
        fontList.fonts
          .filter((font) => font.family === "Cafe Display")
          .every((font) => font.available) &&
        fontList.fonts.find((font) => font.id === pendingFace.id)?.available === false &&
        fontList.fonts.find((font) => font.id === disabledFace.id)?.available === false,
      `font list mismatch: ${JSON.stringify(fontList)}`,
    );
    pass(
      `M44.B ${dialect}: font weights registered and approved/licensed only when reviewed; duplicate/missing/type validation and scoped access verified`,
    );

    // Brand revision font blockers: disabled/unlicensed fonts cannot be published.
    expectError(await req(base, "/api/v1/public/brand"), 404, "REVISION_NOT_FOUND");
    const baseTokens = {
      "color.accent": { type: "color", value: "#2563eb" },
      "color.onAccent": { type: "color", value: "#ffffff" },
      "color.background": { type: "color", value: "#ffffff" },
      "color.text": { type: "color", value: "#111111" },
      "font.heading": { type: "font", value: "sans-serif" },
    };
    const unlicensedRevisionResponse = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        tokens: {
          ...baseTokens,
          "font.body": {
            type: "font",
            value: "Pending Display",
            fallback: "sans-serif",
          },
        },
      },
    });
    check(
      unlicensedRevisionResponse.status === 201,
      `unlicensed revision create failed: ${unlicensedRevisionResponse.text}`,
    );
    const unlicensedRevision = brandRevisionCreateResponseSchema.parse(
      unlicensedRevisionResponse.json,
    );
    const unlicensedIssue = unlicensedRevision.issues.find(
      (issue) => issue.code === "font_unavailable",
    );
    check(
      unlicensedIssue?.severity === "error" &&
        unlicensedIssue.token === "font.body" &&
        unlicensedIssue.fallback === "sans-serif",
      `unlicensed font issue mismatch: ${JSON.stringify(unlicensedRevision.issues)}`,
    );
    expectError(
      await req(base, `/api/v1/brand/revisions/${unlicensedRevision.revisionId}/publish`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "BRAND_FONT_UNAVAILABLE",
    );
    const disabledRevisionResponse = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        tokens: {
          ...baseTokens,
          "font.heading": { type: "font", value: "Disabled Display" },
          "font.body": { type: "font", value: "Cafe Display" },
        },
      },
    });
    const disabledRevision = brandRevisionCreateResponseSchema.parse(disabledRevisionResponse.json);
    check(
      disabledRevision.issues.some(
        (issue) => issue.code === "font_unavailable" && issue.token === "font.heading",
      ),
      "disabled font issue missing",
    );
    expectError(
      await req(base, `/api/v1/brand/revisions/${disabledRevision.revisionId}/publish`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "BRAND_FONT_UNAVAILABLE",
    );
    const approvedRevisionResponse = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        tokens: {
          ...baseTokens,
          "font.heading": { type: "font", value: "Cafe Display" },
          "font.body": { type: "font", value: "Cafe Display" },
        },
      },
    });
    check(
      approvedRevisionResponse.status === 201,
      `approved revision create failed: ${approvedRevisionResponse.text}`,
    );
    const approvedRevision = brandRevisionCreateResponseSchema.parse(approvedRevisionResponse.json);
    check(
      approvedRevision.issues.every((issue) => issue.severity !== "error") &&
        approvedRevision.issues.every((issue) => issue.code !== "font_unavailable"),
      `approved revision unexpectedly blocked: ${JSON.stringify(approvedRevision.issues)}`,
    );
    const publishApproved = await req(
      base,
      `/api/v1/brand/revisions/${approvedRevision.revisionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(publishApproved.status === 200, `approved brand publish failed: ${publishApproved.text}`);
    const published = brandRevisionResponseSchema.parse(publishApproved.json).revision;
    check(published.state === "published", "approved revision not published");
    const publishAgain = await req(
      base,
      `/api/v1/brand/revisions/${approvedRevision.revisionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(publishAgain.status === 200, "repeat publish should be idempotent");
    const publicBrand = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    check(
      publicBrand.revision.id === approvedRevision.revisionId &&
        publicBrand.fonts.length === 2 &&
        publicBrand.fonts.filter((font) => font.family === "Cafe Display").length === 2 &&
        publicBrand.fonts.some((font) => font.weight === 400) &&
        publicBrand.fonts.some((font) => font.weight === 700),
      `public brand fonts mismatch: ${JSON.stringify(publicBrand.fonts)}`,
    );
    const publicRegularFont = await rawReq(
      base,
      `/api/v1/public/brand/fonts/${regularFace.id}/content`,
    );
    const publicBoldFont = await rawReq(base, `/api/v1/public/brand/fonts/${boldFace.id}/content`);
    expectError(
      await req(base, `/api/v1/public/brand/fonts/${pendingFace.id}/content`),
      404,
      "BRAND_FONT_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/public/brand/fonts/${disabledFace.id}/content`),
      404,
      "BRAND_FONT_NOT_FOUND",
    );
    const adminRegularFont = await rawReq(base, `/api/v1/brand/fonts/${regularFace.id}/content`, {
      cookie: ownerCookie,
    });
    expectError(
      await req(base, `/api/v1/brand/fonts/${regularFace.id}/content`),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, `/api/v1/brand/fonts/${regularFace.id}/content`, { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    check(
      publicRegularFont.status === 200 &&
        (publicRegularFont.response.headers.get("content-type") ?? "") === "font/woff2" &&
        bytesEqual(publicRegularFont.bytes, regularFont) &&
        publicBoldFont.status === 200 &&
        bytesEqual(publicBoldFont.bytes, boldFont) &&
        adminRegularFont.status === 200 &&
        bytesEqual(adminRegularFont.bytes, regularFont),
      "font content bytes mismatch",
    );
    pass(
      `M44.B ${dialect}: unlicensed/disabled font revisions blocked publication; approved family weights published and served with verified bytes`,
    );

    // Published font in-use protections and icon registry/publication.
    expectError(
      await req(base, `/api/v1/brand/fonts/${boldFace.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { reviewed: false },
      }),
      409,
      "BRAND_FONT_UNAVAILABLE",
    );
    expectError(
      await req(base, `/api/v1/brand/fonts/${boldFace.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { rightsRef: "" },
      }),
      409,
      "BRAND_FONT_UNAVAILABLE",
    );
    expectError(
      await req(base, `/api/v1/brand/fonts/${boldFace.id}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      409,
      "BRAND_FONT_UNAVAILABLE",
    );
    const boldAfterBlocks = brandFontFaceListResponseSchema
      .parse((await req(base, "/api/v1/brand/fonts", { cookie: ownerCookie })).json)
      .fonts.find((font) => font.id === boldFace.id);
    check(
      boldAfterBlocks?.reviewed === true &&
        boldAfterBlocks.rightsRef === "license-2026-bold" &&
        boldAfterBlocks.available === true,
      "in-use font changed despite publish protection",
    );
    const deletePending = await req(base, `/api/v1/brand/fonts/${pendingFace.id}`, {
      method: "DELETE",
      cookie: ownerCookie,
    });
    check(
      deletePending.status === 200 &&
        brandFontFaceDeleteResponseSchema.parse(deletePending.json).deleted === true,
      `unused pending font delete failed: ${deletePending.text}`,
    );
    expectError(
      await req(base, `/api/v1/brand/fonts/${pendingFace.id}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      404,
      "BRAND_FONT_NOT_FOUND",
    );
    const fontsAfterDelete = brandFontFaceListResponseSchema.parse(
      (await req(base, "/api/v1/brand/fonts", { cookie: ownerCookie })).json,
    );
    check(
      fontsAfterDelete.fonts.length === 3 &&
        fontsAfterDelete.fonts.every((font) => font.id !== pendingFace.id) &&
        fontsAfterDelete.fonts.find((font) => font.id === disabledFace.id)?.available === false,
      "font list after pending delete mismatch",
    );

    // Icon registry, scoped content, disable/re-enable and publication projection.
    expectError(await req(base, "/api/v1/brand/icons"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/brand/icons", { cookie: staffCookie }), 403, "FORBIDDEN");
    const emptyIcons = brandIconListResponseSchema.parse(
      (await req(base, "/api/v1/brand/icons", { cookie: ownerCookie })).json,
    );
    check(emptyIcons.icons.length === 0, "icon list should start empty");
    expectError(
      await req(base, "/api/v1/brand/icons/BadKey", {
        method: "PUT",
        cookie: ownerCookie,
        body: { assetVersionId: iconAsset.versionId },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/brand/icons/missing", {
        method: "PUT",
        cookie: ownerCookie,
        body: { assetVersionId: "missing-version" },
      }),
      404,
      "ASSET_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/brand/icons/font-as-icon", {
        method: "PUT",
        cookie: ownerCookie,
        body: { assetVersionId: fontRegular.versionId },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/brand/icons/restricted-icon", {
        method: "PUT",
        cookie: ownerCookie,
        body: { assetVersionId: restrictedIconAsset.versionId },
      }),
      409,
      "ASSET_NOT_READY",
    );
    const iconResponse = await req(base, "/api/v1/brand/icons/coffee", {
      method: "PUT",
      cookie: ownerCookie,
      body: { assetVersionId: iconAsset.versionId },
    });
    check(iconResponse.status === 200, `icon registration failed: ${iconResponse.text}`);
    const coffeeIcon = brandIconResponseSchema.parse(iconResponse.json).icon;
    check(
      coffeeIcon.key === "coffee" &&
        coffeeIcon.assetId === iconAsset.assetId &&
        coffeeIcon.assetVersionId === iconAsset.versionId &&
        coffeeIcon.title === "Coffee Icon" &&
        coffeeIcon.alt === "Coffee cup" &&
        coffeeIcon.contentType === "image/png" &&
        coffeeIcon.width === 48 &&
        coffeeIcon.height === 48,
      `icon response mismatch: ${JSON.stringify(coffeeIcon)}`,
    );
    const publicWithIcon = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    check(
      publicWithIcon.icons.length === 1 &&
        publicWithIcon.icons[0]?.key === "coffee" &&
        publicWithIcon.icons[0]?.assetId === iconAsset.assetId,
      `public brand icon mismatch: ${JSON.stringify(publicWithIcon.icons)}`,
    );
    const publicIconContent = await rawReq(base, "/api/v1/public/brand/icons/coffee/content");
    const adminIconContent = await rawReq(base, "/api/v1/brand/icons/coffee/content", {
      cookie: ownerCookie,
    });
    expectError(await req(base, "/api/v1/brand/icons/coffee/content"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/brand/icons/coffee/content", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/public/brand/icons/restricted-icon/content"),
      404,
      "BRAND_ICON_NOT_FOUND",
    );
    check(
      publicIconContent.status === 200 &&
        (publicIconContent.response.headers.get("content-type") ?? "") === "image/png" &&
        bytesEqual(publicIconContent.bytes, iconPng) &&
        adminIconContent.status === 200 &&
        bytesEqual(adminIconContent.bytes, iconPng),
      "icon content bytes mismatch",
    );
    const deleteIconResponse = await req(base, "/api/v1/brand/icons/coffee", {
      method: "DELETE",
      cookie: ownerCookie,
    });
    check(
      deleteIconResponse.status === 200 &&
        brandIconDeleteResponseSchema.parse(deleteIconResponse.json).deleted === true,
      `icon delete failed: ${deleteIconResponse.text}`,
    );
    expectError(
      await req(base, "/api/v1/brand/icons/coffee", {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      404,
      "BRAND_ICON_NOT_FOUND",
    );
    const publicWithoutIcon = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    expectError(
      await req(base, "/api/v1/public/brand/icons/coffee/content"),
      404,
      "BRAND_ICON_NOT_FOUND",
    );
    check(publicWithoutIcon.icons.length === 0, "removed icon remained in public brand");
    const reregisterIcon = await req(base, "/api/v1/brand/icons/coffee", {
      method: "PUT",
      cookie: ownerCookie,
      body: { assetVersionId: iconAsset.versionId },
    });
    check(reregisterIcon.status === 200, `icon re-register failed: ${reregisterIcon.text}`);
    const publicWithIconAgain = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    const publicIconAgain = await rawReq(base, "/api/v1/public/brand/icons/coffee/content");
    check(
      publicWithIconAgain.icons.length === 1 &&
        publicWithIconAgain.icons[0]?.key === "coffee" &&
        publicIconAgain.status === 200 &&
        bytesEqual(publicIconAgain.bytes, iconPng),
      "re-registered icon not published",
    );
    pass(
      `M44.B ${dialect}: icons require ready public image assets, bind to keys, serve verified bytes, and delete/re-register controls public projection`,
    );

    // Final audit/outbox/database invariants and redaction.
    const brandRevisionRows = await inspector.query<{
      state: string;
      count: number | string;
    }>("SELECT state, COUNT(*) AS count FROM brand_revision GROUP BY state ORDER BY state");
    const fontRow = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM font_face",
    );
    const iconRow = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM icon",
    );
    check(
      Number(fontRow[0]?.count) === 3 &&
        Number(iconRow[0]?.count) === 1 &&
        brandRevisionRows.length === 2 &&
        Number(brandRevisionRows.find((row) => row.state === "draft")?.count) === 2 &&
        Number(brandRevisionRows.find((row) => row.state === "published")?.count) === 1,
      `final brand DB counts mismatch: fonts=${JSON.stringify(fontRow)} icons=${JSON.stringify(iconRow)} revisions=${JSON.stringify(brandRevisionRows)}`,
    );
    const auditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit ORDER BY id",
    );
    const auditMap = new Map<string, number>();
    for (const row of auditRows) {
      auditMap.set(row.action, (auditMap.get(row.action) ?? 0) + 1);
    }
    check(
      auditMap.get("brand.font_registered") === 4 &&
        auditMap.get("brand.font_updated") === 1 &&
        auditMap.get("brand.font_deleted") === 1 &&
        auditMap.get("brand.icon_registered") === 2 &&
        auditMap.get("brand.icon_deleted") === 1 &&
        auditMap.get("brand.revised") === 3 &&
        auditMap.get("brand.published") === 1 &&
        auditMap.get("media.ready") === 4,
      `M44.B audit counts mismatch: ${JSON.stringify([...auditMap])}`,
    );
    const auditText = auditRows
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    const outboxRows = await inspector.query<{ event_type: string; payload: unknown }>(
      "SELECT event_type, payload FROM outbox ORDER BY id",
    );
    const outboxMap = new Map<string, number>();
    for (const row of outboxRows) {
      outboxMap.set(row.event_type, (outboxMap.get(row.event_type) ?? 0) + 1);
    }
    const outboxText = outboxRows.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    check(
      outboxMap.get("media.ready") === 4 &&
        outboxMap.get("brand.revised") === 3 &&
        outboxMap.get("brand.published") === 1 &&
        !auditText.includes("Cafe Display") &&
        !auditText.includes("Pending Display") &&
        !auditText.includes("Disabled Display") &&
        !auditText.includes("license-2026") &&
        !auditText.includes("license-disabled") &&
        !auditText.includes("Cafe Display Regular") &&
        !auditText.includes("Coffee Icon") &&
        !auditText.includes("cafe-regular.woff2") &&
        !auditText.includes("coffee.png") &&
        !outboxText.includes("Cafe Display") &&
        !outboxText.includes("license-2026"),
      `brand audit/outbox counts or redaction mismatch: audit=${auditText} outbox=${JSON.stringify([...outboxMap])}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 87, "schema level 87 not recorded");
    pass(
      `M44.B ${dialect}: brand/font/icon DB rows, media/font/icon/outbox audit and outbox counts, redaction and schema 87 verified`,
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const signInAgain = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signInAgain.status === 200, "restart sign-in failed");
    const ownerCookie2 = cookieHeader(signInAgain.response);
    const reloadedFonts = brandFontFaceListResponseSchema.parse(
      (await req(base, "/api/v1/brand/fonts", { cookie: ownerCookie2 })).json,
    );
    const reloadedIcons = brandIconListResponseSchema.parse(
      (await req(base, "/api/v1/brand/icons", { cookie: ownerCookie2 })).json,
    );
    const reloadedPublic = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    const reloadedRegularFont = await rawReq(
      base,
      `/api/v1/public/brand/fonts/${regularFace.id}/content`,
    );
    const reloadedBoldFont = await rawReq(
      base,
      `/api/v1/public/brand/fonts/${boldFace.id}/content`,
    );
    const reloadedIcon = await rawReq(base, "/api/v1/public/brand/icons/coffee/content");
    expectError(
      await req(base, `/api/v1/brand/revisions/${unlicensedRevision.revisionId}/publish`, {
        method: "POST",
        cookie: ownerCookie2,
        body: {},
      }),
      409,
      "BRAND_FONT_UNAVAILABLE",
    );
    check(
      reloadedFonts.fonts.length === 3 &&
        reloadedFonts.fonts.filter((font) => font.family === "Cafe Display").length === 2 &&
        reloadedFonts.fonts
          .filter((font) => font.family === "Cafe Display")
          .every((font) => font.available) &&
        reloadedFonts.fonts.find((font) => font.id === disabledFace.id)?.available === false &&
        reloadedIcons.icons.length === 1 &&
        reloadedIcons.icons[0]?.key === "coffee" &&
        reloadedPublic.revision.id === approvedRevision.revisionId &&
        reloadedPublic.fonts.length === 2 &&
        reloadedPublic.icons.length === 1 &&
        reloadedPublic.icons[0]?.key === "coffee" &&
        reloadedRegularFont.status === 200 &&
        bytesEqual(reloadedRegularFont.bytes, regularFont) &&
        reloadedBoldFont.status === 200 &&
        bytesEqual(reloadedBoldFont.bytes, boldFont) &&
        reloadedIcon.status === 200 &&
        bytesEqual(reloadedIcon.bytes, iconPng),
      "M44.B font/icon/brand publication state did not persist after restart",
    );
    pass(
      `M44.B ${dialect}: reviewed/licensed fonts, disabled font status, icon registry, published brand projection and verified font/icon bytes persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M44.B checks passed\n");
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
