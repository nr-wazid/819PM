#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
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
  localizationLinksResponseSchema,
  localizationResolveResponseSchema,
  sitePublicPageResponseSchema,
  siteReleaseCreateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M08C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function _parseJson(value: unknown): unknown {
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
async function _runWorker(env: Record<string, string>): Promise<void> {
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
const workDir = mkdtempSync(join(WORK_DIR, "m08c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m08c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m08c_${process.pid}`;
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
  const claimToken = `m08c-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m08c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const localizedPage = await req(base, "/localized?locale=ar&subject=home");
    check(
      localizedPage.status === 200 && localizedPage.text.includes("Localized content"),
      "localized RTL page missing",
    );
    const ownerEmail = `owner-m08c-${dialect}@example.test`;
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
    for (const tag of ["ar", "fr"]) {
      const save = await req(base, `/api/v1/locales/${tag}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { fallback: "en", enabled: true },
      });
      check(save.status === 200, `locale ${tag} failed: ${save.text}`);
      localeResponseSchema.parse(save.json);
    }
    const longTitle = `LongStringFixture_${"Ä".repeat(140)}_End`;
    const arabicTitle = "مرحبا بكم في مقهى الحي";
    const frenchDraftTitle = "Brouillon non publié";
    const draftOnlyPath = "/fr/brouillon";
    const homeTranslations: Record<string, { heading: string; path: string }> = {
      en: { heading: longTitle, path: "/home" },
      ar: { heading: arabicTitle, path: "/ar/home" },
      fr: { heading: frenchDraftTitle, path: "/fr/accueil" },
    };
    for (const [subject, translations] of [
      ["home", homeTranslations],
      ["draft-only", { fr: { heading: "Page non publiée", path: draftOnlyPath } }],
    ] as const) {
      const source = await req(base, `/api/v1/translation-sources/${subject}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields: { heading: subject }, requiredFields: [] },
      });
      check(source.status === 200, `source ${subject} failed: ${source.text}`);
      for (const [locale, entry] of Object.entries(translations)) {
        const saved = await req(base, `/api/v1/translations/${subject}/${locale}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { sourceVersion: 1, fields: { heading: entry.heading }, path: entry.path },
        });
        check(saved.status === 200, `translation ${subject}/${locale} failed: ${saved.text}`);
      }
    }
    function tree(title: string) {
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
    async function createDesignRevision(
      pageKey: string,
      locale: string,
      title: string,
      release: boolean,
    ): Promise<{ designId: string; revisionId: string }> {
      const design = designResponseSchema.parse(
        (
          await req(base, "/api/v1/designs", {
            method: "POST",
            cookie: ownerCookie,
            body: { pageKey, locale },
          })
        ).json,
      ).design;
      const revisionId = designRevisionCreateResponseSchema.parse(
        (
          await req(base, `/api/v1/designs/${design.id}/revisions`, {
            method: "POST",
            cookie: ownerCookie,
            body: { base: null, tree: tree(title) },
          })
        ).json,
      ).revisionId;
      if (release) {
        const released = await req(
          base,
          `/api/v1/designs/${design.id}/revisions/${revisionId}/release`,
          { method: "POST", cookie: ownerCookie, body: {} },
        );
        check(released.status === 200, `studio release failed: ${released.text}`);
        designReleaseResponseSchema.parse(released.json);
      }
      return { designId: design.id, revisionId };
    }
    const enRev = await createDesignRevision("home", "en", longTitle, true);
    const arRev = await createDesignRevision("home", "ar", arabicTitle, true);
    await createDesignRevision("home", "fr", frenchDraftTitle, false);
    await createDesignRevision("draft-only", "fr", "Page non publiée", false);

    const emptyLinks = localizationLinksResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/links?subject=home&locale=en")).json,
    );
    check(
      emptyLinks.revisionId === null &&
        emptyLinks.generation === 0 &&
        emptyLinks.links.length === 0,
      "links before release should be empty",
    );
    const release = siteReleaseCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/site/releases", {
          method: "POST",
          cookie: ownerCookie,
          body: { baseGeneration: 0, revisionIds: [enRev.revisionId, arRev.revisionId] },
        })
      ).json,
    );
    check(release.state === "active", "release not active");
    const releaseId = release.releaseId;

    const publicEn = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const publicAr = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=ar&path=/ar/home")).json,
    );
    const enTree = JSON.stringify(publicEn.tree);
    const arTree = JSON.stringify(publicAr.tree);
    check(
      publicEn.releaseId === releaseId &&
        publicEn.generation === 1 &&
        enTree.includes(longTitle) &&
        longTitle.length > 150 &&
        publicAr.releaseId === releaseId &&
        publicAr.locale === "ar" &&
        arTree.includes(arabicTitle),
      "published RTL/long-string fixtures mismatch",
    );
    expectError(
      await req(base, "/api/v1/public/site/page?locale=fr&path=/fr/accueil"),
      404,
      "SITE_PAGE_NOT_FOUND",
    );
    const resolvedAr = await req(
      base,
      "/api/v1/public/localization/resolve?subject=home&locale=ar",
    );
    check(resolvedAr.status === 200, `resolve ar failed: ${resolvedAr.text}`);
    localizationResolveResponseSchema.parse(resolvedAr.json);

    const linksEn = localizationLinksResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/links?subject=home&locale=en")).json,
    );
    check(
      linksEn.revisionId === releaseId &&
        linksEn.generation === 1 &&
        linksEn.locale === "en" &&
        linksEn.links.length === 2 &&
        linksEn.links[0]?.locale === "ar" &&
        linksEn.links[0]?.path === "/ar/home" &&
        linksEn.links[0]?.direction === "rtl" &&
        linksEn.links[1]?.locale === "en" &&
        linksEn.links[1]?.path === "/home" &&
        linksEn.links[1]?.direction === "ltr" &&
        !JSON.stringify(linksEn).includes("/fr/accueil"),
      `published links mismatch: ${JSON.stringify(linksEn)}`,
    );
    const linksAr = localizationLinksResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/links?subject=home&locale=ar")).json,
    );
    check(
      linksAr.locale === "ar" &&
        linksAr.links.length === 2 &&
        linksAr.links[0]?.direction === "rtl",
      "links ar mismatch",
    );
    const linksDraft = await req(
      base,
      "/api/v1/public/localization/links?subject=draft-only&locale=fr",
    );
    check(
      linksDraft.status === 200 &&
        !linksDraft.text.includes(draftOnlyPath) &&
        !linksDraft.text.includes("Page non publiée") &&
        localizationLinksResponseSchema.parse(linksDraft.json).links.length === 0,
      `unpublished draft leaked into language links: ${linksDraft.text}`,
    );
    const linksUnknown = localizationLinksResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/links?subject=missing-subject&locale=en")).json,
    );
    check(
      linksUnknown.links.length === 0 && linksUnknown.revisionId === releaseId,
      "unknown subject links should be empty",
    );
    expectError(
      await req(base, "/api/v1/public/localization/links?locale=en"),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/public/localization/links?subject=home&locale=zz"),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/public/localization/links?subject=home&locale=de"),
      400,
      "INVALID_REQUEST",
    );
    pass(
      `M08.C ${dialect}: published en long-string and ar RTL pages served; links exposed only published ar/en with RTL direction; fr/unpublished draft paths and titles never linked`,
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedLinks = localizationLinksResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/links?subject=home&locale=en")).json,
    );
    const reloadedAr = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=ar&path=/ar/home")).json,
    );
    const reloadedDraft = localizationLinksResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/links?subject=draft-only&locale=fr")).json,
    );
    check(
      reloadedLinks.revisionId === releaseId &&
        reloadedLinks.generation === 1 &&
        reloadedLinks.links.map((link) => `${link.locale}:${link.direction}`).join(",") ===
          "ar:rtl,en:ltr" &&
        reloadedAr.generation === 1 &&
        JSON.stringify(reloadedAr.tree).includes(arabicTitle) &&
        reloadedDraft.links.length === 0,
      "RTL/long-string links state did not persist after restart",
    );
    pass(
      `M08.C ${dialect}: published RTL/long-string fixtures and unpublished-language exclusion persisted after restart`,
    );
    void inspector;
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M08.C checks passed\n");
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
