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
  helpResponseSchema,
  localeResponseSchema,
  menuPublishResponseSchema,
  menuResponseSchema,
  menuRevisionCreateResponseSchema,
  siteActivateResponseSchema,
  siteReleaseCreateResponseSchema,
  translationSaveResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M61C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
          children: [{ id: "card-1", type: "card", props: { title }, children: [] }],
        },
      ],
    },
  };
}
function headerMenuTree() {
  return {
    items: [
      { id: "home", label: "Home", target: { kind: "subject", subject: "home" }, children: [] },
      { id: "about", label: "About", target: { kind: "subject", subject: "about" }, children: [] },
    ],
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m61c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector!: Inspector;
  let server: Server | null = null;
  try {
    if (dialect === "sqlite") {
      const path = join(workDir, "m61c.sqlite");
      cleanupPaths.push(path);
      const setup = openSqliteDatabase(path);
      await setup.migrate();
      await bootstrapInstallation(setup);
      await setup.close();
      env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
      inspector = sqliteInspector(path);
    } else {
      const name = `svc_m61c_${process.pid}`;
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
    const claimToken = `m61c-claim-token-${dialect}-${process.pid}`;
    const serverEnv = {
      ...env,
      BETTER_AUTH_SECRET: `m61c-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    };
    server = await startServer(serverEnv, port);
    let base = server.baseUrl;
    const helpPage = await req(base, "/admin/help");
    check(
      helpPage.status === 200 &&
        helpPage.text.includes("Help center") &&
        helpPage.text.includes("Documented route audit") &&
        helpPage.text.includes("Related actions") &&
        helpPage.text.includes("Missing translation"),
      "help center SSR page missing localized/route-audit labels",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/help"),
      "home help link missing",
    );
    const ownerEmail = `owner-m61c-${dialect}@example.test`;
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
      body: { email: `staff-m61c-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);
    expectError(await req(base, "/api/v1/help"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/help", { cookie: staffCookie }), 403, "FORBIDDEN");

    const frLocale = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(frLocale.status === 200, `fr locale failed: ${frLocale.text}`);
    localeResponseSchema.parse(frLocale.json);
    const enableWebsite = await req(base, "/api/v1/modules/website/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 1 },
    });
    check(enableWebsite.status === 200, `website activation failed: ${enableWebsite.text}`);

    async function getHelp(context: string, locale: string) {
      const response = await req(
        base,
        `/api/v1/help?context=${encodeURIComponent(context)}&locale=${encodeURIComponent(locale)}`,
        { cookie: ownerCookie },
      );
      check(response.status === 200, `help ${context}/${locale} failed: ${response.text}`);
      return helpResponseSchema.parse(response.json);
    }

    // Localized articles and distinguishable missing translation.
    const publishFr = await getHelp("publish:unknown_code", "fr");
    const publishFrArticle = publishFr.articles.find(
      (article) => article.key === "publish-generic",
    );
    check(
      publishFr.requestedLocale === "fr" &&
        publishFr.locale === "fr" &&
        publishFr.missingTranslation === false &&
        publishFrArticle !== undefined &&
        publishFrArticle.locale === "fr" &&
        publishFrArticle.missingTranslation === false &&
        publishFrArticle.fallbackLocale === null &&
        publishFrArticle.title === "Liste de contrôle de publication" &&
        publishFrArticle.body.includes("Publiez les révisions Studio") &&
        publishFrArticle.actions.length === 1 &&
        publishFrArticle.actions[0]?.href === "/admin/site" &&
        publishFrArticle.actions[0]?.label === "Ouvrir les versions du site",
      `localized publish-generic fr mismatch: ${JSON.stringify(publishFrArticle)}`,
    );
    const modulesFr = await getHelp("modules:module_disabled", "fr");
    const modulesFrArticle = modulesFr.articles.find(
      (article) => article.key === "modules-disabled",
    );
    check(
      modulesFrArticle?.locale === "fr" &&
        modulesFrArticle.missingTranslation === false &&
        modulesFrArticle.title === "Module désactivé" &&
        modulesFrArticle.actions.length === 1 &&
        modulesFrArticle.actions[0]?.href === "/admin/modules" &&
        modulesFrArticle.actions[0]?.label === "Ouvrir les modules",
      `localized modules-disabled fr mismatch: ${JSON.stringify(modulesFrArticle)}`,
    );
    const fallbackFr = await getHelp("publish:path_unresolved", "fr");
    const fallbackArticle = fallbackFr.articles.find(
      (article) => article.key === "publish-preview-blocked",
    );
    check(
      fallbackFr.missingTranslation === true &&
        fallbackArticle?.missingTranslation === true &&
        fallbackArticle.locale === "en" &&
        fallbackArticle.fallbackLocale === "en",
      "missing translation fallback no longer distinguishable",
    );
    const articleRows = await inspector.query<{ key: string; locale: string }>(
      "SELECT key, locale FROM help_article ORDER BY key, locale",
    );
    check(
      articleRows.length === 8 &&
        articleRows.some((row) => row.key === "publish-generic" && row.locale === "fr") &&
        articleRows.some((row) => row.key === "modules-disabled" && row.locale === "fr") &&
        articleRows.some((row) => row.key === "live-navigation-help" && row.locale === "en") &&
        articleRows.some((row) => row.key === "live-navigation-help" && row.locale === "fr") &&
        !articleRows.some((row) => row.key === "publish-preview-blocked" && row.locale === "fr"),
      `help_article localized rows mismatch: ${JSON.stringify(articleRows)}`,
    );
    pass(
      `M61.C ${dialect}: French publish-generic/modules-disabled articles resolved from localized rows with localized action labels while untranslated publish-preview-blocked still reported missingTranslation fallback`,
    );

    // Public pages + header menu for route audit against the live release navigation.
    const pages = [
      { pageKey: "home", path: "/home", title: "Home Page" },
      { pageKey: "about", path: "/about", title: "About Page" },
      { pageKey: "services", path: "/services", title: "Services Page" },
    ] as const;
    let aboutSourceVersion = 1;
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
      const saved = await req(base, `/api/v1/translations/${encodeURIComponent(page.pageKey)}/en`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: { heading: page.title }, path: page.path },
      });
      check(saved.status === 200, `translation ${page.pageKey} failed: ${saved.text}`);
      const parsed = translationSaveResponseSchema.parse(saved.json);
      if (page.pageKey === "about") aboutSourceVersion = parsed.currentSourceVersion;
    }
    const designRevisions = new Map<string, string>();
    for (const page of pages) {
      const designSave = await req(base, "/api/v1/designs", {
        method: "POST",
        cookie: ownerCookie,
        body: { pageKey: page.pageKey, locale: "en" },
      });
      check(designSave.status === 201, `design ${page.pageKey} failed: ${designSave.text}`);
      const designId = designResponseSchema.parse(designSave.json).design.id;
      const revSave = await req(base, `/api/v1/designs/${designId}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: null, tree: pageTree(page.title) },
      });
      check(revSave.status === 201, `design revision ${page.pageKey} failed: ${revSave.text}`);
      const revisionId = designRevisionCreateResponseSchema.parse(revSave.json).revisionId;
      const released = await req(
        base,
        `/api/v1/designs/${designId}/revisions/${revisionId}/release`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(released.status === 200, `design release ${page.pageKey} failed: ${released.text}`);
      designReleaseResponseSchema.parse(released.json);
      designRevisions.set(page.pageKey, revisionId);
    }
    const menuSave = await req(base, "/api/v1/menus", {
      method: "POST",
      cookie: ownerCookie,
      body: { key: "header", locale: "en" },
    });
    check(menuSave.status === 201, `menu create failed: ${menuSave.text}`);
    const menu = menuResponseSchema.parse(menuSave.json).menu;
    const menuRevSave = await req(base, `/api/v1/menus/${menu.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: headerMenuTree(), layout: "dropdown" },
    });
    check(menuRevSave.status === 201, `menu revision failed: ${menuRevSave.text}`);
    const menuRevision = menuRevisionCreateResponseSchema.parse(menuRevSave.json);
    check(menuRevision.unresolved.length === 0, "menu targets unresolved");
    const menuPublish = await req(
      base,
      `/api/v1/menus/${menu.id}/revisions/${menuRevision.revisionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(menuPublish.status === 200, `menu publish failed: ${menuPublish.text}`);
    menuPublishResponseSchema.parse(menuPublish.json);
    const release1Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        baseGeneration: 0,
        revisionIds: [
          ...pages.map((page) => designRevisions.get(page.pageKey) ?? ""),
          menuRevision.revisionId,
        ],
      },
    });
    check(release1Save.status === 201, `release1 failed: ${release1Save.text}`);
    const release1 = siteReleaseCreateResponseSchema.parse(release1Save.json);
    check(release1.state === "active", "release1 not active");

    const navEn = await getHelp("navigation:live", "en");
    const navEnArticle = navEn.articles.find((article) => article.key === "live-navigation-help");
    const navFr = await getHelp("navigation:live", "fr");
    const navFrArticle = navFr.articles.find((article) => article.key === "live-navigation-help");
    const auditByHref = new Map(navEn.routeAudit.map((entry) => [entry.href, entry]));
    check(
      navEnArticle?.locale === "en" &&
        navEnArticle.title === "Check live navigation links" &&
        navEnArticle.actions.map((action) => action.href).join(",") === "/home,/about" &&
        navFrArticle?.locale === "fr" &&
        navFrArticle.missingTranslation === false &&
        navFrArticle.title === "Vérifier les liens de navigation en direct" &&
        navFrArticle.actions.map((action) => action.href).join(",") === "/home,/about" &&
        navFrArticle.actions[0]?.label === "Ouvrir l'accueil en direct" &&
        auditByHref.get("/home")?.kind === "public" &&
        auditByHref.get("/home")?.status === "ok" &&
        auditByHref.get("/about")?.kind === "public" &&
        auditByHref.get("/about")?.status === "ok" &&
        auditByHref.get("/services")?.kind === "public" &&
        auditByHref.get("/services")?.status === "navigation_missing" &&
        auditByHref
          .get("/services")
          ?.sources.some(
            (source) =>
              source.source === "article" &&
              source.key === "live-navigation-help" &&
              source.locale === "en",
          ) === true &&
        auditByHref.get("/admin/site")?.kind === "admin" &&
        auditByHref.get("/admin/site")?.status === "ok" &&
        auditByHref.get("/admin/localization")?.status === "ok" &&
        auditByHref.get("/admin/modules")?.status === "ok" &&
        auditByHref.get("/admin/studio")?.status === "ok" &&
        auditByHref.get("/admin/setup")?.status === "ok" &&
        auditByHref.get("/admin/help")?.status === "ok" &&
        auditByHref
          .get("/admin/site")
          ?.sources.some(
            (source) => source.source === "guide" && source.key === "fix-publish-check",
          ) === true &&
        navEn.routeAudit.every((entry) =>
          entry.sources.every((source) => source.key !== "future-only"),
        ),
      `release1 route audit mismatch: article=${JSON.stringify(navEnArticle)} audit=${JSON.stringify(navEn.routeAudit)}`,
    );
    pass(
      `M61.C ${dialect}: route audit checked documented admin and public routes against release1 pages and header navigation; /home and /about stayed usable while unlinked /services was navigation_missing and omitted from both localized articles`,
    );

    // Rename about to /company: /about becomes a broken documented route.
    const renameSave = await req(base, "/api/v1/translations/about/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        sourceVersion: aboutSourceVersion,
        fields: { heading: "About Page Updated" },
        path: "/company",
      },
    });
    check(renameSave.status === 200, `rename about failed: ${renameSave.text}`);
    const release2Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 1, revisionIds: [designRevisions.get("about") ?? ""] },
    });
    check(release2Save.status === 201, `release2 failed: ${release2Save.text}`);
    const release2 = siteReleaseCreateResponseSchema.parse(release2Save.json);
    const navEnRenamed = await getHelp("navigation:live", "en");
    const navFrRenamed = await getHelp("navigation:live", "fr");
    const renamedEnArticle = navEnRenamed.articles.find(
      (article) => article.key === "live-navigation-help",
    );
    const renamedFrArticle = navFrRenamed.articles.find(
      (article) => article.key === "live-navigation-help",
    );
    const renamedAudit = new Map(navEnRenamed.routeAudit.map((entry) => [entry.href, entry]));
    check(
      release2.state === "active" &&
        renamedEnArticle?.actions.map((action) => action.href).join(",") === "/home" &&
        renamedFrArticle?.actions.map((action) => action.href).join(",") === "/home" &&
        renamedAudit.get("/home")?.status === "ok" &&
        renamedAudit.get("/about")?.kind === "public" &&
        renamedAudit.get("/about")?.status === "route_not_found" &&
        renamedAudit.get("/services")?.status === "navigation_missing" &&
        renamedAudit
          .get("/about")
          ?.sources.some(
            (source) =>
              source.source === "article" &&
              source.key === "live-navigation-help" &&
              source.locale === "fr",
          ) === true,
      `renamed route audit mismatch: article=${JSON.stringify(renamedEnArticle)} audit=${JSON.stringify(navEnRenamed.routeAudit)}`,
    );
    // Rollback restores /about; reactivation marks it missing again.
    const rollback = await req(base, `/api/v1/site/releases/${release1.releaseId}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 2 },
    });
    check(rollback.status === 200, `rollback failed: ${rollback.text}`);
    siteActivateResponseSchema.parse(rollback.json);
    const navAfterRollback = await getHelp("navigation:live", "en");
    const rollbackAudit = new Map(navAfterRollback.routeAudit.map((entry) => [entry.href, entry]));
    const rollbackArticle = navAfterRollback.articles.find(
      (article) => article.key === "live-navigation-help",
    );
    check(
      rollbackAudit.get("/about")?.status === "ok" &&
        rollbackArticle?.actions.map((action) => action.href).join(",") === "/home,/about",
      "rollback did not restore documented /about route",
    );
    const reactivate = await req(base, `/api/v1/site/releases/${release2.releaseId}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 3 },
    });
    check(reactivate.status === 200, `reactivate failed: ${reactivate.text}`);
    siteActivateResponseSchema.parse(reactivate.json);
    const navAfterReactivate = await getHelp("navigation:live", "en");
    const reactivateAudit = new Map(
      navAfterReactivate.routeAudit.map((entry) => [entry.href, entry]),
    );
    check(
      reactivateAudit.get("/about")?.status === "route_not_found",
      "reactivation did not restore missing documented /about route",
    );
    pass(
      `M61.C ${dialect}: after renaming /about to /company, the route audit reported route_not_found and omitted /about from related actions in en/fr; rollback restored it and reactivation removed it again`,
    );

    // Disable website module: module-gated docs/routes disappear; re-enable + restart persists.
    const disableWebsite = await req(base, "/api/v1/modules/website/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "inactive", generation: 2 },
    });
    check(disableWebsite.status === 200, `website disable failed: ${disableWebsite.text}`);
    const disabledHelp = await getHelp("navigation:live", "en");
    check(
      disabledHelp.articles[0]?.key === "local-docs-fallback" &&
        disabledHelp.routeAudit.every(
          (entry) =>
            entry.href !== "/home" &&
            entry.href !== "/about" &&
            entry.href !== "/services" &&
            entry.href !== "/admin/site" &&
            entry.href !== "/admin/studio",
        ) &&
        disabledHelp.routeAudit.some((entry) => entry.href === "/admin/help") &&
        !JSON.stringify(disabledHelp).includes("/admin/site"),
      `disabled module route audit leaked links: ${JSON.stringify(disabledHelp.routeAudit)}`,
    );
    const enableWebsiteAgain = await req(base, "/api/v1/modules/website/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 3 },
    });
    check(
      enableWebsiteAgain.status === 200,
      `website re-enable failed: ${enableWebsiteAgain.text}`,
    );

    // Read-only audit/outbox/DB checks and full documented route coverage.
    const guideAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'guide.completed'",
    );
    const guideOutbox = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'guide.completed'",
    );
    const guideRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM help_walkthrough",
    );
    const routeAuditHrefs = new Set(navAfterReactivate.routeAudit.map((entry) => entry.href));
    for (const required of [
      "/home",
      "/about",
      "/services",
      "/admin/site",
      "/admin/localization",
      "/admin/modules",
      "/admin/studio",
      "/admin/setup",
      "/admin/help",
    ]) {
      check(routeAuditHrefs.has(required), `route audit missing documented ${required}`);
    }
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(
      Number(guideAudit[0]?.count) === 0 &&
        Number(guideOutbox[0]?.count) === 0 &&
        Number(guideRows[0]?.count) === 6 &&
        Number(schemaRow[0]?.schema_level) === 88,
      `help route audit DB invariants mismatch: audit=${JSON.stringify(guideAudit)} outbox=${JSON.stringify(guideOutbox)} schema=${JSON.stringify(schemaRow)}`,
    );
    pass(
      `M61.C ${dialect}: disabled website module removed module-gated docs and routes (including /admin/site), no help reads wrote audit/outbox, every documented route appeared in the audit, and schema 88 verified`,
    );

    // Restart persistence after re-enable.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const signInAgain = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signInAgain.status === 200, "restart sign-in failed");
    const ownerCookie2 = cookieHeader(signInAgain.response);
    const restartedResponse = await req(base, "/api/v1/help?context=navigation%3Alive&locale=fr", {
      cookie: ownerCookie2,
    });
    check(restartedResponse.status === 200, `restarted help failed: ${restartedResponse.text}`);
    const restartedHelp = helpResponseSchema.parse(restartedResponse.json);
    const restartedArticle = restartedHelp.articles.find(
      (article) => article.key === "live-navigation-help",
    );
    const restartedAudit = new Map(restartedHelp.routeAudit.map((entry) => [entry.href, entry]));
    check(
      restartedHelp.locale === "fr" &&
        restartedArticle?.locale === "fr" &&
        restartedArticle.missingTranslation === false &&
        restartedArticle.actions.map((action) => action.href).join(",") === "/home" &&
        restartedAudit.get("/home")?.status === "ok" &&
        restartedAudit.get("/about")?.status === "route_not_found" &&
        restartedAudit.get("/services")?.status === "navigation_missing",
      `restart route audit/localization mismatch: ${JSON.stringify(restartedHelp)}`,
    );
    pass(
      `M61.C ${dialect}: after restart the French localized article still resolved and route audit still matched the live release2 routes/navigation`,
    );
  } finally {
    if (server) await server.stop();
    await inspector?.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M61.C checks passed\n");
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
