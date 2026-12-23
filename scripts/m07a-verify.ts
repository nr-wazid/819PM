#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  localeResponseSchema,
  roleUpsertResponseSchema,
  searchClickResponseSchema,
  searchRefreshResponseSchema,
  searchReindexResponseSchema,
  searchResponseSchema,
  siteReleaseCreateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M07A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
async function runWorker(env: Record<string, string>): Promise<void> {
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
function _pageTree(title: string) {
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
          children: [{ id: "card-1", type: "card", props: { title }, children: [] }],
        },
      ],
    },
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m07a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m07a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m07a_${process.pid}`;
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
  const claimToken = `m07a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m07a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const searchPage = await req(base, "/search");
    check(
      searchPage.status === 200 &&
        searchPage.text.includes("Scoped filters") &&
        searchPage.text.includes("background"),
      "search UI page missing",
    );
    const homePage = await req(base, "/");
    check(homePage.status === 200 && homePage.text.includes("/search"), "home search link missing");
    const ownerEmail = `owner-m07a-${dialect}@example.test`;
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
      body: { email: `staff-m07a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffId = (staffSignUp.json as { user?: { id?: string } }).user?.id;
    check(typeof staffId === "string", "staff id missing");
    const staffCookie = cookieHeader(staffSignUp.response);
    const staff2SignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff2-m07a-${dialect}@example.test`, password: PASSWORD, name: "Staff2" },
    });
    check(staff2SignUp.status === 200, "staff2 sign-up failed");
    const staff2Cookie = cookieHeader(staff2SignUp.response);

    expectError(await req(base, "/api/v1/search?q="), 400, "INVALID_REQUEST");
    expectError(await req(base, "/api/v1/search?q=test&scope=other"), 400, "INVALID_REQUEST");
    expectError(await req(base, "/api/v1/search?q=test&locale=BAD"), 400, "INVALID_REQUEST");
    expectError(await req(base, "/api/v1/search?q=test&scope=staff"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/search?q=test&scope=staff", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/search/reindex", {
        method: "POST",
        cookie: staffCookie,
        body: { audience: "public" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/search/clicks", {
        method: "POST",
        body: { termKey: "not-a-term", scope: "public" },
      }),
      400,
      "INVALID_REQUEST",
    );
    const emptyPublic = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=alpha")).json,
    );
    check(
      emptyPublic.items.length === 0 && emptyPublic.next === null,
      "initial public search non-empty",
    );

    const frLocale = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(frLocale.status === 200, `fr locale setup failed: ${frLocale.text}`);
    localeResponseSchema.parse(frLocale.json);

    const pages: Array<{
      pageKey: string;
      title: string;
      body: string;
      paths: Record<string, string>;
    }> = [
      {
        pageKey: "home",
        title: "Home Landing",
        body: "Welcome Home",
        paths: { en: "/home", fr: "/accueil" },
      },
      {
        pageKey: "offers",
        title: "Seasonal Offers",
        body: "Autumn seasonal deals",
        paths: { en: "/offers" },
      },
      {
        pageKey: "service-a",
        title: "Service Guide A",
        body: "Alpha service guide",
        paths: { en: "/service-a" },
      },
      {
        pageKey: "service-b",
        title: "Service Guide B",
        body: "Bravo service guide",
        paths: { en: "/service-b" },
      },
      {
        pageKey: "service-c",
        title: "Service Guide C",
        body: "Charlie service guide",
        paths: { en: "/service-c" },
      },
    ];
    for (const page of pages) {
      const source = await req(
        base,
        `/api/v1/translation-sources/${encodeURIComponent(page.pageKey)}`,
        {
          method: "PUT",
          cookie: ownerCookie,
          body: { fields: { heading: page.pageKey }, requiredFields: [] },
        },
      );
      check(source.status === 200, `source ${page.pageKey} failed: ${source.text}`);
      for (const [locale, path] of Object.entries(page.paths)) {
        const save = await req(
          base,
          `/api/v1/translations/${encodeURIComponent(page.pageKey)}/${locale}`,
          {
            method: "PUT",
            cookie: ownerCookie,
            body: { sourceVersion: 1, fields: { heading: page.title }, path },
          },
        );
        check(save.status === 200, `translation ${page.pageKey}/${locale} failed: ${save.text}`);
      }
    }
    function tree(title: string, body: string) {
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
                { id: "card-1", type: "card", props: { title }, children: [] },
                { id: "text-1", type: "text", props: { text: body }, children: [] },
              ],
            },
          ],
        },
      };
    }
    const designByKey = new Map<string, string>();
    const revisionByKey = new Map<string, string>();
    async function createRevision(
      pageKey: string,
      locale: string,
      title: string,
      body: string,
      release: boolean,
      baseRevision: string | null = null,
    ): Promise<string> {
      let designId = designByKey.get(`${pageKey}:${locale}`);
      if (!designId) {
        const designSave = await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey, locale },
        });
        check(designSave.status === 201, `design ${pageKey}/${locale} failed: ${designSave.text}`);
        designId = designResponseSchema.parse(designSave.json).design.id;
        designByKey.set(`${pageKey}:${locale}`, designId);
      }
      const saved = await req(base, `/api/v1/designs/${designId}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: baseRevision, tree: tree(title, body) },
      });
      check(saved.status === 201, `revision ${pageKey}/${locale} failed: ${saved.text}`);
      const revisionId = designRevisionCreateResponseSchema.parse(saved.json).revisionId;
      if (release) {
        const released = await req(
          base,
          `/api/v1/designs/${designId}/revisions/${revisionId}/release`,
          { method: "POST", cookie: ownerCookie, body: {} },
        );
        check(released.status === 200, `release studio ${revisionId} failed: ${released.text}`);
        designReleaseResponseSchema.parse(released.json);
      }
      return revisionId;
    }
    const revisionIds: string[] = [];
    for (const page of pages) {
      for (const locale of Object.keys(page.paths)) {
        const localizedTitle =
          page.pageKey === "home" && locale === "fr" ? "Accueil Principal" : page.title;
        const localizedBody = page.pageKey === "home" && locale === "fr" ? "Bienvenue" : page.body;
        const revisionId = await createRevision(
          page.pageKey,
          locale,
          localizedTitle,
          localizedBody,
          true,
        );
        revisionByKey.set(`${page.pageKey}:${locale}`, revisionId);
        revisionIds.push(revisionId);
      }
    }
    // Draft revision must never be indexed.
    const draftRevision = await createRevision(
      "home",
      "en",
      "Secret Draft Story",
      "Unpublished draft text",
      false,
      revisionByKey.get("home:en") ?? null,
    );
    revisionByKey.set("home:en:draft", draftRevision);

    const release1 = siteReleaseCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/site/releases", {
          method: "POST",
          cookie: ownerCookie,
          body: { baseGeneration: 0, revisionIds },
        })
      ).json,
    );
    check(release1.state === "active", "release1 failed or not active");
    await runWorker(env);
    const pubGen1 = await inspector.query<{ active_generation: number | string }>(
      "SELECT active_generation FROM search_index_state WHERE audience = ?",
      ["public"],
    );
    check(
      Number(pubGen1[0]?.active_generation) === 1,
      "release1 publish did not index public gen1",
    );

    // M07-1: published title in expected locale; draft and other locale absent.
    const seasonal = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Seasonal&locale=en&scope=public")).json,
    );
    const seasonalExpectedKey = `t:${createHash("sha256").update("seasonal").digest("hex").slice(0, 16)}`;
    check(
      seasonal.items.length === 1 &&
        seasonal.items[0]?.subject === "offers" &&
        seasonal.items[0]?.locale === "en" &&
        seasonal.items[0]?.path === "/offers" &&
        seasonal.items[0]?.title === "Seasonal Offers" &&
        seasonal.items[0]?.snippet.toLowerCase().includes("seasonal") &&
        seasonal.items[0]?.matchedTerms.includes("seasonal") &&
        seasonal.next === null,
      `seasonal search mismatch: ${JSON.stringify(seasonal)}`,
    );
    const frSearch = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Accueil&locale=fr&scope=public")).json,
    );
    check(
      frSearch.items.length === 1 &&
        frSearch.items[0]?.subject === "home" &&
        frSearch.items[0]?.path === "/accueil" &&
        frSearch.items[0]?.title === "Accueil Principal",
      `fr search mismatch: ${JSON.stringify(frSearch)}`,
    );
    const crossLocale = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Accueil&locale=en&scope=public")).json,
    );
    check(crossLocale.items.length === 0, "fr title leaked into en search");
    const draftSearch = await req(base, "/api/v1/search?q=Secret%20Draft&locale=en&scope=public");
    check(
      draftSearch.status === 200 &&
        !draftSearch.text.includes("Secret Draft Story") &&
        searchResponseSchema.parse(draftSearch.json).items.length === 0,
      `draft leaked into search: ${draftSearch.text}`,
    );
    const publicHomeRows = await inspector.query<{ projection: unknown }>(
      "SELECT projection FROM search_row WHERE audience = 'public' AND subject = 'home'",
    );
    check(
      publicHomeRows.length > 0 &&
        publicHomeRows.every(
          (row) => !JSON.stringify(parseJson(row.projection)).includes("Secret Draft"),
        ),
      "draft stored in search_row",
    );
    pass(
      `M07-1 ${dialect}: published Seasonal Offers found in en, Accueil Principal in fr only, draft Secret Draft Story absent from index and results`,
    );

    // Staff destinations: grant search.query + cms.write to staff, reindex staff, check permission-scoped results.
    const roleSave = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "searcher",
        rules: [
          { ability: "search.query", scope: "installation" },
          { ability: "cms.write", scope: "installation" },
        ],
      },
    });
    check(roleSave.status === 200 || roleSave.status === 201, `role save failed: ${roleSave.text}`);
    roleUpsertResponseSchema.parse(roleSave.json);
    const grant = await req(base, "/api/v1/roles/searcher/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `grant failed: ${grant.text}`);
    const staffReindex = searchReindexResponseSchema.parse(
      (
        await req(base, "/api/v1/search/reindex", {
          method: "POST",
          cookie: ownerCookie,
          body: { audience: "staff" },
        })
      ).json,
    );
    check(
      staffReindex.audience === "staff" && staffReindex.queued,
      "staff reindex response mismatch",
    );
    await runWorker(env);
    const staffCms = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=cms&locale=en&scope=staff", { cookie: staffCookie })).json,
    );
    check(
      staffCms.items.length === 1 &&
        staffCms.items[0]?.subject === "admin-cms" &&
        staffCms.items[0]?.path === "/admin/cms" &&
        staffCms.items[0]?.audience === "staff" &&
        !JSON.stringify(staffCms).includes("Website releases"),
      `staff cms search mismatch: ${JSON.stringify(staffCms)}`,
    );
    const staffNoWebsite = await req(base, "/api/v1/search?q=website&locale=en&scope=staff", {
      cookie: staffCookie,
    });
    check(
      staffNoWebsite.status === 200 &&
        !staffNoWebsite.text.includes("Website releases") &&
        searchResponseSchema.parse(staffNoWebsite.json).items.length === 0,
      `staff saw unpermitted destination: ${staffNoWebsite.text}`,
    );
    const ownerWebsite = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=website&locale=en&scope=staff", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      ownerWebsite.items.some(
        (item) => item.subject === "admin-site" && item.path === "/admin/site",
      ),
      "owner staff search missing website destination",
    );
    const ownerSeasonalStaff = searchResponseSchema.parse(
      (
        await req(base, "/api/v1/search?q=Seasonal&locale=en&scope=staff", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(ownerSeasonalStaff.items.length === 0, "public content leaked into staff search");
    expectError(
      await req(base, "/api/v1/search?q=cms&locale=en&scope=staff", { cookie: staff2Cookie }),
      403,
      "FORBIDDEN",
    );

    // M07-2 staff revocation while stale staff index still contains CMS row.
    const roleRevoke = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "searcher",
        rules: [{ ability: "search.query", scope: "installation" }],
      },
    });
    check(
      roleRevoke.status === 200 || roleRevoke.status === 201,
      `role revoke failed: ${roleRevoke.text}`,
    );
    const staleStaffRow = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'staff' AND subject = 'admin-cms'",
    );
    check(Number(staleStaffRow[0]?.count) === 2, "stale staff index row fixture missing");
    const staffAfterRevoke = await req(base, "/api/v1/search?q=cms&locale=en&scope=staff", {
      cookie: staffCookie,
    });
    check(
      staffAfterRevoke.status === 200 &&
        !staffAfterRevoke.text.includes("CMS collections") &&
        searchResponseSchema.parse(staffAfterRevoke.json).items.length === 0,
      `revoked staff destination leaked: ${staffAfterRevoke.text}`,
    );

    // M07-2 public stale index + backfill: release2 marks service-a protected; index not yet rebuilt.
    const protectPage = await req(base, "/api/v1/site/pages/service-a", {
      method: "PUT",
      cookie: ownerCookie,
      body: { access: "protected", layoutKey: "default" },
    });
    check(protectPage.status === 200, `protect service-a failed: ${protectPage.text}`);
    const release2 = siteReleaseCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/site/releases", {
          method: "POST",
          cookie: ownerCookie,
          body: { baseGeneration: 1, revisionIds },
        })
      ).json,
    );
    check(release2.state === "active", "release2 not active");
    const stalePublic = await inspector.query<{ active_generation: number | string }>(
      "SELECT active_generation FROM search_index_state WHERE audience = ?",
      ["public"],
    );
    const staleRow = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = 'service-a' AND locale = 'en' AND generation = 1",
    );
    check(
      Number(stalePublic[0]?.active_generation) === 1 && Number(staleRow[0]?.count) === 1,
      "stale public index fixture missing before reindex",
    );
    const staleExact = await req(base, "/api/v1/search?q=Guide%20Alpha&locale=en&scope=public");
    check(
      staleExact.status === 200 &&
        !staleExact.text.includes("Service Guide A") &&
        !staleExact.text.includes("Alpha") &&
        searchResponseSchema.parse(staleExact.json).items.length === 0,
      `stale protected title leaked: ${staleExact.text}`,
    );
    const backfill = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Service%20Guide&locale=en&scope=public&limit=2")).json,
    );
    check(
      backfill.items.length === 2 &&
        backfill.items.map((item) => item.subject).join(",") === "service-b,service-c" &&
        backfill.next === null &&
        !JSON.stringify(backfill).includes("Service Guide A"),
      `stale hit was not dropped/backfilled: ${JSON.stringify(backfill)}`,
    );
    await runWorker(env);
    const pubGen2 = await inspector.query<{ active_generation: number | string }>(
      "SELECT active_generation FROM search_index_state WHERE audience = ?",
      ["public"],
    );
    const serviceARows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = 'service-a'",
    );
    check(
      Number(pubGen2[0]?.active_generation) === 2 && Number(serviceARows[0]?.count) === 0,
      "reindex did not swap to gen2 and remove protected page",
    );
    const afterReindex = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Service%20Guide&locale=en&scope=public&limit=2")).json,
    );
    check(
      afterReindex.items.length === 2 &&
        afterReindex.items.map((item) => item.subject).join(",") === "service-b,service-c",
      "reindexed public results mismatch",
    );
    pass(
      `M07-2 ${dialect}: stale protected public hit dropped before return and page backfilled with 2 valid hits; revoked staff destination hidden from stale staff index without title/count/suggestion leak`,
    );

    // M07-3: rebuild swap and replay updates without duplicates.
    const explicitReindex = searchReindexResponseSchema.parse(
      (
        await req(base, "/api/v1/search/reindex", {
          method: "POST",
          cookie: ownerCookie,
          body: { audience: "public" },
        })
      ).json,
    );
    check(explicitReindex.audience === "public", "explicit reindex response mismatch");
    await runWorker(env);
    const pubGen3 = await inspector.query<{ active_generation: number | string }>(
      "SELECT active_generation FROM search_index_state WHERE audience = ?",
      ["public"],
    );
    check(Number(pubGen3[0]?.active_generation) === 3, "explicit reindex did not create gen3");
    const afterSwap = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Service%20Guide&locale=en&scope=public")).json,
    );
    check(
      afterSwap.items.length === 2 &&
        new Set(afterSwap.items.map((item) => `${item.subject}:${item.locale}`)).size === 2,
      `index swap produced duplicate/missing hits: ${JSON.stringify(afterSwap)}`,
    );
    const refresh1 = searchRefreshResponseSchema.parse(
      (
        await req(base, "/api/v1/search/refresh", {
          method: "POST",
          cookie: ownerCookie,
          body: { audience: "public", subject: "service-b", locale: "en" },
        })
      ).json,
    );
    const refresh2 = searchRefreshResponseSchema.parse(
      (
        await req(base, "/api/v1/search/refresh", {
          method: "POST",
          cookie: ownerCookie,
          body: { audience: "public", subject: "service-b", locale: "en" },
        })
      ).json,
    );
    check(
      refresh1.jobId !== refresh2.jobId,
      "replayed refresh jobs were deduplicated unexpectedly",
    );
    await runWorker(env);
    const afterReplay = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Service%20Guide&locale=en&scope=public")).json,
    );
    const replayRow = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND subject = 'service-b' AND locale = 'en' AND generation = 3",
    );
    check(
      afterReplay.items.length === 2 &&
        new Set(afterReplay.items.map((item) => `${item.subject}:${item.locale}`)).size === 2 &&
        Number(replayRow[0]?.count) === 1,
      `replayed updates duplicated hits: ${JSON.stringify(afterReplay)}`,
    );
    pass(
      `M07-3 ${dialect}: explicit rebuild swapped gen2→gen3 with 2 unique hits; two replayed update jobs kept gen3 with one service-b row`,
    );

    // Metrics and click aggregation (no raw query persisted).
    const metricRows = await inspector.query<{
      day: string;
      term_key: string;
      scope: string;
      results: number | string;
      clicks: number | string;
    }>(
      "SELECT day, term_key, scope, results, clicks FROM search_metric ORDER BY day, term_key, scope",
    );
    const seasonalMetric = metricRows.find(
      (row) => row.term_key === seasonalExpectedKey && row.scope === "public",
    );
    check(
      seasonalMetric !== undefined &&
        /^\d{4}-\d{2}-\d{2}$/.test(seasonalMetric.day) &&
        Number(seasonalMetric.results) >= 1 &&
        Number(seasonalMetric.clicks) === 0 &&
        metricRows.every((row) => /^t:[0-9a-f]{16}$/.test(row.term_key)),
      `search metric mismatch: ${JSON.stringify(metricRows)}`,
    );
    const metricText = JSON.stringify(metricRows);
    check(
      !metricText.includes("Seasonal") && !metricText.includes("Service Guide"),
      "raw search query persisted in search_metric",
    );
    const click = await req(base, "/api/v1/search/clicks", {
      method: "POST",
      body: { termKey: seasonalExpectedKey, scope: "public" },
    });
    check(click.status === 200, `click metric failed: ${click.text}`);
    check(searchClickResponseSchema.parse(click.json).recorded, "click response mismatch");
    const clicked = await inspector.query<{ clicks: number | string }>(
      "SELECT clicks FROM search_metric WHERE term_key = ? AND scope = ?",
      [seasonalExpectedKey, "public"],
    );
    check(Number(clicked[0]?.clicks) === 1, "click metric was not incremented");

    // Audit/outbox checks.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'search.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const reindexedAudit = auditRows.filter((row) => row.action === "search.reindexed");
    const updatedAudit = auditRows.filter((row) => row.action === "search.updated");
    const requestedAudit = auditRows.filter(
      (row) =>
        row.action === "search.reindex.requested" || row.action === "search.refresh.requested",
    );
    check(
      reindexedAudit.length >= 3 &&
        updatedAudit.length === 2 &&
        requestedAudit.length === 4 &&
        !auditText.includes("Seasonal") &&
        !auditText.includes("Service Guide") &&
        auditText.includes("rowCount"),
      `search audit mismatch actions=${auditRows.map((r) => r.action).join(",")}`,
    );
    const outboxRows = await inspector.query<{
      aggregate_type: string;
      aggregate_id: string;
      event_type: string;
      event_version: number | string;
      stream_sequence: number | string;
      payload: unknown;
    }>(
      "SELECT aggregate_type, aggregate_id, event_type, event_version, stream_sequence, payload FROM outbox WHERE event_type = 'search.indexed' ORDER BY id",
    );
    const serviceBSeqs = outboxRows
      .filter((row) => row.aggregate_id === "public:service-b:en")
      .map((row) => Number(row.stream_sequence));
    check(
      outboxRows.length > 0 &&
        outboxRows.every(
          (row) =>
            row.aggregate_type === "search_row" &&
            Number(row.event_version) === 1 &&
            typeof (parseJson(row.payload) as Record<string, unknown>).subject === "string" &&
            typeof (parseJson(row.payload) as Record<string, unknown>).generation === "number",
        ) &&
        serviceBSeqs.length >= 2 &&
        new Set(serviceBSeqs).size === serviceBSeqs.length &&
        !JSON.stringify(outboxRows).includes("Seasonal"),
      `search.indexed outbox mismatch: count=${outboxRows.length} serviceB=${serviceBSeqs.join(",")}`,
    );
    const metricRowCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'public' AND generation = 3",
    );
    check(Number(metricRowCount[0]?.count) === 5, "public generation 3 row count mismatch");
    pass(
      `M07.A ${dialect}: hashed search metrics/click, redacted audit, search.indexed outbox payloads and gen3 row count verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloaded = searchResponseSchema.parse(
      (await req(base, "/api/v1/search?q=Service%20Guide&locale=en&scope=public")).json,
    );
    const reloadedStaff = await req(base, "/api/v1/search?q=cms&locale=en&scope=staff", {
      cookie: staffCookie,
    });
    const reloadedMetric = await inspector.query<{ clicks: number | string }>(
      "SELECT clicks FROM search_metric WHERE term_key = ? AND scope = ?",
      [seasonalExpectedKey, "public"],
    );
    check(
      reloaded.items.length === 2 &&
        reloaded.items.map((item) => item.subject).join(",") === "service-b,service-c" &&
        reloadedStaff.status === 200 &&
        !reloadedStaff.text.includes("CMS collections") &&
        Number(reloadedMetric[0]?.clicks) === 1,
      "search index/entitlement/metrics did not persist after restart",
    );
    pass(
      `M07.A ${dialect}: gen3 public results, revoked staff filtering and click metric persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M07.A checks passed\n");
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
