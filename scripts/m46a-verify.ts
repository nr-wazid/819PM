#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
  apiErrorResponseSchema,
  assetFinalizeResponseSchema,
  assetResponseSchema,
  brandRevisionCreateResponseSchema,
  brandRevisionResponseSchema,
  claimOwnerResponseSchema,
  collectionListResponseSchema,
  designDetailResponseSchema,
  designListResponseSchema,
  moduleListResponseSchema,
  presetApplyResponseSchema,
  presetListResponseSchema,
  templateListResponseSchema,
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
  process.env.M46A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function parseJsonColumn(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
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
const workDir = mkdtempSync(join(WORK_DIR, "m46a-"));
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
    const path = join(workDir, "m46a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m46a_${process.pid}`;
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
  const claimToken = `m46a-claim-token-${dialect}-${process.pid}`;
  const authSecret = `m46a-auth-secret-${dialect}-0123456789abcdef0123456789`;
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
    const presetsPage = await req(base, "/admin/presets");
    check(
      presetsPage.status === 200 &&
        presetsPage.text.includes("Industry presets") &&
        presetsPage.text.includes("Compare presets") &&
        presetsPage.text.includes("keep, replace or skip"),
      "presets admin page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/presets"),
      "home presets link missing",
    );
    const ownerEmail = `owner-m46a-${dialect}@example.test`;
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
      body: { email: `staff-m46a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/presets"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/presets", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/presets/cafe/apply", {
        method: "POST",
        cookie: staffCookie,
        body: { version: 1 },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/presets/cafe/apply", {
        method: "POST",
        cookie: ownerCookie,
        body: { version: 0 },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/presets/missing-preset/apply", {
        method: "POST",
        cookie: ownerCookie,
        body: { version: 1 },
      }),
      404,
      "PRESET_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/presets/cafe/apply", {
        method: "POST",
        cookie: ownerCookie,
        body: { version: 99 },
      }),
      404,
      "PRESET_VERSION_NOT_FOUND",
    );

    const modulesBefore = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    const websiteBefore = modulesBefore.modules.find((entry) => entry.key === "website");
    check(
      websiteBefore?.activation.state === "inactive" && websiteBefore.activation.generation === 1,
      "website module should start inactive at generation 1",
    );
    const countsBefore = await inspector.query<{
      designs: number | string;
      revisions: number | string;
      templates: number | string;
      template_versions: number | string;
      collections: number | string;
      applications: number | string;
      preset_events: number | string;
      business: number | string;
      departments: number | string;
      users: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM design) AS designs, (SELECT COUNT(*) FROM design_revision) AS revisions, (SELECT COUNT(*) FROM template) AS templates, (SELECT COUNT(*) FROM template_version) AS template_versions, (SELECT COUNT(*) FROM cms_collection) AS collections, (SELECT COUNT(*) FROM preset_application) AS applications, (SELECT COUNT(*) FROM outbox WHERE event_type = 'preset.applied') AS preset_events, (SELECT COUNT(*) FROM business) AS business, (SELECT COUNT(*) FROM department) AS departments, (SELECT COUNT(*) FROM \"user\") AS users",
    );
    const usersBaseline = Number(countsBefore[0]?.users);

    const presetsList = presetListResponseSchema.parse(
      (await req(base, "/api/v1/presets", { cookie: ownerCookie })).json,
    );
    const cafeV1 = presetsList.presets.find(
      (preset) => preset.key === "cafe" && preset.number === 1,
    );
    const cafeV2 = presetsList.presets.find(
      (preset) => preset.key === "cafe" && preset.number === 2,
    );
    check(
      presetsList.presets.length === 2 &&
        cafeV1 !== undefined &&
        cafeV2 !== undefined &&
        cafeV1.conflicts.length === 0 &&
        cafeV1.defaults.booking.hidden === true &&
        cafeV1.defaults.booking.enabled === false &&
        cafeV1.pages.map((page) => page.pageKey).join(",") === "home,menu" &&
        cafeV1.templates.map((template) => template.key).join(",") ===
          "cafe-menu-hero,cafe-menu-list" &&
        cafeV1.modules.required.includes("website") &&
        cafeV1.modules.setupQuestions?.length === 2 &&
        cafeV1.vocabulary.headline === "Fresh coffee and seasonal menus" &&
        cafeV2.modules.required.includes("booking"),
      `preset list/seed mismatch: ${JSON.stringify(presetsList.presets.map((p) => [p.key, p.number]))}`,
    );

    // M46-2: missing required module leaves configuration unchanged.
    const missingTrace = `m46a-missing-${dialect}`;
    const missingApply = await req(base, "/api/v1/presets/cafe/apply", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": missingTrace },
      body: { version: 2 },
    });
    expectError(missingApply, 409, "PRESET_MISSING_MODULE");
    check(
      missingApply.text.includes("requires.modules[5]") &&
        missingApply.text.includes("booking") &&
        missingApply.text.includes("Configuration was not changed"),
      `missing module error details mismatch: ${missingApply.text}`,
    );
    const modulesAfterReject = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    const websiteAfterReject = modulesAfterReject.modules.find((entry) => entry.key === "website");
    const countsAfterReject = await inspector.query<{
      designs: number | string;
      revisions: number | string;
      templates: number | string;
      template_versions: number | string;
      collections: number | string;
      applications: number | string;
      preset_events: number | string;
      rejected_audit: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM design) AS designs, (SELECT COUNT(*) FROM design_revision) AS revisions, (SELECT COUNT(*) FROM template) AS templates, (SELECT COUNT(*) FROM template_version) AS template_versions, (SELECT COUNT(*) FROM cms_collection) AS collections, (SELECT COUNT(*) FROM preset_application) AS applications, (SELECT COUNT(*) FROM outbox WHERE event_type = 'preset.applied') AS preset_events, (SELECT COUNT(*) FROM audit WHERE action = 'preset.apply.rejected' AND trace = ?) AS rejected_audit",
      [missingTrace],
    );
    check(
      websiteAfterReject?.activation.state === "inactive" &&
        websiteAfterReject.activation.generation === 1 &&
        JSON.stringify(
          modulesAfterReject.modules.map((m) => [
            m.key,
            m.activation.state,
            m.activation.generation,
          ]),
        ) ===
          JSON.stringify(
            modulesBefore.modules.map((m) => [m.key, m.activation.state, m.activation.generation]),
          ) &&
        Number(countsAfterReject[0]?.designs) === Number(countsBefore[0]?.designs) &&
        Number(countsAfterReject[0]?.revisions) === Number(countsBefore[0]?.revisions) &&
        Number(countsAfterReject[0]?.templates) === 0 &&
        Number(countsAfterReject[0]?.collections) === 0 &&
        Number(countsAfterReject[0]?.applications) === 0 &&
        Number(countsAfterReject[0]?.preset_events) === 0 &&
        Number(countsAfterReject[0]?.rejected_audit) === 1,
      "missing module rejection changed configuration or missing audit",
    );

    // M46-1: cafe preset application produces menu-oriented drafts with booking hidden.
    const runKey1 = `m46a-apply-${dialect}`;
    const applyTrace1 = `m46a-apply-trace-${dialect}`;
    const apply1 = await req(base, "/api/v1/presets/cafe/apply", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": applyTrace1 },
      body: { version: 1, choices: { runKey: runKey1 } },
    });
    check(apply1.status === 201, `cafe preset apply failed: ${apply1.text}`);
    const result1 = presetApplyResponseSchema.parse(apply1.json);
    check(
      result1.runId === runKey1 &&
        result1.diff.modules.activated.join(",") === "website" &&
        result1.diff.collections.created.join(",") === "menu" &&
        result1.diff.collections.preserved.length === 0 &&
        result1.diff.templates.created.join(",") === "cafe-menu-hero,cafe-menu-list" &&
        result1.diff.pages
          .filter((page) => page.status === "created")
          .map((page) => page.pageKey)
          .join(",") === "home,menu" &&
        result1.diff.pages.find((page) => page.pageKey === "home")?.revisionIds.length === 2 &&
        result1.diff.pages.find((page) => page.pageKey === "menu")?.revisionIds.length === 1 &&
        result1.diff.conflicts.length === 0 &&
        result1.diff.booking.enabled === false &&
        result1.diff.booking.hidden === true &&
        result1.diff.vocabulary.headline === "Fresh coffee and seasonal menus" &&
        result1.diff.brandPreserved.revisionId === null,
      `cafe preset diff mismatch: ${JSON.stringify(result1)}`,
    );
    const modulesAfter = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    const websiteAfter = modulesAfter.modules.find((entry) => entry.key === "website");
    check(
      websiteAfter?.activation.state === "active" && websiteAfter.activation.generation === 2,
      "preset did not activate website module through M54",
    );
    const designsList = designListResponseSchema.parse(
      (await req(base, "/api/v1/designs", { cookie: ownerCookie })).json,
    );
    const homeDesign = designsList.designs.find((design) => design.pageKey === "home");
    const menuDesign = designsList.designs.find((design) => design.pageKey === "menu");
    check(homeDesign !== undefined && menuDesign !== undefined, "preset pages not created");
    const homeDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${homeDesign.id}`, { cookie: ownerCookie })).json,
    );
    const menuDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${menuDesign.id}`, { cookie: ownerCookie })).json,
    );
    const homeTreeText = JSON.stringify(homeDetail.headRevision?.tree);
    const menuTreeText = JSON.stringify(menuDetail.headRevision?.tree);
    check(
      homeDetail.headRevision?.status === "draft" &&
        menuDetail.headRevision?.status === "draft" &&
        homeTreeText.includes("Fresh coffee and seasonal menus") &&
        homeTreeText.includes("Today's menu") &&
        homeTreeText.includes("Espresso") &&
        homeTreeText.includes("View menu") &&
        menuTreeText.includes("Menu highlights") &&
        menuTreeText.includes("Flat white") &&
        !/book/i.test(homeTreeText) &&
        !/book/i.test(menuTreeText),
      `cafe draft trees missing menu copy or leaked booking: ${homeTreeText.slice(0, 300)}`,
    );
    const templatesAfter = templateListResponseSchema.parse(
      (await req(base, "/api/v1/templates", { cookie: ownerCookie })).json,
    );
    const collectionsAfter = collectionListResponseSchema.parse(
      (await req(base, "/api/v1/collections", { cookie: ownerCookie })).json,
    );
    check(
      templatesAfter.templates
        .map((template) => template.key)
        .sort()
        .join(",") === "cafe-menu-hero,cafe-menu-list" &&
        templatesAfter.templates.every((template) => template.versionCount === 1) &&
        collectionsAfter.collections.some((collection) => collection.key === "menu"),
      "preset templates/collection missing",
    );
    const dbAfterApply1 = await inspector.query<{
      design: number | string;
      revisions: number | string;
      applications: number | string;
      import_results: number | string;
      preset_events: number | string;
      business: number | string;
      departments: number | string;
      users: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM design) AS design, (SELECT COUNT(*) FROM design_revision) AS revisions, (SELECT COUNT(*) FROM preset_application) AS applications, (SELECT COUNT(*) FROM template_import_result) AS import_results, (SELECT COUNT(*) FROM outbox WHERE event_type = 'preset.applied') AS preset_events, (SELECT COUNT(*) FROM business) AS business, (SELECT COUNT(*) FROM department) AS departments, (SELECT COUNT(*) FROM \"user\") AS users",
    );
    check(
      Number(dbAfterApply1[0]?.design) === 2 &&
        Number(dbAfterApply1[0]?.revisions) === 3 &&
        Number(dbAfterApply1[0]?.applications) === 1 &&
        Number(dbAfterApply1[0]?.import_results) === 3 &&
        Number(dbAfterApply1[0]?.preset_events) === 1 &&
        Number(dbAfterApply1[0]?.business) === Number(countsBefore[0]?.business) &&
        Number(dbAfterApply1[0]?.departments) === Number(countsBefore[0]?.departments) &&
        Number(dbAfterApply1[0]?.users) === usersBaseline,
      "cafe preset persisted state or fictional-people guard mismatch",
    );
    // Replay same run key is idempotent without duplicates.
    const replay1 = await req(base, "/api/v1/presets/cafe/apply", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 1, choices: { runKey: runKey1 } },
    });
    check(replay1.status === 200, `preset replay status mismatch: ${replay1.text}`);
    check(
      JSON.stringify(presetApplyResponseSchema.parse(replay1.json)) === JSON.stringify(result1),
      "preset replay response mismatch",
    );
    const replayCounts = await inspector.query<{
      revisions: number | string;
      applications: number | string;
      events: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM design_revision) AS revisions, (SELECT COUNT(*) FROM preset_application) AS applications, (SELECT COUNT(*) FROM outbox WHERE event_type = 'preset.applied') AS events",
    );
    check(
      Number(replayCounts[0]?.revisions) === 3 &&
        Number(replayCounts[0]?.applications) === 1 &&
        Number(replayCounts[0]?.events) === 1,
      "preset replay duplicated work",
    );
    expectError(
      await req(base, "/api/v1/presets/cafe/apply", {
        method: "POST",
        cookie: ownerCookie,
        body: { version: 2, choices: { runKey: runKey1 } },
      }),
      409,
      "PRESET_RUN_CONFLICT",
    );
    pass(
      `M46-1 ${dialect}: cafe preset activated website module via M54, created menu collection/2 templates/2 draft pages with menu-oriented copy and no booking actions; booking hidden; replay idempotent`,
    );

    // M46-3: edit brand logo, reapply preset preserving logo and avoiding duplicate pages.
    const logoAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            title: "Cafe logo",
            alt: "Cafe logo",
            tags: ["logo"],
            visibility: "public",
          },
        })
      ).json,
    ).asset;
    const png = makePng(96, 96, 5);
    const uploadCreate = await req(base, `/api/v1/assets/${logoAsset.id}/uploads`, {
      method: "POST",
      cookie: ownerCookie,
      body: { filename: "logo.png", contentType: "image/png", size: png.length },
    });
    check(uploadCreate.status === 201, `logo upload create failed: ${uploadCreate.text}`);
    const upload = uploadResponseSchema.parse(uploadCreate.json).upload;
    const contentPut = await rawReq(base, `/api/v1/uploads/${upload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png,
      headers: { "content-type": "image/png" },
    });
    check(contentPut.status === 200, `logo upload content failed: ${contentPut.text}`);
    const finalize = await req(base, `/api/v1/assets/${logoAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: upload.id, alt: "Cafe logo" },
    });
    check(finalize.status === 202, `logo finalize failed: ${finalize.text}`);
    const logoVersionId = assetFinalizeResponseSchema.parse(finalize.json).versionId;
    await runWorkerOnce(workerEnv);
    const baseTokens = {
      "color.accent": { type: "color", value: "#7c3aed" },
      "color.background": { type: "color", value: "#ffffff" },
      "color.text": { type: "color", value: "#111111" },
      "color.onAccent": { type: "color", value: "#ffffff" },
      "font.body": { type: "font", value: "sans-serif" },
      "font.heading": { type: "font", value: "sans-serif" },
      "button.background": { type: "alias", ref: "color.accent" },
      "button.border": { type: "alias", ref: "color.accent" },
      "card.background": { type: "alias", ref: "color.accent" },
    };
    const brandCreate = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: { parent: null, tokens: baseTokens, logo: logoVersionId },
    });
    check(brandCreate.status === 201, `brand revision failed: ${brandCreate.text}`);
    const brandRevId = brandRevisionCreateResponseSchema.parse(brandCreate.json).revisionId;
    const brandPublish = await req(base, `/api/v1/brand/revisions/${brandRevId}/publish`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(brandPublish.status === 200, `brand publish failed: ${brandPublish.text}`);
    const publishedBrand = brandRevisionResponseSchema.parse(brandPublish.json).revision;
    check(
      publishedBrand.logoVersionId === logoVersionId && publishedBrand.state === "published",
      "logo edit not published",
    );
    const beforeReapply = await inspector.query<{
      designs: number | string;
      revisions: number | string;
      templates: number | string;
      template_versions: number | string;
      collections: number | string;
      import_results: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM design) AS designs, (SELECT COUNT(*) FROM design_revision) AS revisions, (SELECT COUNT(*) FROM template) AS templates, (SELECT COUNT(*) FROM template_version) AS template_versions, (SELECT COUNT(*) FROM cms_collection) AS collections, (SELECT COUNT(*) FROM template_import_result) AS import_results",
    );
    const homeHeadBefore = homeDetail.headRevision?.id ?? null;
    const runKey2 = `m46a-reapply-${dialect}`;
    const apply2 = await req(base, "/api/v1/presets/cafe/apply", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 1, choices: { runKey: runKey2 } },
    });
    check(apply2.status === 201, `cafe reapply failed: ${apply2.text}`);
    const result2 = presetApplyResponseSchema.parse(apply2.json);
    check(
      result2.runId === runKey2 &&
        result2.diff.modules.activated.length === 0 &&
        result2.diff.modules.alreadyActive.includes("website") &&
        result2.diff.collections.created.length === 0 &&
        result2.diff.collections.preserved.join(",") === "menu" &&
        result2.diff.templates.created.length === 0 &&
        result2.diff.templates.preserved.sort().join(",") === "cafe-menu-hero,cafe-menu-list" &&
        result2.diff.pages.every(
          (page) => page.status === "preserved" && page.revisionIds.length === 0,
        ) &&
        result2.diff.pages.find((page) => page.pageKey === "home")?.designId === homeDesign.id &&
        result2.diff.conflicts.length === 5 &&
        result2.diff.conflicts.every((conflict) => conflict.resolution === "keep") &&
        result2.diff.brandPreserved.revisionId === brandRevId &&
        result2.diff.brandPreserved.logoVersionId === logoVersionId,
      `cafe reapply diff mismatch: ${JSON.stringify(result2.diff)}`,
    );
    const afterReapply = await inspector.query<{
      designs: number | string;
      revisions: number | string;
      templates: number | string;
      template_versions: number | string;
      collections: number | string;
      import_results: number | string;
      logo_version_id: string | null;
      brand_revisions: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM design) AS designs, (SELECT COUNT(*) FROM design_revision) AS revisions, (SELECT COUNT(*) FROM template) AS templates, (SELECT COUNT(*) FROM template_version) AS template_versions, (SELECT COUNT(*) FROM cms_collection) AS collections, (SELECT COUNT(*) FROM template_import_result) AS import_results, (SELECT logo_version_id FROM brand_revision WHERE state = 'published' LIMIT 1) AS logo_version_id, (SELECT COUNT(*) FROM brand_revision) AS brand_revisions",
    );
    check(
      Number(afterReapply[0]?.designs) === Number(beforeReapply[0]?.designs) &&
        Number(afterReapply[0]?.revisions) === Number(beforeReapply[0]?.revisions) &&
        Number(afterReapply[0]?.templates) === Number(beforeReapply[0]?.templates) &&
        Number(afterReapply[0]?.template_versions) ===
          Number(beforeReapply[0]?.template_versions) &&
        Number(afterReapply[0]?.collections) === Number(beforeReapply[0]?.collections) &&
        Number(afterReapply[0]?.import_results) === Number(beforeReapply[0]?.import_results) &&
        afterReapply[0]?.logo_version_id === logoVersionId &&
        Number(afterReapply[0]?.brand_revisions) === 1,
      "reapply duplicated pages or lost logo",
    );
    const homeDetailAfter = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${homeDesign.id}`, { cookie: ownerCookie })).json,
    );
    check(
      homeDetailAfter.headRevision?.id === homeHeadBefore,
      "reapply changed preserved home design head",
    );
    // Conflict skip choice works without modifying or duplicating.
    const runKey3 = `m46a-skip-${dialect}`;
    const apply3 = await req(base, "/api/v1/presets/cafe/apply", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        version: 1,
        choices: {
          runKey: runKey3,
          conflicts: { "page:menu": "skip", "template:cafe-menu-hero": "skip" },
        },
      },
    });
    check(apply3.status === 201, `cafe skip apply failed: ${apply3.text}`);
    const result3 = presetApplyResponseSchema.parse(apply3.json);
    check(
      result3.diff.pages.find((page) => page.pageKey === "menu")?.status === "skipped" &&
        result3.diff.pages.find((page) => page.pageKey === "home")?.status === "preserved" &&
        result3.diff.templates.skipped.includes("cafe-menu-hero") &&
        result3.diff.conflicts.find((conflict) => conflict.key === "page:menu")?.resolution ===
          "skip" &&
        result3.diff.brandPreserved.logoVersionId === logoVersionId,
      `conflict skip behavior mismatch: ${JSON.stringify(result3.diff)}`,
    );
    pass(
      `M46-3 ${dialect}: after logo edit reapply preserved published logo ${logoVersionId}, conflicted pages/templates/collection with zero new revisions/pages; skip choice left existing content intact`,
    );

    // Audit/outbox/DB evidence.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'preset.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJsonColumn(row.change))).join(" ");
    const appliedAudit = auditRows.filter((row) => row.action === "preset.applied");
    const rejectedAudit = auditRows.filter((row) => row.action === "preset.apply.rejected");
    check(
      appliedAudit.length === 3 &&
        rejectedAudit.length === 1 &&
        rejectedAudit[0]?.trace === missingTrace &&
        (parseJsonColumn(rejectedAudit[0]?.change) as Record<string, unknown>)
          .missingKeys instanceof Array &&
        !auditText.includes("Fresh coffee") &&
        !auditText.includes("Espresso") &&
        !auditText.includes("Flat white") &&
        auditText.includes("bookingHidden") &&
        appliedAudit.some((row) => row.trace === applyTrace1),
      `preset audit mismatch: count=${auditRows.length}`,
    );
    const outboxRows = await inspector.query<{
      aggregate_id: string;
      event_version: number | string;
      stream_sequence: number | string;
      trace: string;
      payload: unknown;
    }>(
      "SELECT aggregate_id, event_version, stream_sequence, trace, payload FROM outbox WHERE event_type = 'preset.applied' AND aggregate_type = 'preset' ORDER BY stream_sequence",
    );
    check(
      outboxRows.length === 3 &&
        outboxRows.every(
          (row, index) =>
            Number(row.stream_sequence) === index + 1 &&
            Number(row.event_version) === 1 &&
            row.aggregate_id === "cafe:1",
        ) &&
        outboxRows[0]?.trace === applyTrace1 &&
        (parseJsonColumn(outboxRows[0]?.payload) as Record<string, unknown>).runId === runKey1 &&
        (parseJsonColumn(outboxRows[0]?.payload) as Record<string, unknown>).presetKey === "cafe" &&
        (parseJsonColumn(outboxRows[2]?.payload) as Record<string, unknown>).runId === runKey3 &&
        !JSON.stringify(outboxRows).includes("Fresh coffee"),
      `preset.applied outbox mismatch: ${JSON.stringify(outboxRows)}`,
    );
    const finalCounts = await inspector.query<{
      presets: number | string;
      applications: number | string;
      preset_events: number | string;
      audit_applied: number | string;
      design_revisions: number | string;
      template_versions: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM preset) AS presets, (SELECT COUNT(*) FROM preset_application) AS applications, (SELECT COUNT(*) FROM outbox WHERE event_type = 'preset.applied') AS preset_events, (SELECT COUNT(*) FROM audit WHERE action = 'preset.applied') AS audit_applied, (SELECT COUNT(*) FROM design_revision) AS design_revisions, (SELECT COUNT(*) FROM template_version) AS template_versions",
    );
    check(
      Number(finalCounts[0]?.presets) === 2 &&
        Number(finalCounts[0]?.applications) === 3 &&
        Number(finalCounts[0]?.preset_events) === 3 &&
        Number(finalCounts[0]?.audit_applied) === 3 &&
        Number(finalCounts[0]?.design_revisions) === 3 &&
        Number(finalCounts[0]?.template_versions) === 2,
      `preset final DB counts mismatch: ${JSON.stringify(finalCounts[0])}`,
    );
    pass(
      `M46-2 ${dialect}: missing booking module rejected with requires.modules[5] and zero configuration changes; preset audit/outbox counts and draft-only persistence verified`,
    );

    // Restart persistence and replay.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const presetsReloaded = presetListResponseSchema.parse(
      (await req(base, "/api/v1/presets", { cookie: ownerCookie })).json,
    );
    const cafeReloaded = presetsReloaded.presets.find(
      (preset) => preset.key === "cafe" && preset.number === 1,
    );
    const replayAfterRestart = await req(base, "/api/v1/presets/cafe/apply", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 1, choices: { runKey: runKey1 } },
    });
    const finalBrand = await inspector.query<{ logo_version_id: string | null }>(
      "SELECT logo_version_id FROM brand_revision WHERE state = 'published' LIMIT 1",
    );
    const finalAppCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM preset_application",
    );
    check(
      cafeReloaded?.conflicts.length === 5 &&
        replayAfterRestart.status === 200 &&
        JSON.stringify(presetApplyResponseSchema.parse(replayAfterRestart.json)) ===
          JSON.stringify(result1) &&
        finalBrand[0]?.logo_version_id === logoVersionId &&
        Number(finalAppCount[0]?.count) === 3,
      "preset state/conflicts/logo/idempotent replay did not persist after restart",
    );
    pass(
      `M46.A ${dialect}: preset drafts, conflicts, preserved logo and idempotent application replay persisted after restart`,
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
  process.stdout.write("M46.A checks passed\n");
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
