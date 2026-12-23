#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  localeResponseSchema,
  preferencesListResponseSchema,
  publicSiteLegalPageResponseSchema,
  publicSiteScriptsResponseSchema,
  siteCookieCategoryListResponseSchema,
  siteLegalPageListResponseSchema,
  siteLegalPageResponseSchema,
  siteScriptListResponseSchema,
  siteScriptResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M62B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m62b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m62b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m62b_${process.pid}`;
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
  const claimToken = `m62b-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m62b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const adminPage = await req(base, "/admin/site");
    check(
      adminPage.status === 200 &&
        adminPage.text.includes("Website releases") &&
        adminPage.text.includes("Scripts, cookies and legal pages"),
      "site admin panels heading missing",
    );
    const cookiesPage = await req(base, "/cookies");
    check(
      cookiesPage.status === 200 &&
        cookiesPage.text.includes("Cookie preferences") &&
        cookiesPage.text.includes("/preferences"),
      "cookie preferences page missing",
    );
    const ownerEmail = `owner-m62b-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m62b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    const categories = siteCookieCategoryListResponseSchema.parse(
      (await req(base, "/api/v1/site/cookie-categories")).json,
    ).categories;
    const category = (key: string) => categories.find((entry) => entry.key === key);
    check(
      categories.length === 3 &&
        category("necessary")?.required === true &&
        category("necessary")?.purpose === null &&
        category("analytics")?.required === false &&
        category("analytics")?.purpose === "analytics" &&
        category("analytics")?.channel === "web" &&
        category("analytics")?.defaultEnabled === false &&
        category("marketing")?.purpose === "marketing_email" &&
        category("marketing")?.channel === "email",
      `cookie category seed mismatch: ${JSON.stringify(categories)}`,
    );
    expectError(await req(base, "/api/v1/site/scripts"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/site/scripts", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/site/legal-pages", {
        method: "POST",
        cookie: staffCookie,
        body: { kind: "privacy", pageKey: "home", title: "No", body: "No" },
      }),
      403,
      "FORBIDDEN",
    );

    // Legal pages with immutable versions and fallback locale.
    const privacyV1 = siteLegalPageResponseSchema.parse(
      (
        await req(base, "/api/v1/site/legal-pages", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            kind: "privacy",
            locale: "en",
            pageKey: "home",
            title: "Privacy Policy",
            body: "We respect your privacy. Version one.",
          },
        })
      ).json,
    ).page;
    const privacyV2 = siteLegalPageResponseSchema.parse(
      (
        await req(base, "/api/v1/site/legal-pages", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            kind: "privacy",
            locale: "en",
            pageKey: "home",
            title: "Privacy Policy",
            body: "We respect your privacy. Version two with retention details.",
          },
        })
      ).json,
    ).page;
    check(
      privacyV1.version === 1 && privacyV2.version === 2 && privacyV2.id !== privacyV1.id,
      "legal page versioning mismatch",
    );
    const adminLegal = siteLegalPageListResponseSchema.parse(
      (
        await req(base, "/api/v1/site/legal-pages?kind=privacy&locale=en", {
          cookie: ownerCookie,
        })
      ).json,
    ).pages;
    check(
      adminLegal.length === 2 &&
        adminLegal[0]?.version === 2 &&
        adminLegal[1]?.version === 1 &&
        adminLegal[1]?.body.includes("Version one"),
      "admin legal page history mismatch",
    );
    const publicLegal = publicSiteLegalPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/legal/privacy?locale=en")).json,
    ).page;
    check(
      publicLegal.version === 2 && publicLegal.body.includes("retention details"),
      "public legal page latest mismatch",
    );
    const frSave = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(frSave.status === 200, `fr locale failed: ${frSave.text}`);
    localeResponseSchema.parse(frSave.json);
    const fallbackLegal = publicSiteLegalPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/legal/privacy?locale=fr")).json,
    ).page;
    check(
      fallbackLegal.version === 2 && fallbackLegal.locale === "en",
      "legal default-locale fallback mismatch",
    );
    expectError(
      await req(base, "/api/v1/public/site/legal/cookies?locale=en"),
      404,
      "LEGAL_PAGE_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/public/site/legal/unknown?locale=en"),
      400,
      "INVALID_REQUEST",
    );

    // Scripts scoped to reviewed placements, declared origins and consent category.
    expectError(
      await req(base, "/api/v1/site/scripts", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          provider: "x",
          purpose: "x",
          placement: "head",
          origin: "http://analytics.example.test",
          consentCategory: "analytics",
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/site/scripts", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          provider: "x",
          purpose: "x",
          placement: "head",
          origin: "https://analytics.example.test/path",
          consentCategory: "analytics",
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/site/scripts", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          provider: "x",
          purpose: "x",
          placement: "head",
          origin: "https://analytics.example.test",
          consentCategory: "missing",
        },
      }),
      404,
      "COOKIE_CATEGORY_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/site/scripts", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          provider: "x",
          purpose: "x",
          placement: "head",
          origin: "https://analytics.example.test",
          consentCategory: "necessary",
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    const analyticsScript = siteScriptResponseSchema.parse(
      (
        await req(base, "/api/v1/site/scripts", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            provider: "analytics-provider",
            purpose: "Visit measurement",
            placement: "head",
            origin: "https://analytics.example.test/",
            consentCategory: "analytics",
          },
        })
      ).json,
    ).script;
    check(
      analyticsScript.origin === "https://analytics.example.test" &&
        analyticsScript.approved === false &&
        analyticsScript.approvedByUserId === null &&
        analyticsScript.enabled === false &&
        analyticsScript.digest.length === 64 &&
        analyticsScript.consentCategory === "analytics",
      `analytics script create mismatch: ${JSON.stringify(analyticsScript)}`,
    );
    expectError(
      await req(base, `/api/v1/site/scripts/${analyticsScript.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { enabled: true },
      }),
      409,
      "SCRIPT_NOT_APPROVED",
    );
    const approved = siteScriptResponseSchema.parse(
      (
        await req(base, `/api/v1/site/scripts/${analyticsScript.id}/approve`, {
          method: "POST",
          cookie: ownerCookie,
          body: { approved: true },
        })
      ).json,
    ).script;
    check(
      approved.approved === true && approved.approvedByUserId === ownerId,
      "script approval mismatch",
    );
    const enabled = siteScriptResponseSchema.parse(
      (
        await req(base, `/api/v1/site/scripts/${analyticsScript.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { enabled: true },
        })
      ).json,
    ).script;
    check(enabled.enabled === true, "script enable mismatch");
    const marketingScript = siteScriptResponseSchema.parse(
      (
        await req(base, "/api/v1/site/scripts", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            provider: "ads-provider",
            purpose: "Campaign measurement",
            placement: "body_end",
            origin: "https://ads.example.test",
            consentCategory: "marketing",
          },
        })
      ).json,
    ).script;
    await req(base, `/api/v1/site/scripts/${marketingScript.id}/approve`, {
      method: "POST",
      cookie: ownerCookie,
      body: { approved: true },
    });
    await req(base, `/api/v1/site/scripts/${marketingScript.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: true },
    });
    const scriptsList = siteScriptListResponseSchema.parse(
      (await req(base, "/api/v1/site/scripts", { cookie: ownerCookie })).json,
    ).scripts;
    check(scriptsList.length === 2, "admin scripts list mismatch");

    // Public scripts: declined consent returns no scripts and no request source.
    const firstVisit = await req(base, "/api/v1/public/site/scripts?placement=head&path=/home");
    const visitorCookie = cookieHeader(firstVisit.response);
    const deniedHead = publicSiteScriptsResponseSchema.parse(firstVisit.json);
    check(
      deniedHead.privileged === false &&
        deniedHead.scripts.length === 0 &&
        deniedHead.consent.find((entry) => entry.category === "analytics")?.effective ===
          "denied" &&
        deniedHead.consent.find((entry) => entry.category === "necessary")?.effective ===
          "granted" &&
        visitorCookie.includes("pref_subject="),
      `anonymous declined scripts mismatch: ${JSON.stringify(deniedHead)}`,
    );
    const ownerScripts = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/home", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      ownerScripts.privileged === true && ownerScripts.scripts.length === 0,
      "privileged session received scripts",
    );
    const staffScripts = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/admin/site", {
          cookie: staffCookie,
        })
      ).json,
    );
    check(
      staffScripts.privileged === true && staffScripts.scripts.length === 0,
      "staff got scripts",
    );

    // Grant analytics via M52 preferences for visitor cookie.
    const prefs = preferencesListResponseSchema.parse(
      (await req(base, "/api/v1/preferences", { cookie: visitorCookie })).json,
    );
    const analyticsPolicy = prefs.policies.find((policy) => policy.purpose === "analytics");
    check(analyticsPolicy !== undefined, "analytics privacy policy missing");
    const grantAnalytics = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: visitorCookie,
      body: { channel: "web", choice: "granted", policyVersion: analyticsPolicy.version },
    });
    check(grantAnalytics.status === 200, `analytics grant failed: ${grantAnalytics.text}`);
    const grantedHead = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/home", {
          cookie: visitorCookie,
        })
      ).json,
    );
    check(
      grantedHead.scripts.length === 1 &&
        grantedHead.scripts[0]?.id === analyticsScript.id &&
        grantedHead.scripts[0]?.origin === "https://analytics.example.test" &&
        grantedHead.scripts[0]?.digest === analyticsScript.digest &&
        grantedHead.consent.find((entry) => entry.category === "analytics")?.effective ===
          "granted",
      `analytics granted scripts mismatch: ${JSON.stringify(grantedHead)}`,
    );
    const marketingDenied = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=body_end&path=/home", {
          cookie: visitorCookie,
        })
      ).json,
    );
    check(
      marketingDenied.scripts.length === 0 &&
        marketingDenied.consent.find((entry) => entry.category === "marketing")?.effective ===
          "denied",
      "marketing script loaded before consent",
    );
    const reservedPath = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/admin/site", {
          cookie: visitorCookie,
        })
      ).json,
    );
    check(
      reservedPath.privileged === true && reservedPath.scripts.length === 0,
      "reserved administrative path received scripts",
    );
    const marketingPolicy = prefs.policies.find((policy) => policy.purpose === "marketing_email");
    check(marketingPolicy !== undefined, "marketing policy missing");
    const grantMarketing = await req(base, "/api/v1/preferences/marketing_email", {
      method: "PUT",
      cookie: visitorCookie,
      body: { channel: "email", choice: "granted", policyVersion: marketingPolicy.version },
    });
    check(grantMarketing.status === 200, `marketing grant failed: ${grantMarketing.text}`);
    const grantedEnd = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=body_end&path=/home", {
          cookie: visitorCookie,
        })
      ).json,
    );
    check(
      grantedEnd.scripts.length === 1 && grantedEnd.scripts[0]?.id === marketingScript.id,
      "marketing script missing after grant",
    );
    const decline = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: visitorCookie,
      body: { channel: "web", choice: "denied", policyVersion: analyticsPolicy.version },
    });
    check(decline.status === 200, `analytics decline failed: ${decline.text}`);
    const declinedHeadAgain = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/home", {
          cookie: visitorCookie,
        })
      ).json,
    );
    check(
      declinedHeadAgain.scripts.length === 0 &&
        declinedHeadAgain.consent.find((entry) => entry.category === "analytics")?.effective ===
          "denied",
      "declined analytics script still returned",
    );
    expectError(
      await req(base, "/api/v1/public/site/scripts?placement=bad&path=/home", {
        cookie: visitorCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    pass(
      `M62.B scripts/cookies ${dialect}: unapproved enable rejected; admin approval+enable; anonymous/privileged/reserved/declined returned none; analytics grant and marketing grant/decline gated per category`,
    );

    // Audit/DB checks.
    const auditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'site.script.%' OR action = 'site.legal.published'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      auditRows.filter((row) => row.action === "site.legal.published").length === 2 &&
        auditRows.filter((row) => row.action === "site.script.created").length === 2 &&
        auditRows.filter((row) => row.action === "site.script.approval").length === 2 &&
        auditRows.filter((row) => row.action === "site.script.updated").length === 2 &&
        !auditText.includes("We respect your privacy") &&
        !auditText.includes("Visit measurement") &&
        auditText.includes("consentCategory"),
      `M62.B audit mismatch: ${auditText}`,
    );
    const dbCounts = await inspector.query<{
      categories: number | string;
      scripts: number | string;
      legal: number | string;
      approved: number | string;
      enabled: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM site_cookie_category) AS categories, (SELECT COUNT(*) FROM site_script) AS scripts, (SELECT COUNT(*) FROM site_legal_page) AS legal, (SELECT COUNT(*) FROM site_script WHERE approved_by_user_id IS NOT NULL) AS approved, (SELECT COUNT(*) FROM site_script WHERE enabled = ?) AS enabled",
      [dialect === "sqlite" ? 1 : true],
    );
    check(
      Number(dbCounts[0]?.categories) === 3 &&
        Number(dbCounts[0]?.scripts) === 2 &&
        Number(dbCounts[0]?.legal) === 2 &&
        Number(dbCounts[0]?.approved) === 2 &&
        Number(dbCounts[0]?.enabled) === 2,
      `M62.B DB counts mismatch: ${JSON.stringify(dbCounts[0])}`,
    );
    pass(
      `M62.B legal pages ${dialect}: version 2 latest public, version 1 retained, fr fell back to en, missing/unknown legal kinds rejected; audit redaction and DB rows verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedLegal = publicSiteLegalPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/legal/privacy?locale=fr")).json,
    ).page;
    const reloadedHead = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/home", {
          cookie: visitorCookie,
        })
      ).json,
    );
    const reloadedEnd = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=body_end&path=/home", {
          cookie: visitorCookie,
        })
      ).json,
    );
    check(
      reloadedLegal.version === 2 &&
        reloadedHead.scripts.length === 0 &&
        reloadedEnd.scripts.length === 1 &&
        reloadedEnd.scripts[0]?.id === marketingScript.id,
      "M62.B decline/legal/consent state did not persist after restart",
    );
    pass(
      `M62.B ${dialect}: legal version 2, declined analytics suppression and granted marketing scope persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M62.B checks passed\n");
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
