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
  cmsEntryPublishResponseSchema,
  cmsEntryUnpublishResponseSchema,
  cmsPublicationListResponseSchema,
  collectionResponseSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  localeResponseSchema,
  sitePublicPageResponseSchema,
} from "@sbp/contracts";
import { fixedClock } from "@sbp/core";
import { bootstrapInstallation, type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";
import { createWorkerLogger } from "../apps/worker/src/logger";
import { runDueJobsOnce } from "../apps/worker/src/runtime";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M03D_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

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
    .map((v) => v.split(";")[0] ?? "")
    .filter((v) => v.length > 0)
    .join("; ");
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
    if (child.exitCode !== null) throw new Error(`server exited: ${stderr.slice(0, 400)}`);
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
  check(live, `server not live: ${stderr.slice(0, 400)}`);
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
const workDir = mkdtempSync(join(WORK_DIR, "m03d-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerHandle: DatabaseHandle;
  if (dialect === "sqlite") {
    const path = join(workDir, "m03d.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    workerHandle = openSqliteDatabase(path);
  } else {
    const name = `svc_m03d_${process.pid}`;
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
    workerHandle = openPostgresDatabase(target);
  }
  const port = await freePort();
  const claimToken = `m03d-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m03d-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  const silentLogger = createWorkerLogger({ level: "silent" });
  const runWorkerAt = async (now: number) =>
    runDueJobsOnce(workerHandle, {
      workerId: `w-m03d-${now}`,
      mode: "separate",
      clock: fixedClock(now),
      leaseMs: 60_000,
      batchSize: 100,
      logger: silentLogger,
      appUrl: `http://127.0.0.1:${port}`,
    });
  try {
    const ownerEmail = `owner-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const signIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(signIn.response);

    const fr = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(fr.status === 200, `fr locale failed: ${fr.text}`);
    localeResponseSchema.parse(fr.json);

    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff signup failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    const collection = collectionResponseSchema.parse(
      (
        await req(base, "/api/v1/collections", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            key: "articles",
            fields: [
              { key: "title", label: "Title", type: "text", required: true, unique: false },
              { key: "slug", label: "Slug", type: "text", required: true, unique: true },
              {
                key: "summary",
                label: "Summary",
                type: "text",
                required: false,
                unique: false,
              },
            ],
          },
        })
      ).json,
    ).collection;
    const schema = collection.activeSchema;
    check(schema !== null && schema.fields.length === 3, "articles schema missing");
    const titleField = schema.fields.find((field) => field.key === "title");
    const slugField = schema.fields.find((field) => field.key === "slug");
    const summaryField = schema.fields.find((field) => field.key === "summary");
    check(titleField && slugField && summaryField, "articles fields missing");

    const entry1 = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/articles/entries", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            schemaId: schema.id,
            locale: "en",
            values: { title: "Glow Facial", slug: "glow-facial", summary: "Gentle" },
          },
        })
      ).json,
    );
    const entry1Fr = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/articles/entries/${entry1.entryId}/revisions`, {
          method: "POST",
          cookie: ownerCookie,
          body: {
            schemaId: schema.id,
            locale: "fr",
            values: { title: "Soin Éclat", slug: "soin-eclat", summary: "Doux" },
          },
        })
      ).json,
    );
    const entry2 = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/articles/entries", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            schemaId: schema.id,
            locale: "en",
            values: { title: "Basic Peel", slug: "basic-peel", summary: "Simple" },
          },
        })
      ).json,
    );

    // Localized dynamic template page design bound to CMS fields by stable field ID.
    const source = await req(base, "/api/v1/translation-sources/article", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "article" }, requiredFields: [] },
    });
    check(source.status === 200, `template source failed: ${source.text}`);
    for (const locale of ["en", "fr"]) {
      const saved = await req(base, `/api/v1/translations/article/${locale}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: {}, path: "/articles/:slug" },
      });
      check(saved.status === 200, `template path ${locale} failed: ${saved.text}`);
    }
    const templateTree = (heading: string, summaryPlaceholder: string) => ({
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: heading },
        bindings: [{ prop: "title", fieldId: titleField.id, sourceKey: "articles" }],
        children: [
          {
            id: "sec-1",
            type: "section",
            props: { title: "Section" },
            children: [
              {
                id: "card-1",
                type: "card",
                props: { title: heading },
                bindings: [{ prop: "title", fieldId: titleField.id, sourceKey: "articles" }],
                children: [
                  {
                    id: "summary-1",
                    type: "text",
                    props: { text: summaryPlaceholder },
                    bindings: [{ prop: "text", fieldId: summaryField.id, sourceKey: "articles" }],
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    for (const locale of ["en", "fr"]) {
      const design = designResponseSchema.parse(
        (
          await req(base, "/api/v1/designs", {
            method: "POST",
            cookie: ownerCookie,
            body: { pageKey: "article", locale },
          })
        ).json,
      ).design;
      const revision = designRevisionCreateResponseSchema.parse(
        (
          await req(base, `/api/v1/designs/${design.id}/revisions`, {
            method: "POST",
            cookie: ownerCookie,
            body: {
              base: null,
              tree: templateTree(`Template ${locale}`, `Template summary ${locale}`),
            },
          })
        ).json,
      );
      check(
        revision.issues.length === 0,
        `template revision issues: ${JSON.stringify(revision.issues)}`,
      );
      const released = await req(
        base,
        `/api/v1/designs/${design.id}/revisions/${revision.revisionId}/release`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(released.status === 200, `template release failed: ${released.text}`);
      designReleaseResponseSchema.parse(released.json);
    }

    const publishEntry = async (
      entryId: string,
      body: Record<string, unknown>,
      expectedStatus = 201,
    ) => {
      const response = await req(base, `/api/v1/collections/articles/entries/${entryId}/publish`, {
        method: "POST",
        cookie: ownerCookie,
        body,
      });
      check(
        response.status === expectedStatus,
        `publish expected ${expectedStatus}, got ${response.status}: ${response.text}`,
      );
      return cmsEntryPublishResponseSchema.parse(response.json);
    };
    const getPublic = async (locale: string, path: string) =>
      req(base, `/api/v1/public/site/page?locale=${locale}&path=${encodeURIComponent(path)}`);
    const expectMissingPage = async (locale: string, path: string) => {
      expectError(await getPublic(locale, path), 404, "SITE_PAGE_NOT_FOUND");
    };
    const pageTitle = (tree: { root: Record<string, unknown> }) =>
      (tree.root.props as Record<string, unknown>)?.title ?? null;
    const treeText = (tree: unknown) => JSON.stringify(tree);

    expectError(
      await req(base, `/api/v1/collections/articles/entries/${entry1.entryId}/publish`, {
        method: "POST",
        cookie: staffCookie,
        body: { pageKey: "article", locale: "en" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, `/api/v1/collections/articles/entries/missing-entry/publish`, {
        method: "POST",
        cookie: ownerCookie,
        body: { pageKey: "article", locale: "en" },
      }),
      404,
      "ENTRY_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/collections/articles/entries/${entry1.entryId}/publish`, {
        method: "POST",
        cookie: ownerCookie,
        body: { pageKey: "missing-template", locale: "en" },
      }),
      404,
      "CMS_TEMPLATE_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/collections/articles/entries/${entry1.entryId}/publish`, {
        method: "POST",
        cookie: ownerCookie,
        body: { pageKey: "article", locale: "en", expiresAt: Date.now() - 1000 },
      }),
      400,
      "INVALID_REQUEST",
    );

    // Publish entry1 en -> gen1.
    const pub1 = await publishEntry(entry1.entryId, { pageKey: "article", locale: "en" });
    const concreteKey1 = pub1.publication.pageKey;
    const enPath1 = pub1.publication.path;
    check(
      pub1.publication.state === "published" &&
        pub1.publication.locale === "en" &&
        pub1.publication.templatePageKey === "article" &&
        pub1.publication.entryId === entry1.entryId &&
        pub1.publication.revisionId === entry1.revisionId &&
        pub1.publication.slug === "glow-facial" &&
        enPath1 === "/articles/glow-facial" &&
        pub1.publication.expiresAt === null &&
        pub1.bindings.length === 3 &&
        pub1.bindings.every((binding) => binding.sourceKey === "articles") &&
        pub1.releaseId.length > 0 &&
        pub1.generation === 1 &&
        pub1.scheduleId === null,
      `first CMS publication mismatch: ${JSON.stringify(pub1)}`,
    );
    const enPage = sitePublicPageResponseSchema.parse((await getPublic("en", enPath1)).json);
    check(
      enPage.pageKey === concreteKey1 &&
        enPage.path === enPath1 &&
        pageTitle(enPage.tree) === "Glow Facial" &&
        treeText(enPage.tree).includes('"title":"Glow Facial"') &&
        treeText(enPage.tree).includes('"text":"Gentle"') &&
        !treeText(enPage.tree).includes("Template"),
      `projected CMS page mismatch: ${JSON.stringify(enPage)}`,
    );
    const entry1DetailAfter = cmsEntryDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/articles/entries/${entry1.entryId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      entry1DetailAfter.revisions.find((rev) => rev.id === entry1.revisionId)?.status ===
        "published" &&
        entry1DetailAfter.revisions.find((rev) => rev.id === entry1Fr.revisionId)?.status ===
          "draft",
      "entry revision publish status mismatch",
    );
    const pub1Bindings = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_publication_binding WHERE publication_id = ?",
      [pub1.publication.id],
    );
    check(Number(pub1Bindings[0]?.count) === 3, "publication binding rows mismatch");
    const now1 = Date.now() + 10_000;
    await runWorkerAt(now1);
    const searchRowsAfterPub1 = await inspector.query<{
      subject: string;
      locale: string;
      projection: unknown;
    }>(
      "SELECT subject, locale, projection FROM search_row WHERE audience = 'public' AND subject = ? AND locale = 'en'",
      [concreteKey1],
    );
    check(
      searchRowsAfterPub1.length === 1 &&
        parseJson(searchRowsAfterPub1[0]?.projection).title === "Glow Facial" &&
        parseJson(searchRowsAfterPub1[0]?.projection).path === enPath1 &&
        String(parseJson(searchRowsAfterPub1[0]?.projection).body).includes("Gentle"),
      `CMS search row mismatch: ${JSON.stringify(searchRowsAfterPub1)}`,
    );
    pass(
      `M03.D ${dialect}: published localized CMS entry projected bound tree at /articles/glow-facial and indexed search row`,
    );

    // Publish fr locale -> gen2.
    const pubFr = await publishEntry(entry1.entryId, { pageKey: "article", locale: "fr" });
    const frPath = pubFr.publication.path;
    check(
      pubFr.publication.state === "published" &&
        pubFr.publication.locale === "fr" &&
        pubFr.publication.pageKey === concreteKey1 &&
        frPath === "/articles/soin-eclat" &&
        pubFr.publication.revisionId === entry1Fr.revisionId &&
        pubFr.generation === 2 &&
        pubFr.bindings.length === 3,
      `fr publication mismatch: ${JSON.stringify(pubFr)}`,
    );
    const frPage = sitePublicPageResponseSchema.parse((await getPublic("fr", frPath)).json);
    const enStill = sitePublicPageResponseSchema.parse((await getPublic("en", enPath1)).json);
    check(
      pageTitle(frPage.tree) === "Soin Éclat" &&
        treeText(frPage.tree).includes('"text":"Doux"') &&
        pageTitle(enStill.tree) === "Glow Facial",
      "localized CMS pages mismatch",
    );
    await runWorkerAt(now1 + 1000);
    const searchRowsBoth = await inspector.query<{ locale: string; projection: unknown }>(
      "SELECT locale, projection FROM search_row WHERE audience = 'public' AND subject = ? ORDER BY locale",
      [concreteKey1],
    );
    check(
      searchRowsBoth.length === 2 &&
        searchRowsBoth.some(
          (row) => row.locale === "fr" && parseJson(row.projection).title === "Soin Éclat",
        ),
      `localized CMS search rows mismatch: ${JSON.stringify(searchRowsBoth)}`,
    );
    pass(
      `M03.D ${dialect}: same entry published localized fr page /articles/soin-eclat alongside en page`,
    );

    // Publish entry2 en with scheduled expiration -> gen3.
    const t1 = Date.now() + 120_000;
    const pub2 = await publishEntry(entry2.entryId, {
      pageKey: "article",
      locale: "en",
      expiresAt: t1,
    });
    const concreteKey2 = pub2.publication.pageKey;
    const enPath2 = pub2.publication.path;
    check(
      pub2.generation === 3 &&
        pub2.publication.expiresAt === t1 &&
        pub2.scheduleId !== null &&
        pub2.publication.slug === "basic-peel" &&
        enPath2 === "/articles/basic-peel",
      `expiring CMS publication mismatch: ${JSON.stringify(pub2)}`,
    );
    const scheduleRows = await inspector.query<{
      action: string;
      scope: string;
      page_key: string;
      locale: string;
      state: string;
      base_generation: number | string;
      scheduled_at: number | string;
      release_id: string;
    }>(
      "SELECT action, scope, page_key, locale, state, base_generation, scheduled_at, release_id FROM site_schedule WHERE id = ?",
      [pub2.scheduleId],
    );
    check(
      scheduleRows.length === 1 &&
        scheduleRows[0]?.action === "expire" &&
        scheduleRows[0]?.scope === "page" &&
        scheduleRows[0]?.page_key === concreteKey2 &&
        scheduleRows[0]?.locale === "en" &&
        scheduleRows[0]?.state === "scheduled" &&
        Number(scheduleRows[0]?.base_generation) === 3 &&
        Number(scheduleRows[0]?.scheduled_at) === t1 &&
        typeof scheduleRows[0]?.release_id === "string" &&
        scheduleRows[0].release_id !== pub2.releaseId,
      `expiration schedule mismatch: ${JSON.stringify(scheduleRows)}`,
    );
    const removalReleaseId = scheduleRows[0]?.release_id ?? "";
    const removalReady = await inspector.query<{ state: string; manifest: unknown }>(
      "SELECT state, manifest FROM site_release WHERE id = ?",
      [removalReleaseId],
    );
    check(
      removalReady[0]?.state === "ready" &&
        !JSON.stringify(parseJson(removalReady[0]?.manifest)).includes("basic-peel"),
      "expiration ready release mismatch",
    );
    const page2Before = sitePublicPageResponseSchema.parse((await getPublic("en", enPath2)).json);
    check(pageTitle(page2Before.tree) === "Basic Peel", "entry2 page before expiry mismatch");

    await runWorkerAt(t1 + 1000);
    await expectMissingPage("en", enPath2);
    const page1AfterExpiry = sitePublicPageResponseSchema.parse(
      (await getPublic("en", enPath1)).json,
    );
    check(
      pageTitle(page1AfterExpiry.tree) === "Glow Facial" &&
        (await getPublic("fr", frPath)).status === 200,
      "expiration affected unrelated CMS pages",
    );
    const scheduleAfter = await inspector.query<{
      state: string;
      applied_generation: number | string | null;
    }>("SELECT state, applied_generation FROM site_schedule WHERE id = ?", [pub2.scheduleId]);
    check(
      scheduleAfter[0]?.state === "applied" && Number(scheduleAfter[0]?.applied_generation) === 4,
      "expiration schedule did not apply at generation 4",
    );
    const publication2After = await inspector.query<{
      state: string;
      expires_at: number | string;
    }>("SELECT state, expires_at FROM cms_publication WHERE id = ?", [pub2.publication.id]);
    const bindings2After = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_publication_binding WHERE publication_id = ?",
      [pub2.publication.id],
    );
    const revision2Status = await inspector.query<{ status: string }>(
      "SELECT status FROM cms_entry_revision WHERE id = ?",
      [entry2.revisionId],
    );
    check(
      publication2After[0]?.state === "expired" &&
        Number(publication2After[0]?.expires_at) === t1 &&
        Number(bindings2After[0]?.count) === 0 &&
        revision2Status[0]?.status === "superseded",
      "expired CMS publication cleanup mismatch",
    );
    const searchAfterExpiry = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [concreteKey2],
    );
    const search1AfterExpiry = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ?",
      [concreteKey1],
    );
    check(
      Number(searchAfterExpiry[0]?.count) === 0 && Number(search1AfterExpiry[0]?.count) === 2,
      "scheduled expiration did not clear only removed page search rows",
    );
    const expiryAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'cms.publication_expired' AND target_key = ?",
      [`cms_publication:${pub2.publication.id}`],
    );
    const expiryEvent = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'cms.publication_removed' AND aggregate_id = ?",
      [pub2.publication.id],
    );
    check(
      expiryAudit.length === 1 &&
        parseJson(expiryAudit[0]?.change).bindingCount === 3 &&
        parseJson(expiryAudit[0]?.change).reason === "scheduled_expiration" &&
        expiryEvent.length === 1 &&
        parseJson(expiryEvent[0]?.payload).reason === "expired",
      "scheduled expiration audit/outbox mismatch",
    );
    pass(
      `M03.D ${dialect}: scheduled expiration at gen4 removed route/page, cleared search row and publication bindings atomically`,
    );

    // Republish entry1 en with new revision and new expiration -> gen5 then expiry gen6.
    const entry1Rev2 = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/articles/entries/${entry1.entryId}/revisions`, {
          method: "POST",
          cookie: ownerCookie,
          body: {
            schemaId: schema.id,
            locale: "en",
            values: {
              title: "Glow Facial Deluxe",
              slug: "glow-facial",
              summary: "Radiant",
            },
          },
        })
      ).json,
    );
    const t2 = t1 + 60_000;
    const repubEn = await publishEntry(entry1.entryId, {
      pageKey: "article",
      locale: "en",
      expiresAt: t2,
    });
    check(
      repubEn.publication.id === pub1.publication.id &&
        repubEn.publication.revisionId === entry1Rev2.revisionId &&
        repubEn.publication.state === "published" &&
        repubEn.publication.expiresAt === t2 &&
        repubEn.generation === 5 &&
        repubEn.scheduleId !== null &&
        repubEn.bindings.length === 3,
      `republished en publication mismatch: ${JSON.stringify(repubEn)}`,
    );
    const revStatuses = await inspector.query<{ id: string; status: string }>(
      "SELECT id, status FROM cms_entry_revision WHERE entry_id = ? ORDER BY created_at",
      [entry1.entryId],
    );
    const revStatusMap = new Map(revStatuses.map((row) => [row.id, row.status]));
    check(
      revStatusMap.get(entry1.revisionId) === "superseded" &&
        revStatusMap.get(entry1Rev2.revisionId) === "published" &&
        revStatusMap.get(entry1Fr.revisionId) === "published",
      `republish revision statuses mismatch: ${JSON.stringify(revStatuses)}`,
    );
    const enDeluxe = sitePublicPageResponseSchema.parse((await getPublic("en", enPath1)).json);
    check(
      pageTitle(enDeluxe.tree) === "Glow Facial Deluxe" &&
        treeText(enDeluxe.tree).includes('"text":"Radiant"'),
      "republished en projected tree mismatch",
    );
    await runWorkerAt(t2 + 1000);
    await expectMissingPage("en", enPath1);
    const frStill = sitePublicPageResponseSchema.parse((await getPublic("fr", frPath)).json);
    check(
      frStill.releaseId.length > 0 && pageTitle(frStill.tree) === "Soin Éclat",
      "fr page changed during en expiration",
    );
    const pub1AfterExpire = await inspector.query<{ state: string }>(
      "SELECT state FROM cms_publication WHERE id = ?",
      [pub1.publication.id],
    );
    const bindings1After = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_publication_binding WHERE publication_id = ?",
      [pub1.publication.id],
    );
    const enSearchGone = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ? AND locale = 'en'",
      [concreteKey1],
    );
    const frSearchKept = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ? AND locale = 'fr'",
      [concreteKey1],
    );
    check(
      pub1AfterExpire[0]?.state === "expired" &&
        Number(bindings1After[0]?.count) === 0 &&
        Number(enSearchGone[0]?.count) === 0 &&
        Number(frSearchKept[0]?.count) === 1,
      "republished en expiration cleanup mismatch",
    );
    pass(
      `M03.D ${dialect}: republished en revision superseded old revision, expired at gen6, cleared en search/bindings while fr page remained`,
    );

    // Manual unpublish entry1 fr -> gen7.
    const unpublish = await req(
      base,
      `/api/v1/collections/articles/entries/${entry1.entryId}/unpublish`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { locale: "fr" },
      },
    );
    check(unpublish.status === 200, `unpublish failed: ${unpublish.text}`);
    const unpublished = cmsEntryUnpublishResponseSchema.parse(unpublish.json);
    check(
      unpublished.publication.state === "removed" &&
        unpublished.publication.locale === "fr" &&
        unpublished.bindingsRemoved === 3 &&
        unpublished.generation === 7,
      `unpublish response mismatch: ${JSON.stringify(unpublished)}`,
    );
    await expectMissingPage("fr", frPath);
    const frBindings = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_publication_binding WHERE publication_id = ?",
      [unpublished.publication.id],
    );
    const frRevisionStatus = await inspector.query<{ status: string }>(
      "SELECT status FROM cms_entry_revision WHERE id = ?",
      [entry1Fr.revisionId],
    );
    check(
      Number(frBindings[0]?.count) === 0 && frRevisionStatus[0]?.status === "superseded",
      "manual unpublish did not clear bindings/revision state",
    );
    const now2 = t2 + 5000;
    await runWorkerAt(now2);
    const frSearchGone = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ? AND locale = 'fr'",
      [concreteKey1],
    );
    check(Number(frSearchGone[0]?.count) === 0, "manual unpublish did not clear fr search row");
    const removedAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'cms.publication_removed' AND target_key = ?",
      [`cms_publication:${unpublished.publication.id}`],
    );
    check(
      removedAudit.length === 1 &&
        parseJson(removedAudit[0]?.change).reason === "unpublished" &&
        parseJson(removedAudit[0]?.change).bindingCount === 3,
      "manual unpublish audit mismatch",
    );
    expectError(
      await req(base, `/api/v1/collections/articles/entries/${entry1.entryId}/unpublish`, {
        method: "POST",
        cookie: ownerCookie,
        body: { locale: "fr" },
      }),
      404,
      "CMS_PUBLICATION_NOT_FOUND",
    );
    pass(
      `M03.D ${dialect}: manual unpublish at gen7 cleared fr route, search row, bindings and published revision`,
    );

    // Republish entry2 en after expiration -> gen8, no expiry, reactivates cleanly.
    const pub2Again = await publishEntry(entry2.entryId, { pageKey: "article", locale: "en" });
    check(
      pub2Again.publication.id === pub2.publication.id &&
        pub2Again.publication.state === "published" &&
        pub2Again.publication.expiresAt === null &&
        pub2Again.generation === 8 &&
        pub2Again.scheduleId === null &&
        pub2Again.bindings.length === 3,
      `republish after expiration mismatch: ${JSON.stringify(pub2Again)}`,
    );
    const page2Again = sitePublicPageResponseSchema.parse((await getPublic("en", enPath2)).json);
    check(
      pageTitle(page2Again.tree) === "Basic Peel" &&
        treeText(page2Again.tree).includes('"text":"Simple"'),
      "reactivated page content mismatch",
    );
    const now3 = now2 + 5000;
    await runWorkerAt(now3);
    const search2Again = await inspector.query<{ projection: unknown }>(
      "SELECT projection FROM search_row WHERE audience = 'public' AND subject = ? AND locale = 'en' ORDER BY generation DESC LIMIT 1",
      [concreteKey2],
    );
    check(
      search2Again.length === 1 && parseJson(search2Again[0]?.projection).title === "Basic Peel",
      "reactivated page search row missing",
    );

    const publicationsList = cmsPublicationListResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/articles/entries/${entry1.entryId}/publications`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      publicationsList.publications.length === 2 &&
        publicationsList.publications.every((entry) => entry.state !== "published"),
      `entry1 publications list mismatch: ${JSON.stringify(publicationsList)}`,
    );

    // Audit/outbox/DB invariants.
    const publicationStates = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM cms_publication GROUP BY state ORDER BY state",
    );
    const stateMap = new Map(publicationStates.map((row) => [row.state, Number(row.count)]));
    const totalBindings = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_publication_binding",
    );
    check(
      stateMap.get("published") === 1 &&
        stateMap.get("expired") === 1 &&
        stateMap.get("removed") === 1 &&
        Number(totalBindings[0]?.count) === 3,
      `publication states/bindings mismatch: ${JSON.stringify({ publicationStates, totalBindings })}`,
    );
    const auditCounts = await inspector.query<{ action: string; count: number | string }>(
      "SELECT action, COUNT(*) AS count FROM audit WHERE action IN ('cms.publication_published', 'cms.publication_expired', 'cms.publication_removed') GROUP BY action ORDER BY action",
    );
    const auditMap = new Map(auditCounts.map((row) => [row.action, Number(row.count)]));
    check(
      auditMap.get("cms.publication_published") === 5 &&
        auditMap.get("cms.publication_expired") === 2 &&
        auditMap.get("cms.publication_removed") === 1,
      `CMS publication audit counts mismatch: ${JSON.stringify(auditCounts)}`,
    );
    const outboxCounts = await inspector.query<{ event_type: string; count: number | string }>(
      "SELECT event_type, COUNT(*) AS count FROM outbox WHERE event_type IN ('cms.publication_published', 'cms.publication_removed') GROUP BY event_type ORDER BY event_type",
    );
    const outboxMap = new Map(outboxCounts.map((row) => [row.event_type, Number(row.count)]));
    check(
      outboxMap.get("cms.publication_published") === 5 &&
        outboxMap.get("cms.publication_removed") === 3,
      `CMS publication outbox counts mismatch: ${JSON.stringify(outboxCounts)}`,
    );
    const cmsAudits = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'cms.publication_%' OR action = 'site.published'",
    );
    const auditText = cmsAudits
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      !auditText.includes("Glow Facial") &&
        !auditText.includes("Soin Éclat") &&
        !auditText.includes("Basic Peel") &&
        !auditText.includes("glow-facial") &&
        !auditText.includes("basic-peel"),
      `CMS publication audit leaked entry values: ${auditText}`,
    );
    const liveDb = await inspector.query<{ generation: number | string }>(
      "SELECT generation FROM site_live WHERE singleton = ?",
      [dialect === "sqlite" ? 1 : true],
    );
    check(Number(liveDb[0]?.generation) === 8, "final site generation mismatch");
    pass(
      `M03.D ${dialect}: publication states, bindings, audit/outbox counts, redaction and live generation 8 verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedPage = sitePublicPageResponseSchema.parse((await getPublic("en", enPath2)).json);
    const reloadedPublications = cmsPublicationListResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/articles/entries/${entry2.entryId}/publications`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const reloadedBindings = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_publication_binding",
    );
    const reloadedSearch = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = ? AND locale = 'en'",
      [concreteKey2],
    );
    check(
      pageTitle(reloadedPage.tree) === "Basic Peel" &&
        reloadedPage.generation === 8 &&
        reloadedPublications.publications.length === 1 &&
        reloadedPublications.publications[0]?.state === "published" &&
        Number(reloadedBindings[0]?.count) === 3 &&
        Number(reloadedSearch[0]?.count) === 1,
      "M03.D state did not persist after restart",
    );
    pass(
      `M03.D ${dialect}: reactivated CMS page, publication state, bindings and search row persisted after restart`,
    );
  } finally {
    await server.stop();
    await workerHandle.close();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M03.D checks passed\n");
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
