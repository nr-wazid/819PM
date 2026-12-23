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
  menuDetailResponseSchema,
  menuPublishResponseSchema,
  menuResponseSchema,
  menuRevisionCreateResponseSchema,
  siteActivateResponseSchema,
  siteReleaseCreateResponseSchema,
  siteReleaseDetailResponseSchema,
  translationSaveResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M05B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function menuTree(withServicesChildren = true) {
  return {
    items: [
      { id: "home", label: "Home", target: { kind: "subject", subject: "home" }, children: [] },
      {
        id: "services",
        label: "Tea & <Cake>",
        target: { kind: "subject", subject: "services" },
        children: withServicesChildren
          ? [
              {
                id: "faq",
                label: "FAQ",
                target: { kind: "external", url: "https://example.test/faq?a=1&b=2" },
                children: [],
              },
            ]
          : [],
      },
      { id: "about", label: "About", target: { kind: "subject", subject: "about" }, children: [] },
    ],
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m05b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector!: Inspector;
  let server: Server | null = null;
  try {
    if (dialect === "sqlite") {
      const path = join(workDir, "m05b.sqlite");
      cleanupPaths.push(path);
      const setup = openSqliteDatabase(path);
      await setup.migrate();
      await bootstrapInstallation(setup);
      await setup.close();
      env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
      inspector = sqliteInspector(path);
    } else {
      const name = `svc_m05b_${process.pid}`;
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
    const claimToken = `m05b-claim-token-${dialect}-${process.pid}`;
    const serverEnv = {
      ...env,
      BETTER_AUTH_SECRET: `m05b-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    };
    server = await startServer(serverEnv, port);
    let base = server.baseUrl;
    const navPage = await req(base, "/admin/navigation");
    check(
      navPage.status === 200 && navPage.text.includes("Navigation menus"),
      "navigation admin page missing",
    );
    expectError(
      await req(base, "/api/v1/public/navigation/header?locale=en"),
      404,
      "MENU_NOT_FOUND",
    );
    const ownerEmail = `owner-m05b-${dialect}@example.test`;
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

    // Public pages and released designs.
    const pages = [
      { pageKey: "home", path: "/home", title: "Home Page" },
      { pageKey: "about", path: "/about", title: "About Page" },
      { pageKey: "services", path: "/services", title: "Services Page" },
    ] as const;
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
      translationSaveResponseSchema.parse(saved.json);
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

    // Three layouts from separate published menu revisions.
    const menuInfo = new Map<
      string,
      { id: string; revisionId: string; layout: "bar" | "dropdown" | "mega" | "drawer" }
    >();
    for (const spec of [
      { key: "header", layout: "dropdown" as const },
      { key: "footer", layout: "mega" as const },
      { key: "mobile", layout: "drawer" as const },
    ]) {
      const menuSave = await req(base, "/api/v1/menus", {
        method: "POST",
        cookie: ownerCookie,
        body: { key: spec.key, locale: "en" },
      });
      check(menuSave.status === 201, `menu ${spec.key} failed: ${menuSave.text}`);
      const menu = menuResponseSchema.parse(menuSave.json).menu;
      const revSave = await req(base, `/api/v1/menus/${menu.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: null, tree: menuTree(), layout: spec.layout },
      });
      check(revSave.status === 201, `menu ${spec.key} revision failed: ${revSave.text}`);
      const revision = menuRevisionCreateResponseSchema.parse(revSave.json);
      check(revision.unresolved.length === 0, `menu ${spec.key} unresolved`);
      const published = await req(
        base,
        `/api/v1/menus/${menu.id}/revisions/${revision.revisionId}/publish`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(published.status === 200, `menu ${spec.key} publish failed: ${published.text}`);
      menuPublishResponseSchema.parse(published.json);
      menuInfo.set(spec.key, { id: menu.id, revisionId: revision.revisionId, layout: spec.layout });
    }
    const release1Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        baseGeneration: 0,
        revisionIds: [
          ...pages.map((page) => designRevisions.get(page.pageKey) ?? ""),
          ...[...menuInfo.values()].map((entry) => entry.revisionId),
        ],
      },
    });
    check(release1Save.status === 201, `release1 failed: ${release1Save.text}`);
    const release1 = siteReleaseCreateResponseSchema.parse(release1Save.json);
    check(release1.state === "active", "release1 not active");

    async function getMenuHtml(pathAndQuery: string) {
      const response = await req(base, `/api/v1/public/navigation/${pathAndQuery}`);
      check(response.status === 200, `public navigation ${pathAndQuery} failed: ${response.text}`);
      const contentType = response.response.headers.get("content-type") ?? "";
      check(
        contentType.toLowerCase().startsWith("text/html") &&
          contentType.toLowerCase().includes("charset=utf-8") &&
          response.response.headers.get("cache-control") === "no-store",
        `navigation response headers mismatch: ${contentType}`,
      );
      return response.text;
    }
    expectError(
      await req(base, "/api/v1/public/navigation/header?locale=BAD"),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/public/navigation/header?locale=en&currentPath=not%20a%20path"),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/public/navigation/missing?locale=en"),
      404,
      "MENU_NOT_FOUND",
    );

    // Dropdown rendering.
    const dropdownHtml = await getMenuHtml("header?locale=en&currentPath=/about");
    check(
      dropdownHtml.includes('class="nav-menu nav-dropdown"') &&
        dropdownHtml.includes('data-layout="dropdown"') &&
        dropdownHtml.includes('aria-label="header navigation"') &&
        dropdownHtml.includes('href="/home"') &&
        dropdownHtml.includes('href="/services"') &&
        dropdownHtml.includes('href="/about" aria-current="page"') &&
        !dropdownHtml.includes('href="/home" aria-current="page"') &&
        dropdownHtml.includes("https://example.test/faq?a=1&amp;b=2") &&
        dropdownHtml.includes(
          '<details class="nav-disclosure"><summary>Show Tea &amp; &lt;Cake&gt; submenu</summary>',
        ) &&
        dropdownHtml.includes(
          '<a class="nav-parent" href="/services">Tea &amp; &lt;Cake&gt;</a>',
        ) &&
        !dropdownHtml.includes("Tea & <Cake>") &&
        !/hover|onmouseover/i.test(dropdownHtml),
      `dropdown render mismatch: ${dropdownHtml}`,
    );
    const noCurrent = await getMenuHtml("header?locale=en");
    check(!noCurrent.includes("aria-current"), "omitted currentPath should not mark a page");
    pass(
      `M05.B ${dialect}: dropdown menu HTML rendered escaped labels/hrefs, disclosure summaries without hover, all destinations as anchors and aria-current for the current page`,
    );

    // Mega menu + compact drawer rendering.
    const megaHtml = await getMenuHtml("footer?locale=en&currentPath=/home");
    const drawerHtml = await getMenuHtml("mobile?locale=en&currentPath=/services");
    check(
      megaHtml.includes('class="nav-menu nav-menu--mega"') &&
        megaHtml.includes('data-layout="mega"') &&
        megaHtml.includes('class="nav-mega-columns"') &&
        megaHtml.includes(
          '<section class="nav-mega-column" aria-label="Tea &amp; &lt;Cake&gt;">',
        ) &&
        megaHtml.includes('href="/home" aria-current="page"') &&
        megaHtml.includes('href="/services"') &&
        megaHtml.includes('href="/about"') &&
        megaHtml.includes('href="https://example.test/faq?a=1&amp;b=2"') &&
        !/hover|onmouseover/i.test(megaHtml) &&
        drawerHtml.includes('class="nav-menu nav-menu--drawer"') &&
        drawerHtml.includes('data-layout="drawer"') &&
        drawerHtml.includes('<details class="nav-drawer"><summary>Menu</summary>') &&
        drawerHtml.includes('href="/services" aria-current="page"') &&
        drawerHtml.includes('href="/home"') &&
        drawerHtml.includes('href="/about"') &&
        drawerHtml.includes('href="https://example.test/faq?a=1&amp;b=2"') &&
        !/hover|onmouseover/i.test(drawerHtml),
      `mega/drawer render mismatch: mega=${megaHtml} drawer=${drawerHtml}`,
    );
    pass(
      `M05.B ${dialect}: mega menu columns and compact drawer disclosure rendered all destinations with escaped nested links, aria-current and no hover-only behavior`,
    );

    // New layout revision of header (mega) in release2; rollback restores dropdown.
    const header = menuInfo.get("header");
    check(header !== undefined, "header menu missing");
    const revisionDetail = menuDetailResponseSchema.parse(
      (await req(base, `/api/v1/menus/${header.id}`, { cookie: ownerCookie })).json,
    );
    check(revisionDetail.headRevision !== null, "header head revision missing");
    const headerMegaSave = await req(base, `/api/v1/menus/${header.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: revisionDetail.headRevision.id,
        tree: menuTree(),
        layout: "mega",
      },
    });
    check(headerMegaSave.status === 201, `header mega revision failed: ${headerMegaSave.text}`);
    const headerMegaRev = menuRevisionCreateResponseSchema.parse(headerMegaSave.json);
    const headerMegaPublish = await req(
      base,
      `/api/v1/menus/${header.id}/revisions/${headerMegaRev.revisionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(
      headerMegaPublish.status === 200,
      `header mega publish failed: ${headerMegaPublish.text}`,
    );
    menuPublishResponseSchema.parse(headerMegaPublish.json);
    const release2Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 1, revisionIds: [headerMegaRev.revisionId] },
    });
    check(release2Save.status === 201, `release2 failed: ${release2Save.text}`);
    const release2 = siteReleaseCreateResponseSchema.parse(release2Save.json);
    const release2Detail = siteReleaseDetailResponseSchema.parse(
      (await req(base, `/api/v1/site/releases/${release2.releaseId}`, { cookie: ownerCookie }))
        .json,
    );
    check(
      release2.state === "active" &&
        release2Detail.manifest?.menus.find((menu) => menu.menuKey === "header")?.layout ===
          "mega" &&
        release2Detail.manifest.menus.find((menu) => menu.menuKey === "header")?.revisionId ===
          headerMegaRev.revisionId &&
        release2Detail.manifest.menus.find((menu) => menu.menuKey === "footer")?.layout ===
          "mega" &&
        release2Detail.manifest.menus.find((menu) => menu.menuKey === "mobile")?.layout ===
          "drawer",
      `release2 header mega manifest mismatch: ${JSON.stringify(release2Detail.manifest?.menus)}`,
    );
    const headerMegaHtml = await getMenuHtml("header?locale=en&currentPath=/services");
    check(
      headerMegaHtml.includes('class="nav-menu nav-menu--mega"') &&
        headerMegaHtml.includes('data-layout="mega"') &&
        headerMegaHtml.includes('class="nav-mega-columns"') &&
        !headerMegaHtml.includes("nav-disclosure") &&
        headerMegaHtml.includes('href="/services" aria-current="page"') &&
        headerMegaHtml.includes('href="/about"') &&
        headerMegaHtml.includes('href="/home"'),
      `release2 header mega render mismatch: ${headerMegaHtml}`,
    );
    // Public navigation reads are read-only.
    const countsBefore = await inspector.query<{
      audits: number | string;
      outbox: number | string;
    }>("SELECT (SELECT COUNT(*) FROM audit) AS audits, (SELECT COUNT(*) FROM outbox) AS outbox");
    await Promise.all([
      getMenuHtml("header?locale=en&currentPath=/home"),
      getMenuHtml("footer?locale=en&currentPath=/about"),
      getMenuHtml("mobile?locale=en&currentPath=/services"),
    ]);
    const countsAfter = await inspector.query<{ audits: number | string; outbox: number | string }>(
      "SELECT (SELECT COUNT(*) FROM audit) AS audits, (SELECT COUNT(*) FROM outbox) AS outbox",
    );
    check(
      JSON.stringify(countsBefore) === JSON.stringify(countsAfter),
      `public navigation GET wrote audit/outbox: ${JSON.stringify(countsBefore)} -> ${JSON.stringify(countsAfter)}`,
    );
    const rollback = await req(base, `/api/v1/site/releases/${release1.releaseId}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 2 },
    });
    check(rollback.status === 200, `rollback failed: ${rollback.text}`);
    const rollbackBody = siteActivateResponseSchema.parse(rollback.json);
    const headerRollbackHtml = await getMenuHtml("header?locale=en&currentPath=/about");
    check(
      rollbackBody.generation === 3 &&
        headerRollbackHtml.includes('data-layout="dropdown"') &&
        headerRollbackHtml.includes("nav-disclosure") &&
        headerRollbackHtml.includes('href="/about" aria-current="page"') &&
        headerRollbackHtml.includes('href="https://example.test/faq?a=1&amp;b=2"') &&
        !headerRollbackHtml.includes('data-layout="mega"'),
      "rollback did not restore dropdown menu rendering from release1 revision",
    );
    pass(
      `M05.B ${dialect}: release2 captured the header mega revision and rendered mega columns; public navigation reads were read-only and rollback restored release1 dropdown rendering`,
    );

    // DB layout/revision state and schema.
    const releaseRows = await inspector.query<{ id: string; manifest: unknown }>(
      "SELECT id, manifest FROM site_release ORDER BY created_at, id",
    );
    check(releaseRows.length === 2, `site release count mismatch: ${releaseRows.length}`);
    const manifest1 = parseJson(
      releaseRows.find((row) => row.id === release1.releaseId)?.manifest,
    ) as { menus?: Array<{ menuKey: string; revisionId: string; layout: string }> };
    const manifest2 = parseJson(
      releaseRows.find((row) => row.id === release2.releaseId)?.manifest,
    ) as typeof manifest1;
    check(
      manifest1.menus?.find((menu) => menu.menuKey === "header")?.layout === "dropdown" &&
        manifest1.menus?.find((menu) => menu.menuKey === "header")?.revisionId ===
          header?.revisionId &&
        manifest2.menus?.find((menu) => menu.menuKey === "header")?.layout === "mega" &&
        manifest2.menus?.find((menu) => menu.menuKey === "header")?.revisionId ===
          headerMegaRev.revisionId &&
        manifest2.menus?.find((menu) => menu.menuKey === "footer")?.layout === "mega" &&
        manifest2.menus?.find((menu) => menu.menuKey === "mobile")?.layout === "drawer",
      `release manifest menu layouts/revisions mismatch: ${JSON.stringify({ manifest1, manifest2 })}`,
    );
    const siteOutbox = await inspector.query<{
      event_type: string;
      stream_sequence: number | string;
    }>(
      "SELECT event_type, stream_sequence FROM outbox WHERE event_type = 'site.published' ORDER BY stream_sequence",
    );
    check(
      siteOutbox.length === 3 &&
        siteOutbox.every((row, index) => Number(row.stream_sequence) === index + 1),
      `site outbox sequences mismatch: ${JSON.stringify(siteOutbox)}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 73, "schema level 73 not recorded");
    pass(
      `M05.B ${dialect}: both release manifests persisted their menu layouts/revisions, site.published stream 1-3 remained atomic and schema 73 verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const restartedDropdown = await getMenuHtml("header?locale=en&currentPath=/about");
    const restartedMega = await getMenuHtml("footer?locale=en&currentPath=/home");
    const restartedDrawer = await getMenuHtml("mobile?locale=en&currentPath=/services");
    check(
      restartedDropdown.includes('data-layout="dropdown"') &&
        restartedDropdown.includes("nav-disclosure") &&
        restartedDropdown.includes('href="/about" aria-current="page"') &&
        restartedMega.includes('data-layout="mega"') &&
        restartedMega.includes('role="region"') === false &&
        restartedMega.includes('class="nav-mega-columns"') &&
        restartedDrawer.includes('data-layout="drawer"') &&
        restartedDrawer.includes('<details class="nav-drawer"><summary>Menu</summary>'),
      "public navigation layouts did not persist after restart",
    );
    pass(
      `M05.B ${dialect}: dropdown, mega and drawer HTML rendering persisted after server restart from live release1`,
    );
  } finally {
    if (server) await server.stop();
    await inspector?.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M05.B checks passed\n");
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
