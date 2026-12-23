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
  menuListResponseSchema,
  menuPublishResponseSchema,
  menuResponseSchema,
  menuRevisionCreateResponseSchema,
  siteActivateResponseSchema,
  sitePublicPageResponseSchema,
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
  process.env.M05C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function pageTitle(tree: { root: Record<string, unknown> }): string | null {
  const children = (tree.root.children ?? []) as Array<Record<string, unknown>>;
  const section = children[0];
  if (!section) return null;
  const cards = (section.children ?? []) as Array<Record<string, unknown>>;
  return (cards[0]?.props as Record<string, string> | undefined)?.title ?? null;
}
function menuTree() {
  return {
    items: [
      {
        id: "home",
        label: "Home",
        target: { kind: "subject", subject: "home" },
        children: [],
      },
      {
        id: "about",
        label: "About",
        target: { kind: "subject", subject: "about" },
        children: [],
      },
      {
        id: "services",
        label: "Services",
        target: { kind: "subject", subject: "services" },
        children: [],
      },
    ],
  };
}
function menuTargetDestinations(
  menus: ReadonlyArray<{
    menuKey: string;
    locale: string;
    targets: ReadonlyArray<{ nodeId: string; destination: string | null }>;
  }>,
  menuKey: string,
  nodeId: string,
): string | null | undefined {
  return menus
    .find((menu) => menu.menuKey === menuKey && menu.locale === "en")
    ?.targets.find((target) => target.nodeId === nodeId)?.destination;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m05c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector!: Inspector;
  let server: Server | null = null;
  try {
    if (dialect === "sqlite") {
      const path = join(workDir, "m05c.sqlite");
      cleanupPaths.push(path);
      const setup = openSqliteDatabase(path);
      await setup.migrate();
      await bootstrapInstallation(setup);
      await setup.close();
      env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
      inspector = sqliteInspector(path);
    } else {
      const name = `svc_m05c_${process.pid}`;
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
    const claimToken = `m05c-claim-token-${dialect}-${process.pid}`;
    const serverEnv = {
      ...env,
      BETTER_AUTH_SECRET: `m05c-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    };
    server = await startServer(serverEnv, port);
    let base = server.baseUrl;
    const navPage = await req(base, "/admin/navigation");
    check(
      navPage.status === 200 && navPage.text.includes("Navigation menus"),
      "navigation admin page missing",
    );
    const sitePage = await req(base, "/admin/site");
    check(
      sitePage.status === 200 && sitePage.text.includes("Website releases"),
      "site admin page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 &&
        homePage.text.includes("/admin/navigation") &&
        homePage.text.includes("/admin/site"),
      "home navigation/site links missing",
    );
    const ownerEmail = `owner-m05c-${dialect}@example.test`;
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

    // Localized pages and released designs.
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

    // Header and footer menus both link to the about page.
    const menuRevisions = new Map<string, string>();
    for (const menuKey of ["header", "footer"] as const) {
      const menuSave = await req(base, "/api/v1/menus", {
        method: "POST",
        cookie: ownerCookie,
        body: { key: menuKey, locale: "en" },
      });
      check(menuSave.status === 201, `menu ${menuKey} failed: ${menuSave.text}`);
      const menu = menuResponseSchema.parse(menuSave.json).menu;
      const revSave = await req(base, `/api/v1/menus/${menu.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: null, tree: menuTree(), layout: menuKey === "header" ? "dropdown" : "bar" },
      });
      check(revSave.status === 201, `menu ${menuKey} revision failed: ${revSave.text}`);
      const revision = menuRevisionCreateResponseSchema.parse(revSave.json);
      check(revision.unresolved.length === 0, `menu ${menuKey} unresolved unexpectedly`);
      const published = await req(
        base,
        `/api/v1/menus/${menu.id}/revisions/${revision.revisionId}/publish`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(published.status === 200, `menu ${menuKey} publish failed: ${published.text}`);
      menuPublishResponseSchema.parse(published.json);
      menuRevisions.set(menuKey, revision.revisionId);
    }

    // Release 1: paths are /home /about /services; both menus target /about.
    const release1Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        baseGeneration: 0,
        revisionIds: [
          ...pages.map((page) => designRevisions.get(page.pageKey) ?? ""),
          ...["header", "footer"].map((menuKey) => menuRevisions.get(menuKey) ?? ""),
        ],
      },
    });
    check(release1Save.status === 201, `release1 failed: ${release1Save.text}`);
    const release1 = siteReleaseCreateResponseSchema.parse(release1Save.json);
    const release1Detail = siteReleaseDetailResponseSchema.parse(
      (await req(base, `/api/v1/site/releases/${release1.releaseId}`, { cookie: ownerCookie }))
        .json,
    );
    check(
      release1.state === "active" &&
        release1Detail.manifest?.pages.find((page) => page.pageKey === "about")?.path ===
          "/about" &&
        menuTargetDestinations(release1Detail.manifest?.menus ?? [], "header", "about") ===
          "/about" &&
        menuTargetDestinations(release1Detail.manifest?.menus ?? [], "footer", "about") ===
          "/about" &&
        release1Detail.manifest?.dependencies.some(
          (dependency) =>
            dependency.sourceKey === "local_path:en:/about" &&
            dependency.consumer === "menu:header:en",
        ) &&
        release1Detail.manifest?.dependencies.some(
          (dependency) =>
            dependency.sourceKey === "local_path:en:/about" &&
            dependency.consumer === "menu:footer:en",
        ),
      `release1 initial menus mismatch: ${JSON.stringify(release1Detail.manifest?.menus)}`,
    );
    async function readPublicPage(path: string) {
      const response = await req(
        base,
        `/api/v1/public/site/page?locale=en&path=${encodeURIComponent(path)}`,
      );
      check(response.status === 200, `public page ${path} failed: ${response.text}`);
      return sitePublicPageResponseSchema.parse(response.json);
    }
    const publicAbout1 = await readPublicPage("/about");
    check(
      publicAbout1.generation === 1 &&
        publicAbout1.releaseId === release1.releaseId &&
        pageTitle(publicAbout1.tree) === "About Page" &&
        menuTargetDestinations(publicAbout1.menus, "header", "about") === "/about" &&
        menuTargetDestinations(publicAbout1.menus, "footer", "about") === "/about",
      "release1 public about menus mismatch",
    );
    pass(
      `M05.C ${dialect}: release1 resolved header and footer subject targets to /about with local_path menu dependencies`,
    );

    // Rename about local path to /company; immutable release1/menu revision stay old.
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
    check(translationSaveResponseSchema.parse(renameSave.json).path === "/company", "rename path");
    const aboutMenu = menuListResponseSchema
      .parse((await req(base, "/api/v1/menus", { cookie: ownerCookie })).json)
      .menus.find((menu) => menu.key === "header");
    check(aboutMenu !== undefined, "header menu missing from list");
    const menuDetailAfterRename = menuDetailResponseSchema.parse(
      (await req(base, `/api/v1/menus/${aboutMenu.id}`, { cookie: ownerCookie })).json,
    );
    check(
      menuDetailAfterRename.headRevision?.targets.find((target) => target.nodeId === "about")
        ?.destination === "/about",
      "frozen menu revision changed destination before new site release",
    );
    const staleLiveAbout = await readPublicPage("/about");
    check(
      staleLiveAbout.generation === 1 &&
        pageTitle(staleLiveAbout.tree) === "About Page" &&
        menuTargetDestinations(staleLiveAbout.menus, "header", "about") === "/about" &&
        menuTargetDestinations(staleLiveAbout.menus, "footer", "about") === "/about",
      "live release1 was not frozen after page rename",
    );
    expectError(
      await req(base, "/api/v1/public/site/page?locale=en&path=/company"),
      404,
      "SITE_PAGE_NOT_FOUND",
    );

    // Release 2 only carries the about Studio revision; both menus must follow /company.
    const release2Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        baseGeneration: 1,
        revisionIds: [designRevisions.get("about") ?? ""],
      },
    });
    check(release2Save.status === 201, `release2 failed: ${release2Save.text}`);
    const release2 = siteReleaseCreateResponseSchema.parse(release2Save.json);
    const release2Detail = siteReleaseDetailResponseSchema.parse(
      (await req(base, `/api/v1/site/releases/${release2.releaseId}`, { cookie: ownerCookie }))
        .json,
    );
    const manifest2 = release2Detail.manifest;
    check(
      release2.state === "active" &&
        manifest2?.pages.find((page) => page.pageKey === "about")?.path === "/company" &&
        manifest2.pages.find((page) => page.pageKey === "about")?.designRevisionId ===
          designRevisions.get("about") &&
        !manifest2.routes.some((route) => route.locale === "en" && route.path === "/about") &&
        manifest2.routes.some((route) => route.locale === "en" && route.path === "/company") &&
        menuTargetDestinations(manifest2.menus, "header", "about") === "/company" &&
        menuTargetDestinations(manifest2.menus, "footer", "about") === "/company" &&
        menuTargetDestinations(manifest2.menus, "header", "home") === "/home" &&
        menuTargetDestinations(manifest2.menus, "footer", "services") === "/services" &&
        manifest2.dependencies.some(
          (dependency) =>
            dependency.sourceKey === "local_path:en:/company" &&
            dependency.consumer === "page:about:en",
        ) &&
        manifest2.dependencies.some(
          (dependency) =>
            dependency.sourceKey === "local_path:en:/company" &&
            dependency.consumer === "menu:header:en",
        ) &&
        manifest2.dependencies.some(
          (dependency) =>
            dependency.sourceKey === "local_path:en:/company" &&
            dependency.consumer === "menu:footer:en",
        ) &&
        !manifest2.dependencies.some(
          (dependency) => dependency.sourceKey === "local_path:en:/about",
        ),
      `release2 rename resolution mismatch: pages=${JSON.stringify(manifest2?.pages)} menus=${JSON.stringify(manifest2?.menus)} deps=${JSON.stringify(manifest2?.dependencies)}`,
    );
    const publicCompany2 = await readPublicPage("/company");
    const publicHome2 = await readPublicPage("/home");
    check(
      publicCompany2.generation === 2 &&
        publicCompany2.releaseId === release2.releaseId &&
        pageTitle(publicCompany2.tree) === "About Page" &&
        menuTargetDestinations(publicCompany2.menus, "header", "about") === "/company" &&
        menuTargetDestinations(publicCompany2.menus, "footer", "about") === "/company" &&
        menuTargetDestinations(publicHome2.menus, "header", "about") === "/company" &&
        menuTargetDestinations(publicHome2.menus, "footer", "about") === "/company" &&
        publicHome2.generation === 2,
      "release2 public menus did not resolve renamed path",
    );
    expectError(
      await req(base, "/api/v1/public/site/page?locale=en&path=/about"),
      404,
      "SITE_PAGE_NOT_FOUND",
    );
    pass(
      `M05.C ${dialect}: after /about was renamed to /company, one release2 preparation resolved both header and footer menus to /company across pages with only new local_path dependencies`,
    );

    // Rollback / reactivate prove immutable per-release resolution.
    const rollback = await req(base, `/api/v1/site/releases/${release1.releaseId}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 2 },
    });
    check(rollback.status === 200, `rollback failed: ${rollback.text}`);
    const rollbackBody = siteActivateResponseSchema.parse(rollback.json);
    const publicAboutRollback = await readPublicPage("/about");
    check(
      rollbackBody.generation === 3 &&
        rollbackBody.releaseId === release1.releaseId &&
        publicAboutRollback.generation === 3 &&
        menuTargetDestinations(publicAboutRollback.menus, "header", "about") === "/about" &&
        menuTargetDestinations(publicAboutRollback.menus, "footer", "about") === "/about",
      "rollback did not restore old menu paths",
    );
    expectError(
      await req(base, "/api/v1/public/site/page?locale=en&path=/company"),
      404,
      "SITE_PAGE_NOT_FOUND",
    );
    const reactivate = await req(base, `/api/v1/site/releases/${release2.releaseId}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 3 },
    });
    check(reactivate.status === 200, `reactivate failed: ${reactivate.text}`);
    const reactivateBody = siteActivateResponseSchema.parse(reactivate.json);
    const publicCompanyReactivate = await readPublicPage("/company");
    check(
      reactivateBody.generation === 4 &&
        reactivateBody.releaseId === release2.releaseId &&
        publicCompanyReactivate.generation === 4 &&
        menuTargetDestinations(publicCompanyReactivate.menus, "header", "about") === "/company" &&
        menuTargetDestinations(publicCompanyReactivate.menus, "footer", "about") === "/company",
      "reactivation did not restore new menu paths",
    );
    pass(
      `M05.C ${dialect}: rollback to release1 served /about with old /about header/footer links and reactivation of release2 served /company with both menus updated`,
    );

    // DB/audit/outbox invariants.
    const releaseRows = await inspector.query<{ id: string; state: string; manifest: unknown }>(
      "SELECT id, state, manifest FROM site_release ORDER BY created_at, id",
    );
    check(releaseRows.length === 2, `site_release count mismatch: ${releaseRows.length}`);
    const stored1 = parseJson(
      releaseRows.find((row) => row.id === release1.releaseId)?.manifest,
    ) as {
      pages?: Array<{ pageKey: string; path: string }>;
      menus?: Array<{
        menuKey: string;
        locale: string;
        targets: Array<{ nodeId: string; destination: string | null }>;
      }>;
      dependencies?: Array<{ sourceKey: string; consumer: string }>;
    };
    const stored2 = parseJson(
      releaseRows.find((row) => row.id === release2.releaseId)?.manifest,
    ) as typeof stored1;
    check(
      stored1.pages?.find((page) => page.pageKey === "about")?.path === "/about" &&
        menuTargetDestinations(stored1.menus ?? [], "header", "about") === "/about" &&
        menuTargetDestinations(stored1.menus ?? [], "footer", "about") === "/about" &&
        stored1.dependencies?.some(
          (dependency) =>
            dependency.sourceKey === "local_path:en:/about" &&
            dependency.consumer === "menu:header:en",
        ) &&
        stored2.pages?.find((page) => page.pageKey === "about")?.path === "/company" &&
        menuTargetDestinations(stored2.menus ?? [], "header", "about") === "/company" &&
        menuTargetDestinations(stored2.menus ?? [], "footer", "about") === "/company" &&
        stored2.dependencies?.some(
          (dependency) =>
            dependency.sourceKey === "local_path:en:/company" &&
            dependency.consumer === "menu:footer:en",
        ) &&
        !stored2.dependencies?.some(
          (dependency) => dependency.sourceKey === "local_path:en:/about",
        ),
      `stored release manifests mismatch: ${JSON.stringify({ stored1, stored2 })}`,
    );
    const siteAudits = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'site.published'",
    );
    const siteOutbox = await inspector.query<{
      aggregate_type: string;
      aggregate_id: string;
      stream_sequence: number | string;
      payload: unknown;
    }>(
      "SELECT aggregate_type, aggregate_id, stream_sequence, payload FROM outbox WHERE event_type = 'site.published' ORDER BY stream_sequence, id",
    );
    const outboxText = siteOutbox.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    check(
      Number(siteAudits[0]?.count) === 4 &&
        siteOutbox.length === 4 &&
        siteOutbox.every(
          (row, index) =>
            row.aggregate_type === "site" &&
            row.aggregate_id === "live" &&
            Number(row.stream_sequence) === index + 1 &&
            (parseJson(row.payload) as Record<string, unknown>).generation === index + 1,
        ) &&
        siteOutbox[0] &&
        (parseJson(siteOutbox[0].payload) as Record<string, unknown>).releaseId ===
          release1.releaseId &&
        (parseJson(siteOutbox[2]?.payload) as Record<string, unknown>).releaseId ===
          release1.releaseId &&
        (parseJson(siteOutbox[3]?.payload) as Record<string, unknown>).releaseId ===
          release2.releaseId &&
        !outboxText.includes("/company") &&
        !outboxText.includes("/about"),
      `site audit/outbox mismatch: audits=${JSON.stringify(siteAudits)} outbox=${outboxText}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 47, "schema level 47 not recorded");
    pass(
      `M05.C ${dialect}: stored release snapshots kept old/new menu destinations/dependencies, site.published outbox generations 1-4 and redaction plus schema 47 verified`,
    );

    // Restart persistence and final rollback.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const signInAgain = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signInAgain.status === 200, "restart sign-in failed");
    const ownerCookie2 = cookieHeader(signInAgain.response);
    const restartedCompany = await readPublicPage("/company");
    check(
      restartedCompany.generation === 4 &&
        pageTitle(restartedCompany.tree) === "About Page" &&
        menuTargetDestinations(restartedCompany.menus, "header", "about") === "/company" &&
        menuTargetDestinations(restartedCompany.menus, "footer", "about") === "/company",
      "restart lost release2 /company menu resolution",
    );
    const finalRollback = await req(base, `/api/v1/site/releases/${release1.releaseId}/activate`, {
      method: "POST",
      cookie: ownerCookie2,
      body: { baseGeneration: 4 },
    });
    check(finalRollback.status === 200, `final rollback failed: ${finalRollback.text}`);
    const finalRollbackBody = siteActivateResponseSchema.parse(finalRollback.json);
    const finalAbout = await readPublicPage("/about");
    check(
      finalRollbackBody.generation === 5 &&
        finalAbout.generation === 5 &&
        menuTargetDestinations(finalAbout.menus, "header", "about") === "/about" &&
        menuTargetDestinations(finalAbout.menus, "footer", "about") === "/about",
      "post-restart rollback did not restore old menu resolution",
    );
    expectError(
      await req(base, "/api/v1/public/site/page?locale=en&path=/company"),
      404,
      "SITE_PAGE_NOT_FOUND",
    );
    pass(
      `M05.C ${dialect}: after restart release2 still resolved /company in header/footer and rolling back to release1 restored /about links everywhere`,
    );
  } finally {
    if (server) await server.stop();
    await inspector?.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M05.C checks passed\n");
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
