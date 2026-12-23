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
  claimOwnerResponseSchema,
  cmsEntryCreateResponseSchema,
  cmsEntryDetailResponseSchema,
  cmsEntryListResponseSchema,
  cmsExportDocumentSchema,
  cmsImportResponseSchema,
  collectionResponseSchema,
  uploadResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M03B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const SECRET_MARKER = "TOP-SECRET-CMS-MARKER";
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
function parseJson(value: unknown): Record<string, unknown> {
  return typeof value === "string"
    ? (JSON.parse(value) as Record<string, unknown>)
    : ((value ?? {}) as Record<string, unknown>);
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
const workDir = mkdtempSync(join(WORK_DIR, "m03b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m03b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    handle = openSqliteDatabase(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m03b", "--once"];
    workerEnv = { ...STORAGE_ENV };
  } else {
    const name = `svc_m03b_${process.pid}`;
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
    handle = openPostgresDatabase(target);
    workerArgs = ["--dialect=postgres", "--worker-id=w-m03b", "--once"];
    workerEnv = { DATABASE_URL: target, ...STORAGE_ENV };
  }
  const runWorker = () => {
    const result = spawnSync(process.execPath, [WORKER_CLI, ...workerArgs], {
      env: { ...process.env, ...workerEnv },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const claimToken = `m03b-claim-token-${dialect}-${process.pid}`;
  const port = await freePort();
  const server = await startServer(
    {
      ...env,
      ...STORAGE_ENV,
      BETTER_AUTH_SECRET: `m03b-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
      ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m03b-${dialect}@example.test`;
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

    // Reader has cms.write and private field abilities; owner lacks private field abilities.
    const readerEmail = `reader-m03b-${dialect}@example.test`;
    const readerSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: readerEmail, password: PASSWORD, name: "CMS Reader" },
    });
    check(readerSignUp.status === 200, `reader sign-up failed: ${readerSignUp.text}`);
    const readerId = String((readerSignUp.json as { user?: { id?: string } }).user?.id ?? "");
    const readerCookie = cookieHeader(readerSignUp.response);
    check(readerId.length > 0 && readerCookie.length > 0, "reader identity missing");
    const roleUpsert = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "cms-priv",
        rules: [
          { ability: "cms.write", scope: "installation" },
          { ability: "cms.private.read", scope: "installation" },
          { ability: "cms.private.write", scope: "installation" },
        ],
      },
    });
    check(roleUpsert.status === 200, `role upsert failed: ${roleUpsert.text}`);
    const roleGrant = await req(base, "/api/v1/roles/cms-priv/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: readerId, scopeKey: "installation", enabled: true },
    });
    check(roleGrant.status === 200, `reader grant failed: ${roleGrant.text}`);

    // Create and process a ready media asset.
    const asset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "CMS media", alt: "CMS photo", visibility: "public" },
        })
      ).json,
    ).asset;
    const png = makePng(180, 120, 7);
    const upload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${asset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "cms.png", contentType: "image/png", size: png.length },
        })
      ).json,
    ).upload;
    const contentPut = await rawReq(base, `/api/v1/uploads/${upload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: png,
      headers: { "content-type": "image/png" },
    });
    check(contentPut.status === 200, "media upload content failed");
    const finalized = assetFinalizeResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${asset.id}/finalize`, {
          method: "POST",
          cookie: ownerCookie,
          body: { uploadId: upload.id, alt: "CMS photo ready" },
        })
      ).json,
    );
    const mediaVersionId = finalized.versionId;
    runWorker();
    const assetReady = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${asset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      assetReady.asset.state === "ready" && assetReady.asset.currentVersionId === mediaVersionId,
      "media asset not ready",
    );

    // Target collection for relations.
    const authorsCreate = await req(base, "/api/v1/collections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: "authors",
        fields: [{ key: "name", type: "text", required: true }],
      },
    });
    check(authorsCreate.status === 201, `authors collection failed: ${authorsCreate.text}`);
    collectionResponseSchema.parse(authorsCreate.json);
    const authorEntry = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/authors/entries", {
          method: "POST",
          cookie: ownerCookie,
          body: { values: { name: "Ada Author" } },
        })
      ).json,
    );
    const authorId = authorEntry.entryId;

    const treatmentFields = [
      { key: "title", type: "text", required: true },
      { key: "slug", type: "text", required: true, unique: true },
      { key: "body", type: "rich_text", required: true },
      { key: "image", type: "media" },
      {
        key: "variantsList",
        type: "repeater",
        subfields: [
          { key: "label", type: "text", required: true },
          { key: "sessions", type: "number", required: true, min: 1 },
          { key: "note", type: "rich_text" },
        ],
      },
      { key: "author", type: "relation", targetCollection: "authors" },
      { key: "related", type: "relation", targetCollection: "authors", multiple: true },
      { key: "price", type: "number", required: true, min: 0, max: 10000 },
      { key: "tax", type: "number", required: true, min: 0, max: 1000 },
      {
        key: "secretNumber",
        type: "number",
        readAbility: "cms.private.read",
        writeAbility: "cms.private.write",
        min: 0,
        max: 100,
      },
      {
        key: "secretNote",
        type: "text",
        readAbility: "cms.private.read",
        writeAbility: "cms.private.write",
      },
      { key: "total", type: "computed", formula: "sum(price, tax)" },
      { key: "secretTotal", type: "computed", formula: "sum(price, secretNumber)" },
    ];
    const collectionCreate = await req(base, "/api/v1/collections", {
      method: "POST",
      cookie: ownerCookie,
      body: { key: "treatments", fields: treatmentFields },
    });
    check(
      collectionCreate.status === 201,
      `treatments collection failed: ${collectionCreate.text}`,
    );
    const collection = collectionResponseSchema.parse(collectionCreate.json).collection;
    const schema = collection.activeSchema;
    check(schema !== null, "active schema missing");
    const fieldByName = new Map(schema.fields.map((field) => [field.key, field]));
    check(
      fieldByName.get("body")?.type === "rich_text" &&
        fieldByName.get("variantsList")?.type === "repeater" &&
        (fieldByName.get("variantsList")?.subfields?.length ?? 0) === 3 &&
        fieldByName.get("author")?.targetCollection === "authors" &&
        fieldByName.get("related")?.multiple === true &&
        fieldByName.get("secretNumber")?.readAbility === "cms.private.read" &&
        fieldByName.get("secretNumber")?.writeAbility === "cms.private.write" &&
        fieldByName.get("price")?.max === 10000 &&
        fieldByName.get("total")?.formula === "sum(price, tax)",
      "new field definitions not preserved in schema",
    );
    const fieldId = (key: string): string => {
      const field = fieldByName.get(key);
      check(field !== undefined, `missing field ${key}`);
      return field.id;
    };
    pass(
      `M03.B-seed ${dialect}: rich text/media/repeater/relation/custom/computed schema persisted with policies and constraints`,
    );

    const bodyValue =
      '<p>Glow <strong>bright</strong> <a href="https://example.test/treatment">details</a></p>';
    const baseValues = {
      title: "Glow Facial",
      slug: "glow-facial",
      body: bodyValue,
      image: mediaVersionId,
      variantsList: [
        { label: "Morning", sessions: 2 },
        { label: "Evening", sessions: 1, note: "<p>Late</p>" },
      ],
      author: authorId,
      related: [authorId],
      price: 80,
      tax: 10,
    };

    // Validation failures and computed/write-policy denials.
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: { values: { ...baseValues, body: "<p>Hello <script>alert(1)</script></p>" } },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: { values: { ...baseValues, body: '<p><a onclick="x" href="/ok">ok</a></p>' } },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: { values: { ...baseValues, image: "missing-asset-version" } },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          values: {
            ...baseValues,
            slug: "bad-repeater",
            variantsList: [{ label: "Bad", sessions: 0 }],
          },
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: { values: { ...baseValues, slug: "bad-relation", author: "missing-entry" } },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: { values: { ...baseValues, slug: "bad-price", price: 20000 } },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: { values: { ...baseValues, slug: "bad-computed", total: 99 } },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: { values: { ...baseValues, slug: "denied-write", secretNote: SECRET_MARKER } },
      }),
      400,
      "INVALID_REQUEST",
    );
    const failedCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_entry WHERE collection_key = 'treatments'",
    );
    check(Number(failedCount[0]?.count) === 0, "failed validations created CMS entries");
    pass(
      `M03.B-1 ${dialect}: rich text sanitization, media readiness, repeater/relation/number constraints, computed write rejection and write ability denial`,
    );

    // Owner creates entry without restricted fields; unknown rich-text tags are stripped.
    const entry1 = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            values: {
              ...baseValues,
              title: "Owner Facial",
              slug: "owner-facial",
              body: "<p>Hi <span>there</span> <strong>friend</strong></p>",
              price: 20,
              tax: 10,
            },
          },
        })
      ).json,
    );
    const entry1Detail = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/treatments/entries/${entry1.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      entry1Detail.headRevision?.data[fieldId("body")] ===
        "<p>Hi there <strong>friend</strong></p>" &&
        entry1Detail.headRevision?.fields.title === "Owner Facial" &&
        entry1Detail.headRevision?.fields.total === 30 &&
        !("secretNumber" in (entry1Detail.headRevision?.fields ?? {})) &&
        !("secretTotal" in (entry1Detail.headRevision?.fields ?? {})),
      `owner entry1 derived fields mismatch: ${JSON.stringify(entry1Detail.headRevision)}`,
    );

    // Reader writes restricted values; owner must not see them in data, fields, filters or derived output.
    const entry2 = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries", {
          method: "POST",
          cookie: readerCookie,
          body: {
            values: {
              ...baseValues,
              slug: "reader-facial",
              title: "Reader Facial",
              price: 100,
              tax: 20,
              secretNumber: 42,
              secretNote: SECRET_MARKER,
            },
          },
        })
      ).json,
    );
    const relations = await inspector.query<{
      field_key: string;
      target_key: string;
      position: number | string;
    }>(
      "SELECT field_key, target_key, position FROM cms_relation WHERE source_revision_id = ? ORDER BY field_key, position",
      [entry2.revisionId],
    );
    check(
      relations.length === 2 &&
        relations.some(
          (row) =>
            row.field_key === "author" && row.target_key === authorId && Number(row.position) === 0,
        ) &&
        relations.some(
          (row) =>
            row.field_key === "related" &&
            row.target_key === authorId &&
            Number(row.position) === 0,
        ),
      `cms_relation rows mismatch: ${JSON.stringify(relations)}`,
    );
    const ownerEntry2 = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/treatments/entries/${entry2.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const ownerFields2 = ownerEntry2.headRevision?.fields ?? {};
    check(
      ownerFields2.title === "Reader Facial" &&
        ownerFields2.total === 120 &&
        ownerFields2.image === mediaVersionId &&
        Array.isArray(ownerFields2.variantsList) &&
        ownerFields2.author === authorId &&
        Array.isArray(ownerFields2.related) &&
        !("secretNumber" in ownerFields2) &&
        !("secretNote" in ownerFields2) &&
        !("secretTotal" in ownerFields2) &&
        !JSON.stringify(ownerEntry2).includes(SECRET_MARKER),
      `owner denied-field masking mismatch: ${JSON.stringify(ownerEntry2)}`,
    );
    const readerEntry2 = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/treatments/entries/${entry2.entryId}`, {
          cookie: readerCookie,
        })
      ).json,
    );
    const readerFields2 = readerEntry2.headRevision?.fields ?? {};
    check(
      readerFields2.secretNumber === 42 &&
        readerFields2.secretNote === SECRET_MARKER &&
        readerFields2.secretTotal === 142 &&
        readerFields2.total === 120 &&
        readerEntry2.headRevision?.data[fieldId("secretNumber")] === 42,
      `reader restricted/computed fields mismatch: ${JSON.stringify(readerEntry2)}`,
    );
    pass(
      `M03.B-2 ${dialect}: owner saw only allowed fields/total while reader saw restricted values and derived secretTotal; relation rows persisted`,
    );

    // Query filters: denied fields excluded, computed filters derive values, repeater rejected.
    const ownerDeniedFilter = await req(
      base,
      "/api/v1/collections/treatments/entries?filter=secretNote:eq:anything",
      { cookie: ownerCookie },
    );
    expectError(ownerDeniedFilter, 400, "INVALID_REQUEST");
    const ownerSecretTotalFilter = await req(
      base,
      "/api/v1/collections/treatments/entries?filter=secretTotal:gte:140",
      { cookie: ownerCookie },
    );
    check(
      ownerSecretTotalFilter.status === 200 &&
        cmsEntryListResponseSchema.parse(ownerSecretTotalFilter.json).entries.length === 0,
      `owner denied computed filter leaked or errored: ${ownerSecretTotalFilter.text}`,
    );
    const ownerTotalFilter = await req(
      base,
      "/api/v1/collections/treatments/entries?filter=total:gte:100",
      { cookie: ownerCookie },
    );
    check(
      ownerTotalFilter.status === 200,
      `owner computed filter failed: ${ownerTotalFilter.text}`,
    );
    const ownerTotalList = cmsEntryListResponseSchema.parse(ownerTotalFilter.json);
    check(
      ownerTotalList.entries.length === 1 &&
        ownerTotalList.entries[0]?.entryId === entry2.entryId &&
        ownerTotalList.entries[0]?.fields.total === 120 &&
        !("secretNumber" in (ownerTotalList.entries[0]?.fields ?? {})),
      "owner computed filter result mismatch",
    );
    const readerSecretFilter = await req(
      base,
      "/api/v1/collections/treatments/entries?filter=secretNumber:eq:42",
      { cookie: readerCookie },
    );
    check(
      readerSecretFilter.status === 200,
      `reader secret filter failed: ${readerSecretFilter.text}`,
    );
    const readerSecretList = cmsEntryListResponseSchema.parse(readerSecretFilter.json);
    check(
      readerSecretList.entries.length === 1 &&
        readerSecretList.entries[0]?.entryId === entry2.entryId &&
        readerSecretList.entries[0]?.fields.secretTotal === 142,
      "reader restricted/computed filter result mismatch",
    );
    const repeaterFilter = await req(
      base,
      "/api/v1/collections/treatments/entries?filter=variantsList:contains:Morning",
      { cookie: ownerCookie },
    );
    expectError(repeaterFilter, 400, "INVALID_REQUEST");
    pass(
      `M03.B-3 ${dialect}: filters excluded denied fields, evaluated computed values and rejected unsupported repeater filters`,
    );

    // Export masks denied fields and excludes computed write fields; reader export includes secret field.
    const ownerExport = await req(
      base,
      "/api/v1/collections/treatments/entries/export?format=json",
      { cookie: ownerCookie },
    );
    check(ownerExport.status === 200, `owner export failed: ${ownerExport.text}`);
    const ownerExportDoc = cmsExportDocumentSchema.parse(ownerExport.json);
    check(
      ownerExportDoc.fields.every(
        (field) =>
          field.key !== "secretNumber" && field.key !== "secretNote" && field.type !== "computed",
      ) &&
        !ownerExport.text.includes(SECRET_MARKER) &&
        ownerExportDoc.entries.find((entry) => entry.fields.slug === "reader-facial") !== undefined,
      "owner export leaked denied or computed-write fields",
    );
    const ownerCsv = await req(base, "/api/v1/collections/treatments/entries/export?format=csv", {
      cookie: ownerCookie,
    });
    check(
      ownerCsv.status === 200 &&
        !ownerCsv.text.split("\n")[0]?.includes("secretNote") &&
        !ownerCsv.text.split("\n")[0]?.includes("total") &&
        !ownerCsv.text.includes(SECRET_MARKER),
      "owner CSV export leaked denied or computed fields",
    );
    const readerExport = cmsExportDocumentSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries/export?format=json", {
          cookie: readerCookie,
        })
      ).json,
    );
    check(
      readerExport.fields.some((field) => field.key === "secretNote") &&
        readerExport.entries.some(
          (entry) =>
            entry.fields.slug === "reader-facial" && entry.fields.secretNote === SECRET_MARKER,
        ),
      "reader export missing permitted restricted field",
    );

    // JSON import accepts complex values/relations and rejects invalid related target.
    const importValid = await req(base, "/api/v1/collections/treatments/entries/import", {
      method: "POST",
      cookie: readerCookie,
      body: {
        format: "json",
        data: JSON.stringify({
          entries: [
            {
              locale: "en",
              fields: {
                title: "Imported Facial",
                slug: "imported-facial",
                body: "<p>Imported <strong>body</strong></p>",
                image: mediaVersionId,
                variantsList: [{ label: "Imported", sessions: 3 }],
                author: authorId,
                related: [authorId],
                price: 50,
                tax: 5,
                secretNote: "imported secret",
              },
            },
          ],
        }),
      },
    });
    check(importValid.status === 200, `valid import failed: ${importValid.text}`);
    const importValidBody = cmsImportResponseSchema.parse(importValid.json);
    check(
      importValidBody.report.acceptedRows === 1 && importValidBody.report.rejectedRows === 0,
      "valid complex import was rejected",
    );
    const importInvalid = await req(base, "/api/v1/collections/treatments/entries/import", {
      method: "POST",
      cookie: readerCookie,
      body: {
        format: "json",
        data: JSON.stringify({
          entries: [
            {
              locale: "en",
              fields: {
                title: "Bad Import",
                slug: "bad-import",
                body: "<p>Bad</p>",
                author: "missing-entry",
                price: 10,
                tax: 1,
              },
            },
          ],
        }),
      },
    });
    check(importInvalid.status === 200, `invalid import request failed: ${importInvalid.text}`);
    const importInvalidBody = cmsImportResponseSchema.parse(importInvalid.json);
    check(
      importInvalidBody.report.acceptedRows === 0 &&
        importInvalidBody.report.rejectedRows === 1 &&
        importInvalidBody.report.rows[0]?.issues.some((issue) => issue.fieldKey === "author"),
      "invalid relation import should be rejected",
    );

    // Denied values must never leak into audit or outbox events.
    const auditRows = await inspector.query<{ change: unknown }>("SELECT change FROM audit");
    const outboxRows = await inspector.query<{ payload: unknown }>("SELECT payload FROM outbox");
    check(
      !JSON.stringify(auditRows.map((row) => parseJson(row.change))).includes(SECRET_MARKER) &&
        !JSON.stringify(outboxRows.map((row) => parseJson(row.payload))).includes(SECRET_MARKER),
      "denied CMS field leaked into audit or outbox",
    );
    pass(
      `M03.B-4 ${dialect}: exports masked denied fields, complex JSON import validated relations/media and events contained no denied values`,
    );
  } finally {
    await server.stop();
    await handle.close();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M03.B checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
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
