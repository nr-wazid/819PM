#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
  apiErrorResponseSchema,
  assetDetailResponseSchema,
  assetFinalizeResponseSchema,
  assetResponseSchema,
  backupCreateResponseSchema,
  backupDetailResponseSchema,
  backupListResponseSchema,
  claimOwnerResponseSchema,
  connectionSummarySchema,
  outboundDeliveryEnqueueResponseSchema,
  publicAssetListResponseSchema,
  restoreListResponseSchema,
  restoreResponseSchema,
  sitePublicPageResponseSchema,
  uploadResponseSchema,
} from "@sbp/contracts";
import { createObjectStorage, MEDIA_THUMBNAIL_RECIPE, sha256HexBytes } from "@sbp/core";
import { bootstrapInstallation, type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";
import { createWorkerLogger } from "../apps/worker/src/logger";
import { runDueJobsOnce } from "../apps/worker/src/runtime";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const CLI_SCRIPT = fileURLToPath(new URL("./backup-recovery.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M58A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const RECOVERY_SECRET = "m58a-separate-recovery-key-0123456789abcdef";
const PG_DUMP_COMMAND = "docker exec 819pm-postgres pg_dump -U postgres -Fc -d {database}";
const PG_RESTORE_COMMAND =
  "docker exec -i 819pm-postgres pg_restore -U postgres --no-owner --exit-on-error -d {database}";
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};
const silentLogger = createWorkerLogger({ level: "silent" });

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson(value: unknown): Record<string, unknown> {
  return typeof value === "string"
    ? (JSON.parse(value) as Record<string, unknown>)
    : ((value ?? {}) as Record<string, unknown>);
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
function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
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
          children: [
            {
              id: "card-1",
              type: "card",
              props: { title },
              children: [],
            },
          ],
        },
      ],
    },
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
  const convert = (sqlText: string) => {
    let index = 0;
    return sqlText.replaceAll("?", () => `$${++index}`);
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
function pgDbUrl(databaseName: string): string {
  const url = new URL(PG_ADMIN_URL);
  url.pathname = `/${databaseName}`;
  return url.toString();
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
      const probe = await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) });
      if (probe.status === 200) {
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
) {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status}: ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
  return parsed.data;
}
async function signInOwner(baseUrl: string, email: string): Promise<string> {
  const signIn = await req(baseUrl, "/api/auth/sign-in/email", {
    method: "POST",
    body: { email, password: PASSWORD },
  });
  check(signIn.status === 200, `owner sign-in failed: ${signIn.text}`);
  return cookieHeader(signIn.response);
}
async function runWorker(
  database: DatabaseHandle,
  options: {
    storage: ReturnType<typeof createObjectStorage>;
    appUrl: string;
    secret: string;
    label: string;
  },
) {
  return runDueJobsOnce(database, {
    workerId: `w-m58a-${options.label}-${Date.now()}`,
    mode: "separate",
    leaseMs: 60_000,
    batchSize: 100,
    logger: silentLogger,
    storage: options.storage,
    betterAuthSecret: options.secret,
    appUrl: options.appUrl,
  });
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m58a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const backupRoot = join(workDir, `backups-${dialect}`);
  const restoreRoot = join(workDir, `restores-${dialect}`);
  const manifestPointer = join(workDir, `backup-manifest-${dialect}.json`);
  const sourceBucket = STORAGE_ENV.S3_BUCKET;
  const targetBucket = `m58a-${dialect}-${process.pid}-${Date.now().toString(36)}`.slice(0, 63);
  const cliBucket = `m58a-cli-${dialect}-${process.pid}-${Date.now().toString(36)}`.slice(0, 63);
  let env: Record<string, string>;
  let sourceInspector: Inspector;
  let sourceHandleForWorker: DatabaseHandle;
  let targetInspectorLocal: Inspector | null = null;
  let freshServerRef: Server | null = null;
  let pendingJobIdLocal = "";
  let connectionIdLocal = "";
  let settledEventIdLocal = "";
  let sourceSqlitePath: string | null = null;
  let _sourcePgName: string | null = null;
  let sourceDbTarget = "";
  if (dialect === "sqlite") {
    const path = join(workDir, "source.sqlite");
    cleanupPaths.push(path);
    sourceSqlitePath = path;
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    sourceInspector = sqliteInspector(path);
    sourceHandleForWorker = openSqliteDatabase(path);
  } else {
    const name = `svc_m58a_src_${process.pid}`;
    _sourcePgName = name;
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE "${name}"`);
    createdDatabases.push(name);
    sourceDbTarget = pgDbUrl(name);
    const setup = openPostgresDatabase(sourceDbTarget);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "postgres", DATABASE_URL: sourceDbTarget };
    sourceInspector = pgInspector(sourceDbTarget);
    sourceHandleForWorker = openPostgresDatabase(sourceDbTarget);
  }
  const authSecret = `m58a-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const claimToken = `m58a-claim-token-${dialect}-${process.pid}`;
  const serverEnv: Record<string, string> = {
    ...env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: authSecret,
    INSTALL_CLAIM_TOKEN: claimToken,
    BACKUP_ROOT_DIR: backupRoot,
    RESTORE_ROOT_DIR: restoreRoot,
    BACKUP_MANIFEST_PATH: manifestPointer,
    RECOVERY_KEY_REF: "env:BACKUP_RECOVERY_KEY",
    BACKUP_RECOVERY_KEY: RECOVERY_SECRET,
    PG_DUMP_COMMAND,
    PG_RESTORE_COMMAND,
  };
  const port = await freePort();
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  const sourceStorage = createObjectStorage({
    endpoint: STORAGE_ENV.S3_ENDPOINT,
    region: STORAGE_ENV.S3_REGION,
    accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
    secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
    bucket: sourceBucket,
  });
  await sourceStorage.ensureBucket();
  const sinkRequests: Array<{ headers: Record<string, string | string[] | undefined> }> = [];
  const sinkServer: HttpServer = createHttpServer((request, response) => {
    sinkRequests.push({ headers: request.headers });
    request.resume();
    response.statusCode = 200;
    response.end("ok");
  });
  await new Promise<void>((resolve) => sinkServer.listen(0, "127.0.0.1", () => resolve()));
  const sinkAddress = sinkServer.address();
  const sinkPort = typeof sinkAddress === "object" && sinkAddress ? sinkAddress.port : 0;
  const manifestObjectKeys: string[] = [];
  try {
    const backupsPage = await req(base, "/admin/backups");
    check(
      backupsPage.status === 200 && backupsPage.text.includes("Backup and recovery"),
      `backup admin page missing: ${backupsPage.status}`,
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/backups"),
      "backup nav missing",
    );

    const ownerEmail = `owner-m58a-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    let ownerCookie = await signInOwner(base, ownerEmail);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m58a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff signup failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/backups"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/backups", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/backups", {
        method: "POST",
        body: { destinationRef: "blocked", kind: "disaster" },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/backups", {
        method: "POST",
        cookie: staffCookie,
        body: { destinationRef: "blocked", kind: "disaster" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/backups", {
        method: "POST",
        cookie: ownerCookie,
        body: { destinationRef: "../escape", kind: "disaster" },
      }),
      400,
      "INVALID_REQUEST",
    );
    const ownerRules = await sourceInspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = 'backup.operate'",
    );
    check(Number(ownerRules[0]?.count) === 1, "owner backup.operate rule missing");

    // Seed a saved public page.
    const source = await req(base, "/api/v1/translation-sources/recovery-home", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "recovery-home" }, requiredFields: [] },
    });
    check(source.status === 200, `translation source failed: ${source.text}`);
    const tr = await req(base, "/api/v1/translations/recovery-home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/home" },
    });
    check(tr.status === 200, `translation path failed: ${tr.text}`);
    const designCreate = await req(base, "/api/v1/designs", {
      method: "POST",
      cookie: ownerCookie,
      body: { pageKey: "recovery-home", locale: "en" },
    });
    check(designCreate.status === 201, `design create failed: ${designCreate.text}`);
    const designId = String((designCreate.json as { design?: { id?: string } }).design?.id ?? "");
    const revisionCreate = await req(base, `/api/v1/designs/${designId}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: pageTree("Saved Home") },
    });
    check(revisionCreate.status === 201, `design revision failed: ${revisionCreate.text}`);
    const revisionId = String((revisionCreate.json as { revisionId?: string }).revisionId ?? "");
    const released = await req(
      base,
      `/api/v1/designs/${designId}/revisions/${revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(released.status === 200, `design release failed: ${released.text}`);
    const pageConfig = await req(base, "/api/v1/site/pages/recovery-home", {
      method: "PUT",
      cookie: ownerCookie,
      body: { access: "public", layoutKey: "default" },
    });
    check(pageConfig.status === 200, `page config failed: ${pageConfig.text}`);
    const siteRelease = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 0, revisionIds: [revisionId] },
    });
    check(siteRelease.status === 201, `site release failed: ${siteRelease.text}`);
    check((siteRelease.json as { state?: string }).state === "active", "site release not active");
    const sourcePage = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      sourcePage.generation === 1 && JSON.stringify(sourcePage.tree).includes("Saved Home"),
      "source public page setup mismatch",
    );

    // Seed a restricted private file (media asset) and settled external webhook delivery.
    const asset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Private recovery file", alt: "Private", visibility: "restricted" },
        })
      ).json,
    ).asset;
    const png = makePng(160, 100, 58);
    const upload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${asset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "private.png", contentType: "image/png", size: png.length },
        })
      ).json,
    ).upload;
    const contentPut = await rawReq(base, `/api/v1/uploads/${upload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png,
      headers: { "content-type": "image/png" },
    });
    check(contentPut.status === 200, `upload content failed: ${contentPut.text}`);
    const finalize = assetFinalizeResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${asset.id}/finalize`, {
          method: "POST",
          cookie: ownerCookie,
          body: { uploadId: upload.id, alt: "Private file" },
        })
      ).json,
    );
    const connection = connectionSummarySchema.parse(
      (
        await req(base, "/api/v1/connections", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            kind: "webhook",
            provider: "internal",
            label: "Recovery sink",
            config: {},
            scopes: ["events"],
          },
        })
      ).json,
    );
    const connectionTest = await req(base, `/api/v1/connections/${connection.id}/test`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(
      connectionTest.status === 200 &&
        (connectionTest.json as { state?: string }).state === "connected",
      `connection test failed: ${connectionTest.text}`,
    );
    const subscription = await req(base, `/api/v1/connections/${connection.id}/subscription`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { url: `http://127.0.0.1:${sinkPort}/hook`, eventTypes: ["integration.checked"] },
    });
    check(subscription.status === 200, `subscription setup failed: ${subscription.text}`);
    const settledEventId = `evt-settled-${dialect}`;
    const deliveryEnqueue = await req(
      base,
      `/api/v1/connections/${connection.id}/outbound-deliveries`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: {
          eventId: settledEventId,
          eventType: "integration.checked",
          payload: { note: "private payload" },
        },
      },
    );
    check(deliveryEnqueue.status === 202, `outbound enqueue failed: ${deliveryEnqueue.text}`);
    outboundDeliveryEnqueueResponseSchema.parse(deliveryEnqueue.json);
    const sourceRun = await runWorker(sourceHandleForWorker, {
      storage: sourceStorage,
      appUrl: base,
      secret: authSecret,
      label: `source-${dialect}`,
    });
    check(
      sourceRun.claimed >= 2 && sourceRun.completed >= 2 && sourceRun.isolated === false,
      `source worker did not settle setup jobs: ${JSON.stringify(sourceRun)}`,
    );
    check(
      sinkRequests.length === 1,
      `settled webhook delivery count mismatch: ${sinkRequests.length}`,
    );
    const assetReady = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${asset.id}`, { cookie: ownerCookie })).json,
    );
    const readyVersion = assetReady.versions.find(
      (version) => version.id === assetReady.asset.currentVersionId,
    );
    const variant = readyVersion?.variants[0];
    check(
      assetReady.asset.state === "ready" &&
        finalize.versionId === assetReady.asset.currentVersionId &&
        variant !== undefined &&
        variant.blobKey.startsWith("media/restricted/") &&
        variant.digest.length === 64,
      `restricted asset setup mismatch: ${JSON.stringify(assetReady)}`,
    );
    const privateContent = await rawReq(
      base,
      `/api/v1/assets/${asset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
      { method: "GET", cookie: ownerCookie },
    );
    check(
      privateContent.status === 200 && sha256HexBytes(privateContent.bytes) === variant.digest,
      "private file content mismatch before backup",
    );
    const deliveryRows = await sourceInspector.query<{ status: string }>(
      "SELECT status FROM delivery WHERE connection_id = ? AND event_id = ?",
      [connection.id, settledEventId],
    );
    check(
      deliveryRows.length === 1 && deliveryRows[0]?.status === "delivered",
      "settled delivery row missing",
    );
    const pendingReindex = await req(base, "/api/v1/search/reindex", {
      method: "POST",
      cookie: ownerCookie,
      body: { audience: "public" },
    });
    check(pendingReindex.status === 202, `pending job enqueue failed: ${pendingReindex.text}`);
    const pendingJobId = String((pendingReindex.json as { jobId?: string }).jobId ?? "");
    pendingJobIdLocal = pendingJobId;
    connectionIdLocal = connection.id;
    settledEventIdLocal = settledEventId;
    const pendingBefore = await sourceInspector.query<{ state: string }>(
      "SELECT state FROM job WHERE id = ?",
      [pendingJobId],
    );
    check(
      pendingBefore.length === 1 && pendingBefore[0]?.state === "pending",
      "pending durable job was not pending before backup",
    );
    pass(
      `M58.A ${dialect}: backup.operate authorization, saved public page, restricted private file and settled external delivery seeded`,
    );

    // Capture backup; verify artifacts, pinned objects, counts/config and manifest.
    const destinationRef = `drill-${dialect}`;
    const created = await req(base, "/api/v1/backups", {
      method: "POST",
      cookie: ownerCookie,
      body: { destinationRef, kind: "disaster" },
    });
    check(created.status === 201, `backup create failed: ${created.text}`);
    const backupBody = backupCreateResponseSchema.parse(created.json);
    check(backupBody.state === "captured", "backup should be unproven captured state");
    const backupId = backupBody.backupId;
    expectError(
      await req(base, "/api/v1/backups", {
        method: "POST",
        cookie: ownerCookie,
        body: { destinationRef, kind: "disaster" },
      }),
      409,
      "BACKUP_DESTINATION_EXISTS",
    );
    const detail = backupDetailResponseSchema.parse(
      (await req(base, `/api/v1/backups/${backupId}`, { cookie: ownerCookie })).json,
    );
    check(
      detail.backup.state === "captured" &&
        detail.backup.verifiedAt === null &&
        detail.backup.destinationRef === destinationRef &&
        detail.backup.schemaVersion === "87" &&
        detail.backup.recoveryKeyRef === "env:BACKUP_RECOVERY_KEY" &&
        detail.backup.manifestRef === `${destinationRef}/manifest.json` &&
        detail.backup.databaseDigest !== null &&
        detail.backup.databaseDigest.length === 64 &&
        (detail.backup.databaseBytes ?? 0) > 0 &&
        detail.objects.length >= 2,
      `backup detail mismatch: ${JSON.stringify(detail)}`,
    );
    manifestObjectKeys.push(...detail.objects.map((object) => object.blobKey));
    const manifestPath = join(backupRoot, destinationRef, "manifest.json");
    check(existsSync(manifestPath), "backup manifest file missing");
    const manifestText = readFileSync(manifestPath, "utf8");
    const manifest = parseJson(manifestText) as {
      manifestVersion?: number;
      backupId?: string;
      dialect?: string;
      schemaVersion?: string;
      recoveryKeyRef?: string;
      database?: { file?: string; digest?: string; bytes?: number; schemaJournal?: unknown[] };
      objects?: Array<{ blobKey?: string; digest?: string; size?: number; fileRef?: string }>;
      counts?: Record<string, unknown>;
      configVersions?: Record<string, unknown>;
    };
    check(
      manifest.manifestVersion === 1 &&
        manifest.backupId === backupId &&
        manifest.dialect === dialect &&
        manifest.schemaVersion === "87" &&
        manifest.recoveryKeyRef === "env:BACKUP_RECOVERY_KEY" &&
        manifest.database?.digest === detail.backup.databaseDigest &&
        manifest.database?.bytes === detail.backup.databaseBytes &&
        (manifest.database?.schemaJournal?.length ?? 0) === 87 &&
        manifest.objects?.length === detail.objects.length &&
        manifest.counts?.installation === 1 &&
        manifest.counts?.asset === 1 &&
        manifest.configVersions?.siteLiveGeneration === 1 &&
        !manifestText.includes(RECOVERY_SECRET) &&
        !manifestText.includes("private payload"),
      "backup manifest content mismatch",
    );
    const manifestObject = manifest.objects?.[0];
    check(
      manifestObject?.blobKey !== undefined &&
        manifestObject.fileRef !== undefined &&
        manifest.database?.digest !== undefined &&
        sha256File(join(backupRoot, destinationRef, manifest.database?.file ?? "")) ===
          manifest.database.digest,
      "backup database digest mismatch",
    );
    const listBefore = backupListResponseSchema.parse(
      (await req(base, "/api/v1/backups", { cookie: ownerCookie })).json,
    );
    check(
      listBefore.backups.length === 1 &&
        listBefore.backups[0]?.id === backupId &&
        listBefore.backups[0]?.state === "captured" &&
        listBefore.latestVerifiedRestore === null,
      "backup list should show unproven backup",
    );
    pass(
      `M58.A ${dialect}: backup captured consistent database/object/config manifest with pinned checksums and no recovery key value`,
    );

    // Missing object and missing recovery key fail verification without creating targets or changing live data.
    const firstObject = detail.objects[0];
    check(firstObject !== undefined, "backup object missing");
    const objectPath = join(backupRoot, destinationRef, firstObject.fileRef);
    const originalObjectBytes = readFileSync(objectPath);
    unlinkSync(objectPath);
    const missingObjectTarget = `bad-object-${dialect}`;
    const missingObjectBucket = `m58a-badobj-${dialect}-${process.pid}`.slice(0, 63);
    const missingObjectResult = await req(base, `/api/v1/backups/${backupId}/restores`, {
      method: "POST",
      cookie: ownerCookie,
      body: { targetRef: missingObjectTarget, targetStorageBucket: missingObjectBucket },
    });
    const missingObjectError = expectError(missingObjectResult, 409, "BACKUP_VERIFICATION_FAILED");
    check(
      missingObjectError.message.includes("backup_object_missing"),
      "missing object failure reason mismatch",
    );
    writeFileSync(objectPath, originalObjectBytes);
    const targetMissingPath =
      dialect === "sqlite" ? join(restoreRoot, `${missingObjectTarget}.sqlite`) : null;
    if (targetMissingPath)
      check(!existsSync(targetMissingPath), "missing object created sqlite target");
    if (dialect === "postgres") {
      const exists = await adminPool.query("SELECT 1 FROM pg_database WHERE datname = $1", [
        missingObjectTarget,
      ]);
      check((exists.rowCount ?? 0) === 0, "missing object created postgres target");
    }
    const failedObjectRestores = restoreListResponseSchema.parse(
      (await req(base, "/api/v1/restores", { cookie: ownerCookie })).json,
    );
    check(
      failedObjectRestores.restores.some(
        (restore) =>
          restore.state === "failed" &&
          restore.targetRef === missingObjectTarget &&
          restore.report.errorCode === "backup_object_missing" &&
          restore.report.isolated === false,
      ),
      "failed missing-object restore was not recorded",
    );
    const backupAfterMissingObject = backupDetailResponseSchema.parse(
      (await req(base, `/api/v1/backups/${backupId}`, { cookie: ownerCookie })).json,
    );
    check(
      backupAfterMissingObject.backup.state === "captured" &&
        backupAfterMissingObject.backup.verifiedAt === null,
      "missing object failure marked backup verified",
    );
    const livePageAfterFailures = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(livePageAfterFailures.generation === 1, "live site changed on failed verification");

    // Missing recovery key on host: restart server with key env removed.
    await server.stop();
    const envWithoutKey = { ...serverEnv };
    delete envWithoutKey.BACKUP_RECOVERY_KEY;
    server = await startServer(envWithoutKey, port);
    base = server.baseUrl;
    ownerCookie = await signInOwner(base, ownerEmail);
    const missingKeyTarget = `bad-key-${dialect}`;
    const missingKeyBucket = `m58a-badkey-${dialect}-${process.pid}`.slice(0, 63);
    const missingKeyResult = await req(base, `/api/v1/backups/${backupId}/restores`, {
      method: "POST",
      cookie: ownerCookie,
      body: { targetRef: missingKeyTarget, targetStorageBucket: missingKeyBucket },
    });
    const missingKeyError = expectError(missingKeyResult, 409, "BACKUP_VERIFICATION_FAILED");
    check(
      missingKeyError.message.includes("recovery_key_unavailable"),
      "missing key failure reason mismatch",
    );
    const missingKeyRestores = restoreListResponseSchema.parse(
      (await req(base, "/api/v1/restores", { cookie: ownerCookie })).json,
    );
    check(
      missingKeyRestores.restores.some(
        (restore) =>
          restore.state === "failed" &&
          restore.targetRef === missingKeyTarget &&
          restore.report.errorCode === "recovery_key_unavailable",
      ),
      "failed missing-key restore was not recorded",
    );
    const keyTargetMissingPath =
      dialect === "sqlite" ? join(restoreRoot, `${missingKeyTarget}.sqlite`) : null;
    if (keyTargetMissingPath)
      check(!existsSync(keyTargetMissingPath), "missing key created sqlite target");
    if (dialect === "postgres") {
      const exists = await adminPool.query("SELECT 1 FROM pg_database WHERE datname = $1", [
        missingKeyTarget,
      ]);
      check((exists.rowCount ?? 0) === 0, "missing key created postgres target");
    }
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    ownerCookie = await signInOwner(base, ownerEmail);
    pass(
      `M58.A ${dialect}: missing pinned object and missing recovery key failed verification with no target or live-data change`,
    );

    // Verified restore into a clean isolated target.
    const targetRef =
      dialect === "sqlite" ? "restored-drill" : `m58a_restore_${process.pid}`.slice(0, 63);
    const restoreResult = await req(base, `/api/v1/backups/${backupId}/restores`, {
      method: "POST",
      cookie: ownerCookie,
      body: { targetRef, targetStorageBucket: targetBucket },
    });
    check(restoreResult.status === 201, `restore failed: ${restoreResult.text}`);
    const restoreBody = restoreResponseSchema.parse(restoreResult.json);
    const restore = restoreBody.restore;
    const restoreId = restore.id;
    check(
      restore.state === "verified" &&
        restore.backupId === backupId &&
        restore.targetRef === targetRef &&
        restore.targetStorageBucket === targetBucket &&
        restore.verifiedAt !== null &&
        restore.cutoverAt === null &&
        restore.report.isolated === true &&
        restore.report.sendsDisabled === true &&
        restore.report.recoveryKeyAvailable === true &&
        restore.report.objectCount === detail.objects.length &&
        restore.report.objectsVerified === detail.objects.length &&
        Array.isArray(restore.report.cutoverChecklist) &&
        (restore.report.cutoverChecklist as unknown[]).length === 3 &&
        (restore.report.database as { digest?: string } | undefined)?.digest ===
          detail.backup.databaseDigest,
      `restore report mismatch: ${JSON.stringify(restore)}`,
    );
    const backupVerified = backupDetailResponseSchema.parse(
      (await req(base, `/api/v1/backups/${backupId}`, { cookie: ownerCookie })).json,
    );
    check(
      backupVerified.backup.state === "verified" &&
        backupVerified.backup.verifiedAt !== null &&
        backupVerified.objects.length === detail.objects.length,
      "backup not marked verified after restore",
    );
    const pointer = parseJson(readFileSync(manifestPointer, "utf8"));
    check(
      pointer.backupId === backupId &&
        pointer.restoreId === restoreId &&
        pointer.schemaVersion === "87" &&
        typeof pointer.verifiedAt === "number" &&
        pointer.verifiedAt > 0,
      "verified backup manifest pointer mismatch",
    );
    const backupList = backupListResponseSchema.parse(
      (await req(base, "/api/v1/backups", { cookie: ownerCookie })).json,
    );
    check(
      backupList.latestVerifiedRestore?.id === restoreId &&
        backupList.latestVerifiedRestore.state === "verified",
      "latest verified restore not exposed",
    );
    const targetDbUrl = dialect === "postgres" ? pgDbUrl(targetRef) : null;
    const targetSqlitePath = dialect === "sqlite" ? join(restoreRoot, `${targetRef}.sqlite`) : null;
    if (dialect === "postgres" && targetDbUrl) createdDatabases.push(targetRef);
    check(
      targetSqlitePath ? existsSync(targetSqlitePath) : targetDbUrl !== null,
      "restore target database missing",
    );
    targetInspectorLocal = targetSqlitePath
      ? sqliteInspector(targetSqlitePath)
      : pgInspector(targetDbUrl ?? "");
    const targetInspector = targetInspectorLocal;
    const targetGate = await targetInspector.query<{ isolated: unknown; restore_id: string }>(
      "SELECT isolated, restore_id FROM recovery_gate LIMIT 1",
    );
    check(
      targetGate.length === 1 &&
        Boolean(targetGate[0]?.isolated) &&
        targetGate[0]?.restore_id === restoreId,
      `target recovery gate not isolated: ${JSON.stringify(targetGate)}`,
    );
    const targetRestoreRows = await targetInspector.query<{ state: string; report: unknown }>(
      "SELECT state, report FROM restore WHERE id = ?",
      [restoreId],
    );
    check(
      targetRestoreRows.length === 1 &&
        targetRestoreRows[0]?.state === "verified" &&
        parseJson(targetRestoreRows[0]?.report).isolated === true,
      "target restore row mismatch",
    );
    const targetBackupRows = await targetInspector.query<{ state: string; verified_at: unknown }>(
      "SELECT state, verified_at FROM backup WHERE id = ?",
      [backupId],
    );
    check(
      targetBackupRows.length === 1 &&
        targetBackupRows[0]?.state === "verified" &&
        targetBackupRows[0]?.verified_at !== null,
      "target backup row mismatch",
    );
    const targetSchema = await targetInspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(targetSchema[0]?.schema_level) === 87, "target schema level mismatch");
    pass(
      `M58.A ${dialect}: restore verified database/objects/configuration, marked backup proven and left target isolated with sends disabled`,
    );

    // Fresh host: open saved public page, restricted private file, pending durable work and browse backup status.
    const freshPort = await freePort();
    const freshEnv: Record<string, string> = {
      ...serverEnv,
      ...(dialect === "sqlite"
        ? { DB_DIALECT: "sqlite", SQLITE_PATH: targetSqlitePath ?? "" }
        : { DB_DIALECT: "postgres", DATABASE_URL: targetDbUrl ?? "" }),
      S3_BUCKET: targetBucket,
      BACKUP_MANIFEST_PATH: join(workDir, `fresh-manifest-${dialect}.json`),
    };
    let freshServer = await startServer(freshEnv, freshPort);
    freshServerRef = freshServer;
    let freshBase = freshServer.baseUrl;
    const freshPage = sitePublicPageResponseSchema.parse(
      (await req(freshBase, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      freshPage.generation === 1 &&
        freshPage.pageKey === "recovery-home" &&
        freshPage.path === "/home" &&
        JSON.stringify(freshPage.tree).includes("Saved Home"),
      "fresh host saved public page mismatch",
    );
    let freshCookie = await signInOwner(freshBase, ownerEmail);
    const freshAsset = assetDetailResponseSchema.parse(
      (await req(freshBase, `/api/v1/assets/${asset.id}`, { cookie: freshCookie })).json,
    );
    check(
      freshAsset.asset.state === "ready" &&
        freshAsset.asset.visibility === "restricted" &&
        freshAsset.asset.currentVersionId === finalize.versionId,
      "fresh host private asset metadata mismatch",
    );
    const freshVariant = freshAsset.versions
      .find((version) => version.id === freshAsset.asset.currentVersionId)
      ?.variants.find((entry) => entry.recipe === MEDIA_THUMBNAIL_RECIPE);
    check(freshVariant !== undefined, "fresh host restricted variant missing");
    const freshPrivateContent = await rawReq(
      freshBase,
      `/api/v1/assets/${asset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
      { method: "GET", cookie: freshCookie },
    );
    check(
      freshPrivateContent.status === 200 &&
        sha256HexBytes(freshPrivateContent.bytes) === freshVariant.digest &&
        freshVariant.blobKey === variant.blobKey,
      "fresh host private file content or reference mismatch",
    );
    const freshPublicContent = await rawReq(
      freshBase,
      `/api/v1/public/assets/${asset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
      { method: "GET" },
    );
    check(freshPublicContent.status === 404, "fresh host exposed restricted private file publicly");
    const freshPublicAssets = publicAssetListResponseSchema.parse(
      (await req(freshBase, "/api/v1/public/assets")).json,
    );
    check(
      freshPublicAssets.assets.every((entry) => entry.id !== asset.id),
      "fresh host public assets exposed restricted file",
    );
    const freshBackups = backupListResponseSchema.parse(
      (await req(freshBase, "/api/v1/backups", { cookie: freshCookie })).json,
    );
    check(
      freshBackups.backups.some(
        (backup) => backup.id === backupId && backup.state === "verified",
      ) &&
        freshBackups.latestVerifiedRestore?.id === restoreId &&
        freshBackups.latestVerifiedRestore.state === "verified",
      "fresh host backup/restore view mismatch",
    );
    const freshRestore = restoreResponseSchema.parse(
      (await req(freshBase, `/api/v1/restores/${restoreId}`, { cookie: freshCookie })).json,
    );
    check(
      freshRestore.restore.state === "verified" &&
        freshRestore.restore.report.isolated === true &&
        freshRestore.restore.report.sendsDisabled === true,
      "fresh host restore status mismatch",
    );
    const freshAdmin = await req(freshBase, "/admin/backups");
    check(
      freshAdmin.status === 200 && freshAdmin.text.includes("Backup and recovery"),
      "fresh host backup admin page missing",
    );

    const readPendingTargetJob = async (): Promise<{
      id: string;
      state: string;
      trace: string;
    }> => {
      const rows = await targetInspector.query<{ id: string; state: string; trace: string }>(
        "SELECT id, state, trace FROM job WHERE id = ?",
        [pendingJobIdLocal],
      );
      check(rows.length === 1 && rows[0] !== undefined, "restored pending job missing");
      return rows[0];
    };
    const readTargetDeliveries = async (): Promise<Array<{ status: string }>> =>
      targetInspector.query<{ status: string }>(
        "SELECT status FROM delivery WHERE connection_id = ? AND event_id = ?",
        [connectionIdLocal, settledEventIdLocal],
      );
    const countTargetDeliveredOutbox = async (): Promise<number> => {
      const rows = await targetInspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'integration.webhook.delivered'",
      );
      return Number(rows[0]?.count ?? 0);
    };
    const targetHandle = targetSqlitePath
      ? openSqliteDatabase(targetSqlitePath)
      : openPostgresDatabase(targetDbUrl ?? "");
    try {
      const targetStorage = createObjectStorage({
        endpoint: STORAGE_ENV.S3_ENDPOINT,
        region: STORAGE_ENV.S3_REGION,
        accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
        secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
        bucket: targetBucket,
      });
      const pendingTargetBefore = await readPendingTargetJob();
      check(
        pendingTargetBefore.state === "pending" &&
          pendingTargetBefore.id === pendingJobId &&
          pendingTargetBefore.trace.length > 0,
        "restored pending job missing or already executed",
      );
      const isolatedRun = await runWorker(targetHandle, {
        storage: targetStorage,
        appUrl: freshBase,
        secret: authSecret,
        label: `isolated-${dialect}`,
      });
      check(
        isolatedRun.isolated === true && isolatedRun.claimed === 0 && sinkRequests.length === 1,
        "isolated restored database processed or sent jobs",
      );
      const stillPending = await readPendingTargetJob();
      check(stillPending.state === "pending", "isolated worker changed pending job state");
      const freshAssetsStill = await rawReq(
        freshBase,
        `/api/v1/assets/${asset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
        { method: "GET", cookie: freshCookie },
      );
      check(freshAssetsStill.status === 200, "fresh host private file lost during isolation");
      pass(
        `M58.A ${dialect}: fresh host opened saved public page and private file with original references; restored pending job and sends stayed paused while isolated`,
      );

      // Cutover checklist validation then approved cutover; settled external operation is not resent.
      const incomplete = await req(base, `/api/v1/restores/${restoreId}/cutover`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          confirmTarget: targetRef,
          deletionsReconciled: false,
          externalEffectsReconciled: false,
          permissionsReconciled: false,
        },
      });
      expectError(incomplete, 400, "RESTORE_CHECKLIST_REQUIRED");
      const wrongTarget = await req(base, `/api/v1/restores/${restoreId}/cutover`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          confirmTarget: "wrong-target",
          deletionsReconciled: true,
          externalEffectsReconciled: true,
          permissionsReconciled: true,
        },
      });
      expectError(wrongTarget, 409, "RESTORE_TARGET_MISMATCH");
      const cutover = await req(base, `/api/v1/restores/${restoreId}/cutover`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          confirmTarget: targetRef,
          deletionsReconciled: true,
          externalEffectsReconciled: true,
          permissionsReconciled: true,
        },
      });
      check(cutover.status === 200, `cutover failed: ${cutover.text}`);
      const cutoverBody = restoreResponseSchema.parse(cutover.json);
      check(
        cutoverBody.restore.state === "cutover" &&
          cutoverBody.restore.cutoverAt !== null &&
          cutoverBody.restore.report.isolated === false &&
          cutoverBody.restore.report.sendsDisabled === false,
        `cutover response mismatch: ${JSON.stringify(cutoverBody)}`,
      );
      const freshCutover = restoreResponseSchema.parse(
        (await req(freshBase, `/api/v1/restores/${restoreId}`, { cookie: freshCookie })).json,
      );
      check(
        freshCutover.restore.state === "cutover" && freshCutover.restore.cutoverAt !== null,
        "cutover did not persist into target database",
      );
      const postCutoverRun = await runWorker(targetHandle, {
        storage: targetStorage,
        appUrl: freshBase,
        secret: authSecret,
        label: `cutover-${dialect}`,
      });
      check(
        postCutoverRun.isolated === false &&
          postCutoverRun.claimed >= 1 &&
          postCutoverRun.completed >= 1 &&
          sinkRequests.length === 1,
        `post-cutover worker mismatch: ${JSON.stringify({ postCutoverRun, sink: sinkRequests.length })}`,
      );
      const completedPending = await readPendingTargetJob();
      check(completedPending.state === "completed", "pending restored job did not complete once");
      const targetDeliveries = await readTargetDeliveries();
      check(
        targetDeliveries.length === 1 && targetDeliveries[0]?.status === "delivered",
        `settled delivery row duplicated after restore: ${JSON.stringify(targetDeliveries)}`,
      );
      const targetDeliveredOutbox = await countTargetDeliveredOutbox();
      check(targetDeliveredOutbox === 1, "settled external event duplicated after restore");
      check(sinkRequests.length === 1, "restored jobs resent settled external operation");
      pass(
        `M58.A ${dialect}: cutover checklist enforced, isolated gate cleared and restored jobs did not resend the settled webhook while pending job completed once`,
      );

      // Fresh host restart persistence.
      await freshServer.stop();
      freshServer = await startServer(freshEnv, freshPort);
      freshServerRef = freshServer;
      freshBase = freshServer.baseUrl;
      freshCookie = await signInOwner(freshBase, ownerEmail);
      const reloadedPage = sitePublicPageResponseSchema.parse(
        (await req(freshBase, "/api/v1/public/site/page?locale=en&path=/home")).json,
      );
      const reloadedContent = await rawReq(
        freshBase,
        `/api/v1/assets/${asset.id}/variants/${encodeURIComponent(MEDIA_THUMBNAIL_RECIPE)}/content`,
        { method: "GET", cookie: freshCookie },
      );
      const reloadedRestore = restoreResponseSchema.parse(
        (await req(freshBase, `/api/v1/restores/${restoreId}`, { cookie: freshCookie })).json,
      );
      check(
        reloadedPage.generation === 1 &&
          JSON.stringify(reloadedPage.tree).includes("Saved Home") &&
          reloadedContent.status === 200 &&
          sha256HexBytes(reloadedContent.bytes) === freshVariant.digest &&
          reloadedRestore.restore.state === "cutover",
        "fresh host state did not persist after restart",
      );
    } finally {
      await targetHandle.close();
    }
    pass(
      `M58.A ${dialect}: fresh host public page, private file, restore state and cutover persisted after restart`,
    );

    // Separate operator recovery CLI path works without web login.
    const cliTargetRef =
      dialect === "sqlite" ? "cli-restored" : `m58a_cli_${process.pid}`.slice(0, 63);
    const cliEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      NODE_ENV: "production",
      DB_DIALECT: dialect,
      ...(dialect === "sqlite"
        ? { SQLITE_PATH: sourceSqlitePath ?? "" }
        : { DATABASE_URL: sourceDbTarget }),
      ...STORAGE_ENV,
      BACKUP_ROOT_DIR: backupRoot,
      RESTORE_ROOT_DIR: restoreRoot,
      BACKUP_MANIFEST_PATH: join(workDir, `cli-manifest-${dialect}.json`),
      RECOVERY_KEY_REF: "env:BACKUP_RECOVERY_KEY",
      BACKUP_RECOVERY_KEY: RECOVERY_SECRET,
      PG_DUMP_COMMAND,
      PG_RESTORE_COMMAND,
    };
    const cli = spawnSync(
      process.execPath,
      [
        CLI_SCRIPT,
        "restore",
        `--backup-id=${backupId}`,
        `--target=${cliTargetRef}`,
        `--bucket=${cliBucket}`,
      ],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: cliEnv,
        encoding: "utf8",
        timeout: 120_000,
      },
    );
    check(cli.status === 0, `operator CLI restore failed: ${cli.stderr} ${cli.stdout}`);
    const cliOutput = parseJson(cli.stdout.trim());
    check(
      typeof cliOutput.restoreId === "string" &&
        cliOutput.state === "verified" &&
        (cliOutput.report as { isolated?: boolean } | undefined)?.isolated === true,
      `operator CLI output mismatch: ${cli.stdout}`,
    );
    const cliTargetUrl = dialect === "postgres" ? pgDbUrl(cliTargetRef) : null;
    const cliTargetPath = dialect === "sqlite" ? join(restoreRoot, `${cliTargetRef}.sqlite`) : null;
    if (dialect === "postgres" && cliTargetUrl) createdDatabases.push(cliTargetRef);
    check(cliTargetPath ? existsSync(cliTargetPath) : cliTargetUrl !== null, "CLI target missing");
    const cliInspector = cliTargetPath
      ? sqliteInspector(cliTargetPath)
      : pgInspector(cliTargetUrl ?? "");
    try {
      const cliGate = await cliInspector.query<{ isolated: unknown; restore_id: string }>(
        "SELECT isolated, restore_id FROM recovery_gate LIMIT 1",
      );
      check(
        cliGate.length === 1 &&
          Boolean(cliGate[0]?.isolated) &&
          cliGate[0]?.restore_id === cliOutput.restoreId,
        "CLI restored target was not isolated",
      );
    } finally {
      await cliInspector.close();
    }
    pass(
      `M58.A ${dialect}: separate operator CLI restored and verified a clean target without web login`,
    );

    // Source invariants, audit/outbox redaction.
    const sourceBackup = await sourceInspector.query<{
      state: string;
      verified_at: unknown;
    }>("SELECT state, verified_at FROM backup WHERE id = ?", [backupId]);
    check(
      sourceBackup.length === 1 &&
        sourceBackup[0]?.state === "verified" &&
        sourceBackup[0]?.verified_at !== null,
      "source backup final state mismatch",
    );
    const sourceRestores = await sourceInspector.query<{
      id: string;
      state: string;
      target_ref: string;
    }>("SELECT id, state, target_ref FROM restore ORDER BY created_at, id");
    check(
      sourceRestores.length === 4 &&
        sourceRestores.filter((row) => row.state === "failed").length === 2 &&
        sourceRestores.filter((row) => row.state === "cutover").length === 1 &&
        sourceRestores.filter((row) => row.state === "verified").length === 1 &&
        sourceRestores.some((row) => row.state === "verified" && row.target_ref === cliTargetRef) &&
        sourceRestores.some((row) => row.state === "cutover" && row.target_ref === targetRef),
      `source restore states mismatch: ${JSON.stringify(sourceRestores)}`,
    );
    const sourceOutbox = await sourceInspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'backup.verified' ORDER BY occurred_at, id",
    );
    check(
      sourceOutbox.length === 2 &&
        sourceOutbox.every((row) => parseJson(row.payload).backupId === backupId) &&
        sourceOutbox.some((row) => parseJson(row.payload).restoreId === restoreId) &&
        sourceOutbox.some((row) => parseJson(row.payload).restoreId === cliOutput.restoreId),
      `backup.verified outbox mismatch: ${JSON.stringify(sourceOutbox)}`,
    );
    const sourceAuditCounts = await sourceInspector.query<{
      action: string;
      count: number | string;
    }>(
      "SELECT action, COUNT(*) AS count FROM audit WHERE action LIKE 'backup.%' OR action LIKE 'restore.%' GROUP BY action ORDER BY action",
    );
    const auditMap = new Map(sourceAuditCounts.map((row) => [row.action, Number(row.count)]));
    check(
      auditMap.get("backup.started") === 1 &&
        auditMap.get("backup.captured") === 1 &&
        auditMap.get("restore.started") === 4 &&
        auditMap.get("restore.failed") === 2 &&
        auditMap.get("restore.verified") === 2 &&
        auditMap.get("backup.verified") === 2 &&
        auditMap.get("restore.cutover") === 1,
      `backup/restore audit counts mismatch: ${JSON.stringify(sourceAuditCounts)}`,
    );
    const auditRows = await sourceInspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'backup.%' OR action LIKE 'restore.%'",
    );
    const auditText = auditRows
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    const outboxText = sourceOutbox.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    check(
      !auditText.includes(RECOVERY_SECRET) &&
        !auditText.includes("private payload") &&
        !outboxText.includes(RECOVERY_SECRET),
      "backup audit/outbox leaked recovery key or payload",
    );
    const sourceSchema = await sourceInspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(sourceSchema[0]?.schema_level) === 87, "source schema 87 not recorded");
    pass(
      `M58.A ${dialect}: restore lifecycle states, backup.verified outbox/audit counts, redaction and schema 87 verified`,
    );
  } finally {
    await server.stop();
    if (freshServerRef) {
      await freshServerRef.stop();
      freshServerRef = null;
    }
    if (targetInspectorLocal) {
      await targetInspectorLocal.close();
      targetInspectorLocal = null;
    }
    try {
      await new Promise<void>((resolve) => sinkServer.close(() => resolve()));
    } catch {
      // ignore
    }
    for (const key of manifestObjectKeys) {
      try {
        const targetStorage = createObjectStorage({
          endpoint: STORAGE_ENV.S3_ENDPOINT,
          region: STORAGE_ENV.S3_REGION,
          accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
          secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
          bucket: targetBucket,
        });
        await targetStorage.deleteObject(key);
      } catch {
        // best effort
      }
    }
    await sourceInspector.close();
    await sourceHandleForWorker.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M58.A checks passed\n");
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
