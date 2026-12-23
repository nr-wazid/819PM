#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  cmsBindingListResponseSchema,
  cmsBindingResponseSchema,
  cmsEntryCreateResponseSchema,
  cmsEntryDetailResponseSchema,
  cmsEntryListResponseSchema,
  collectionListResponseSchema,
  collectionPresetListResponseSchema,
  collectionResponseSchema,
  schemaResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M03A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m03a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m03a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m03a_${process.pid}`;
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
  const claimToken = `m03a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m03a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const adminPage = await req(base, "/admin/cms");
    check(
      adminPage.status === 200 && adminPage.text.includes("CMS collections"),
      "CMS admin page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/cms"),
      "home page CMS link missing",
    );
    const ownerEmail = `owner-m03a-${dialect}@example.test`;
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
      body: { email: `staff-m03a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/collections"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/collections", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/collections", {
        method: "POST",
        cookie: staffCookie,
        body: { key: "nope", fields: [{ key: "title", type: "text" }] },
      }),
      403,
      "FORBIDDEN",
    );
    const journalBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM schema_journal",
    );

    const presets = collectionPresetListResponseSchema.parse(
      (await req(base, "/api/v1/collection-presets", { cookie: ownerCookie })).json,
    );
    check(
      presets.presets.some(
        (preset) => preset.key === "blog" && preset.fields.some((field) => field.unique),
      ),
      "blog preset missing or lacks unique slug",
    );
    expectError(
      await req(base, "/api/v1/collections", {
        method: "POST",
        cookie: ownerCookie,
        body: { key: "Bad Key", fields: [{ key: "title", type: "text" }] },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          key: "dupes",
          fields: [
            { key: "title", type: "text" },
            { key: "title", type: "number" },
          ],
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections", {
        method: "POST",
        cookie: ownerCookie,
        body: { key: "badselect", fields: [{ key: "kind", type: "select" }] },
      }),
      400,
      "INVALID_REQUEST",
    );

    const treatmentsCreate = await req(base, "/api/v1/collections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: "treatments",
        fields: [
          { key: "title", label: "Title", type: "text", required: true, unique: false },
          { key: "slug", label: "Slug", type: "text", required: true, unique: true },
          { key: "price", label: "Price", type: "number", required: true, unique: false },
          { key: "active", label: "Active", type: "boolean", required: false, unique: false },
          {
            key: "kind",
            label: "Kind",
            type: "select",
            required: false,
            unique: false,
            options: ["basic", "premium"],
          },
        ],
      },
    });
    check(treatmentsCreate.status === 201, `treatments create failed: ${treatmentsCreate.text}`);
    const treatments = collectionResponseSchema.parse(treatmentsCreate.json).collection;
    const schemaV1 = treatments.activeSchema;
    check(
      treatments.key === "treatments" &&
        schemaV1?.number === 1 &&
        schemaV1.fields.length === 5 &&
        schemaV1.fields.every((field) => field.id.length > 0),
      "treatments collection/schema v1 mismatch",
    );
    const titleField = schemaV1.fields.find((field) => field.key === "title");
    const slugField = schemaV1.fields.find((field) => field.key === "slug");
    const priceField = schemaV1.fields.find((field) => field.key === "price");
    check(titleField && slugField && priceField, "expected treatment fields missing");
    expectError(
      await req(base, "/api/v1/collections", {
        method: "POST",
        cookie: ownerCookie,
        body: { key: "treatments", fields: [{ key: "title", type: "text" }] },
      }),
      409,
      "COLLECTION_EXISTS",
    );
    const blog = collectionResponseSchema.parse(
      (
        await req(base, "/api/v1/collections", {
          method: "POST",
          cookie: ownerCookie,
          body: { key: "blog", preset: "blog" },
        })
      ).json,
    ).collection;
    check(
      blog.key === "blog" &&
        blog.activeSchema?.fields.map((field) => field.key).join(",") ===
          "title,slug,excerpt,body" &&
        blog.activeSchema.fields.find((field) => field.key === "slug")?.unique === true,
      "blog preset collection mismatch",
    );

    // Invalid entries produce field-level errors and create nothing.
    const createTrace = `m03a-create-entry-${dialect}`;
    const entry1 = await req(base, "/api/v1/collections/treatments/entries", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": createTrace },
      body: {
        schemaId: schemaV1.id,
        locale: "en",
        values: {
          title: "Glow facial",
          slug: "Glow-Facial",
          price: 120,
          active: true,
          kind: "premium",
        },
      },
    });
    check(entry1.status === 201, `entry1 create failed: ${entry1.text}`);
    const entry1Ids = cmsEntryCreateResponseSchema.parse(entry1.json);
    const invalidEntry = await req(base, "/api/v1/collections/treatments/entries", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        schemaId: schemaV1.id,
        locale: "en",
        values: { title: "", slug: "bad", price: "120", kind: "unknown", extra: "x" },
      },
    });
    expectError(invalidEntry, 400, "INVALID_REQUEST");
    for (const fieldKey of ["title", "price", "kind", "extra"]) {
      check(
        invalidEntry.text.includes(fieldKey),
        `field-level error missing ${fieldKey}: ${invalidEntry.text}`,
      );
    }
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: { schemaId: "missing-schema", locale: "en", values: { title: "X" } },
      }),
      404,
      "SCHEMA_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/collections/missing/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: { locale: "en", values: { title: "X" } },
      }),
      404,
      "COLLECTION_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: { locale: "zz", values: { title: "X" } },
      }),
      404,
      "LOCALE_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          locale: "en",
          values: { title: "Duplicate slug", slug: "glow-facial", price: 90 },
        },
      }),
      409,
      "UNIQUE_VALUE_CONFLICT",
    );
    const entry2 = await req(base, "/api/v1/collections/treatments/entries", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        values: {
          title: "Basic peel",
          slug: "basic-peel",
          price: 80,
          active: false,
          kind: "basic",
        },
      },
    });
    check(entry2.status === 201, `entry2 create failed: ${entry2.text}`);
    const entry2Ids = cmsEntryCreateResponseSchema.parse(entry2.json);

    const reopened = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/treatments/entries/${entry1Ids.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      reopened.entry.id === entry1Ids.entryId &&
        reopened.headRevision?.status === "draft" &&
        reopened.headRevision.locale === "en" &&
        reopened.headRevision.fields.title === "Glow facial" &&
        reopened.headRevision.fields.price === 120 &&
        reopened.headRevision.fields.kind === "premium" &&
        reopened.headRevision.data[titleField.id] === "Glow facial" &&
        reopened.headRevision.data[priceField.id] === 120 &&
        reopened.revisions.length === 1,
      "reopened draft mismatch",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries/missing-entry", {
        cookie: ownerCookie,
      }),
      404,
      "ENTRY_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/collections/missing", { cookie: ownerCookie }),
      404,
      "COLLECTION_NOT_FOUND",
    );

    // Typed filter and cursor paging.
    const filtered = cmsEntryListResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries?locale=en&filter=price:gte:100", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      filtered.entries.length === 1 &&
        filtered.entries[0]?.entryId === entry1Ids.entryId &&
        filtered.entries[0]?.fields.price === 120 &&
        filtered.nextCursor === null,
      "typed price gte filter mismatch",
    );
    const filteredLow = cmsEntryListResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries?filter=price:lt:100", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      filteredLow.entries.length === 1 &&
        filteredLow.entries[0]?.entryId === entry2Ids.entryId &&
        filteredLow.entries[0]?.fields.price === 80,
      "typed price lt filter mismatch",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries?filter=price:gte:abc", {
        cookie: ownerCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries?filter=missing:eq:1", {
        cookie: ownerCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    const page1 = cmsEntryListResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries?limit=1", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      page1.entries.length === 1 &&
        page1.entries[0]?.entryId === entry1Ids.entryId &&
        page1.nextCursor !== null,
      "cursor page1 mismatch",
    );
    const page2 = cmsEntryListResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/collections/treatments/entries?limit=1&cursor=${encodeURIComponent(page1.nextCursor ?? "")}`,
          { cookie: ownerCookie },
        )
      ).json,
    );
    check(
      page2.entries.length === 1 &&
        page2.entries[0]?.entryId === entry2Ids.entryId &&
        page2.nextCursor === null,
      "cursor page2 mismatch",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries?cursor=not-valid-cursor", {
        cookie: ownerCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/collections/treatments/entries?limit=0", {
        cookie: ownerCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    pass(
      `M03-1 ${dialect}: Treatments collection created drafts, reopened draft, typed price filter and cursor paging worked without migration`,
    );

    // M03-2 concurrent equal unique slugs yield one claim.
    const concurrentStart = await inspector.query<{ entries: number | string }>(
      "SELECT COUNT(*) AS entries FROM cms_entry",
    );
    const attempts = await Promise.all([
      req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          locale: "en",
          values: { title: "Race A", slug: "same-slug", price: 50 },
        },
      }),
      req(base, "/api/v1/collections/treatments/entries", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          locale: "en",
          values: { title: "Race B", slug: "same-slug", price: 60 },
        },
      }),
    ]);
    const successes = attempts.filter((attempt) => attempt.status === 201);
    const conflicts = attempts.filter((attempt) => attempt.status === 409);
    check(
      successes.length === 1 &&
        conflicts.length === 1 &&
        apiErrorResponseSchema.parse(conflicts[0]?.json).code === "UNIQUE_VALUE_CONFLICT",
      `concurrent unique claim mismatch: ${attempts.map((a) => `${a.status}:${a.text}`).join(" | ")}`,
    );
    const concurrentEnd = await inspector.query<{ entries: number | string }>(
      "SELECT COUNT(*) AS entries FROM cms_entry",
    );
    const claimRows = await inspector.query<{ count: number | string; owner_entry_id: string }>(
      "SELECT COUNT(*) AS count, owner_entry_id FROM cms_unique_value WHERE collection_key = 'treatments' AND field_id = ? AND scope = 'en' AND value = 'same-slug' GROUP BY owner_entry_id",
      [slugField.id],
    );
    check(
      Number(concurrentEnd[0]?.entries) === Number(concurrentStart[0]?.entries) + 1 &&
        claimRows.length === 1 &&
        Number(claimRows[0]?.count) === 1,
      "concurrent unique slug claims mismatch",
    );
    const raceEntryId = cmsEntryCreateResponseSchema.parse(successes[0]?.json).entryId;
    pass(
      `M03-2 ${dialect}: concurrent equal unique slugs yielded exactly one entry/claim and one 409 UNIQUE_VALUE_CONFLICT`,
    );

    // M03-3 bindings: delete lists consumers, rename preserves field ID and binding.
    const binding1 = await req(base, "/api/v1/collections/treatments/bindings", {
      method: "POST",
      cookie: ownerCookie,
      body: { fieldId: titleField.id, consumer: "page:home" },
    });
    check(binding1.status === 201, `binding1 failed: ${binding1.text}`);
    const binding1Body = cmsBindingResponseSchema.parse(binding1.json).binding;
    const binding2 = await req(base, "/api/v1/collections/treatments/bindings", {
      method: "POST",
      cookie: ownerCookie,
      body: { fieldId: titleField.id, consumer: "studio:hero" },
    });
    check(binding2.status === 201, `binding2 failed: ${binding2.text}`);
    const bindingRepeat = await req(base, "/api/v1/collections/treatments/bindings", {
      method: "POST",
      cookie: ownerCookie,
      body: { fieldId: titleField.id, consumer: "page:home" },
    });
    check(
      bindingRepeat.status === 200 &&
        cmsBindingResponseSchema.parse(bindingRepeat.json).binding.id === binding1Body.id,
      "duplicate binding was not idempotent",
    );
    const bindingsList = cmsBindingListResponseSchema.parse(
      (await req(base, "/api/v1/collections/treatments/bindings", { cookie: ownerCookie })).json,
    );
    check(bindingsList.bindings.length === 2, "binding list mismatch");
    const schemaFieldsV1 = schemaV1.fields.map((field) => ({ ...field }));
    const deleteAttempt = await req(base, "/api/v1/collections/treatments/schema", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        fields: schemaFieldsV1.filter((field) => field.id !== titleField.id),
      },
    });
    expectError(deleteAttempt, 409, "FIELD_BOUND");
    check(
      deleteAttempt.text.includes("page:home") && deleteAttempt.text.includes("studio:hero"),
      `bound field delete did not list consumers: ${deleteAttempt.text}`,
    );
    const schemaRowsAfterBlockedDelete = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_schema WHERE collection_key = 'treatments'",
    );
    check(
      Number(schemaRowsAfterBlockedDelete[0]?.count) === 1,
      "blocked field deletion still wrote schema row",
    );
    const renameFields = schemaV1.fields.map((field) =>
      field.id === titleField.id
        ? { ...field, key: "name", label: "Treatment name" }
        : { ...field },
    );
    renameFields.push({
      id: undefined as unknown as string,
      key: "summary",
      label: "Summary",
      type: "text",
      required: false,
      unique: false,
    });
    // Remove placeholder undefined id from request payload to create a new field.
    const renamePayloadFields = renameFields.map((field) => {
      const { id, ...rest } = field;
      return id ? { ...rest, id } : rest;
    });
    const renameResponse = await req(base, "/api/v1/collections/treatments/schema", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: renamePayloadFields },
    });
    check(renameResponse.status === 200, `field rename failed: ${renameResponse.text}`);
    const renamed = schemaResponseSchema.parse(renameResponse.json);
    const renamedTitle = renamed.schema.fields.find((field) => field.id === titleField.id);
    const addedSummary = renamed.schema.fields.find((field) => field.key === "summary");
    check(
      renamed.changed &&
        renamed.schema.number === 2 &&
        renamedTitle?.key === "name" &&
        renamedTitle.id === titleField.id &&
        addedSummary !== undefined &&
        addedSummary.id.length > 0 &&
        schemaV1.fields.find((field) => field.key === "title") !== undefined,
      "renamed schema did not preserve field id or add new id",
    );
    const bindingsAfterRename = cmsBindingListResponseSchema.parse(
      (await req(base, "/api/v1/collections/treatments/bindings", { cookie: ownerCookie })).json,
    );
    check(
      bindingsAfterRename.bindings.length === 2 &&
        bindingsAfterRename.bindings.every((binding) => binding.fieldId === titleField.id),
      "rename broke field bindings",
    );
    const reopenedAfterRename = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/treatments/entries/${entry1Ids.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      reopenedAfterRename.headRevision?.schemaId === schemaV1.id &&
        reopenedAfterRename.headRevision.fields.name === "Glow facial" &&
        reopenedAfterRename.headRevision.fields.title === undefined &&
        reopenedAfterRename.headRevision.data[titleField.id] === "Glow facial",
      "renamed field did not preserve entry data/binding",
    );
    const unchangedSchema = schemaResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/schema", {
          method: "PUT",
          cookie: ownerCookie,
          body: { fields: renamed.schema.fields },
        })
      ).json,
    );
    check(
      !unchangedSchema.changed && unchangedSchema.schema.id === renamed.schema.id,
      "identical schema update created a new version",
    );
    const typeChange = schemaResponseSchema.safeParse(null);
    void typeChange;
    const typeChangeAttempt = await req(base, "/api/v1/collections/treatments/schema", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        fields: renamed.schema.fields.map((field) =>
          field.id === priceField.id ? { ...field, type: "text" } : field,
        ),
      },
    });
    expectError(typeChangeAttempt, 409, "FIELD_TYPE_CHANGE_REQUIRES_MIGRATION");
    check(
      typeChangeAttempt.text.includes("price") && typeChangeAttempt.text.includes("number"),
      "type change error missing field/type context",
    );
    // Draft revision after rename uses new field key and preserves unique claims.
    const entry2Revision = await req(
      base,
      `/api/v1/collections/treatments/entries/${entry2Ids.entryId}/revisions`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: {
          schemaId: renamed.schema.id,
          locale: "en",
          values: {
            name: "Basic peel v2",
            slug: "basic-peel",
            price: 90,
            active: false,
            kind: "basic",
            summary: "Gentle",
          },
        },
      },
    );
    check(entry2Revision.status === 201, `entry revision failed: ${entry2Revision.text}`);
    const entry2Detail = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/treatments/entries/${entry2Ids.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      entry2Detail.revisions.length === 2 &&
        entry2Detail.headRevision?.fields.name === "Basic peel v2" &&
        entry2Detail.headRevision.fields.price === 90 &&
        entry2Detail.headRevision.fields.summary === "Gentle",
      "draft history after rename mismatch",
    );
    // Renaming slug conflict rolls back unique claim mutation for existing entry.
    expectError(
      await req(base, `/api/v1/collections/treatments/entries/${entry2Ids.entryId}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          locale: "en",
          values: { name: "Conflict", slug: "glow-facial", price: 91 },
        },
      }),
      409,
      "UNIQUE_VALUE_CONFLICT",
    );
    const oldClaim = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_unique_value WHERE collection_key = 'treatments' AND field_id = ? AND scope = 'en' AND value = 'basic-peel' AND owner_entry_id = ?",
      [slugField.id, entry2Ids.entryId],
    );
    const entry2AfterConflict = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/treatments/entries/${entry2Ids.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      Number(oldClaim[0]?.count) === 1 &&
        entry2AfterConflict.revisions.length === 2 &&
        entry2AfterConflict.headRevision?.fields.name === "Basic peel v2",
      "unique conflict did not roll back draft/claim changes",
    );
    const schemaRowsAfterAll = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_schema WHERE collection_key = 'treatments'",
    );
    check(Number(schemaRowsAfterAll[0]?.count) === 2, "schema version rows mismatch");
    const journalAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM schema_journal",
    );
    check(
      Number(journalAfter[0]?.count) === Number(journalBefore[0]?.count),
      "collection/schema updates required or wrote database migrations",
    );
    pass(
      `M03-3 ${dialect}: renaming field preserved field id, bindings and draft data; delete listed consumers and schema versions stayed data-only`,
    );

    // Audit/outbox privacy and traces.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'cms.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      auditRows.some((row) => row.action === "cms.collection.created") &&
        auditRows.some((row) => row.action === "cms.schema.updated") &&
        auditRows.some((row) => row.action === "cms.binding.created") &&
        auditRows.some((row) => row.action === "cms.revised" && row.trace === createTrace),
      "CMS audit rows/traces missing",
    );
    for (const marker of ["Glow facial", "glow-facial", "premium", "Gentle"]) {
      check(!auditText.includes(marker), `CMS audit leaked entry value ${marker}`);
    }
    const outboxEntry1 = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'cms.revised' AND aggregate_id = ? ORDER BY stream_sequence",
      [entry1Ids.entryId],
    );
    check(
      outboxEntry1.length === 1 &&
        outboxEntry1[0]?.trace === createTrace &&
        Number(outboxEntry1[0]?.stream_sequence) === 1 &&
        (parseJson(outboxEntry1[0]?.payload) as Record<string, unknown>).entryId ===
          entry1Ids.entryId &&
        (parseJson(outboxEntry1[0]?.payload) as Record<string, unknown>).revisionId ===
          entry1Ids.revisionId,
      "entry1 cms.revised outbox mismatch",
    );
    const outboxEntry2 = await inspector.query<{
      payload: unknown;
      stream_sequence: number | string;
    }>(
      "SELECT payload, stream_sequence FROM outbox WHERE event_type = 'cms.revised' AND aggregate_id = ? ORDER BY stream_sequence",
      [entry2Ids.entryId],
    );
    check(
      outboxEntry2.length === 2 &&
        Number(outboxEntry2[0]?.stream_sequence) === 1 &&
        Number(outboxEntry2[1]?.stream_sequence) === 2 &&
        (parseJson(outboxEntry2[1]?.payload) as Record<string, unknown>).entryId ===
          entry2Ids.entryId,
      "entry2 revision stream sequence mismatch",
    );
    const dbChecks = await inspector.query<{
      collections: number | string;
      bindings: number | string;
      claims: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM cms_collection) AS collections, (SELECT COUNT(*) FROM cms_field_binding WHERE collection_key = 'treatments' AND field_id = ?) AS bindings, (SELECT COUNT(*) FROM cms_unique_value WHERE collection_key = 'treatments' AND field_id = ? AND value = 'glow-facial') AS claims",
      [titleField.id, slugField.id],
    );
    check(
      Number(dbChecks[0]?.collections) === 2 &&
        Number(dbChecks[0]?.bindings) === 2 &&
        Number(dbChecks[0]?.claims) === 1,
      "persisted CMS collection/binding/claim rows mismatch",
    );
    pass(
      `M03.A ${dialect}: CMS audit/outbox traces match, entry values stay out of audit and fields/claims persisted`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedCollections = collectionListResponseSchema.parse(
      (await req(base, "/api/v1/collections", { cookie: ownerCookie })).json,
    );
    const reloadedTreatment = reloadedCollections.collections.find(
      (collection) => collection.key === "treatments",
    );
    const reloadedDetail = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/treatments/entries/${entry1Ids.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const reloadedFilter = cmsEntryListResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries?filter=price:gte:100", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      reloadedTreatment?.activeSchema?.number === 2 &&
        reloadedTreatment.activeSchema.fields.some(
          (field) => field.id === titleField.id && field.key === "name",
        ) &&
        reloadedDetail.headRevision?.fields.name === "Glow facial" &&
        reloadedDetail.headRevision.data[titleField.id] === "Glow facial" &&
        reloadedFilter.entries.some((entry) => entry.entryId === entry1Ids.entryId),
      "CMS state did not persist after server restart",
    );
    void raceEntryId;
    pass(
      `M03.A ${dialect}: collections, schema v2, stable field bindings, draft data and typed filters persisted after reload`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M03.A checks passed\n");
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
