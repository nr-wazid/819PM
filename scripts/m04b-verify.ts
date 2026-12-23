#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
  apiErrorResponseSchema,
  assetBatchListResponseSchema,
  assetBatchResponseSchema,
  assetBatchRetryResponseSchema,
  assetDetailResponseSchema,
  assetFinalizeResponseSchema,
  assetListResponseSchema,
  assetResponseSchema,
  claimOwnerResponseSchema,
  folderDeleteResponseSchema,
  folderListResponseSchema,
  folderResponseSchema,
  publicAssetListResponseSchema,
  uploadResponseSchema,
} from "@sbp/contracts";
import { MEDIA_THUMBNAIL_RECIPE } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M04B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
  const args = [WORKER_ENTRY, "--once", `--worker-id=verify-worker-m04b-${process.pid}`];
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m04b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m04b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m04b_${process.pid}`;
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
  const claimToken = `m04b-claim-token-${dialect}-${process.pid}`;
  const authSecret = `m04b-auth-secret-${dialect}-0123456789abcdef0123456789`;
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
    const adminPage = await req(base, "/admin/media");
    check(
      adminPage.status === 200 &&
        adminPage.text.includes("Media library") &&
        adminPage.text.includes("folders, tags, video and file handling, bulk upload and retry"),
      "media admin page loading capability text missing",
    );
    const publicPage = await req(base, "/media");
    check(
      publicPage.status === 200 && publicPage.text.includes("Public media"),
      "public media page missing",
    );
    const ownerEmail = `owner-m04b-${dialect}@example.test`;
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
      body: { email: `staff-m04b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    // Folders and asset tagging/filtering.
    expectError(await req(base, "/api/v1/folders"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/folders", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/folders", {
        method: "POST",
        cookie: staffCookie,
        body: { name: "Blocked" },
      }),
      403,
      "FORBIDDEN",
    );
    const rootResponse = await req(base, "/api/v1/folders", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "Campaigns" },
    });
    check(rootResponse.status === 201, `root folder create failed: ${rootResponse.text}`);
    const rootFolder = folderResponseSchema.parse(rootResponse.json).folder;
    check(rootFolder.parentId === null && rootFolder.revision === 1, "root folder mismatch");
    const childFolder = folderResponseSchema.parse(
      (
        await req(base, "/api/v1/folders", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Spring", parentId: rootFolder.id },
        })
      ).json,
    ).folder;
    const tempFolder = folderResponseSchema.parse(
      (
        await req(base, "/api/v1/folders", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Temp" },
        })
      ).json,
    ).folder;
    expectError(
      await req(base, "/api/v1/folders", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "spring", parentId: rootFolder.id },
      }),
      409,
      "FOLDER_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/folders", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Orphan", parentId: "missing-folder" },
      }),
      404,
      "FOLDER_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/folders", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "   " },
      }),
      400,
      "INVALID_REQUEST",
    );
    const renamedChild = folderResponseSchema.parse(
      (
        await req(base, `/api/v1/folders/${childFolder.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { name: "Spring Launch" },
        })
      ).json,
    ).folder;
    check(
      renamedChild.name === "Spring Launch" &&
        renamedChild.parentId === rootFolder.id &&
        renamedChild.revision === 2,
      "folder rename mismatch",
    );
    expectError(
      await req(base, `/api/v1/folders/${rootFolder.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { parentId: childFolder.id },
      }),
      409,
      "FOLDER_CONFLICT",
    );
    const movedTemp = folderResponseSchema.parse(
      (
        await req(base, `/api/v1/folders/${tempFolder.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { parentId: rootFolder.id },
        })
      ).json,
    ).folder;
    check(movedTemp.parentId === rootFolder.id && movedTemp.revision === 2, "folder move mismatch");
    const noOpFolder = folderResponseSchema.parse(
      (
        await req(base, `/api/v1/folders/${tempFolder.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { parentId: rootFolder.id },
        })
      ).json,
    ).folder;
    check(noOpFolder.revision === 2, "no-op folder update bumped revision");
    expectError(
      await req(base, "/api/v1/folders/missing-folder", {
        method: "PUT",
        cookie: ownerCookie,
        body: { name: "Nope" },
      }),
      404,
      "FOLDER_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/folders/${rootFolder.id}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      409,
      "FOLDER_NOT_EMPTY",
    );
    const deleteTemp = await req(base, `/api/v1/folders/${tempFolder.id}`, {
      method: "DELETE",
      cookie: ownerCookie,
    });
    check(
      deleteTemp.status === 200 &&
        folderDeleteResponseSchema.parse(deleteTemp.json).deleted === true,
      "empty folder delete failed",
    );
    expectError(
      await req(base, `/api/v1/folders/${tempFolder.id}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      404,
      "FOLDER_NOT_FOUND",
    );
    const folderList = folderListResponseSchema.parse(
      (await req(base, "/api/v1/folders", { cookie: ownerCookie })).json,
    );
    check(
      folderList.folders.length === 2 &&
        folderList.folders.some((folder) => folder.id === rootFolder.id) &&
        folderList.folders.some(
          (folder) => folder.name === "Spring Launch" && folder.revision === 2,
        ),
      `folder list mismatch: ${JSON.stringify(folderList)}`,
    );
    const heroResponse = await req(base, "/api/v1/assets", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: "Hero Photo",
        alt: "Initial alt",
        tags: ["Hero", "Banner", "hero"],
        kind: "image",
        folderId: rootFolder.id,
        visibility: "public",
      },
    });
    check(heroResponse.status === 201, `hero asset create failed: ${heroResponse.text}`);
    const heroAsset = assetResponseSchema.parse(heroResponse.json).asset;
    check(
      heroAsset.kind === "image" &&
        heroAsset.folderId === rootFolder.id &&
        heroAsset.tags.join(",") === "hero,banner" &&
        heroAsset.revision === 1,
      `hero asset mismatch: ${JSON.stringify(heroAsset)}`,
    );
    expectError(
      await req(base, "/api/v1/assets", {
        method: "POST",
        cookie: ownerCookie,
        body: { title: "Missing folder", kind: "image", folderId: "missing-folder" },
      }),
      404,
      "FOLDER_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/assets/${heroAsset.id}/uploads`, {
        method: "POST",
        cookie: ownerCookie,
        body: { filename: "wrong.mp4", contentType: "video/mp4", size: 24 },
      }),
      400,
      "MEDIA_TYPE_MISMATCH",
    );
    const uploadsAfterMismatch = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM upload WHERE asset_id = ?",
      [heroAsset.id],
    );
    check(Number(uploadsAfterMismatch[0]?.count) === 0, "kind mismatch created upload row");
    const heroUpdated = assetResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${heroAsset.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: {
            title: "Hero Updated",
            alt: "New alt",
            tags: ["Launch", "hero"],
            folderId: childFolder.id,
          },
        })
      ).json,
    ).asset;
    check(
      heroUpdated.title === "Hero Updated" &&
        heroUpdated.folderId === childFolder.id &&
        heroUpdated.tags.join(",") === "launch,hero" &&
        heroUpdated.revision === 2,
      `hero update mismatch: ${JSON.stringify(heroUpdated)}`,
    );
    const heroNoOp = assetResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${heroAsset.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: {
            title: "Hero Updated",
            alt: "New alt",
            tags: ["launch", "hero"],
            folderId: childFolder.id,
          },
        })
      ).json,
    ).asset;
    check(heroNoOp.revision === 2, "no-op asset update bumped revision");
    expectError(
      await req(base, `/api/v1/assets/${heroAsset.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { folderId: "missing-folder" },
      }),
      404,
      "FOLDER_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/assets/missing-asset", {
        method: "PUT",
        cookie: ownerCookie,
        body: { title: "Nope" },
      }),
      404,
      "ASSET_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/assets/${heroAsset.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { title: "   " },
      }),
      400,
      "INVALID_REQUEST",
    );
    const heroFilter = assetListResponseSchema.parse(
      (
        await req(base, `/api/v1/assets?folderId=${childFolder.id}&tag=launch&kind=image&q=hero`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      heroFilter.assets.length === 1 && heroFilter.assets[0]?.id === heroAsset.id,
      `asset filter mismatch: ${JSON.stringify(heroFilter)}`,
    );
    const rootFilterBefore = assetListResponseSchema.parse(
      (await req(base, `/api/v1/assets?folderId=${rootFolder.id}`, { cookie: ownerCookie })).json,
    );
    const videoFilterBefore = assetListResponseSchema.parse(
      (await req(base, "/api/v1/assets?kind=video", { cookie: ownerCookie })).json,
    );
    check(
      rootFilterBefore.assets.length === 0 && videoFilterBefore.assets.length === 0,
      "pre-batch folder or kind filter should be empty",
    );
    expectError(
      await req(base, "/api/v1/assets?kind=audio", { cookie: ownerCookie }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/folders/${childFolder.id}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      409,
      "FOLDER_NOT_EMPTY",
    );
    pass(
      `M04.B ${dialect}: folders created/renamed/moved/cycle-checked/deleted, assets tagged/folder-moved/filtered and non-empty folders protected`,
    );

    // Bulk upload validation, idempotent batch reservation and per-file media handling.
    const posterPng = makePng(320, 180, 1);
    const retryPng = makePng(220, 160, 2);
    const mp4 = Uint8Array.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
      0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
    ]);
    const pdf = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
    const fakePdf = new TextEncoder().encode("not a pdf");
    const brokenBytes = Uint8Array.from([1, 2, 3, 4]);
    const privateText = new TextEncoder().encode("private notes");
    const assetsBeforeBatch = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM asset",
    );
    expectError(
      await req(base, "/api/v1/asset-batches", {
        method: "POST",
        body: {
          files: [{ filename: "x.png", contentType: "image/png", size: 1 }],
        },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/asset-batches", {
        method: "POST",
        cookie: staffCookie,
        body: {
          files: [{ filename: "x.png", contentType: "image/png", size: 1 }],
        },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/asset-batches", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          files: [{ filename: "x.html", contentType: "text/html", size: 10 }],
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/asset-batches", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          files: [
            {
              filename: "huge.png",
              contentType: "image/png",
              size: MAX_UPLOAD_BYTES + 1,
            },
          ],
        },
      }),
      413,
      "UPLOAD_TOO_LARGE",
    );
    expectError(
      await req(base, "/api/v1/asset-batches", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          folderId: "missing-folder",
          files: [{ filename: "poster.png", contentType: "image/png", size: posterPng.length }],
        },
      }),
      404,
      "FOLDER_NOT_FOUND",
    );
    const assetsAfterRejectedBatches = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM asset",
    );
    check(
      Number(assetsAfterRejectedBatches[0]?.count) === Number(assetsBeforeBatch[0]?.count),
      "rejected batch reservation created asset rows",
    );
    const batchKey = `m04b-batch-${dialect}`;
    const batchRequest = {
      batchKey,
      folderId: rootFolder.id,
      visibility: "public",
      files: [
        {
          title: "Poster",
          tags: ["Poster", "hero"],
          filename: "poster.png",
          contentType: "image/png",
          size: posterPng.length,
        },
        {
          title: "Clip",
          tags: ["video"],
          filename: "clip.mp4",
          contentType: "video/mp4",
          size: mp4.length,
        },
        {
          title: "Brief",
          filename: "brief.pdf",
          contentType: "application/pdf",
          size: pdf.length,
        },
        {
          title: "Broken",
          filename: "broken.png",
          contentType: "image/png",
          size: retryPng.length,
        },
        {
          title: "Fake PDF",
          filename: "fake.pdf",
          contentType: "application/pdf",
          size: fakePdf.length,
        },
      ],
    };
    const batchCreate = await req(base, "/api/v1/asset-batches", {
      method: "POST",
      cookie: ownerCookie,
      body: batchRequest,
    });
    check(batchCreate.status === 201, `batch create failed: ${batchCreate.text}`);
    const batchBody = assetBatchResponseSchema.parse(batchCreate.json);
    check(
      batchBody.batch.batchKey === batchKey &&
        batchBody.batch.folderId === rootFolder.id &&
        batchBody.batch.visibility === "public" &&
        batchBody.batch.revision === 1 &&
        batchBody.items.length === 5 &&
        batchBody.items.every((item) => item.state === "reserved" && item.retryCount === 0),
      `batch response mismatch: ${JSON.stringify(batchBody)}`,
    );
    const posterItem = batchBody.items[0];
    const clipItem = batchBody.items[1];
    const briefItem = batchBody.items[2];
    const brokenItem = batchBody.items[3];
    const fakeItem = batchBody.items[4];
    check(
      posterItem !== undefined &&
        clipItem !== undefined &&
        briefItem !== undefined &&
        brokenItem !== undefined &&
        fakeItem !== undefined,
      "batch item slots missing",
    );
    const batchAssets = assetListResponseSchema.parse(
      (await req(base, `/api/v1/assets?folderId=${rootFolder.id}`, { cookie: ownerCookie })).json,
    );
    check(
      batchAssets.assets.length === 5 &&
        batchAssets.assets.find((asset) => asset.id === posterItem.assetId)?.kind === "image" &&
        batchAssets.assets.find((asset) => asset.id === posterItem.assetId)?.tags.join(",") ===
          "poster,hero" &&
        batchAssets.assets.find((asset) => asset.id === clipItem.assetId)?.kind === "video" &&
        batchAssets.assets.find((asset) => asset.id === briefItem.assetId)?.kind === "file" &&
        batchAssets.assets.every((asset) => asset.folderId === rootFolder.id),
      `batch assets mismatch: ${JSON.stringify(batchAssets)}`,
    );
    const uploadRowsAfterBatch = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM upload",
    );
    check(Number(uploadRowsAfterBatch[0]?.count) === 5, "batch upload rows mismatch");
    const batchReplay = await req(base, "/api/v1/asset-batches", {
      method: "POST",
      cookie: ownerCookie,
      body: batchRequest,
    });
    check(batchReplay.status === 200, `batch replay status mismatch: ${batchReplay.status}`);
    const replayedBatch = assetBatchResponseSchema.parse(batchReplay.json);
    const assetsAfterReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM asset",
    );
    const uploadsAfterReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM upload",
    );
    check(
      replayedBatch.batch.id === batchBody.batch.id &&
        replayedBatch.items.map((item) => item.id).join(",") ===
          batchBody.items.map((item) => item.id).join(",") &&
        Number(assetsAfterReplay[0]?.count) === Number(assetsAfterRejectedBatches[0]?.count) + 5 &&
        Number(uploadsAfterReplay[0]?.count) === 5,
      "batch replay duplicated assets or uploads",
    );
    const batchDetailBefore = assetBatchResponseSchema.parse(
      (
        await req(base, `/api/v1/asset-batches/${batchBody.batch.id}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      batchDetailBefore.items.length === 5 &&
        batchDetailBefore.items.every((item) => item.state === "reserved"),
      "batch detail before content mismatch",
    );
    expectError(
      await req(base, "/api/v1/asset-batches/missing-batch", { cookie: ownerCookie }),
      404,
      "ASSET_BATCH_NOT_FOUND",
    );
    const putContent = async (uploadId: string, contentType: string, bytes: Uint8Array) =>
      rawReq(base, `/api/v1/uploads/${uploadId}/content`, {
        method: "PUT",
        cookie: ownerCookie,
        bytes,
        headers: { "content-type": contentType },
      });
    const posterPut = await putContent(posterItem.uploadId, "image/png", posterPng);
    check(
      posterPut.status === 200 &&
        uploadResponseSchema.parse(posterPut.json).upload.state === "quarantined" &&
        uploadResponseSchema.parse(posterPut.json).upload.width === 320 &&
        uploadResponseSchema.parse(posterPut.json).upload.height === 180,
      `poster content quarantine failed: ${posterPut.text}`,
    );
    const clipPut = await putContent(clipItem.uploadId, "video/mp4", mp4);
    const clipUpload = uploadResponseSchema.parse(clipPut.json).upload;
    check(
      clipPut.status === 200 &&
        clipUpload.state === "quarantined" &&
        clipUpload.width === null &&
        clipUpload.height === null,
      `clip content quarantine mismatch: ${clipPut.text}`,
    );
    const briefPut = await putContent(briefItem.uploadId, "application/pdf", pdf);
    check(
      briefPut.status === 200 &&
        uploadResponseSchema.parse(briefPut.json).upload.state === "quarantined",
      `brief content quarantine failed: ${briefPut.text}`,
    );
    const brokenPut = await putContent(brokenItem.uploadId, "image/png", brokenBytes);
    expectError(brokenPut, 400, "UPLOAD_INVALID");
    const fakePut = await putContent(fakeItem.uploadId, "application/pdf", fakePdf);
    expectError(fakePut, 400, "UPLOAD_INVALID");
    const rejectedUploads = await inspector.query<{
      id: string;
      state: string;
      error_code: string | null;
    }>("SELECT id, state, error_code FROM upload WHERE id IN (?, ?) ORDER BY id", [
      brokenItem.uploadId,
      fakeItem.uploadId,
    ]);
    check(
      rejectedUploads.length === 2 &&
        rejectedUploads.find((row) => row.id === brokenItem.uploadId)?.state === "rejected" &&
        rejectedUploads.find((row) => row.id === brokenItem.uploadId)?.error_code ===
          "size_mismatch" &&
        rejectedUploads.find((row) => row.id === fakeItem.uploadId)?.state === "rejected" &&
        rejectedUploads.find((row) => row.id === fakeItem.uploadId)?.error_code === "invalid_media",
      `rejected uploads mismatch: ${JSON.stringify(rejectedUploads)}`,
    );
    const batchDetailAfterContent = assetBatchResponseSchema.parse(
      (
        await req(base, `/api/v1/asset-batches/${batchBody.batch.id}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const itemById = (id: string) => batchDetailAfterContent.items.find((item) => item.id === id);
    check(
      itemById(posterItem.id)?.state === "quarantined" &&
        itemById(clipItem.id)?.state === "quarantined" &&
        itemById(briefItem.id)?.state === "quarantined" &&
        itemById(brokenItem.id)?.state === "rejected" &&
        itemById(brokenItem.id)?.errorCode === "size_mismatch" &&
        itemById(fakeItem.id)?.state === "rejected" &&
        itemById(fakeItem.id)?.errorCode === "invalid_media",
      `batch item states after content mismatch: ${JSON.stringify(batchDetailAfterContent.items)}`,
    );
    const finalizeMedia = async (item: { assetId: string; uploadId: string }, alt: string) =>
      req(base, `/api/v1/assets/${item.assetId}/finalize`, {
        method: "POST",
        cookie: ownerCookie,
        body: { uploadId: item.uploadId, alt },
      });
    const posterFinalize = await finalizeMedia(posterItem, "Poster alt");
    check(posterFinalize.status === 202, `poster finalize failed: ${posterFinalize.text}`);
    const posterVersion = assetFinalizeResponseSchema.parse(posterFinalize.json);
    const posterFinalizeReplay = await finalizeMedia(posterItem, "Poster alt");
    check(
      posterFinalizeReplay.status === 200 &&
        assetFinalizeResponseSchema.parse(posterFinalizeReplay.json).versionId ===
          posterVersion.versionId,
      "poster finalize replay mismatch",
    );
    const clipFinalize = await finalizeMedia(clipItem, "Clip alt");
    const briefFinalize = await finalizeMedia(briefItem, "Brief alt");
    check(
      clipFinalize.status === 202 && briefFinalize.status === 202,
      "clip or brief finalize failed",
    );
    expectError(await finalizeMedia(brokenItem, "Broken alt"), 409, "UPLOAD_INVALID");
    const publicBeforeWorker = publicAssetListResponseSchema.parse(
      (await req(base, "/api/v1/public/assets")).json,
    );
    expectError(
      await req(base, `/api/v1/public/assets/${posterItem.assetId}/content`),
      404,
      "ASSET_NOT_FOUND",
    );
    check(
      publicBeforeWorker.assets.length === 0,
      "processing batch assets appeared in public list before worker",
    );
    await runWorkerOnce(workerEnv);
    const posterDetail = assetDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${posterItem.assetId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const posterVariant = posterDetail.versions[0]?.variants[0];
    check(
      posterDetail.asset.state === "ready" &&
        posterDetail.versions.length === 1 &&
        posterDetail.versions[0]?.variants.length === 1 &&
        posterVariant?.recipe === MEDIA_THUMBNAIL_RECIPE &&
        posterVariant.width === 256 &&
        posterVariant.height === 144 &&
        posterVariant.contentType === "image/webp",
      `poster detail after worker mismatch: ${JSON.stringify(posterDetail)}`,
    );
    const clipDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${clipItem.assetId}`, { cookie: ownerCookie })).json,
    );
    const briefDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${briefItem.assetId}`, { cookie: ownerCookie })).json,
    );
    check(
      clipDetail.asset.kind === "video" &&
        clipDetail.asset.state === "ready" &&
        clipDetail.versions.length === 1 &&
        clipDetail.versions[0]?.variants.length === 0 &&
        briefDetail.asset.kind === "file" &&
        briefDetail.asset.state === "ready" &&
        briefDetail.versions.length === 1 &&
        briefDetail.versions[0]?.variants.length === 0,
      "video/file ready details mismatch",
    );
    const batchDetailAfterWorker = assetBatchResponseSchema.parse(
      (
        await req(base, `/api/v1/asset-batches/${batchBody.batch.id}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      batchDetailAfterWorker.items.find((item) => item.id === posterItem.id)?.state ===
        "finalized" &&
        batchDetailAfterWorker.items.find((item) => item.id === clipItem.id)?.state ===
          "finalized" &&
        batchDetailAfterWorker.items.find((item) => item.id === briefItem.id)?.state ===
          "finalized" &&
        batchDetailAfterWorker.items.find((item) => item.id === brokenItem.id)?.state ===
          "rejected" &&
        batchDetailAfterWorker.items.find((item) => item.id === fakeItem.id)?.state === "rejected",
      `batch item states after worker mismatch: ${JSON.stringify(batchDetailAfterWorker.items)}`,
    );
    const posterContent = await rawReq(base, `/api/v1/assets/${posterItem.assetId}/content`, {
      cookie: ownerCookie,
    });
    const publicPosterContent = await rawReq(
      base,
      `/api/v1/public/assets/${posterItem.assetId}/content`,
    );
    const publicClipContent = await rawReq(
      base,
      `/api/v1/public/assets/${clipItem.assetId}/content`,
    );
    const publicBriefContent = await rawReq(
      base,
      `/api/v1/public/assets/${briefItem.assetId}/content`,
    );
    const publicAfterWorker = publicAssetListResponseSchema.parse(
      (await req(base, "/api/v1/public/assets")).json,
    );
    check(
      posterContent.status === 200 &&
        bytesEqual(posterContent.bytes, posterPng) &&
        publicPosterContent.status === 200 &&
        bytesEqual(publicPosterContent.bytes, posterPng) &&
        publicClipContent.status === 200 &&
        (publicClipContent.response.headers.get("content-type") ?? "") === "video/mp4" &&
        bytesEqual(publicClipContent.bytes, mp4) &&
        publicBriefContent.status === 200 &&
        (publicBriefContent.response.headers.get("content-type") ?? "") === "application/pdf" &&
        bytesEqual(publicBriefContent.bytes, pdf) &&
        publicAfterWorker.assets.length === 3 &&
        publicAfterWorker.assets.find((asset) => asset.id === posterItem.assetId)?.kind ===
          "image" &&
        publicAfterWorker.assets.find((asset) => asset.id === clipItem.assetId)?.kind === "video" &&
        publicAfterWorker.assets.find((asset) => asset.id === briefItem.assetId)?.kind === "file",
      `media original content or public projection mismatch: ${posterContent.status}/${publicPosterContent.status}/${publicClipContent.status}/${publicBriefContent.status}`,
    );
    expectError(
      await req(
        base,
        `/api/v1/public/assets/${clipItem.assetId}/variants/thumb:256:webp:80/content`,
      ),
      404,
      "VARIANT_NOT_FOUND",
    );
    expectError(await finalizeMedia(brokenItem, "Broken alt"), 409, "UPLOAD_INVALID");
    pass(
      `M04.B ${dialect}: idempotent batch reservation, image/video/PDF content validation and worker produced one image variant with verified original video/file bytes`,
    );

    // Retry one rejected item without duplicating peers; restricted file isolation.
    expectError(
      await req(base, `/api/v1/asset-batches/${batchBody.batch.id}/items/${posterItem.id}/retry`, {
        method: "POST",
        cookie: ownerCookie,
      }),
      409,
      "MEDIA_BATCH_ITEM_NOT_RETRYABLE",
    );
    expectError(
      await req(base, `/api/v1/asset-batches/${batchBody.batch.id}/items/missing-item/retry`, {
        method: "POST",
        cookie: ownerCookie,
      }),
      404,
      "ASSET_BATCH_ITEM_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/asset-batches/missing-batch/items/missing-item/retry`, {
        method: "POST",
        cookie: ownerCookie,
      }),
      404,
      "ASSET_BATCH_NOT_FOUND",
    );
    const retryBrokenResponse = await req(
      base,
      `/api/v1/asset-batches/${batchBody.batch.id}/items/${brokenItem.id}/retry`,
      { method: "POST", cookie: ownerCookie },
    );
    check(
      retryBrokenResponse.status === 201,
      `broken item retry failed: ${retryBrokenResponse.text}`,
    );
    const retryBroken = assetBatchRetryResponseSchema.parse(retryBrokenResponse.json);
    check(
      retryBroken.item.assetId === brokenItem.assetId &&
        retryBroken.item.retryCount === 1 &&
        retryBroken.item.state === "reserved" &&
        retryBroken.item.uploadId === retryBroken.upload.id &&
        retryBroken.upload.id !== brokenItem.uploadId &&
        retryBroken.upload.assetId === brokenItem.assetId &&
        retryBroken.upload.state === "reserved",
      `broken retry response mismatch: ${JSON.stringify(retryBroken)}`,
    );
    const batchAfterRetry = assetBatchResponseSchema.parse(
      (
        await req(base, `/api/v1/asset-batches/${batchBody.batch.id}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      batchAfterRetry.items.find((item) => item.id === posterItem.id)?.uploadId ===
        posterItem.uploadId &&
        batchAfterRetry.items.find((item) => item.id === posterItem.id)?.state === "finalized" &&
        batchAfterRetry.items.find((item) => item.id === clipItem.id)?.uploadId ===
          clipItem.uploadId &&
        batchAfterRetry.items.find((item) => item.id === fakeItem.id)?.state === "rejected" &&
        batchAfterRetry.items.find((item) => item.id === brokenItem.id)?.uploadId ===
          retryBroken.upload.id,
      "retrying one item changed successful peers",
    );
    const retryPut = await putContent(retryBroken.upload.id, "image/png", retryPng);
    check(retryPut.status === 200, `retry content failed: ${retryPut.status} ${retryPut.text}`);
    const retryUpload = uploadResponseSchema.parse(retryPut.json).upload;
    check(
      retryPut.status === 200 &&
        retryUpload.state === "quarantined" &&
        retryUpload.width === 220 &&
        retryUpload.height === 160,
      `retry content quarantine mismatch: ${retryPut.text}`,
    );
    const retryFinalize = await finalizeMedia(
      { assetId: brokenItem.assetId, uploadId: retryBroken.upload.id },
      "Broken retry alt",
    );
    check(retryFinalize.status === 202, `retry finalize failed: ${retryFinalize.text}`);
    const retryVersion = assetFinalizeResponseSchema.parse(retryFinalize.json);
    await runWorkerOnce(workerEnv);
    const brokenDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${brokenItem.assetId}`, { cookie: ownerCookie })).json,
    );
    check(
      brokenDetail.asset.state === "ready" &&
        brokenDetail.versions.length === 1 &&
        brokenDetail.versions[0]?.id === retryVersion.versionId &&
        brokenDetail.versions[0]?.variants.length === 1 &&
        brokenDetail.versions[0]?.variants[0]?.width === 220 &&
        brokenDetail.versions[0]?.variants[0]?.height === 160,
      `retried broken asset detail mismatch: ${JSON.stringify(brokenDetail)}`,
    );
    await runWorkerOnce(workerEnv);
    const variantsAfterReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM variant",
    );
    check(Number(variantsAfterReplay[0]?.count) === 2, "worker replay duplicated variants");
    const restrictedCreate = await req(base, "/api/v1/asset-batches", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        visibility: "restricted",
        files: [
          {
            title: "Secret File",
            filename: "secret.txt",
            contentType: "text/plain",
            size: privateText.length,
          },
        ],
      },
    });
    check(
      restrictedCreate.status === 201,
      `restricted batch create failed: ${restrictedCreate.text}`,
    );
    const restrictedBatch = assetBatchResponseSchema.parse(restrictedCreate.json);
    const secretItem = restrictedBatch.items[0];
    check(
      secretItem !== undefined && restrictedBatch.batch.visibility === "restricted",
      "restricted batch item missing",
    );
    const secretPut = await putContent(secretItem.uploadId, "text/plain", privateText);
    check(secretPut.status === 200, `secret content put failed: ${secretPut.text}`);
    const secretFinalize = await finalizeMedia(secretItem, "");
    check(secretFinalize.status === 202, `secret finalize failed: ${secretFinalize.text}`);
    await runWorkerOnce(workerEnv);
    const publicAfterRestricted = publicAssetListResponseSchema.parse(
      (await req(base, "/api/v1/public/assets")).json,
    );
    expectError(
      await req(base, `/api/v1/public/assets/${secretItem.assetId}/content`),
      404,
      "ASSET_NOT_FOUND",
    );
    const secretStaffContent = await rawReq(base, `/api/v1/assets/${secretItem.assetId}/content`, {
      cookie: ownerCookie,
    });
    expectError(
      await req(base, `/api/v1/assets/${secretItem.assetId}/content`, { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, `/api/v1/assets/${secretItem.assetId}/content`),
      401,
      "UNAUTHENTICATED",
    );
    check(
      publicAfterRestricted.assets.length === 4 &&
        publicAfterRestricted.assets.every((asset) => asset.id !== secretItem.assetId) &&
        secretStaffContent.status === 200 &&
        (secretStaffContent.response.headers.get("content-type") ?? "") === "text/plain" &&
        bytesEqual(secretStaffContent.bytes, privateText),
      "restricted text file leaked or staff content failed",
    );
    pass(
      `M04.B ${dialect}: rejected batch item retried on same asset without touching peers; restricted text file stayed hidden publicly and served only to media.write`,
    );

    // Final filters and database invariants.
    const rootFilterFinal = assetListResponseSchema.parse(
      (await req(base, `/api/v1/assets?folderId=${rootFolder.id}`, { cookie: ownerCookie })).json,
    );
    const childFilterFinal = assetListResponseSchema.parse(
      (await req(base, `/api/v1/assets?folderId=${childFolder.id}`, { cookie: ownerCookie })).json,
    );
    const posterTagFilter = assetListResponseSchema.parse(
      (await req(base, "/api/v1/assets?tag=poster", { cookie: ownerCookie })).json,
    );
    const videoKindFilter = assetListResponseSchema.parse(
      (await req(base, "/api/v1/assets?kind=video", { cookie: ownerCookie })).json,
    );
    const clipQueryFilter = assetListResponseSchema.parse(
      (await req(base, "/api/v1/assets?q=clip", { cookie: ownerCookie })).json,
    );
    const batchList = assetBatchListResponseSchema.parse(
      (await req(base, "/api/v1/asset-batches", { cookie: ownerCookie })).json,
    );
    check(
      rootFilterFinal.assets.length === 5 &&
        childFilterFinal.assets.length === 1 &&
        childFilterFinal.assets[0]?.id === heroAsset.id &&
        posterTagFilter.assets.length === 1 &&
        posterTagFilter.assets[0]?.id === posterItem.assetId &&
        videoKindFilter.assets.length === 1 &&
        videoKindFilter.assets[0]?.id === clipItem.assetId &&
        clipQueryFilter.assets.length === 1 &&
        clipQueryFilter.assets[0]?.id === clipItem.assetId &&
        batchList.batches.length === 2,
      "final asset filters or batch list mismatch",
    );
    const folderRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM folder",
    );
    const assetRows = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM asset GROUP BY state ORDER BY state",
    );
    const uploadRows = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM upload GROUP BY state ORDER BY state",
    );
    const versionRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM asset_version",
    );
    const variantRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM variant",
    );
    const blobRows = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM blob GROUP BY state ORDER BY state",
    );
    const batchItemRows = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM asset_batch_item GROUP BY state ORDER BY state",
    );
    check(
      Number(folderRows[0]?.count) === 2 &&
        assetRows.length === 2 &&
        Number(assetRows.find((row) => row.state === "ready")?.count) === 5 &&
        Number(assetRows.find((row) => row.state === "draft")?.count) === 2 &&
        uploadRows.length === 2 &&
        Number(uploadRows.find((row) => row.state === "finalized")?.count) === 5 &&
        Number(uploadRows.find((row) => row.state === "rejected")?.count) === 2 &&
        Number(versionRows[0]?.count) === 5 &&
        Number(variantRows[0]?.count) === 2 &&
        blobRows.length === 1 &&
        Number(blobRows[0]?.state === "clean" ? blobRows[0]?.count : -1) === 7 &&
        batchItemRows.length === 2 &&
        Number(batchItemRows.find((row) => row.state === "finalized")?.count) === 5 &&
        Number(batchItemRows.find((row) => row.state === "rejected")?.count) === 1,
      `M04.B DB counts mismatch: assets=${JSON.stringify(assetRows)} uploads=${JSON.stringify(uploadRows)} versions=${JSON.stringify(versionRows)} variants=${JSON.stringify(variantRows)} blobs=${JSON.stringify(blobRows)} items=${JSON.stringify(batchItemRows)}`,
    );
    const outboxRows = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'media.ready' ORDER BY id",
    );
    check(
      outboxRows.length === 5 &&
        outboxRows.every((row) => {
          const payload = parseJson(row.payload) as Record<string, unknown>;
          return typeof payload.assetId === "string" && typeof payload.versionId === "string";
        }),
      `media.ready outbox mismatch: ${JSON.stringify(outboxRows)}`,
    );
    const auditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit ORDER BY id",
    );
    const auditMap = new Map<string, number>();
    for (const row of auditRows) {
      auditMap.set(row.action, (auditMap.get(row.action) ?? 0) + 1);
    }
    check(
      auditMap.get("folder.created") === 3 &&
        auditMap.get("folder.updated") === 2 &&
        auditMap.get("folder.deleted") === 1 &&
        auditMap.get("asset.created") === 1 &&
        auditMap.get("asset.updated") === 1 &&
        auditMap.get("asset.batch_created") === 2 &&
        auditMap.get("asset.batch_item_retried") === 1 &&
        auditMap.get("upload.quarantined") === 5 &&
        auditMap.get("upload.rejected") === 2 &&
        auditMap.get("media.finalize_requested") === 5 &&
        auditMap.get("media.ready") === 5 &&
        (auditMap.get("upload.created") ?? 0) === 0,
      `M04.B audit counts mismatch: ${JSON.stringify([...auditMap])}`,
    );
    const auditText = auditRows
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    const outboxText = outboxRows.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    check(
      !auditText.includes("Hero") &&
        !auditText.includes("Campaigns") &&
        !auditText.includes("Spring") &&
        !auditText.includes("poster.png") &&
        !auditText.includes("clip.mp4") &&
        !auditText.includes("brief.pdf") &&
        !auditText.includes("broken.png") &&
        !auditText.includes("fake.pdf") &&
        !auditText.includes("private notes") &&
        !auditText.includes("Secret File") &&
        !auditText.includes("secret.txt") &&
        !outboxText.includes("Hero") &&
        !outboxText.includes("poster"),
      `media audit or outbox leaked content: ${auditText} ${outboxText}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 77, "schema level 77 not recorded");
    pass(
      `M04.B ${dialect}: folder/asset/upload/version/variant/blob/outbox/audit counts, redaction and schema 77 verified`,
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
    const reloadedFolders = folderListResponseSchema.parse(
      (await req(base, "/api/v1/folders", { cookie: ownerCookie2 })).json,
    );
    const reloadedRootAssets = assetListResponseSchema.parse(
      (await req(base, `/api/v1/assets?folderId=${rootFolder.id}`, { cookie: ownerCookie2 })).json,
    );
    const reloadedChildAssets = assetListResponseSchema.parse(
      (await req(base, `/api/v1/assets?folderId=${childFolder.id}`, { cookie: ownerCookie2 })).json,
    );
    const reloadedBatches = assetBatchListResponseSchema.parse(
      (await req(base, "/api/v1/asset-batches", { cookie: ownerCookie2 })).json,
    );
    const reloadedBatch = assetBatchResponseSchema.parse(
      (
        await req(base, `/api/v1/asset-batches/${batchBody.batch.id}`, {
          cookie: ownerCookie2,
        })
      ).json,
    );
    const reloadedPrivateBatch = assetBatchResponseSchema.parse(
      (
        await req(base, `/api/v1/asset-batches/${restrictedBatch.batch.id}`, {
          cookie: ownerCookie2,
        })
      ).json,
    );
    const reloadedClip = await rawReq(base, `/api/v1/public/assets/${clipItem.assetId}/content`);
    const reloadedPrivate = await rawReq(base, `/api/v1/assets/${secretItem.assetId}/content`, {
      cookie: ownerCookie2,
    });
    expectError(
      await req(base, `/api/v1/public/assets/${secretItem.assetId}/content`),
      404,
      "ASSET_NOT_FOUND",
    );
    check(
      reloadedFolders.folders.length === 2 &&
        reloadedFolders.folders.some(
          (folder) => folder.name === "Spring Launch" && folder.revision === 2,
        ) &&
        reloadedRootAssets.assets.length === 5 &&
        reloadedChildAssets.assets.length === 1 &&
        reloadedChildAssets.assets[0]?.tags.join(",") === "launch,hero" &&
        reloadedBatches.batches.length === 2 &&
        reloadedBatch.items.find((item) => item.id === posterItem.id)?.state === "finalized" &&
        reloadedBatch.items.find((item) => item.id === brokenItem.id)?.state === "finalized" &&
        reloadedBatch.items.find((item) => item.id === brokenItem.id)?.retryCount === 1 &&
        reloadedBatch.items.find((item) => item.id === fakeItem.id)?.state === "rejected" &&
        reloadedPrivateBatch.items[0]?.state === "finalized" &&
        reloadedClip.status === 200 &&
        bytesEqual(reloadedClip.bytes, mp4) &&
        reloadedPrivate.status === 200 &&
        bytesEqual(reloadedPrivate.bytes, privateText),
      "M04.B directory/batch/media state did not persist after restart",
    );
    pass(
      `M04.B ${dialect}: folders, tags, batch item states/retry, video/PDF/text bytes and restricted isolation persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M04.B checks passed\n");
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
