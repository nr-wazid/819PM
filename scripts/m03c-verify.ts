#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  cmsEntryCreateResponseSchema,
  cmsEntryDetailResponseSchema,
  cmsEntryListResponseSchema,
  cmsExportDocumentSchema,
  cmsImportResponseSchema,
  cmsSchemaMigrationListResponseSchema,
  cmsSchemaMigrationPromoteResponseSchema,
  cmsSchemaMigrationResponseSchema,
  collectionResponseSchema,
} from "@sbp/contracts";
import { parseCsvTable } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M03C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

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
  return typeof value === "string" ? JSON.parse(value) : value;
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m03c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m03c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m03c_${process.pid}`;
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
  const claimToken = `m03c-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m03c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const cmsPage = await req(base, "/admin/cms");
    check(
      cmsPage.status === 200 &&
        cmsPage.text.includes("CMS collections") &&
        cmsPage.text.includes("CSV/JSON transfers and schema migrations"),
      "CMS admin loading capability text missing",
    );
    const ownerEmail = `owner-m03c-${dialect}@example.test`;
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
      body: { email: `staff-m03c-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    async function createCollection(key: string, fields?: unknown[]) {
      const response = await req(base, "/api/v1/collections", {
        method: "POST",
        cookie: ownerCookie,
        body: fields ? { key, fields } : { key, preset: "blog" },
      });
      check(response.status === 201, `collection ${key} create failed: ${response.text}`);
      return collectionResponseSchema.parse(response.json).collection;
    }
    async function createEntry(collectionKey: string, values: Record<string, unknown>) {
      const response = await req(
        base,
        `/api/v1/collections/${encodeURIComponent(collectionKey)}/entries`,
        { method: "POST", cookie: ownerCookie, body: { values } },
      );
      check(
        response.status === 201,
        `entry create in ${collectionKey} failed: ${response.status} ${response.text}`,
      );
      return cmsEntryCreateResponseSchema.parse(response.json);
    }
    async function exportCollection(collectionKey: string, query = "format=json") {
      const response = await req(
        base,
        `/api/v1/collections/${encodeURIComponent(collectionKey)}/entries/export?${query}`,
        { cookie: ownerCookie },
      );
      check(response.status === 200, `export ${collectionKey} failed: ${response.text}`);
      return response;
    }

    const articlesFields = [
      { key: "title", label: "Title", type: "text", required: true },
      { key: "slug", label: "Slug", type: "text", required: true, unique: true },
      { key: "price", label: "Price", type: "text", required: false },
      { key: "featured", label: "Featured", type: "text", required: false },
    ];
    const articles = await createCollection("articles", articlesFields);
    const exportDoc = cmsExportDocumentSchema.parse((await exportCollection("articles")).json);
    check(
      exportDoc.collectionKey === "articles" &&
        exportDoc.entries.length === 0 &&
        exportDoc.fields.length === 4 &&
        exportDoc.schemaNumber === 1,
      "empty JSON export mismatch",
    );
    expectError(
      await req(base, "/api/v1/collections/articles/entries/export?format=json"),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/collections/articles/entries/export?format=json", {
        cookie: staffCookie,
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/collections/articles/entries/export?format=xml", {
        cookie: ownerCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/missing/entries/export?format=json", {
        cookie: ownerCookie,
      }),
      404,
      "COLLECTION_NOT_FOUND",
    );
    const personA = await createEntry("articles", {
      title: 'Alpha, "quoted"',
      slug: "alpha",
      price: "42.5",
      featured: "true",
    });
    const _personB = await createEntry("articles", {
      title: "Beta\nline",
      slug: "beta",
      price: "7",
      featured: "false",
    });
    const exportedJson = await exportCollection("articles");
    const exportBody = cmsExportDocumentSchema.parse(exportedJson.json);
    check(
      exportBody.entries.length === 2 &&
        exportBody.entries.some(
          (entry) =>
            entry.locale === "en" &&
            entry.fields.slug === "alpha" &&
            entry.fields.title === 'Alpha, "quoted"' &&
            entry.fields.price === "42.5" &&
            entry.fields.featured === "true",
        ) &&
        exportBody.entries.some((entry) => entry.fields.slug === "beta") &&
        exportBody.fields.map((field) => field.key).join(",") === "title,slug,price,featured",
      `JSON export content mismatch: ${JSON.stringify(exportBody)}`,
    );
    const exportedCsv = await exportCollection("articles", "format=csv");
    check(
      (exportedCsv.response.headers.get("content-type") ?? "").startsWith("text/csv") &&
        (exportedCsv.response.headers.get("content-disposition") ?? "").includes(
          'filename="cms-articles.csv"',
        ),
      "CSV export headers mismatch",
    );
    const parsedExportCsv = parseCsvTable(exportedCsv.text);
    check(parsedExportCsv.ok, `exported CSV invalid: ${JSON.stringify(parsedExportCsv)}`);
    if (!parsedExportCsv.ok) throw new Error("exported CSV invalid");
    check(
      parsedExportCsv.headers.join(",") === "locale,title,slug,price,featured" &&
        parsedExportCsv.rows.length === 2 &&
        parsedExportCsv.rows.some(
          (row) => row[0] === "en" && row[2] === "alpha" && row[3] === "42.5",
        ) &&
        parsedExportCsv.rows.some((row) => row[2] === "beta"),
      `exported CSV content mismatch: ${JSON.stringify(parsedExportCsv)}`,
    );
    pass(
      `M03.C ${dialect}: JSON and CSV exports round-tripped entries with quoting/newlines and exported locale/fields; scoped access and format errors enforced`,
    );

    // JSON import dry run, actual round-trip, idempotence/unique rejection and audit.
    expectError(
      await req(base, "/api/v1/collections/articles/entries/import", {
        method: "POST",
        cookie: staffCookie,
        body: { format: "json", data: JSON.stringify(exportBody), dryRun: true },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/collections/articles/entries/import", {
        method: "POST",
        body: { format: "json", data: "{}", dryRun: true },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/collections/articles/entries/import", {
        method: "POST",
        cookie: ownerCookie,
        body: { format: "json", data: "{not-json", dryRun: true },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/missing/entries/import", {
        method: "POST",
        cookie: ownerCookie,
        body: { format: "json", data: "[]", dryRun: true },
      }),
      404,
      "COLLECTION_NOT_FOUND",
    );
    const _copyCollection = await createCollection("articles_copy", exportBody.fields);
    const countsBeforeDryRun = await inspector.query<{
      entries: number | string;
      revisions: number | string;
      audits: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM cms_entry) AS entries, (SELECT COUNT(*) FROM cms_entry_revision) AS revisions, (SELECT COUNT(*) FROM audit) AS audits",
    );
    const jsonDry = cmsImportResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/articles_copy/entries/import", {
          method: "POST",
          cookie: ownerCookie,
          body: { format: "json", data: JSON.stringify(exportBody), dryRun: true },
        })
      ).json,
    ).report;
    check(
      jsonDry.dryRun === true &&
        jsonDry.totalRows === 2 &&
        jsonDry.acceptedRows === 2 &&
        jsonDry.rejectedRows === 0 &&
        jsonDry.rows.every(
          (row) => row.action === "accepted" && row.entryId === null && row.revisionId === null,
        ),
      `JSON dry-run report mismatch: ${JSON.stringify(jsonDry)}`,
    );
    const countsAfterDryRun = await inspector.query<{
      entries: number | string;
      revisions: number | string;
      audits: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM cms_entry) AS entries, (SELECT COUNT(*) FROM cms_entry_revision) AS revisions, (SELECT COUNT(*) FROM audit) AS audits",
    );
    check(
      JSON.stringify(countsAfterDryRun) === JSON.stringify(countsBeforeDryRun),
      "JSON dry-run wrote entries, revisions or audit",
    );
    const jsonImport = cmsImportResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/articles_copy/entries/import", {
          method: "POST",
          cookie: ownerCookie,
          body: { format: "json", data: JSON.stringify(exportBody) },
        })
      ).json,
    ).report;
    check(
      jsonImport.dryRun === false &&
        jsonImport.totalRows === 2 &&
        jsonImport.acceptedRows === 2 &&
        jsonImport.rejectedRows === 0 &&
        jsonImport.rows.every(
          (row) =>
            row.action === "created" &&
            row.entryId !== null &&
            row.revisionId !== null &&
            row.locale === "en",
        ),
      `JSON import report mismatch: ${JSON.stringify(jsonImport)}`,
    );
    const copyEntries = cmsEntryListResponseSchema.parse(
      (await req(base, "/api/v1/collections/articles_copy/entries", { cookie: ownerCookie })).json,
    );
    check(
      copyEntries.entries.length === 2 &&
        copyEntries.entries.some(
          (entry) => entry.fields.title === 'Alpha, "quoted"' && entry.fields.price === "42.5",
        ) &&
        copyEntries.entries.some(
          (entry) => entry.fields.title === "Beta\nline" && entry.fields.featured === "false",
        ),
      `JSON imported entries mismatch: ${JSON.stringify(copyEntries)}`,
    );
    const jsonRejected = cmsImportResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/articles_copy/entries/import", {
          method: "POST",
          cookie: ownerCookie,
          body: { format: "json", data: JSON.stringify(exportBody), dryRun: true },
        })
      ).json,
    ).report;
    check(
      jsonRejected.acceptedRows === 0 &&
        jsonRejected.rejectedRows === 2 &&
        jsonRejected.rows.every(
          (row) =>
            row.action === "rejected" &&
            row.issues.some((issue) => issue.fieldKey === "slug") &&
            row.entryId === null,
        ),
      `JSON unique rejection report mismatch: ${JSON.stringify(jsonRejected)}`,
    );
    pass(
      `M03.C ${dialect}: JSON dry-run wrote nothing; actual round-trip imported both entries, rebuilt locale/fields and rejected duplicate slugs per row`,
    );

    // CSV round-trip plus mixed valid/invalid row report and rejection atomicity.
    const _csvCollection = await createCollection(
      "articles_csv",
      exportBody.fields.map((field) =>
        field.key === "price"
          ? { ...field, type: "number" }
          : field.key === "featured"
            ? { ...field, type: "boolean" }
            : field,
      ),
    );
    const csvDry = cmsImportResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/articles_csv/entries/import", {
          method: "POST",
          cookie: ownerCookie,
          body: { format: "csv", data: exportedCsv.text, dryRun: true },
        })
      ).json,
    ).report;
    check(
      csvDry.acceptedRows === 2 && csvDry.rejectedRows === 0,
      `CSV dry-run mismatch: ${JSON.stringify(csvDry)}`,
    );
    const csvImport = cmsImportResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/articles_csv/entries/import", {
          method: "POST",
          cookie: ownerCookie,
          body: { format: "csv", data: exportedCsv.text },
        })
      ).json,
    ).report;
    const csvTypedEntries = cmsEntryListResponseSchema.parse(
      (await req(base, "/api/v1/collections/articles_csv/entries", { cookie: ownerCookie })).json,
    );
    check(
      csvImport.acceptedRows === 2 &&
        csvImport.rows.every((row) => row.action === "created") &&
        csvTypedEntries.entries.some(
          (entry) =>
            entry.fields.slug === "alpha" &&
            entry.fields.price === 42.5 &&
            entry.fields.featured === true,
        ) &&
        csvTypedEntries.entries.some(
          (entry) => entry.fields.slug === "beta" && entry.fields.featured === false,
        ),
      `CSV import mismatch: ${JSON.stringify(csvImport)}`,
    );
    const mixedCsv = [
      "locale,title,slug,price,featured",
      "en,Gamma,gamma,10.5,true",
      "en,,missing-title,5,false",
      "en,Alpha Clone,alpha,8,true",
      "en,Bad Bool,beta-two,9,maybe",
    ].join("\n");
    const mixedDry = cmsImportResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/articles_csv/entries/import", {
          method: "POST",
          cookie: ownerCookie,
          body: { format: "csv", data: mixedCsv, dryRun: true },
        })
      ).json,
    ).report;
    check(
      mixedDry.totalRows === 4 &&
        mixedDry.acceptedRows === 1 &&
        mixedDry.rejectedRows === 3 &&
        mixedDry.rows[0]?.action === "accepted" &&
        mixedDry.rows[1]?.issues.some((issue) => issue.fieldKey === "title") === true &&
        mixedDry.rows[2]?.issues.some((issue) => issue.fieldKey === "slug") === true &&
        mixedDry.rows[3]?.issues.some((issue) => issue.fieldKey === "featured") === true,
      `mixed CSV dry-run report mismatch: ${JSON.stringify(mixedDry)}`,
    );
    expectError(
      await req(base, "/api/v1/collections/articles_csv/entries/import", {
        method: "POST",
        cookie: ownerCookie,
        body: { format: "csv", data: "bad,header,x\n1,2,3", dryRun: true },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/articles_csv/entries/import", {
        method: "POST",
        cookie: ownerCookie,
        body: { format: "csv", data: 'locale,title\n"unterminated', dryRun: true },
      }),
      400,
      "INVALID_REQUEST",
    );
    const mixedActual = cmsImportResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/articles_csv/entries/import", {
          method: "POST",
          cookie: ownerCookie,
          body: { format: "csv", data: mixedCsv },
        })
      ).json,
    ).report;
    const csvEntriesAfter = cmsEntryListResponseSchema.parse(
      (await req(base, "/api/v1/collections/articles_csv/entries", { cookie: ownerCookie })).json,
    );
    check(
      mixedActual.acceptedRows === 1 &&
        mixedActual.rejectedRows === 3 &&
        mixedActual.rows[0]?.action === "created" &&
        mixedActual.rows[0]?.entryId !== null &&
        mixedActual.rows[1]?.entryId === null &&
        csvEntriesAfter.entries.length === 3 &&
        csvEntriesAfter.entries.some((entry) => entry.fields.slug === "gamma") &&
        !csvEntriesAfter.entries.some((entry) => entry.fields.slug === "beta-two"),
      `mixed CSV actual import mismatch: ${JSON.stringify(mixedActual)}`,
    );
    pass(
      `M03.C ${dialect}: CSV round-trip preserved quoted/newline values; structural CSV errors rejected; mixed batch committed only valid row with per-row issues`,
    );

    // Dry-run schema migration failures leave old schema and entries readable.
    const productFields = articlesFields;
    const products = await createCollection("products", productFields);
    const productSchema = products.activeSchema;
    check(productSchema !== null, "products active schema missing");
    const schemaFields = productSchema.fields;
    const p1 = await createEntry("products", {
      title: "Tea",
      slug: "tea",
      price: "10.5",
      featured: "true",
    });
    const p2 = await createEntry("products", {
      title: "Coffee",
      slug: "coffee",
      price: "not-a-number",
      featured: "false",
    });
    function migrationFields(priceType: "text" | "number", featuredType: "text" | "boolean") {
      return schemaFields.map((field) => ({
        id: field.id,
        key: field.key,
        label: field.label,
        type:
          field.key === "price" ? priceType : field.key === "featured" ? featuredType : field.type,
        required: field.required,
        unique: field.unique,
      }));
    }
    expectError(
      await req(base, "/api/v1/collections/products/schema/migrations/dry-run", {
        method: "POST",
        cookie: staffCookie,
        body: { fields: migrationFields("number", "boolean") },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/collections/products/schema/migrations/dry-run", {
        method: "POST",
        cookie: ownerCookie,
        body: { fields: [{ id: "missing-field", key: "x", type: "number" }] },
      }),
      404,
      "SCHEMA_NOT_FOUND",
    );
    const failedDry = cmsSchemaMigrationResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/products/schema/migrations/dry-run", {
          method: "POST",
          cookie: ownerCookie,
          body: { fields: migrationFields("number", "boolean") },
        })
      ).json,
    ).migration;
    check(
      failedDry.state === "failed" &&
        failedDry.report.canPromote === false &&
        failedDry.report.summary.fieldsTypeChanged === 2 &&
        failedDry.report.summary.latestRevisions === 2 &&
        failedDry.report.summary.failedRevisions === 1 &&
        failedDry.report.failures.length === 1 &&
        failedDry.report.failures[0]?.fieldKey === "price" &&
        failedDry.report.failures[0]?.entryId === p2.entryId,
      `failed dry-run report mismatch: ${JSON.stringify(failedDry)}`,
    );
    const collectionAfterFailed = collectionResponseSchema.parse(
      (await req(base, "/api/v1/collections/products", { cookie: ownerCookie })).json,
    ).collection;
    check(
      collectionAfterFailed.activeSchema?.number === 1 &&
        collectionAfterFailed.activeSchema.fields.find((field) => field.key === "price")?.type ===
          "text",
      "failed migration changed active schema",
    );
    const p2Readable = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/products/entries/${p2.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      p2Readable.headRevision?.fields.price === "not-a-number" &&
        p2Readable.headRevision?.schemaId === productSchema.id,
      "failed migration broke old entry readability",
    );
    expectError(
      await req(base, `/api/v1/collections/products/schema/migrations/${failedDry.id}/promote`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "CMS_MIGRATION_FAILED",
    );
    expectError(
      await req(base, "/api/v1/collections/products/schema/migrations/missing/promote", {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      404,
      "CMS_MIGRATION_NOT_FOUND",
    );
    pass(
      `M03.C ${dialect}: failed migration dry run reported the unconvertible value and left active schema v1 and entries readable; promoting failed plan returned 409`,
    );

    // Fix values; planned migration becomes stale when new bad data arrives, then promotes cleanly.
    const p2Revision = await req(
      base,
      `/api/v1/collections/products/entries/${p2.entryId}/revisions`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: {
          values: { title: "Coffee", slug: "coffee", price: "20", featured: "false" },
        },
      },
    );
    check(p2Revision.status === 201, `p2 revision failed: ${p2Revision.text}`);
    cmsEntryCreateResponseSchema.parse(p2Revision.json);
    const plannedDry = cmsSchemaMigrationResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/products/schema/migrations/dry-run", {
          method: "POST",
          cookie: ownerCookie,
          body: { fields: migrationFields("number", "boolean") },
        })
      ).json,
    ).migration;
    check(
      plannedDry.state === "planned" &&
        plannedDry.report.canPromote === true &&
        plannedDry.report.summary.convertedRevisions === 2 &&
        plannedDry.report.summary.failedRevisions === 0 &&
        plannedDry.report.changes.find((change) => change.fieldKey === "price")?.convertedValues ===
          2,
      `planned dry-run mismatch: ${JSON.stringify(plannedDry)}`,
    );
    const p3 = await createEntry("products", {
      title: "Rooibos",
      slug: "rooibos",
      price: "broken",
      featured: "true",
    });
    const stalePromotion = await req(
      base,
      `/api/v1/collections/products/schema/migrations/${plannedDry.id}/promote`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    expectError(stalePromotion, 409, "CMS_MIGRATION_FAILED");
    const failedAfterStale = cmsSchemaMigrationResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/products/schema/migrations/${plannedDry.id}`, {
          cookie: ownerCookie,
        })
      ).json,
    ).migration;
    check(
      failedAfterStale.state === "failed" &&
        failedAfterStale.report.canPromote === false &&
        failedAfterStale.report.failures.some((failure) => failure.entryId === p3.entryId),
      "stale migration did not record new failure",
    );
    const activeAfterStale = collectionResponseSchema.parse(
      (await req(base, "/api/v1/collections/products", { cookie: ownerCookie })).json,
    ).collection;
    check(activeAfterStale.activeSchema?.number === 1, "stale migration promoted schema");
    const p3Revision = await req(
      base,
      `/api/v1/collections/products/entries/${p3.entryId}/revisions`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { values: { title: "Rooibos", slug: "rooibos", price: "7", featured: "true" } },
      },
    );
    check(p3Revision.status === 201, `p3 revision failed: ${p3Revision.text}`);
    const finalDry = cmsSchemaMigrationResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/products/schema/migrations/dry-run", {
          method: "POST",
          cookie: ownerCookie,
          body: { fields: migrationFields("number", "boolean") },
        })
      ).json,
    ).migration;
    check(
      finalDry.state === "planned" && finalDry.report.canPromote === true,
      "final dry-run not planned",
    );
    const promoted = cmsSchemaMigrationPromoteResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/products/schema/migrations/${finalDry.id}/promote`, {
          method: "POST",
          cookie: ownerCookie,
          body: {},
        })
      ).json,
    );
    check(
      promoted.migration.state === "promoted" &&
        promoted.migration.promotedSchemaId === promoted.schema.id &&
        promoted.schema.number === 2 &&
        promoted.schema.fields.find((field) => field.key === "price")?.type === "number" &&
        promoted.schema.fields.find((field) => field.key === "featured")?.type === "boolean",
      `promoted schema mismatch: ${JSON.stringify(promoted)}`,
    );
    const migratedProducts = collectionResponseSchema.parse(
      (await req(base, "/api/v1/collections/products", { cookie: ownerCookie })).json,
    ).collection;
    check(
      migratedProducts.activeSchema?.id === promoted.schema.id &&
        migratedProducts.activeSchema.number === 2,
      "collection active schema not promoted",
    );
    const p1Migrated = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/products/entries/${p1.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const p2Migrated = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/products/entries/${p2.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      p1Migrated.headRevision?.schemaId === promoted.schema.id &&
        p1Migrated.headRevision.fields.price === 10.5 &&
        p1Migrated.headRevision.fields.featured === true &&
        p2Migrated.headRevision?.fields.price === 20 &&
        p2Migrated.headRevision.fields.featured === false &&
        p2Migrated.revisions.some(
          (revision) =>
            revision.id !== p2Migrated.headRevision?.id &&
            revision.schemaId === productSchema.id &&
            revision.fields.price === "not-a-number",
        ),
      `migrated entry values or historical schema readability mismatch: ${JSON.stringify(p2Migrated)}`,
    );
    const filteredByNumber = cmsEntryListResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/products/entries?filter=price:gt:15&locale=en", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      filteredByNumber.entries.length === 1 &&
        filteredByNumber.entries[0]?.fields.slug === "coffee",
      `numeric filter after migration mismatch: ${JSON.stringify(filteredByNumber)}`,
    );
    expectError(
      await req(base, "/api/v1/collections/products/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          values: { title: "Tea Duplicate", slug: "tea", price: 3, featured: true },
        },
      }),
      409,
      "UNIQUE_VALUE_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/collections/products/schema", {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields: migrationFields("text", "boolean") },
      }),
      409,
      "FIELD_TYPE_CHANGE_REQUIRES_MIGRATION",
    );
    expectError(
      await req(base, `/api/v1/collections/products/schema/migrations/${finalDry.id}/promote`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "CMS_MIGRATION_CONFLICT",
    );
    const migrationList = cmsSchemaMigrationListResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/products/schema/migrations", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      migrationList.migrations.length === 3 &&
        migrationList.migrations.filter((migration) => migration.state === "failed").length === 2 &&
        migrationList.migrations.filter((migration) => migration.state === "promoted").length === 1,
      `migration history mismatch: ${JSON.stringify(migrationList)}`,
    );
    pass(
      `M03.C ${dialect}: planned migration detected stale bad data, preserved old schema, then promoted to schema v2 with numeric/boolean data, preserved unique claims and historical old-schema revision`,
    );

    // Final DB/audit/outbox invariants and redaction.
    const collectionRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_collection",
    );
    const schemaRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_schema",
    );
    const entryRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_entry",
    );
    const revisionRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_entry_revision",
    );
    const claimRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_unique_value",
    );
    const migrationRows = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM cms_schema_migration GROUP BY state ORDER BY state",
    );
    check(
      Number(collectionRows[0]?.count) === 4 &&
        Number(schemaRows[0]?.count) === 5 &&
        Number(entryRows[0]?.count) === 10 &&
        Number(revisionRows[0]?.count) === 12 &&
        Number(claimRows[0]?.count) === 10 &&
        Number(migrationRows.find((row) => row.state === "failed")?.count) === 2 &&
        Number(migrationRows.find((row) => row.state === "promoted")?.count) === 1,
      `final CMS counts mismatch: collections=${JSON.stringify(collectionRows)} schemas=${JSON.stringify(schemaRows)} entries=${JSON.stringify(entryRows)} revisions=${JSON.stringify(revisionRows)} claims=${JSON.stringify(claimRows)} migrations=${JSON.stringify(migrationRows)}`,
    );
    const auditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit ORDER BY id",
    );
    const auditCounts = new Map<string, number>();
    for (const row of auditRows) {
      auditCounts.set(row.action, (auditCounts.get(row.action) ?? 0) + 1);
    }
    check(
      auditCounts.get("cms.exported") === 3 &&
        auditCounts.get("cms.imported") === 3 &&
        auditCounts.get("cms.migration.planned") === 3 &&
        auditCounts.get("cms.migration.failed") === 1 &&
        auditCounts.get("cms.migration.promoted") === 1 &&
        auditCounts.get("cms.revised") === 12,
      `CMS audit counts mismatch: ${JSON.stringify([...auditCounts])}`,
    );
    const auditText = auditRows
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    const outboxRows = await inspector.query<{
      event_type: string;
      aggregate_type: string;
      aggregate_id: string;
      payload: unknown;
    }>("SELECT event_type, aggregate_type, aggregate_id, payload FROM outbox ORDER BY id");
    const outboxCounts = new Map<string, number>();
    for (const row of outboxRows) {
      outboxCounts.set(row.event_type, (outboxCounts.get(row.event_type) ?? 0) + 1);
    }
    const migrationEvent = outboxRows.find((row) => row.event_type === "cms.migrated");
    const outboxText = outboxRows.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    check(
      outboxCounts.get("cms.revised") === 12 &&
        outboxCounts.get("cms.migrated") === 1 &&
        migrationEvent?.aggregate_type === "cms_collection" &&
        migrationEvent?.aggregate_id === "products" &&
        (parseJson(migrationEvent?.payload) as Record<string, unknown>).schemaId ===
          promoted.schema.id &&
        !auditText.includes("Alpha") &&
        !auditText.includes("Beta") &&
        !auditText.includes("Gamma") &&
        !auditText.includes("42.5") &&
        !auditText.includes("not-a-number") &&
        !auditText.includes("Rooibos") &&
        !outboxText.includes("Alpha") &&
        !outboxText.includes("42.5"),
      `CMS audit/outbox counts or redaction mismatch: audit=${auditText} outbox=${JSON.stringify([...outboxCounts])}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 91, "schema level 91 not recorded");
    pass(
      `M03.C ${dialect}: CMS collection/schema/entry/revision/claim/migration DB counts, audit/outbox counts/redaction and schema 91 verified`,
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
    const reloadedProducts = collectionResponseSchema.parse(
      (await req(base, "/api/v1/collections/products", { cookie: ownerCookie2 })).json,
    ).collection;
    const reloadedP1 = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/products/entries/${p1.entryId}`, {
          cookie: ownerCookie2,
        })
      ).json,
    );
    const reloadedOriginal = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/articles/entries/${personA.entryId}`, {
          cookie: ownerCookie2,
        })
      ).json,
    );
    const reloadedExport = cmsExportDocumentSchema.parse(
      (await exportCollection("articles_copy")).json,
    );
    const reloadedMigrations = cmsSchemaMigrationListResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/products/schema/migrations", {
          cookie: ownerCookie2,
        })
      ).json,
    );
    check(
      reloadedProducts.activeSchema?.number === 2 &&
        reloadedProducts.activeSchema.fields.find((field) => field.key === "price")?.type ===
          "number" &&
        reloadedP1.headRevision?.fields.price === 10.5 &&
        reloadedP1.headRevision.fields.featured === true &&
        reloadedOriginal.headRevision?.fields.price === "42.5" &&
        reloadedOriginal.headRevision.schemaId === articles.activeSchema?.id &&
        reloadedExport.entries.length === 2 &&
        reloadedMigrations.migrations.length === 3,
      "M03.C migration/import state did not persist after restart",
    );
    pass(
      `M03.C ${dialect}: migrated schema/values, legacy text schema entries, imported copy export and migration history persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M03.C checks passed\n");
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
