#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  menuPublishResponseSchema,
  menuResponseSchema,
  menuRevisionCreateResponseSchema,
  seoApprovedOriginsResponseSchema,
  seoLinksResponseSchema,
  seoScanEnqueueResponseSchema,
  siteReleaseCreateResponseSchema,
  translationSaveResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M06B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function linkTree(title: string, links: ReadonlyArray<{ id: string; href: string }>) {
  return {
    schemaVersion: 1,
    root: {
      id: "root",
      type: "page",
      props: { title },
      children: [
        {
          id: "sec-links",
          type: "section",
          props: { title: "Links" },
          children: links.map((link) => ({
            id: link.id,
            type: "button",
            props: { label: link.id, href: link.href },
            children: [],
          })),
        },
      ],
    },
  };
}

async function startTestHttpServer(
  onRequest: (url: URL) => number,
): Promise<{ url: string; close(): Promise<void> }> {
  const server = createHttpServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const status = onRequest(url);
    response.writeHead(status, { "content-type": "text/plain" });
    response.end(status === 200 ? "ok" : "missing");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m06b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const okHits: string[] = [];
  const okServer = await startTestHttpServer((url) => {
    okHits.push(`${url.pathname}${url.search}`);
    return url.pathname === "/missing" ? 404 : 200;
  });
  const unapprovedHits: string[] = [];
  const unapprovedServer = await startTestHttpServer((url) => {
    unapprovedHits.push(url.pathname);
    return 200;
  });
  const closedPort = await freePort();
  const okOrigin = okServer.url;
  const downOrigin = `http://127.0.0.1:${closedPort}`;
  const unapprovedOrigin = unapprovedServer.url;
  const approvedOk = `${okOrigin}/ok`;
  const approvedMissing = `${okOrigin}/missing`;
  const approvedDown = `${downOrigin}/down`;
  const unapprovedUrl = `${unapprovedOrigin}/never`;

  let env: Record<string, string>;
  let inspector!: Inspector;
  let server: Server | null = null;
  try {
    if (dialect === "sqlite") {
      const path = join(workDir, "m06b.sqlite");
      cleanupPaths.push(path);
      const setup = openSqliteDatabase(path);
      await setup.migrate();
      await bootstrapInstallation(setup);
      await setup.close();
      env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
      inspector = sqliteInspector(path);
    } else {
      const name = `svc_m06b_${process.pid}`;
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
    const claimToken = `m06b-claim-token-${dialect}-${process.pid}`;
    const serverEnv = {
      ...env,
      BETTER_AUTH_SECRET: `m06b-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    };
    server = await startServer(serverEnv, port);
    let base = server.baseUrl;
    const seoPage = await req(base, "/admin/seo");
    check(
      seoPage.status === 200 &&
        seoPage.text.includes("Search and link previews") &&
        seoPage.text.includes("bounded external destinations and link findings"),
      "SEO admin page loading capability text missing",
    );
    const homePage = await req(base, "/");
    check(homePage.status === 200 && homePage.text.includes("/admin/seo"), "home SEO link missing");
    const ownerEmail = `owner-m06b-${dialect}@example.test`;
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
      body: { email: `staff-m06b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/seo/destinations"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/seo/destinations", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/seo/destinations", {
        method: "PUT",
        cookie: staffCookie,
        body: { origins: [okOrigin] },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(await req(base, "/api/v1/seo/links"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/seo/links", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/seo/scans", { method: "POST", body: {} }),
      401,
      "UNAUTHENTICATED",
    );

    // Localized page sources and released designs with internal/external links.
    const pages = [
      { pageKey: "home", path: "/home", title: "Home" },
      { pageKey: "about", path: "/about", title: "About" },
      { pageKey: "private", path: "/private", title: "Private" },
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
      const translated = await req(
        base,
        `/api/v1/translations/${encodeURIComponent(page.pageKey)}/en`,
        {
          method: "PUT",
          cookie: ownerCookie,
          body: { sourceVersion: 1, fields: { heading: page.title }, path: page.path },
        },
      );
      check(translated.status === 200, `translation ${page.pageKey} failed: ${translated.text}`);
      translationSaveResponseSchema.parse(translated.json);
    }
    async function createReleasedRevision(pageKey: string, tree: unknown): Promise<string> {
      const designSave = await req(base, "/api/v1/designs", {
        method: "POST",
        cookie: ownerCookie,
        body: { pageKey, locale: "en" },
      });
      check(designSave.status === 201, `design ${pageKey} failed: ${designSave.text}`);
      const designId = designResponseSchema.parse(designSave.json).design.id;
      const revisionSave = await req(base, `/api/v1/designs/${designId}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: null, tree },
      });
      check(revisionSave.status === 201, `revision ${pageKey} failed: ${revisionSave.text}`);
      const revisionId = designRevisionCreateResponseSchema.parse(revisionSave.json).revisionId;
      const released = await req(
        base,
        `/api/v1/designs/${designId}/revisions/${revisionId}/release`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(released.status === 200, `release studio ${revisionId} failed: ${released.text}`);
      designReleaseResponseSchema.parse(released.json);
      return revisionId;
    }
    const boundedLinks = Array.from({ length: 21 }, (_, index) => ({
      id: `home-bounded-${index + 1}`,
      href: `${okOrigin}/ok?bounded=${index + 1}`,
    }));
    const homeRevisionId = await createReleasedRevision(
      "home",
      linkTree("Home", [
        { id: "home-about", href: "/about" },
        { id: "home-missing-1", href: "/missing" },
        { id: "home-missing-2", href: "/missing" },
        { id: "home-old-about", href: "/old-about" },
        { id: "home-private", href: "/private" },
        { id: "home-ok", href: approvedOk },
        { id: "home-missing-ext", href: approvedMissing },
        { id: "home-down", href: approvedDown },
        { id: "home-unapproved", href: unapprovedUrl },
        { id: "home-unsafe", href: "javascript:alert(1)" },
        { id: "home-mail", href: "mailto:hello@example.test" },
        ...boundedLinks,
      ]),
    );
    const aboutRevisionId = await createReleasedRevision(
      "about",
      linkTree("About", [
        { id: "about-missing", href: "/missing" },
        { id: "about-ok", href: approvedOk },
      ]),
    );
    const privateRevisionId = await createReleasedRevision("private", linkTree("Private", []));

    const menuSave = await req(base, "/api/v1/menus", {
      method: "POST",
      cookie: ownerCookie,
      body: { key: "header", locale: "en" },
    });
    check(menuSave.status === 201, `menu create failed: ${menuSave.text}`);
    const menu = menuResponseSchema.parse(menuSave.json).menu;
    const menuTree = {
      items: [
        { id: "m-home", label: "Home", target: { kind: "subject", subject: "home" }, children: [] },
        {
          id: "m-about",
          label: "About",
          target: { kind: "subject", subject: "about" },
          children: [],
        },
        {
          id: "m-ok",
          label: "Approved",
          target: { kind: "external", url: approvedOk },
          children: [],
        },
        {
          id: "m-unapproved",
          label: "Outside",
          target: { kind: "external", url: unapprovedUrl },
          children: [],
        },
      ],
    };
    const menuRevSave = await req(base, `/api/v1/menus/${menu.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: menuTree, layout: "dropdown" },
    });
    check(menuRevSave.status === 201, `menu revision failed: ${menuRevSave.text}`);
    const menuRevision = menuRevisionCreateResponseSchema.parse(menuRevSave.json);
    check(menuRevision.unresolved.length === 0, "menu targets unexpectedly unresolved");
    const menuPublish = await req(
      base,
      `/api/v1/menus/${menu.id}/revisions/${menuRevision.revisionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(menuPublish.status === 200, `menu publish failed: ${menuPublish.text}`);
    menuPublishResponseSchema.parse(menuPublish.json);

    const releaseSave = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        baseGeneration: 0,
        revisionIds: [homeRevisionId, aboutRevisionId, privateRevisionId, menuRevision.revisionId],
        redirects: [{ locale: "en", from: "/old-about", to: "/about" }],
      },
    });
    check(releaseSave.status === 201, `release create failed: ${releaseSave.text}`);
    const release = siteReleaseCreateResponseSchema.parse(releaseSave.json);
    check(release.state === "active", "release not active");

    // Destination allowlist validation and save.
    const initialOrigins = seoApprovedOriginsResponseSchema.parse(
      (await req(base, "/api/v1/seo/destinations", { cookie: ownerCookie })).json,
    );
    check(
      initialOrigins.origins.length === 0 && initialOrigins.maxExternalChecks === 20,
      `initial destinations mismatch: ${JSON.stringify(initialOrigins)}`,
    );
    expectError(
      await req(base, "/api/v1/seo/destinations", {
        method: "PUT",
        cookie: ownerCookie,
        body: { origins: ["https://example.test/path"] },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/seo/destinations", {
        method: "PUT",
        cookie: ownerCookie,
        body: { origins: ["ftp://example.test"] },
      }),
      400,
      "INVALID_REQUEST",
    );
    const savedOrigins = seoApprovedOriginsResponseSchema.parse(
      (
        await req(base, "/api/v1/seo/destinations", {
          method: "PUT",
          cookie: ownerCookie,
          body: { origins: [downOrigin, okOrigin, `${okOrigin}/`] },
        })
      ).json,
    );
    check(
      savedOrigins.origins.length === 2 &&
        savedOrigins.origins.includes(okOrigin) &&
        savedOrigins.origins.includes(downOrigin) &&
        savedOrigins.maxExternalChecks === 20,
      `saved destinations mismatch: ${JSON.stringify(savedOrigins)}`,
    );

    // Scan 1: internal rules, bounded approved external checks and unapproved no-fetch.
    const scan1Res = await req(base, "/api/v1/seo/scans", {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(scan1Res.status === 201, `scan1 enqueue failed: ${scan1Res.text}`);
    const scan1 = seoScanEnqueueResponseSchema.parse(scan1Res.json);
    check(scan1.releaseId === release.releaseId, "scan1 release mismatch");
    await runWorker(env);
    const links1 = seoLinksResponseSchema.parse(
      (await req(base, "/api/v1/seo/links", { cookie: ownerCookie })).json,
    );
    check(
      links1.releaseId === release.releaseId &&
        links1.generation === 1 &&
        links1.latestScanId === scan1.scanId &&
        links1.latestCheckedAt !== null &&
        links1.findings.length === 36 &&
        links1.summary.totalLinks === 36 &&
        links1.summary.ok === 24 &&
        links1.summary.redirected === 1 &&
        links1.summary.brokenInternal === 2 &&
        links1.summary.brokenExternal === 1 &&
        links1.summary.unreachableExternal === 1 &&
        links1.summary.unapprovedExternal === 2 &&
        links1.summary.unsafeTarget === 1 &&
        links1.summary.notChecked === 4,
      `scan1 summary mismatch: ${JSON.stringify(links1.summary)}`,
    );
    const missingTarget = links1.issueTargets.find(
      (target) => target.target === "/missing" && target.result === "broken_internal",
    );
    check(
      missingTarget !== undefined &&
        missingTarget.referringPages.length === 2 &&
        missingTarget.referringPages.some(
          (page) =>
            page.sourceUrl === "en:/home" &&
            page.sourcePageKey === "home" &&
            page.nodeIds.length === 2 &&
            page.nodeIds.includes("home-missing-1") &&
            page.nodeIds.includes("home-missing-2"),
        ) &&
        missingTarget.referringPages.some(
          (page) => page.sourceUrl === "en:/about" && page.sourcePageKey === "about",
        ),
      `dead target referring pages mismatch: ${JSON.stringify(missingTarget)}`,
    );
    const redirectedFinding = links1.findings.find((finding) => finding.target === "/old-about");
    const privateFinding = links1.findings.find((finding) => finding.target === "/private");
    const brokenExternal = links1.findings.find((finding) => finding.target === approvedMissing);
    const unreachable = links1.findings.find((finding) => finding.target === approvedDown);
    const unapproved = links1.findings.filter(
      (finding) => finding.target === unapprovedUrl && finding.result === "unapproved_external",
    );
    const unsafe = links1.findings.find((finding) => finding.target === "javascript:alert(1)");
    const boundedFindings = links1.findings.filter((finding) =>
      finding.target.includes("?bounded="),
    );
    check(
      redirectedFinding?.result === "redirected" &&
        redirectedFinding.resolvedPath === "/about" &&
        privateFinding?.result === "ok" &&
        brokenExternal?.result === "broken_external" &&
        brokenExternal.linkKind === "external" &&
        (brokenExternal.detail as Record<string, unknown> | null)?.httpStatus === 404 &&
        unreachable?.result === "unreachable_external" &&
        unreachable.detail !== null &&
        unsafe?.result === "unsafe_target" &&
        unsafe.detail !== null &&
        unapproved.length === 2 &&
        unapproved.some((finding) => finding.sourceKind === "menu") &&
        boundedFindings.length === 21 &&
        boundedFindings.filter((finding) => finding.result === "ok").length === 17 &&
        boundedFindings.filter((finding) => finding.result === "not_checked").length === 4 &&
        links1.findings.every((finding) => finding.target !== "mailto:hello@example.test"),
      `scan1 findings mismatch: ${JSON.stringify(links1.findings)}`,
    );
    const okHitCount = okHits.filter((path) => path.startsWith("/ok")).length;
    const missingHitCount = okHits.filter((path) => path === "/missing").length;
    check(
      okHitCount === 18 &&
        missingHitCount === 1 &&
        okHits.length === 19 &&
        unapprovedHits.length === 0,
      `external check boundary/requests mismatch: okHits=${okHitCount} missingHits=${missingHitCount} total=${okHits.length} unapproved=${unapprovedHits.length}`,
    );
    pass(
      `M06.B ${dialect}: scan linked pages and menus, grouped dead /missing under home and about, distinguished 404 broken external from unreachable/network and unapproved targets, skipped mailto, bounded approved checks to 20 unique URLs and never fetched unapproved origins`,
    );

    // Clear allowlist: revocation keeps local diagnostics working without external fetches.
    const cleared = seoApprovedOriginsResponseSchema.parse(
      (
        await req(base, "/api/v1/seo/destinations", {
          method: "PUT",
          cookie: ownerCookie,
          body: { origins: [] },
        })
      ).json,
    );
    check(cleared.origins.length === 0, "destinations not cleared");
    const scan2Res = await req(base, "/api/v1/seo/scans", {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(scan2Res.status === 201, `scan2 enqueue failed: ${scan2Res.text}`);
    const scan2 = seoScanEnqueueResponseSchema.parse(scan2Res.json);
    await runWorker(env);
    const links2 = seoLinksResponseSchema.parse(
      (await req(base, "/api/v1/seo/links", { cookie: ownerCookie })).json,
    );
    check(
      links2.latestScanId === scan2.scanId &&
        links2.findings.length === 36 &&
        links2.summary.ok === 4 &&
        links2.summary.redirected === 1 &&
        links2.summary.brokenInternal === 2 &&
        links2.summary.brokenExternal === 0 &&
        links2.summary.unreachableExternal === 0 &&
        links2.summary.unapprovedExternal === 28 &&
        links2.summary.unsafeTarget === 1 &&
        links2.summary.notChecked === 0 &&
        links2.issueTargets.some(
          (target) =>
            target.target === "/missing" &&
            target.result === "broken_internal" &&
            target.referringPages.length === 2,
        ) &&
        okHits.length === 19 &&
        unapprovedHits.length === 0,
      `scan2/revoked destinations mismatch: summary=${JSON.stringify(links2.summary)} hits=${okHits.length}/${unapprovedHits.length}`,
    );
    pass(
      `M06.B ${dialect}: clearing approved destinations left internal link diagnostics and referring pages intact while all 28 external findings became unapproved with zero outbound requests`,
    );

    // Audit/outbox/DB/persistence evidence.
    const originRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM seo_approved_origin",
    );
    const findingRows = await inspector.query<{ scan_id: string; count: number | string }>(
      "SELECT scan_id, COUNT(*) AS count FROM seo_link_finding GROUP BY scan_id ORDER BY scan_id",
    );
    const scanRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM seo_scan",
    );
    check(
      Number(originRows[0]?.count) === 0 &&
        findingRows.length === 2 &&
        Number(findingRows[0]?.count) === 36 &&
        Number(findingRows[1]?.count) === 36 &&
        Number(scanRows[0]?.count) === 8,
      `DB counts mismatch: origins=${JSON.stringify(originRows)} findings=${JSON.stringify(findingRows)} scans=${JSON.stringify(scanRows)}`,
    );
    const auditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'seo.%' ORDER BY action, id",
    );
    const scannedAudits = auditRows.filter((row) => row.action === "seo.scanned");
    const destinationAudits = auditRows.filter((row) => row.action === "seo.destinations.updated");
    const auditText = auditRows
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      scannedAudits.length === 2 &&
        destinationAudits.length === 2 &&
        auditText.includes("linkCount") &&
        auditText.includes("linkIssueCount") &&
        auditText.includes("externalCheckCount") &&
        !auditText.includes("Home") &&
        !auditText.includes("About") &&
        !auditText.includes(approvedOk) &&
        !auditText.includes("/missing") &&
        !auditText.includes("javascript"),
      `SEO link audit mismatch: ${auditText.slice(0, 400)}`,
    );
    const outboxRows = await inspector.query<{
      event_type: string;
      aggregate_id: string;
      payload: unknown;
    }>(
      "SELECT event_type, aggregate_id, payload FROM outbox WHERE event_type = 'seo.scanned' ORDER BY id",
    );
    const outboxText = outboxRows.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    check(
      outboxRows.length === 2 &&
        outboxRows.every((row) => {
          const payload = parseJson(row.payload) as Record<string, unknown>;
          return (
            payload.scanId === row.aggregate_id &&
            payload.releaseId === release.releaseId &&
            payload.linkCount === 36 &&
            typeof payload.linkIssueCount === "number"
          );
        }) &&
        !outboxText.includes(approvedOk) &&
        !outboxText.includes("/missing") &&
        !outboxText.includes("javascript"),
      `SEO link outbox mismatch: ${outboxText.slice(0, 400)}`,
    );
    pass(
      `M06.B ${dialect}: 36 findings per scan persisted with zero approved origins, 8 route scan rows, redacted seo.scanned/destinations audit and outbox payloads verified`,
    );

    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 81, "schema level 81 not recorded");

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedLinks = seoLinksResponseSchema.parse(
      (await req(base, "/api/v1/seo/links", { cookie: ownerCookie })).json,
    );
    const reloadedOrigins = seoApprovedOriginsResponseSchema.parse(
      (await req(base, "/api/v1/seo/destinations", { cookie: ownerCookie })).json,
    );
    check(
      reloadedLinks.latestScanId === scan2.scanId &&
        reloadedLinks.findings.length === 36 &&
        reloadedLinks.summary.unapprovedExternal === 28 &&
        reloadedOrigins.origins.length === 0 &&
        okHits.length === 19 &&
        unapprovedHits.length === 0,
      "M06.B link findings, destinations and scan results did not persist after restart",
    );
    pass(
      `M06.B ${dialect}: link findings, referring pages, cleared destinations and schema 81 persisted after restart`,
    );
  } finally {
    if (server) await server.stop();
    await inspector?.close();
    await okServer.close();
    await unapprovedServer.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M06.B checks passed\n");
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
