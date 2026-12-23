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
  collectionResponseSchema,
  designDetailResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  templateApplyResponseSchema,
  templateCreateResponseSchema,
  templateDetailResponseSchema,
  templateListResponseSchema,
  templatePreviewResponseSchema,
  templateVersionResponseSchema,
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
  process.env.M45A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m45a-"));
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
    const path = join(workDir, "m45a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m45a_${process.pid}`;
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
  const claimToken = `m45a-claim-token-${dialect}-${process.pid}`;
  const authSecret = `m45a-auth-secret-${dialect}-0123456789abcdef0123456789`;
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
    const templatesPage = await req(base, "/admin/templates");
    check(
      templatesPage.status === 200 &&
        templatesPage.text.includes("Template library") &&
        templatesPage.text.includes("Browse by purpose and industry"),
      "templates admin page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/templates"),
      "home templates link missing",
    );
    const ownerEmail = `owner-m45a-${dialect}@example.test`;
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
      body: { email: `staff-m45a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/templates"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/templates", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/templates", {
        method: "POST",
        cookie: staffCookie,
        body: {
          key: "staff-template",
          kind: "section",
          title: "Staff attempt",
          rights: "owned",
          content: {
            schemaVersion: 1,
            node: { id: "s", type: "section", props: {}, children: [] },
          },
          requires: { schemaVersion: 1 },
        },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/templates/missing/versions/1/preview"),
      401,
      "UNAUTHENTICATED",
    );

    // Target Studio designs (M02).
    const design1 = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "landing", locale: "en" },
        })
      ).json,
    ).design;
    const design2 = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "about", locale: "en" },
        })
      ).json,
    ).design;

    // M03 collection dependency.
    const collectionSave = await req(base, "/api/v1/collections", {
      method: "POST",
      cookie: ownerCookie,
      body: { key: "articles", preset: "blog" },
    });
    check(collectionSave.status === 201, `collection create failed: ${collectionSave.text}`);
    collectionResponseSchema.parse(collectionSave.json);

    // M04 ready asset dependency.
    const asset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            title: "Template image",
            alt: "Template image",
            tags: ["template"],
            visibility: "public",
          },
        })
      ).json,
    ).asset;
    const png = makePng(120, 80, 3);
    const uploadCreate = await req(base, `/api/v1/assets/${asset.id}/uploads`, {
      method: "POST",
      cookie: ownerCookie,
      body: { filename: "template.png", contentType: "image/png", size: png.length },
    });
    check(uploadCreate.status === 201, `upload create failed: ${uploadCreate.text}`);
    const upload = uploadResponseSchema.parse(uploadCreate.json).upload;
    const contentPut = await rawReq(base, `/api/v1/uploads/${upload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png,
      headers: { "content-type": "image/png" },
    });
    check(contentPut.status === 200, `upload content failed: ${contentPut.text}`);
    const finalize = await req(base, `/api/v1/assets/${asset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: upload.id, alt: "Template image" },
    });
    check(finalize.status === 202, `asset finalize failed: ${finalize.text}`);
    const versionId = assetFinalizeResponseSchema.parse(finalize.json).versionId;
    await runWorkerOnce(workerEnv);

    // M44 current brand revision published for preview.
    const baseTokens = {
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
    const brandCreate = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: { parent: null, tokens: baseTokens, logo: null },
    });
    check(brandCreate.status === 201, `brand revise failed: ${brandCreate.text}`);
    const brandRev = brandRevisionCreateResponseSchema.parse(brandCreate.json).revisionId;
    const brandPublish = await req(base, `/api/v1/brand/revisions/${brandRev}/publish`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(brandPublish.status === 200, `brand publish failed: ${brandPublish.text}`);
    brandRevisionResponseSchema.parse(brandPublish.json);

    const heroContent = {
      schemaVersion: 1,
      node: {
        id: "tpl-sec",
        type: "section",
        props: { title: "Reusable Banner", note: "See @node:tpl-heading" },
        children: [
          {
            id: "tpl-heading",
            type: "heading",
            props: { title: "Reusable Heading", level: 2 },
            children: [],
          },
          {
            id: "tpl-image",
            type: "image",
            props: { assetVersionId: versionId, altText: "Template image" },
            children: [],
          },
          {
            id: "tpl-text",
            type: "text",
            props: { text: "Reusable copy" },
            children: [],
          },
        ],
      },
    };
    const heroRequires = {
      schemaVersion: 1,
      components: ["section", "heading", "image", "text"],
      collections: ["articles"],
      assets: [{ assetVersionId: versionId }],
    };
    const heroSave = await req(base, "/api/v1/templates", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: "hero-banner",
        kind: "section",
        title: "Hero Banner Section",
        purpose: "hero",
        industry: "services",
        rights: "owned",
        content: heroContent,
        requires: heroRequires,
      },
    });
    check(heroSave.status === 201, `hero template create failed: ${heroSave.text}`);
    const heroCreated = templateCreateResponseSchema.parse(heroSave.json);
    const heroId = heroCreated.template.id;
    const heroVersion1 = heroCreated.version.id;
    check(
      heroCreated.version.number === 1 &&
        heroCreated.template.key === "hero-banner" &&
        heroCreated.template.versionCount === 1 &&
        heroCreated.template.latestVersion?.id === heroVersion1,
      "hero template create response mismatch",
    );
    expectError(
      await req(base, "/api/v1/templates", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          key: "hero-banner",
          kind: "section",
          title: "Duplicate",
          rights: "owned",
          content: heroContent,
          requires: heroRequires,
        },
      }),
      409,
      "TEMPLATE_KEY_CONFLICT",
    );

    // Reject unsupported schema versions and secrets/customer data.
    expectError(
      await req(base, "/api/v1/templates", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          key: "bad-version",
          kind: "section",
          title: "Bad version",
          rights: "owned",
          content: { ...heroContent, schemaVersion: 2 },
          requires: heroRequires,
        },
      }),
      400,
      "TEMPLATE_UNSUPPORTED_VERSION",
    );
    const forbiddenContent = await req(base, "/api/v1/templates", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: "bad-email",
        kind: "section",
        title: "Bad email",
        rights: "owned",
        content: {
          schemaVersion: 1,
          node: {
            id: "tpl-sec",
            type: "section",
            props: { title: "Leaked", email: "customer@example.com" },
            children: [],
          },
        },
        requires: { schemaVersion: 1 },
      },
    });
    expectError(forbiddenContent, 400, "TEMPLATE_FORBIDDEN_CONTENT");
    check(
      forbiddenContent.text.includes("content.node.props.email"),
      "forbidden content error did not report path",
    );
    const forbiddenSecret = await req(base, "/api/v1/templates", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: "bad-secret",
        kind: "section",
        title: "Bad secret",
        rights: "owned",
        content: {
          schemaVersion: 1,
          node: {
            id: "tpl-sec",
            type: "section",
            props: { title: "Secret", note: "sk_live_123456789" },
            children: [],
          },
        },
        requires: { schemaVersion: 1 },
      },
    });
    expectError(forbiddenSecret, 400, "TEMPLATE_FORBIDDEN_CONTENT");

    const missingContent = {
      schemaVersion: 1,
      node: {
        id: "tpl-sec",
        type: "section",
        props: { title: "Missing section" },
        children: [{ id: "tpl-heading", type: "heading", props: { title: "Hi" }, children: [] }],
      },
    };
    const missingRequires = {
      schemaVersion: 1,
      components: ["section", "section-missing"],
      collections: ["missing-collection"],
      assets: [{ assetVersionId: "missing-asset-version" }],
    };
    const missingSave = await req(base, "/api/v1/templates", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: "missing-template",
        kind: "section",
        title: "Missing Dependencies",
        purpose: "promo",
        industry: "retail",
        rights: "owned",
        content: missingContent,
        requires: missingRequires,
      },
    });
    check(missingSave.status === 201, `missing template create failed: ${missingSave.text}`);
    const missingCreated = templateCreateResponseSchema.parse(missingSave.json);
    const missingVersionId = missingCreated.version.id;

    // Immutable second version of hero template.
    const heroV2Content = {
      schemaVersion: 1,
      node: {
        ...heroContent.node,
        props: { ...heroContent.node.props, title: "Reusable Banner v2" },
      },
    };
    const version2Save = await req(base, `/api/v1/templates/${heroId}/versions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { rights: "owned", content: heroV2Content, requires: heroRequires },
    });
    check(version2Save.status === 201, `hero version2 create failed: ${version2Save.text}`);
    const heroVersion2 = templateVersionResponseSchema.parse(version2Save.json).version;
    check(heroVersion2.number === 2, "hero version2 number mismatch");
    const detail = templateDetailResponseSchema.parse(
      (await req(base, `/api/v1/templates/${heroId}`, { cookie: ownerCookie })).json,
    );
    check(
      detail.versions.length === 2 &&
        (
          detail.versions.find((version) => version.id === heroVersion1)?.content.node.props as
            | Record<string, unknown>
            | undefined
        )?.title === "Reusable Banner" &&
        detail.template.latestVersion?.number === 2,
      "template version immutability mismatch",
    );
    const filteredList = templateListResponseSchema.parse(
      (
        await req(base, "/api/v1/templates?purpose=hero&industry=services", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      filteredList.templates.length === 1 && filteredList.templates[0]?.key === "hero-banner",
      "template browse filters mismatch",
    );

    // Preview with current brand and missing capability paths.
    const previewHero = templatePreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/templates/${heroId}/versions/1/preview`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      previewHero.valid &&
        previewHero.missing.length === 0 &&
        previewHero.brand.revisionId === brandRev &&
        previewHero.brand.resolvedTokens["button.background"] === "#2563eb" &&
        previewHero.version.id === heroVersion1 &&
        previewHero.modes.copy.toLowerCase().includes("copy") &&
        previewHero.modes.linked.toLowerCase().includes("linked"),
      `hero preview mismatch: ${JSON.stringify(previewHero)}`,
    );
    const previewMissing = templatePreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/templates/${missingCreated.template.id}/versions/1/preview`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      !previewMissing.valid &&
        previewMissing.missing.some(
          (entry) => entry.path === "requires.components[1]" && entry.key === "section-missing",
        ) &&
        previewMissing.missing.some(
          (entry) => entry.path === "requires.collections[0]" && entry.key === "missing-collection",
        ) &&
        previewMissing.missing.some(
          (entry) => entry.path === "requires.assets[0]" && entry.key === "missing-asset-version",
        ),
      `missing dependency preview mismatch: ${JSON.stringify(previewMissing.missing)}`,
    );

    // M45-2: missing dependency reports paths and creates no partial copy.
    const missingTrace = `m45a-missing-${dialect}`;
    const missingApply = await req(base, `/api/v1/templates/${missingVersionId}/apply`, {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": missingTrace },
      body: { target: design1.id, mode: "copy" },
    });
    expectError(missingApply, 409, "TEMPLATE_MISSING_DEPENDENCY");
    check(
      missingApply.text.includes("requires.components[1]") &&
        missingApply.text.includes("requires.collections[0]") &&
        missingApply.text.includes("requires.assets[0]") &&
        missingApply.text.includes("No partial copy"),
      `missing dependency error paths missing: ${missingApply.text}`,
    );
    const design1Before = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design1.id}`, { cookie: ownerCookie })).json,
    );
    const importRowsAfterMissing = await inspector.query<{
      maps: number | string;
      results: number | string;
      events: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM template_import_map) AS maps, (SELECT COUNT(*) FROM template_import_result) AS results, (SELECT COUNT(*) FROM outbox WHERE event_type = 'template.applied') AS events",
    );
    check(
      design1Before.revisions.length === 0 &&
        Number(importRowsAfterMissing[0]?.maps) === 0 &&
        Number(importRowsAfterMissing[0]?.results) === 0 &&
        Number(importRowsAfterMissing[0]?.events) === 0,
      "missing dependency created partial copy or import rows",
    );

    // M45-1: apply twice as independent copies, then edit only one copy.
    const applyCopy1 = templateApplyResponseSchema.parse(
      (
        await req(base, `/api/v1/templates/${heroVersion1}/apply`, {
          method: "POST",
          cookie: ownerCookie,
          body: { target: design1.id, mode: "copy" },
        })
      ).json,
    );
    const applyCopy2 = templateApplyResponseSchema.parse(
      (
        await req(base, `/api/v1/templates/${heroVersion1}/apply`, {
          method: "POST",
          cookie: ownerCookie,
          body: { target: design1.id, mode: "copy" },
        })
      ).json,
    );
    const ids1 = applyCopy1.report.nodeIds;
    const ids2 = applyCopy2.report.nodeIds;
    check(
      applyCopy1.draftIds.length === 1 &&
        applyCopy1.report.draftIds[0] === applyCopy1.report.revisionId &&
        applyCopy1.report.designId === design1.id &&
        applyCopy1.report.copiedNodeCount === 4 &&
        applyCopy1.report.linkedNodeIds.length === 0 &&
        applyCopy1.report.dependencies.components === 4 &&
        applyCopy1.report.dependencies.collections === 1 &&
        applyCopy1.report.dependencies.assets === 1 &&
        ids1.length === 4 &&
        ids2.length === 4 &&
        applyCopy1.report.revisionId !== applyCopy2.report.revisionId &&
        ids1.every((id) => !ids2.includes(id)) &&
        [...ids1, ...ids2].every(
          (id) => !["tpl-sec", "tpl-heading", "tpl-image", "tpl-text"].includes(id),
        ),
      `copy apply report/fresh IDs mismatch: ${JSON.stringify([applyCopy1, applyCopy2])}`,
    );
    const design1AfterTwo = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design1.id}`, { cookie: ownerCookie })).json,
    );
    const headAfterTwo = design1AfterTwo.headRevision;
    check(
      design1AfterTwo.revisions.length === 2 && headAfterTwo?.id === applyCopy2.report.revisionId,
      "design1 revisions/head mismatch after two copies",
    );
    const treeText = JSON.stringify(headAfterTwo?.tree);
    check(
      treeText.includes(`See @node:${ids1[1]}`) &&
        treeText.includes(`See @node:${ids2[1]}`) &&
        !treeText.includes("@node:tpl-heading") &&
        !treeText.includes("tpl-sec") &&
        treeText.includes(`"assetVersionId":"${versionId}"`),
      "internal references or asset dependencies were not remapped",
    );
    const headTree = headAfterTwo?.tree as { root?: { children?: unknown[] } } | undefined;
    const rootChildren = headTree?.root?.children;
    check(
      Array.isArray(rootChildren) && rootChildren.length === 2,
      "expected two sections in target",
    );
    const editedTree = JSON.parse(JSON.stringify(headAfterTwo?.tree));
    const firstSection = editedTree.root.children[0] as {
      children: Array<{ id: string; props: Record<string, unknown> }>;
    };
    const firstHeading = firstSection.children.find((child) => child.id === ids1[1]);
    check(firstHeading !== undefined, "first copy heading node missing");
    firstHeading.props.title = "Edited Only First Copy";
    const editRev = await req(base, `/api/v1/designs/${design1.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: headAfterTwo?.id, tree: editedTree },
    });
    check(editRev.status === 201, `edit revision failed: ${editRev.text}`);
    const editRevisionId = designRevisionCreateResponseSchema.parse(editRev.json).revisionId;
    const design1Edited = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design1.id}`, { cookie: ownerCookie })).json,
    );
    const editedRoot = design1Edited.headRevision?.tree as unknown as {
      root: {
        children: Array<{ children: Array<{ id: string; props: Record<string, unknown> }> }>;
      };
    };
    const copyOneHeading = editedRoot.root.children[0]?.children.find(
      (child) => child.id === ids1[1],
    );
    const copyTwoHeading = editedRoot.root.children[1]?.children.find(
      (child) => child.id === ids2[1],
    );
    const templateAfterEdit = templateDetailResponseSchema.parse(
      (await req(base, `/api/v1/templates/${heroId}`, { cookie: ownerCookie })).json,
    );
    const templateVersion1 = templateAfterEdit.versions[0];
    const templateVersion1Title = templateVersion1
      ? (templateVersion1.content.node.props as Record<string, unknown>).title
      : null;
    check(
      design1Edited.headRevision?.id === editRevisionId &&
        copyOneHeading?.props.title === "Edited Only First Copy" &&
        copyTwoHeading?.props.title === "Reusable Heading" &&
        templateVersion1Title === "Reusable Banner",
      "editing one copy affected the second copy or template",
    );

    // Linked mode distinguishes deliberate link from editable copy.
    const applyLinked = templateApplyResponseSchema.parse(
      (
        await req(base, `/api/v1/templates/${heroVersion1}/apply`, {
          method: "POST",
          cookie: ownerCookie,
          body: { target: design2.id, mode: "linked" },
        })
      ).json,
    );
    const design2Linked = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design2.id}`, { cookie: ownerCookie })).json,
    );
    const linkedTree = design2Linked.headRevision?.tree as unknown as
      | {
          root?: { children?: Array<{ id: string; props: Record<string, unknown> }> };
        }
      | undefined;
    const linkedSection = linkedTree?.root?.children?.[0];
    const linkMarker = linkedSection?.props.templateLink as Record<string, unknown> | undefined;
    check(
      applyLinked.report.mode === "linked" &&
        applyLinked.report.linkedNodeIds.length === 1 &&
        applyLinked.report.linkedNodeIds[0] === applyLinked.report.nodeIds[0] &&
        linkedSection?.id === applyLinked.report.nodeIds[0] &&
        linkMarker?.templateId === heroId &&
        linkMarker?.templateVersionId === heroVersion1 &&
        linkMarker?.versionNumber === 1 &&
        linkMarker?.linked === true,
      `linked mode marker mismatch: ${JSON.stringify(linkedSection)}`,
    );
    pass(
      `M45-1 ${dialect}: two copies received disjoint fresh node IDs with remapped @node refs and preserved asset; editing one copy left the other/template intact; linked section carries version marker`,
    );

    // M45-3: idempotent retry returns same result without duplicate copies.
    const retryKey = `m45a-retry-key-${dialect}`;
    const idemApply = await req(base, `/api/v1/templates/${heroVersion1}/apply`, {
      method: "POST",
      cookie: ownerCookie,
      body: { target: design2.id, mode: "copy", idempotencyKey: retryKey },
    });
    check(idemApply.status === 201, `idempotent apply failed: ${idemApply.text}`);
    const idemResult = templateApplyResponseSchema.parse(idemApply.json);
    const design2AfterIdem = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design2.id}`, { cookie: ownerCookie })).json,
    );
    const retryApply = await req(base, `/api/v1/templates/${heroVersion1}/apply`, {
      method: "POST",
      cookie: ownerCookie,
      body: { target: design2.id, mode: "copy", idempotencyKey: retryKey },
    });
    check(retryApply.status === 200, `idempotent retry status mismatch: ${retryApply.text}`);
    const retryResult = templateApplyResponseSchema.parse(retryApply.json);
    const design2AfterRetry = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design2.id}`, { cookie: ownerCookie })).json,
    );
    check(
      JSON.stringify(retryResult) === JSON.stringify(idemResult) &&
        design2AfterIdem.revisions.length === design2AfterRetry.revisions.length &&
        design2AfterIdem.headRevision?.id === design2AfterRetry.headRevision?.id,
      "idempotent retry changed result or created a duplicate revision",
    );
    const runConflict = await req(base, `/api/v1/templates/${heroVersion1}/apply`, {
      method: "POST",
      cookie: ownerCookie,
      body: { target: design1.id, mode: "linked", idempotencyKey: retryKey },
    });
    expectError(runConflict, 409, "TEMPLATE_RUN_CONFLICT");
    const importCounts = await inspector.query<{
      maps: number | string;
      results: number | string;
      run_maps: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM template_import_map) AS maps, (SELECT COUNT(*) FROM template_import_result) AS results, (SELECT COUNT(*) FROM template_import_map WHERE run_id = ?) AS run_maps",
      [idemResult.report.runId],
    );
    check(
      Number(importCounts[0]?.results) === 4 &&
        Number(importCounts[0]?.maps) === 24 &&
        Number(importCounts[0]?.run_maps) === 6,
      `import map counts mismatch: ${JSON.stringify(importCounts[0])}`,
    );

    // Audit/outbox/DB evidence.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'template.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJsonColumn(row.change))).join(" ");
    const appliedAudit = auditRows.filter((row) => row.action === "template.applied");
    const rejectedAudit = auditRows.filter((row) => row.action === "template.apply.rejected");
    check(
      appliedAudit.length === 4 &&
        rejectedAudit.length === 1 &&
        rejectedAudit[0]?.trace === missingTrace &&
        (parseJsonColumn(rejectedAudit[0]?.change) as Record<string, unknown>).missingCount === 3 &&
        auditRows.filter((row) => row.action === "template.created").length === 2 &&
        auditRows.filter((row) => row.action === "template.version.created").length === 1 &&
        !auditText.includes("Reusable Banner") &&
        !auditText.includes("Reusable Heading") &&
        !auditText.includes("customer@example.com") &&
        !auditText.includes("sk_live_") &&
        auditText.includes("copiedNodeCount"),
      `template audit mismatch actions=${auditRows.map((row) => row.action).join(",")}`,
    );
    const outboxRows = await inspector.query<{
      event_version: number | string;
      trace: string;
      payload: unknown;
      stream_sequence: number | string;
      aggregate_id: string;
    }>(
      "SELECT event_version, trace, payload, stream_sequence, aggregate_id FROM outbox WHERE event_type = 'template.applied' AND aggregate_type = 'template_version' ORDER BY stream_sequence",
    );
    check(
      outboxRows.length === 4 &&
        outboxRows.every((row, index) => Number(row.stream_sequence) === index + 1) &&
        outboxRows.every((row) => Number(row.event_version) === 1) &&
        outboxRows.some(
          (row) =>
            (parseJsonColumn(row.payload) as Record<string, unknown>).runId ===
              idemResult.report.runId &&
            (parseJsonColumn(row.payload) as Record<string, unknown>).versionId === heroVersion1,
        ) &&
        outboxRows[0]?.aggregate_id === heroVersion1,
      `template.applied outbox mismatch rows=${outboxRows.length}`,
    );
    const dbCounts = await inspector.query<{
      templates: number | string;
      versions: number | string;
      revisions: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM template) AS templates, (SELECT COUNT(*) FROM template_version) AS versions, (SELECT COUNT(*) FROM design_revision) AS revisions",
    );
    check(
      Number(dbCounts[0]?.templates) === 2 &&
        Number(dbCounts[0]?.versions) === 3 &&
        Number(dbCounts[0]?.revisions) === 5,
      `template DB counts mismatch: ${JSON.stringify(dbCounts[0])}`,
    );
    pass(
      `M45-2/3 ${dialect}: missing dependencies reported 3 exact paths with no partial copy/import/event; retry returned identical result with 4 import runs/24 maps and 4 outbox events`,
    );

    // Restart persistence and replay after restart.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedTemplate = templateDetailResponseSchema.parse(
      (await req(base, `/api/v1/templates/${heroId}`, { cookie: ownerCookie })).json,
    );
    const reloadedPreview = templatePreviewResponseSchema.parse(
      (await req(base, `/api/v1/templates/${heroId}/versions/1/preview`, { cookie: ownerCookie }))
        .json,
    );
    const replayAfterRestart = await req(base, `/api/v1/templates/${heroVersion1}/apply`, {
      method: "POST",
      cookie: ownerCookie,
      body: { target: design2.id, mode: "copy", idempotencyKey: retryKey },
    });
    check(
      reloadedTemplate.versions.length === 2 &&
        reloadedPreview.valid &&
        reloadedPreview.brand.revisionId === brandRev &&
        replayAfterRestart.status === 200 &&
        JSON.stringify(templateApplyResponseSchema.parse(replayAfterRestart.json)) ===
          JSON.stringify(idemResult),
      "template/import persistence or post-restart idempotent replay failed",
    );
    const revisionsAfterReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM design_revision",
    );
    check(Number(revisionsAfterReplay[0]?.count) === 5, "post-restart replay created a revision");
    pass(
      `M45.A ${dialect}: templates/versions/import result persisted across restart; post-restart retry replayed previous result without a new revision`,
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
  process.stdout.write("M45.A checks passed\n");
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
