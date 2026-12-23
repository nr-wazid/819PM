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
  publicSiteErrorResponseSchema,
  siteErrorListResponseSchema,
  siteErrorResponseSchema,
  sitePageResponseSchema,
  sitePublicPageResponseSchema,
  sitePublicRedirectResponseSchema,
  siteRefreshResponseSchema,
  siteReleaseCreateResponseSchema,
  siteReleaseDetailResponseSchema,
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
  process.env.M01C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
          children: [
            {
              id: "card-1",
              type: "card",
              props: { title },
              children: [],
            },
          ],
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
  const card = cards[0];
  if (!card) return null;
  return (card.props as Record<string, string>).title ?? null;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m01c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerHandle: DatabaseHandle;
  if (dialect === "sqlite") {
    const path = join(workDir, "m01c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    workerHandle = openSqliteDatabase(path);
  } else {
    const name = `svc_m01c_${process.pid}`;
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
  const claimToken = `m01c-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m01c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  const silentLogger = createWorkerLogger({ level: "silent" });
  const runWorkerAt = async (now: number) =>
    runDueJobsOnce(workerHandle, {
      workerId: `w-m01c-${now}`,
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

    const pages = [
      { subject: "home", paths: { en: "/home", fr: "/accueil" } },
      { subject: "services", paths: { en: "/services/:slug", fr: "/prestations/:slug" } },
      { subject: "private", paths: { en: "/private" } },
      { subject: "bad", paths: { en: "/bad/:slug/:slug" } },
    ] as const;
    for (const page of pages) {
      const source = await req(base, `/api/v1/translation-sources/${page.subject}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields: { heading: page.subject }, requiredFields: [] },
      });
      check(source.status === 200, `source ${page.subject} failed: ${source.text}`);
      for (const [locale, enPath] of Object.entries(page.paths)) {
        const saved = await req(base, `/api/v1/translations/${page.subject}/${locale}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { sourceVersion: 1, fields: {}, path: enPath },
        });
        check(saved.status === 200, `path ${page.subject}/${locale} failed: ${saved.text}`);
      }
    }

    const designs = new Map<string, string>();
    for (const [pageKey, locale] of [
      ["home", "en"],
      ["home", "fr"],
      ["services", "en"],
      ["services", "fr"],
      ["private", "en"],
      ["bad", "en"],
    ] as const) {
      const design = designResponseSchema.parse(
        (
          await req(base, "/api/v1/designs", {
            method: "POST",
            cookie: ownerCookie,
            body: { pageKey, locale },
          })
        ).json,
      ).design;
      designs.set(`${pageKey}:${locale}`, design.id);
    }
    const saveAndRelease = async (designId: string, title: string) => {
      const saved = designRevisionCreateResponseSchema.parse(
        (
          await req(base, `/api/v1/designs/${designId}/revisions`, {
            method: "POST",
            cookie: ownerCookie,
            body: { base: null, tree: pageTree(title) },
          })
        ).json,
      );
      const released = await req(
        base,
        `/api/v1/designs/${designId}/revisions/${saved.revisionId}/release`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(released.status === 200, `release design ${title} failed: ${released.text}`);
      designReleaseResponseSchema.parse(released.json);
      return saved.revisionId;
    };
    const homeEn = await saveAndRelease(designs.get("home:en")!, "Home EN");
    const homeFr = await saveAndRelease(designs.get("home:fr")!, "Accueil FR");
    const servicesEn = await saveAndRelease(designs.get("services:en")!, "Services EN");
    const servicesFr = await saveAndRelease(designs.get("services:fr")!, "Prestations FR");
    const privateEn = await saveAndRelease(designs.get("private:en")!, "Private EN");
    const badEn = await saveAndRelease(designs.get("bad:en")!, "Bad Dynamic");

    const redirects = [
      { locale: "en", from: "/old-home", to: "/home" },
      { locale: "en", from: "/old-home-2", to: "/old-home" },
      { locale: "fr", from: "/ancien", to: "/accueil" },
    ];
    const p1 = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        baseGeneration: 0,
        revisionIds: [homeEn, homeFr, servicesEn, servicesFr, privateEn],
        redirects,
      },
    });
    check(p1.status === 201, `release1 failed: ${p1.text}`);
    const release1 = siteReleaseCreateResponseSchema.parse(p1.json);
    check(release1.state === "active", "release1 not active");

    const invalidDynamic = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 1, revisionIds: [badEn] },
    });
    check(
      invalidDynamic.status === 201,
      `invalid dynamic release response: ${invalidDynamic.text}`,
    );
    const invalidDynamicBody = siteReleaseCreateResponseSchema.parse(invalidDynamic.json);
    const invalidDynamicDetail = siteReleaseDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/site/releases/${invalidDynamicBody.releaseId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      invalidDynamicBody.state === "failed" &&
        invalidDynamicDetail.release.failureCode === "invalid_dynamic_route",
      `invalid dynamic route failure mismatch: ${JSON.stringify(invalidDynamicDetail.release)}`,
    );
    const loopRelease = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        baseGeneration: 1,
        revisionIds: [homeEn],
        redirects: [
          { locale: "en", from: "/loop-a", to: "/loop-b" },
          { locale: "en", from: "/loop-b", to: "/loop-a" },
        ],
      },
    });
    check(loopRelease.status === 201, `loop release response: ${loopRelease.text}`);
    const loopBody = siteReleaseCreateResponseSchema.parse(loopRelease.json);
    check(loopBody.state === "failed", "redirect loop release must fail preparation");
    const loopDetail = siteReleaseDetailResponseSchema.parse(
      (await req(base, `/api/v1/site/releases/${loopBody.releaseId}`, { cookie: ownerCookie }))
        .json,
    );
    check(loopDetail.release.failureCode === "route_loop", "redirect loop failure code mismatch");

    // Localized dynamic routes.
    const dynamicEn = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/services/coffee")).json,
    );
    const dynamicFr = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=fr&path=/prestations/cafe")).json,
    );
    check(
      dynamicEn.pageKey === "services" &&
        dynamicEn.path === "/services/coffee" &&
        dynamicEn.routePattern === "/services/:slug" &&
        dynamicEn.routeParams.slug === "coffee" &&
        pageTitle(dynamicEn.tree) === "Services EN" &&
        dynamicFr.locale === "fr" &&
        dynamicFr.pageKey === "services" &&
        dynamicFr.path === "/prestations/cafe" &&
        dynamicFr.routePattern === "/prestations/:slug" &&
        dynamicFr.routeParams.slug === "cafe" &&
        pageTitle(dynamicFr.tree) === "Prestations FR",
      `localized dynamic routes mismatch: ${JSON.stringify({ dynamicEn, dynamicFr })}`,
    );
    expectError(
      await req(base, "/api/v1/public/site/page?locale=en&path=/services/coffee/extra"),
      404,
      "SITE_PAGE_NOT_FOUND",
    );

    // Canonical redirects and chain follow-through.
    const redirect1 = await req(base, "/api/v1/public/site/page?locale=en&path=/old-home");
    check(
      redirect1.status === 308 && redirect1.response.headers.get("location") === "/home",
      `canonical redirect status/location mismatch: ${redirect1.status} ${redirect1.text}`,
    );
    const redirect1Body = sitePublicRedirectResponseSchema.parse(redirect1.json);
    check(
      redirect1Body.redirect.from === "/old-home" &&
        redirect1Body.redirect.targetPath === "/home" &&
        redirect1Body.redirect.canonical === true,
      "canonical redirect body mismatch",
    );
    const followed = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      followed.pageKey === "home" && pageTitle(followed.tree) === "Home EN",
      "redirect follow failed",
    );
    const chainRedirect = await req(base, "/api/v1/public/site/page?locale=en&path=/old-home-2");
    check(
      chainRedirect.status === 308 &&
        chainRedirect.response.headers.get("location") === "/home" &&
        sitePublicRedirectResponseSchema.parse(chainRedirect.json).redirect.targetPath === "/home",
      "redirect chain did not resolve canonical target",
    );
    const frRedirect = await req(base, "/api/v1/public/site/page?locale=fr&path=/ancien");
    check(
      frRedirect.status === 308 &&
        frRedirect.response.headers.get("location") === "/accueil" &&
        sitePublicRedirectResponseSchema.parse(frRedirect.json).redirect.locale === "fr",
      "localized canonical redirect mismatch",
    );
    pass(
      `M01.C ${dialect}: localized dynamic routes matched params and canonical redirects/chains resolved without loops; invalid dynamic/loop releases failed`,
    );

    // Password access configuration and refusal without password config.
    const protectPrivate = await req(base, "/api/v1/site/pages/private", {
      method: "PUT",
      cookie: ownerCookie,
      body: { access: "protected" },
    });
    check(protectPrivate.status === 200, `protect private failed: ${protectPrivate.text}`);
    const secureNoPassword = await req(base, "/api/v1/site/pages/secure", {
      method: "PUT",
      cookie: ownerCookie,
      body: { access: "password" },
    });
    expectError(secureNoPassword, 400, "INVALID_REQUEST");
    const secureRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM site_page WHERE key = 'secure'",
    );
    check(Number(secureRows[0]?.count) === 0, "password page without password was stored");
    const passwordPageResponse = await req(base, "/api/v1/site/pages/services", {
      method: "PUT",
      cookie: ownerCookie,
      body: { access: "password", password: "brewing-secret" },
    });
    check(
      passwordPageResponse.status === 200,
      `password page failed: ${passwordPageResponse.text}`,
    );
    const passwordPage = sitePageResponseSchema.parse(passwordPageResponse.json).page;
    check(
      passwordPage.access === "password" &&
        passwordPage.hasPassword === true &&
        !passwordPageResponse.text.includes("brewing-secret") &&
        !passwordPageResponse.text.includes("scrypt$"),
      "password page response mismatch or leaked hash",
    );
    const pagePasswordRow = await inspector.query<{ password_hash: string }>(
      "SELECT password_hash FROM site_page WHERE key = 'services'",
    );
    check(
      pagePasswordRow[0]?.password_hash.startsWith("scrypt$") === true &&
        !pagePasswordRow[0]?.password_hash.includes("brewing-secret"),
      "password hash not stored correctly",
    );

    const p2 = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        baseGeneration: 1,
        revisionIds: [homeEn, homeFr, servicesEn, servicesFr, privateEn],
        redirects,
      },
    });
    check(p2.status === 201, `release2 failed: ${p2.text}`);
    const release2 = siteReleaseCreateResponseSchema.parse(p2.json);
    const live2 = siteReleaseDetailResponseSchema.parse(
      (await req(base, `/api/v1/site/releases/${release2.releaseId}`, { cookie: ownerCookie }))
        .json,
    );
    const servicesPageManifest = live2.manifest?.pages.find(
      (page) => page.pageKey === "services" && page.locale === "en",
    );
    check(
      release2.state === "active" &&
        servicesPageManifest?.access === "password" &&
        typeof servicesPageManifest.passwordHash === "string" &&
        servicesPageManifest.passwordHash.startsWith("scrypt$") &&
        live2.manifest?.pages.find((page) => page.pageKey === "private")?.access === "protected",
      "release2 protected/password manifest mismatch",
    );

    const noPassword = await req(base, "/api/v1/public/site/page?locale=en&path=/services/coffee");
    expectError(noPassword, 401, "SITE_PAGE_PASSWORD_REQUIRED");
    check(
      noPassword.response.headers.get("www-authenticate") === "SitePassword",
      "password challenge header missing",
    );
    const wrongPassword = await req(
      base,
      "/api/v1/public/site/page?locale=en&path=/services/coffee",
      {
        headers: { "x-site-password": "wrong-password" },
      },
    );
    expectError(wrongPassword, 401, "SITE_PAGE_PASSWORD_REQUIRED");
    const correctPassword = await req(
      base,
      "/api/v1/public/site/page?locale=en&path=/services/coffee",
      { headers: { "x-site-password": "brewing-secret" } },
    );
    check(correctPassword.status === 200, `correct password failed: ${correctPassword.text}`);
    const unlockedPage = sitePublicPageResponseSchema.parse(correctPassword.json);
    check(
      unlockedPage.access === "password" &&
        unlockedPage.routeParams.slug === "coffee" &&
        pageTitle(unlockedPage.tree) === "Services EN" &&
        !correctPassword.text.includes("brewing-secret") &&
        !correctPassword.text.includes("scrypt$"),
      "password unlocked page mismatch or leaked hash",
    );
    const frUnlocked = sitePublicPageResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/page?locale=fr&path=/prestations/cafe", {
          headers: { "x-site-password": "brewing-secret" },
        })
      ).json,
    );
    check(
      frUnlocked.routeParams.slug === "cafe" && frUnlocked.access === "password",
      "fr password page mismatch",
    );

    // Protected page cannot be served from a warmed cache to unauthenticated callers.
    const warmBefore = await req(base, "/api/v1/public/site/page?locale=en&path=/private");
    expectError(warmBefore, 401, "UNAUTHENTICATED");
    check(
      warmBefore.response.headers.get("cache-control") === "no-store",
      "protected page response must be no-store",
    );
    const ownerPrivate = await req(base, "/api/v1/public/site/page?locale=en&path=/private", {
      cookie: ownerCookie,
    });
    check(ownerPrivate.status === 200, `owner private page failed: ${ownerPrivate.text}`);
    const ownerPrivateBody = sitePublicPageResponseSchema.parse(ownerPrivate.json);
    check(
      ownerPrivateBody.access === "protected" && pageTitle(ownerPrivateBody.tree) === "Private EN",
      "protected owner page mismatch",
    );
    const warmAfter = await req(base, "/api/v1/public/site/page?locale=en&path=/private");
    expectError(warmAfter, 401, "UNAUTHENTICATED");
    check(
      warmAfter.response.headers.get("cache-control") === "no-store" &&
        !warmAfter.text.includes("Private EN") &&
        !warmAfter.text.includes("Style"),
      "warmed protected page leaked to unauthenticated caller",
    );
    pass(
      `M01.C ${dialect}: password access required hashed secret and protected page stayed 401 before/after authenticated warm`,
    );

    // Custom errors and missing-page layout.
    const defaultError = publicSiteErrorResponseSchema.parse(
      (await req(base, "/api/v1/public/site/error?status=404")).json,
    );
    check(
      defaultError.configured === false &&
        defaultError.layoutKey === "default" &&
        defaultError.layouts.includes("default"),
      "default custom error projection mismatch",
    );
    expectError(await req(base, "/api/v1/public/site/error?status=418"), 400, "INVALID_REQUEST");
    expectError(
      await req(base, "/api/v1/site/errors/418", {
        method: "PUT",
        cookie: ownerCookie,
        body: { title: "Bad", message: "Bad" },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/site/errors/404", {
        method: "PUT",
        cookie: ownerCookie,
        body: { title: "Bad", message: "Bad", layoutKey: "missing-layout" },
      }),
      400,
      "INVALID_REQUEST",
    );
    const errorSet = await req(base, "/api/v1/site/errors/404", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        title: "Lost page",
        message: "This page went wandering.",
        layoutKey: "minimal",
      },
    });
    check(errorSet.status === 200, `custom error save failed: ${errorSet.text}`);
    const savedError = siteErrorResponseSchema.parse(errorSet.json).error;
    check(
      savedError.status === 404 &&
        savedError.title === "Lost page" &&
        savedError.message === "This page went wandering." &&
        savedError.layoutKey === "minimal" &&
        savedError.revision === 1,
      "custom error save mismatch",
    );
    const errorList = siteErrorListResponseSchema.parse(
      (await req(base, "/api/v1/site/errors", { cookie: ownerCookie })).json,
    );
    check(
      errorList.errors.length === 1 && errorList.errors[0]?.status === 404,
      "error list mismatch",
    );
    const publicCustomError = publicSiteErrorResponseSchema.parse(
      (await req(base, "/api/v1/public/site/error?status=404")).json,
    );
    check(
      publicCustomError.configured === true &&
        publicCustomError.title === "Lost page" &&
        publicCustomError.message === "This page went wandering." &&
        publicCustomError.layoutKey === "minimal" &&
        publicCustomError.layouts.includes("minimal"),
      "public custom error projection mismatch",
    );
    const default500 = publicSiteErrorResponseSchema.parse(
      (await req(base, "/api/v1/public/site/error?status=500")).json,
    );
    check(
      default500.configured === false && default500.status === 500,
      "default 500 error mismatch",
    );
    const customMissing = await req(
      base,
      "/api/v1/public/site/page?locale=en&path=/does-not-exist",
    );
    const customMissingBody = expectError(customMissing, 404, "SITE_PAGE_NOT_FOUND");
    check(
      customMissingBody.message.includes("Lost page") &&
        customMissingBody.message.includes("went wandering") &&
        customMissing.response.headers.get("x-site-error") === "custom" &&
        customMissing.response.headers.get("x-site-error-layout") === "minimal",
      "custom missing-page response did not apply custom error",
    );
    pass(
      `M01.C ${dialect}: custom 404 error title/message/minimal layout stored, projected publicly and applied to missing page`,
    );

    // Dependency-driven refresh for M06/M07 from the same live manifest.
    const manifest = live2.manifest;
    check(manifest !== null, "release2 manifest missing");
    const dependency = manifest.dependencies.find(
      (entry) => entry.sourceKey === "local_path:en:/home",
    );
    check(
      dependency?.consumer === "page:home:en",
      `home dependency missing: ${JSON.stringify(manifest.dependencies)}`,
    );
    const now1 = Date.now() + 10_000;
    await runWorkerAt(now1);
    const indexedRows = await inspector.query<{ projection: unknown }>(
      "SELECT projection FROM search_row WHERE audience = 'public' AND subject = 'home' AND locale = 'en' ORDER BY generation DESC LIMIT 1",
    );
    check(
      indexedRows.length === 1 && parseJson(indexedRows[0]?.projection).path === "/home",
      `initial search row mismatch: ${JSON.stringify(indexedRows)}`,
    );
    const refreshTrace = `m01c-refresh-${dialect}-${process.pid}`;
    const refresh = await req(base, "/api/v1/site/refresh", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": refreshTrace },
      body: { sources: [dependency.sourceKey], reason: "localized_slug_changed" },
    });
    check(refresh.status === 202, `site refresh failed: ${refresh.text}`);
    const refreshBody = siteRefreshResponseSchema.parse(refresh.json);
    check(
      refreshBody.releaseId === release2.releaseId &&
        refreshBody.generation === 2 &&
        refreshBody.sourceKeys.includes(dependency.sourceKey) &&
        refreshBody.dependents >= 1 &&
        refreshBody.affectedPages.length === 1 &&
        refreshBody.affectedPages[0]?.pageKey === "home" &&
        refreshBody.affectedPages[0]?.locale === "en" &&
        refreshBody.affectedPages[0]?.path === "/home" &&
        refreshBody.searchJobIds.length === 1 &&
        refreshBody.seoScanId.length > 0 &&
        refreshBody.seoJobId.length > 0,
      `refresh response mismatch: ${JSON.stringify(refreshBody)}`,
    );
    const refreshJobs = await inspector.query<{
      id: string;
      kind: string;
      payload: unknown;
      trace: string;
      state: string;
    }>("SELECT id, kind, payload, trace, state FROM job WHERE trace = ? ORDER BY kind", [
      refreshTrace,
    ]);
    check(
      refreshJobs.length === 2 &&
        refreshJobs.some(
          (job) =>
            job.kind === "search.update" &&
            parseJson(job.payload).subject === "home" &&
            parseJson(job.payload).locale === "en",
        ) &&
        refreshJobs.some(
          (job) =>
            job.kind === "seo.scan" &&
            parseJson(job.payload).scanId === refreshBody.seoScanId &&
            parseJson(job.payload).releaseId === release2.releaseId,
        ),
      `refresh jobs mismatch: ${JSON.stringify(refreshJobs)}`,
    );
    const refreshNoMatch = await req(base, "/api/v1/site/refresh", {
      method: "POST",
      cookie: ownerCookie,
      body: { sources: ["nonexistent:source"] },
    });
    expectError(refreshNoMatch, 400, "INVALID_REQUEST");
    const now2 = now1 + 1000;
    await runWorkerAt(now2);
    const refreshAudits = await inspector.query<{
      action: string;
      target_key: string;
      change: unknown;
      outcome: string;
    }>("SELECT action, target_key, change, outcome FROM audit WHERE trace = ? ORDER BY action", [
      refreshTrace,
    ]);
    const searchUpdated = refreshAudits.filter((row) => row.action === "search.updated");
    const seoScanned = refreshAudits.filter((row) => row.action === "seo.scanned");
    const refreshRequested = refreshAudits.find((row) => row.action === "site.refresh_requested");
    check(
      searchUpdated.length === 1 &&
        searchUpdated[0]?.target_key === "search_row:public:home:en" &&
        searchUpdated[0]?.outcome === "success" &&
        seoScanned.length === 1 &&
        seoScanned[0]?.target_key === `site_release:${release2.releaseId}` &&
        parseJson(seoScanned[0]?.change).scanId === refreshBody.seoScanId &&
        refreshRequested !== undefined &&
        parseJson(refreshRequested.change).sourceKeys !== undefined &&
        Array.isArray(parseJson(refreshRequested.change).sourceKeys) &&
        (parseJson(refreshRequested.change).sourceKeys as string[]).includes(dependency.sourceKey),
      `refresh audits mismatch: ${JSON.stringify(refreshAudits)}`,
    );
    const scanRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM seo_scan WHERE scan_id = ? AND release_id = ?",
      [refreshBody.seoScanId, release2.releaseId],
    );
    check(
      Number(scanRows[0]?.count) === manifest.routes.length,
      `SEO scan rows mismatch: expected ${manifest.routes.length}, got ${scanRows[0]?.count}`,
    );
    const refreshOutbox = await inspector.query<{ event_type: string; payload: unknown }>(
      "SELECT event_type, payload FROM outbox WHERE trace = ? ORDER BY event_type",
      [refreshTrace],
    );
    const refreshOutboxMap = new Map(
      refreshOutbox.map((row) => [row.event_type, parseJson(row.payload)]),
    );
    check(
      refreshOutboxMap.has("search.indexed") &&
        refreshOutboxMap.has("seo.scanned") &&
        refreshOutboxMap.has("site.refresh_requested") &&
        refreshOutboxMap.get("seo.scanned")?.scanId === refreshBody.seoScanId &&
        refreshOutboxMap.get("site.refresh_requested")?.scanId === refreshBody.seoScanId,
      `refresh outbox mismatch: ${JSON.stringify(refreshOutbox)}`,
    );
    const searchRowAfter = await inspector.query<{ projection: unknown }>(
      "SELECT projection FROM search_row WHERE audience = 'public' AND subject = 'home' AND locale = 'en' ORDER BY generation DESC LIMIT 1",
    );
    const searchProjection = parseJson(searchRowAfter[0]?.projection);
    check(
      searchRowAfter.length === 1 &&
        searchProjection.path === "/home" &&
        searchProjection.title === "Home EN",
      "search update did not preserve refreshed projection",
    );
    const refreshAuditText = refreshAudits
      .map((row) => JSON.stringify(parseJson(row.change)))
      .join(" ");
    check(
      !refreshAuditText.includes("Services EN") &&
        !refreshAuditText.includes("Home EN") &&
        !refreshAuditText.includes("brewing-secret"),
      "refresh audit leaked page content",
    );
    pass(
      `M01.C ${dialect}: dependency refresh resolved live manifest consumer, updated M07 search row and M06 SEO scan for same release/manifest`,
    );

    // Audit/redaction and DB checks.
    const pageAudits = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action IN ('site.page.updated', 'site.error.updated', 'site.refresh_requested')",
    );
    const auditText = pageAudits
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      pageAudits.some((row) => row.action === "site.page.updated") &&
        pageAudits.some((row) => row.action === "site.error.updated") &&
        pageAudits.some((row) => row.action === "site.refresh_requested") &&
        !auditText.includes("brewing-secret") &&
        !auditText.includes("scrypt$") &&
        !auditText.includes("Lost page") &&
        !auditText.includes("went wandering") &&
        !auditText.includes("Services EN"),
      `M01.C audit leaked content or missed actions: ${auditText}`,
    );
    const liveDb = await inspector.query<{ generation: number | string; release_id: string }>(
      "SELECT generation, release_id FROM site_live WHERE singleton = ?",
      [dialect === "sqlite" ? 1 : true],
    );
    check(
      Number(liveDb[0]?.generation) === 2 && liveDb[0]?.release_id === release2.releaseId,
      "final live pointer mismatch",
    );
    const failedReleases = await inspector.query<{ failure_code: string }>(
      "SELECT failure_code FROM site_release WHERE state = 'failed' ORDER BY created_at",
    );
    check(
      failedReleases.some((row) => row.failure_code === "invalid_dynamic_route") &&
        failedReleases.some((row) => row.failure_code === "route_loop"),
      `failed release codes mismatch: ${JSON.stringify(failedReleases)}`,
    );
    pass(
      `M01.C ${dialect}: audit redaction, live generation and failed dynamic/loop releases verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadPassword = await req(
      base,
      "/api/v1/public/site/page?locale=en&path=/services/coffee",
      { headers: { "x-site-password": "brewing-secret" } },
    );
    const reloadWrong = await req(base, "/api/v1/public/site/page?locale=en&path=/services/coffee");
    expectError(reloadWrong, 401, "SITE_PAGE_PASSWORD_REQUIRED");
    const reloadDynamic = sitePublicPageResponseSchema.parse(reloadPassword.json);
    const reloadProtected = await req(base, "/api/v1/public/site/page?locale=en&path=/private");
    expectError(reloadProtected, 401, "UNAUTHENTICATED");
    const reloadCustomError = publicSiteErrorResponseSchema.parse(
      (await req(base, "/api/v1/public/site/error?status=404")).json,
    );
    const reloadMissing = await req(base, "/api/v1/public/site/page?locale=en&path=/still-missing");
    const reloadMissingError = expectError(reloadMissing, 404, "SITE_PAGE_NOT_FOUND");
    const reloadRedirect = await req(base, "/api/v1/public/site/page?locale=en&path=/old-home");
    check(
      reloadDynamic.routeParams.slug === "coffee" &&
        reloadDynamic.access === "password" &&
        pageTitle(reloadDynamic.tree) === "Services EN" &&
        reloadCustomError.configured === true &&
        reloadCustomError.layoutKey === "minimal" &&
        reloadMissingError.message.includes("Lost page") &&
        reloadRedirect.status === 308 &&
        reloadRedirect.response.headers.get("location") === "/home",
      "M01.C state did not persist after restart",
    );
    pass(
      `M01.C ${dialect}: dynamic route, password/protected access, canonical redirect and custom error persisted after restart`,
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
  process.stdout.write("M01.C checks passed\n");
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
