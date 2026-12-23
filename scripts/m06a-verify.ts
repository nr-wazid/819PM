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
  hoursUpdateResponseSchema,
  localeResponseSchema,
  locationResponseSchema,
  seoDiagnosticsResponseSchema,
  seoMetaOverviewResponseSchema,
  seoMetaUpdateResponseSchema,
  seoPublicPageSchema,
  seoScanEnqueueResponseSchema,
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
  process.env.M06A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function emptyWeek() {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    intervals: [] as Array<{ start: string; end: string }>,
  }));
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m06a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m06a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m06a_${process.pid}`;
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
  const claimToken = `m06a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m06a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const seoPage = await req(base, "/admin/seo");
    check(
      seoPage.status === 200 && seoPage.text.includes("Search and link previews"),
      "SEO admin page missing",
    );
    const homePage = await req(base, "/");
    check(homePage.status === 200 && homePage.text.includes("/admin/seo"), "home SEO link missing");
    const ownerEmail = `owner-m06a-${dialect}@example.test`;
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
      body: { email: `staff-m06a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/seo/meta"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/seo/meta", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/seo/home/en", {
        method: "PUT",
        cookie: staffCookie,
        body: { title: "X", description: "Y", indexable: true, schema: {} },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(await req(base, "/api/v1/seo/diagnostics"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/seo/scans", {
        method: "POST",
        cookie: staffCookie,
        body: {},
      }),
      403,
      "FORBIDDEN",
    );

    // Locale, business profile, branch location and hours fixture (M08/M13).
    const frLocale = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(frLocale.status === 200, `fr locale setup failed: ${frLocale.text}`);
    localeResponseSchema.parse(frLocale.json);
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: "Acme Services",
        locale: "en",
        currency: "USD",
        contact: { phone: "+15550000", email: "hello@acme.test" },
      },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const locationSave = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Downtown Branch",
        zone: "America/Chicago",
        address: { line1: "1 Main St", city: "Metro", country: "US" },
        contact: { phone: "+15551234" },
      },
    });
    check(locationSave.status === 201, `location save failed: ${locationSave.text}`);
    const branch = locationResponseSchema.parse(locationSave.json).location;
    const week = emptyWeek();
    week[1] = { weekday: 1, intervals: [{ start: "09:00", end: "17:00" }] };
    const hoursSave = await req(base, `/api/v1/locations/${branch.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week, exceptions: [], zone: "America/Chicago" },
    });
    check(hoursSave.status === 200, `hours save failed: ${hoursSave.text}`);
    hoursUpdateResponseSchema.parse(hoursSave.json);

    // M08 sources and localized paths for all pages.
    const pages: Array<{ pageKey: string; title: string; paths: Record<string, string> }> = [
      {
        pageKey: `locations-${branch.id}`,
        title: "Downtown Branch",
        paths: {
          en: `/locations/${branch.id}`,
          fr: `/succursales/${branch.id}`,
        },
      },
      { pageKey: "home", title: "Home", paths: { en: "/home", fr: "/accueil" } },
      { pageKey: "private", title: "Private", paths: { en: "/private" } },
      { pageKey: "offers", title: "Offers", paths: { en: "/offers" } },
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

    // Studio designs and released revisions.
    const revisionByKey = new Map<string, string>();
    async function createReleasedRevision(
      pageKey: string,
      locale: string,
      title: string,
      baseRevision: string | null = null,
    ): Promise<string> {
      const existingDesign = revisionByKey.get(`design:${pageKey}:${locale}`);
      let designId = existingDesign;
      if (!designId) {
        const designSave = await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey, locale },
        });
        check(designSave.status === 201, `design ${pageKey}/${locale} failed: ${designSave.text}`);
        designId = designResponseSchema.parse(designSave.json).design.id;
        revisionByKey.set(`design:${pageKey}:${locale}`, designId);
      }
      const saved = await req(base, `/api/v1/designs/${designId}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: baseRevision, tree: pageTree(title) },
      });
      check(saved.status === 201, `revision ${pageKey}/${locale} failed: ${saved.text}`);
      const revisionId = designRevisionCreateResponseSchema.parse(saved.json).revisionId;
      const released = await req(
        base,
        `/api/v1/designs/${designId}/revisions/${revisionId}/release`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(released.status === 200, `release studio ${revisionId} failed: ${released.text}`);
      designReleaseResponseSchema.parse(released.json);
      return revisionId;
    }
    const revisionIds: string[] = [];
    for (const page of pages) {
      for (const locale of Object.keys(page.paths)) {
        const revisionId = await createReleasedRevision(page.pageKey, locale, page.title);
        revisionByKey.set(`${page.pageKey}:${locale}`, revisionId);
        revisionIds.push(revisionId);
      }
    }
    const branchDesignId = revisionByKey.get(`design:locations-${branch.id}:en`);
    check(typeof branchDesignId === "string", "branch design id missing");

    const protectPrivate = await req(base, "/api/v1/site/pages/private", {
      method: "PUT",
      cookie: ownerCookie,
      body: { access: "protected", layoutKey: "default" },
    });
    check(protectPrivate.status === 200, `protect private page failed: ${protectPrivate.text}`);

    const redirects = [{ locale: "en", from: "/old-home", to: "/home" }];
    const release1Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 0, revisionIds, redirects },
    });
    check(release1Save.status === 201, `release1 failed: ${release1Save.text}`);
    const release1 = siteReleaseCreateResponseSchema.parse(release1Save.json);
    check(release1.state === "active", "release1 not active");
    const release1Id = release1.releaseId;
    const publicSiteBranch = await req(
      base,
      `/api/v1/public/site/page?locale=en&path=/locations/${branch.id}`,
    );
    check(publicSiteBranch.status === 200, `public branch page failed: ${publicSiteBranch.text}`);
    sitePublicPageResponseSchema.parse(publicSiteBranch.json);

    const subject = `location:${branch.id}`;
    const branchPattern = "^[a-z0-9][a-z0-9._:/-]*$";
    check(new RegExp(branchPattern).test(subject), "branch subject regex mismatch");
    const mismatchBody = {
      "@context": "https://schema.org",
      "@type": "LocalBusiness",
      name: "Wrong Branch Name",
      address: { line1: "1 Main St", city: "Metro", country: "US" },
      telephone: "+15551234",
    };
    const mismatchTitle = "Downtown Branch";
    const mismatchDescription = "Visit our downtown branch for expert service.";
    const mismatch = await req(base, `/api/v1/seo/${encodeURIComponent(subject)}/en`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        title: mismatchTitle,
        description: mismatchDescription,
        indexable: true,
        schema: mismatchBody,
      },
    });
    check(mismatch.status === 200, `mismatch save failed: ${mismatch.text}`);
    const mismatchIssues = seoMetaUpdateResponseSchema.parse(mismatch.json).issues;
    check(
      mismatchIssues.some(
        (issue) => issue.code === "branch_profile_mismatch" && issue.field === "schema.name",
      ),
      `branch profile mismatch issue missing: ${JSON.stringify(mismatchIssues)}`,
    );
    const overviewMismatch = seoMetaOverviewResponseSchema.parse(
      (await req(base, "/api/v1/seo/meta", { cookie: ownerCookie })).json,
    );
    const branchGroup = overviewMismatch.groups.find((group) => group.subject === subject);
    check(
      branchGroup !== undefined &&
        branchGroup.issues.some((issue) => issue.code === "branch_profile_mismatch"),
      "issue group by source page missing branch mismatch",
    );

    const correctSchema = {
      "@context": "https://schema.org",
      "@type": "LocalBusiness",
      name: "Downtown Branch",
      address: { line1: "1 Main St", city: "Metro", country: "US" },
      telephone: "+15551234",
      parentOrganization: { "@type": "Organization", name: "Acme Services" },
    };
    const branchSave = await req(base, `/api/v1/seo/${encodeURIComponent(subject)}/en`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        title: "Downtown Branch",
        description: "Visit our downtown branch for expert service.",
        indexable: true,
        schema: correctSchema,
      },
    });
    check(branchSave.status === 200, `branch save failed: ${branchSave.text}`);
    const branchIssues = seoMetaUpdateResponseSchema.parse(branchSave.json).issues;
    check(
      branchIssues.length === 0,
      `branch metadata should have no issues: ${JSON.stringify(branchIssues)}`,
    );

    // Inheritance then override.
    const homeEnSave = await req(base, "/api/v1/seo/home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        title: "Home Title",
        description: "Welcome to Acme Services.",
        indexable: true,
        schema: { "@context": "https://schema.org", "@type": "WebPage", name: "Home Title" },
      },
    });
    check(homeEnSave.status === 200, `home en save failed: ${homeEnSave.text}`);
    check(
      seoMetaUpdateResponseSchema.parse(homeEnSave.json).issues.length === 0,
      "home en metadata issues unexpected",
    );
    const overviewInherited = seoMetaOverviewResponseSchema.parse(
      (await req(base, "/api/v1/seo/meta", { cookie: ownerCookie })).json,
    );
    const homeFrInherited = overviewInherited.entries.find(
      (entry) => entry.subject === "home" && entry.locale === "fr",
    );
    check(
      homeFrInherited !== undefined &&
        homeFrInherited.source === "inherited" &&
        homeFrInherited.inheritedFromLocale === "en" &&
        homeFrInherited.title === "Home Title",
      `home fr inheritance mismatch: ${JSON.stringify(homeFrInherited)}`,
    );
    const homeFrSave = await req(base, "/api/v1/seo/home/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        title: "Accueil",
        description: "Bienvenue chez Acme Services.",
        indexable: true,
        schema: { "@context": "https://schema.org", "@type": "WebPage", name: "Accueil" },
      },
    });
    check(homeFrSave.status === 200, `home fr save failed: ${homeFrSave.text}`);
    check(
      seoMetaUpdateResponseSchema.parse(homeFrSave.json).issues.length === 0,
      "home fr metadata issues unexpected",
    );
    const overviewOverride = seoMetaOverviewResponseSchema.parse(
      (await req(base, "/api/v1/seo/meta", { cookie: ownerCookie })).json,
    );
    const homeFrOverride = overviewOverride.entries.find(
      (entry) => entry.subject === "home" && entry.locale === "fr",
    );
    check(
      homeFrOverride !== undefined &&
        homeFrOverride.source === "override" &&
        homeFrOverride.title === "Accueil" &&
        homeFrOverride.inheritedFromLocale === null,
      "home fr override did not replace inherited metadata",
    );

    // Validation: canonical points to private page, redirect and external origin.
    const canonicalPrivate = seoMetaUpdateResponseSchema.parse(
      (
        await req(base, "/api/v1/seo/home/en", {
          method: "PUT",
          cookie: ownerCookie,
          body: {
            title: "Home Title",
            description: "Welcome to Acme Services.",
            canonical: "/private",
            indexable: true,
            schema: { "@context": "https://schema.org", "@type": "WebPage", name: "Home Title" },
          },
        })
      ).json,
    ).issues;
    check(
      canonicalPrivate.some((issue) => issue.code === "canonical_private"),
      `canonical private issue missing: ${JSON.stringify(canonicalPrivate)}`,
    );
    const canonicalRedirect = seoMetaUpdateResponseSchema.parse(
      (
        await req(base, "/api/v1/seo/home/en", {
          method: "PUT",
          cookie: ownerCookie,
          body: {
            title: "Home Title",
            description: "Welcome to Acme Services.",
            canonical: "/old-home",
            indexable: true,
            schema: { "@context": "https://schema.org", "@type": "WebPage", name: "Home Title" },
          },
        })
      ).json,
    ).issues;
    check(
      canonicalRedirect.some((issue) => issue.code === "canonical_redirected"),
      `canonical redirect issue missing: ${JSON.stringify(canonicalRedirect)}`,
    );
    const canonicalExternal = seoMetaUpdateResponseSchema.parse(
      (
        await req(base, "/api/v1/seo/home/en", {
          method: "PUT",
          cookie: ownerCookie,
          body: {
            title: "Home Title",
            description: "Welcome to Acme Services.",
            canonical: "https://other.example/home",
            indexable: true,
            schema: { "@context": "https://schema.org", "@type": "WebPage", name: "Home Title" },
          },
        })
      ).json,
    ).issues;
    check(
      canonicalExternal.some((issue) => issue.code === "canonical_external"),
      `canonical external issue missing: ${JSON.stringify(canonicalExternal)}`,
    );
    const homeRestore = await req(base, "/api/v1/seo/home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        title: "Home Title",
        description: "Welcome to Acme Services.",
        canonical: null,
        indexable: true,
        schema: { "@context": "https://schema.org", "@type": "WebPage", name: "Home Title" },
      },
    });
    check(homeRestore.status === 200, `home restore failed: ${homeRestore.text}`);
    check(
      seoMetaUpdateResponseSchema.parse(homeRestore.json).issues.length === 0,
      "home restore should clear canonical issues",
    );
    const offersSave = await req(base, "/api/v1/seo/offers/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        title: "Offers",
        description: "Special offers.",
        indexable: false,
        schema: {},
      },
    });
    check(offersSave.status === 200, `offers save failed: ${offersSave.text}`);

    // M06-1 branch page metadata from production public endpoint.
    const branchSeoRes = await req(
      base,
      `/api/v1/public/seo/page?locale=en&path=/locations/${branch.id}`,
    );
    check(branchSeoRes.status === 200, `public seo branch failed: ${branchSeoRes.text}`);
    const branchSeo = seoPublicPageSchema.parse(branchSeoRes.json);
    const expectedCanonical = `${base}/locations/${branch.id}`;
    const branchSchema = branchSeo.schema as Record<string, unknown>;
    const parent = branchSchema.parentOrganization as Record<string, unknown> | undefined;
    check(
      branchSeo.generation === 1 &&
        branchSeo.releaseId === release1Id &&
        branchSeo.pageKey === `locations-${branch.id}` &&
        branchSeo.subject === subject &&
        branchSeo.title === "Downtown Branch" &&
        branchSeo.source === "override" &&
        branchSeo.canonical === expectedCanonical &&
        branchSeo.indexable &&
        branchSeo.alternates.length === 2 &&
        branchSeo.alternates.some(
          (alt) => alt.locale === "fr" && alt.path === `/succursales/${branch.id}`,
        ) &&
        branchSchema["@context"] === "https://schema.org" &&
        branchSchema["@type"] === "LocalBusiness" &&
        branchSchema.name === "Downtown Branch" &&
        (branchSchema.address as Record<string, unknown> | undefined)?.line1 === "1 Main St" &&
        (branchSchema.address as Record<string, unknown> | undefined)?.city === "Metro" &&
        (branchSchema.address as Record<string, unknown> | undefined)?.country === "US" &&
        branchSchema.telephone === "+15551234" &&
        parent?.name === "Acme Services" &&
        JSON.stringify(branchSchema.openingHours).includes("Mo 09:00-17:00") &&
        branchSeo.issues.length === 0,
      `branch public SEO mismatch: ${JSON.stringify(branchSeo)}`,
    );
    const homeFrSeo = seoPublicPageSchema.parse(
      (await req(base, "/api/v1/public/seo/page?locale=fr&path=/accueil")).json,
    );
    check(
      homeFrSeo.title === "Accueil" && homeFrSeo.canonical === `${base}/accueil`,
      "home fr public SEO mismatch",
    );
    expectError(
      await req(base, "/api/v1/public/seo/page?locale=en&path=/private"),
      404,
      "SITE_PAGE_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/public/seo/page?locale=en&path=/old-home"),
      404,
      "SITE_PAGE_NOT_FOUND",
    );

    // M06-2 sitemap excludes private page, redirect and non-indexable offers.
    const sitemap = await req(base, "/api/v1/public/seo/sitemap.xml");
    check(sitemap.status === 200, `sitemap failed: ${sitemap.text.slice(0, 300)}`);
    check(
      (sitemap.response.headers.get("content-type") ?? "").includes("application/xml"),
      "sitemap content-type mismatch",
    );
    const locMatches = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const branchLocCount = locMatches.filter((loc) => loc === expectedCanonical).length;
    check(branchLocCount === 1, `branch canonical sitemap entry count ${branchLocCount}`);
    check(
      sitemap.text.includes(`hreflang="fr" href="${base}/succursales/${branch.id}"`) &&
        sitemap.text.includes(`hreflang="en" href="${base}/locations/${branch.id}"`),
      "branch alternate hreflang links missing in sitemap",
    );
    for (const excluded of ["/private", "/old-home", "/offers"]) {
      check(!sitemap.text.includes(excluded), `sitemap leaked excluded path ${excluded}`);
    }
    check(
      locMatches.includes(`${base}/home`) && locMatches.includes(`${base}/accueil`),
      "sitemap missing localized public pages",
    );
    const robots = await req(base, "/api/v1/public/seo/robots.txt");
    check(
      robots.status === 200 &&
        robots.text.includes("User-agent: *") &&
        robots.text.includes("Disallow: /admin") &&
        robots.text.includes(`Sitemap: ${base}/api/v1/public/seo/sitemap.xml`),
      `robots.txt mismatch: ${robots.text}`,
    );
    for (const excluded of ["/private", "/old-home", "/offers"]) {
      check(!sitemap.text.includes(excluded), `sitemap leaked excluded path ${excluded}`);
    }
    pass(
      `M06-1/2 ${dialect}: branch page had matching LocalBusiness schema, en/fr alternates, ${branchLocCount} canonical sitemap entry; private/redirect/non-indexable excluded from sitemap and robots listed sitemap`,
    );

    // M06-3 scans and retired-release isolation.
    const initialDiagnostics = seoDiagnosticsResponseSchema.parse(
      (await req(base, "/api/v1/seo/diagnostics", { cookie: ownerCookie })).json,
    );
    check(
      initialDiagnostics.releaseId === release1Id &&
        initialDiagnostics.generation === 1 &&
        initialDiagnostics.latestScanId === null &&
        initialDiagnostics.entries.length === 0,
      "initial diagnostics mismatch",
    );
    const scan1Trace = `m06a-scan1-${dialect}`;
    const scan1Res = await req(base, "/api/v1/seo/scans", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": scan1Trace },
      body: {},
    });
    check(scan1Res.status === 201, `scan1 enqueue failed: ${scan1Res.text}`);
    const scan1 = seoScanEnqueueResponseSchema.parse(scan1Res.json);
    check(scan1.releaseId === release1Id, "scan1 release mismatch");
    await runWorker(env);
    const diagnostics1 = seoDiagnosticsResponseSchema.parse(
      (await req(base, "/api/v1/seo/diagnostics", { cookie: ownerCookie })).json,
    );
    check(
      diagnostics1.releaseId === release1Id &&
        diagnostics1.generation === 1 &&
        diagnostics1.latestScanId === scan1.scanId &&
        diagnostics1.entries.length === 7 &&
        diagnostics1.entries.find((entry) => entry.url === `en:/locations/${branch.id}`)?.result ===
          "ok" &&
        diagnostics1.entries.find((entry) => entry.url === `fr:/succursales/${branch.id}`)
          ?.result === "ok" &&
        diagnostics1.entries.find((entry) => entry.url === "en:/private")?.result === "private" &&
        diagnostics1.entries.find((entry) => entry.url === "en:/old-home")?.result === "redirected",
      `scan1 diagnostics mismatch: ${JSON.stringify(diagnostics1)}`,
    );

    // Publish release2 with new branch revision.
    const branchDesignResponse = await req(base, `/api/v1/designs/${branchDesignId}`, {
      cookie: ownerCookie,
    });
    check(branchDesignResponse.status === 200, "branch design read failed");
    const branchHeadRev = revisionByKey.get(`locations-${branch.id}:en`);
    check(typeof branchHeadRev === "string", "branch head revision missing");
    const branchV2 = await createReleasedRevision(
      `locations-${branch.id}`,
      "en",
      "Downtown Branch v2",
      branchHeadRev,
    );
    const revisionIds2 = revisionIds.map((id) => (id === branchHeadRev ? branchV2 : id));
    const release2Save = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 1, revisionIds: revisionIds2, redirects },
    });
    check(release2Save.status === 201, `release2 failed: ${release2Save.text}`);
    const release2 = siteReleaseCreateResponseSchema.parse(release2Save.json);
    check(release2.state === "active", "release2 not active");
    const release2Id = release2.releaseId;
    const release2Page = seoPublicPageSchema.parse(
      (await req(base, `/api/v1/public/seo/page?locale=en&path=/locations/${branch.id}`)).json,
    );
    check(
      release2Page.generation === 2 && release2Page.releaseId === release2Id,
      "release2 public SEO generation mismatch",
    );

    const scan2Trace = `m06a-scan2-${dialect}`;
    const scan2Res = await req(base, "/api/v1/seo/scans", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": scan2Trace },
      body: {},
    });
    check(scan2Res.status === 201, `scan2 enqueue failed: ${scan2Res.text}`);
    const scan2 = seoScanEnqueueResponseSchema.parse(scan2Res.json);
    await runWorker(env);
    const diagnostics2 = seoDiagnosticsResponseSchema.parse(
      (await req(base, "/api/v1/seo/diagnostics", { cookie: ownerCookie })).json,
    );
    check(
      diagnostics2.releaseId === release2Id &&
        diagnostics2.generation === 2 &&
        diagnostics2.latestScanId === scan2.scanId &&
        diagnostics2.entries.length === 7,
      `scan2 diagnostics mismatch: ${JSON.stringify(diagnostics2)}`,
    );
    const diagnosticsBeforeRetired = JSON.stringify(diagnostics2);

    // Slow scan of retired release1 completes later; must not replace current diagnostics.
    const retiredTrace = `m06a-scan-retired-${dialect}`;
    const retiredRes = await req(base, "/api/v1/seo/scans", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": retiredTrace },
      body: { releaseId: release1Id },
    });
    check(retiredRes.status === 201, `retired scan enqueue failed: ${retiredRes.text}`);
    const retiredScan = seoScanEnqueueResponseSchema.parse(retiredRes.json);
    check(retiredScan.releaseId === release1Id, "retired scan release mismatch");
    await runWorker(env);
    const retiredRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM seo_scan WHERE scan_id = ? AND release_id = ?",
      [retiredScan.scanId, release1Id],
    );
    check(Number(retiredRows[0]?.count) === 7, "retired scan rows were not recorded");
    const diagnosticsAfterRetired = await req(base, "/api/v1/seo/diagnostics", {
      cookie: ownerCookie,
    });
    check(
      diagnosticsAfterRetired.status === 200 &&
        JSON.stringify(seoDiagnosticsResponseSchema.parse(diagnosticsAfterRetired.json)) ===
          diagnosticsBeforeRetired,
      "retired release scan replaced current diagnostics",
    );
    pass(
      `M06-3 ${dialect}: scan diagnostics tracked release1 then release2 (7 routes each); retired release1 scan completed later without replacing live release2 diagnostics`,
    );

    // Audit/outbox/database evidence.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'seo.%' ORDER BY action, at",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const metaAudit = auditRows.filter((row) => row.action === "seo.meta.updated");
    const scanRequested = auditRows.filter((row) => row.action === "seo.scan.requested");
    const scannedAudit = auditRows.filter((row) => row.action === "seo.scanned");
    check(
      metaAudit.length === 9 &&
        scanRequested.length === 3 &&
        scannedAudit.length === 3 &&
        scanRequested.some((row) => row.trace === scan1Trace) &&
        scanRequested.some((row) => row.trace === retiredTrace) &&
        !auditText.includes("Welcome to Acme") &&
        !auditText.includes("Downtown Branch") &&
        !auditText.includes("Wrong Branch Name") &&
        auditText.includes("canonicalSet") &&
        auditText.includes("urlCount"),
      `SEO audit mismatch: count=${auditRows.length} text=${auditText.slice(0, 300)}`,
    );
    const outboxRows = await inspector.query<{
      event_version: number | string;
      aggregate_id: string;
      trace: string;
      payload: unknown;
      stream_sequence: number | string;
    }>(
      "SELECT event_version, aggregate_id, trace, payload, stream_sequence FROM outbox WHERE event_type = 'seo.scanned' AND aggregate_type = 'seo_scan' ORDER BY occurred_at, id",
    );
    check(
      outboxRows.length === 3 &&
        outboxRows.every(
          (row) =>
            Number(row.event_version) === 1 &&
            Number(row.stream_sequence) === 1 &&
            (parseJson(row.payload) as Record<string, unknown>).scanId === row.aggregate_id,
        ) &&
        outboxRows.some((row) => row.aggregate_id === scan1.scanId && row.trace === scan1Trace) &&
        outboxRows.some(
          (row) => row.aggregate_id === retiredScan.scanId && row.trace === retiredTrace,
        ) &&
        (
          parseJson(outboxRows.find((row) => row.aggregate_id === retiredScan.scanId)?.payload) as
            | Record<string, unknown>
            | undefined
        )?.releaseId === release1Id,
      `seo.scanned outbox mismatch: rows=${outboxRows.length}`,
    );
    const metaRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM seo_meta",
    );
    check(Number(metaRows[0]?.count) === 4, "seo_meta row count mismatch");
    const routeRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM site_route WHERE release_id = ? AND kind = 'redirect'",
      [release2Id],
    );
    check(Number(routeRows[0]?.count) === 1, "redirect route row missing on release2");
    const scanRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM seo_scan",
    );
    check(Number(scanRows[0]?.count) === 21, "seo_scan total rows mismatch");
    pass(
      `M06.A ${dialect}: checklist audit/outbox redaction, seo.scanned events for 3 scans, 4 meta rows, redirect route and 21 scan rows verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedBranch = seoPublicPageSchema.parse(
      (await req(base, `/api/v1/public/seo/page?locale=en&path=/locations/${branch.id}`)).json,
    );
    const reloadedSitemap = await req(base, "/api/v1/public/seo/sitemap.xml");
    const reloadedDiagnostics = seoDiagnosticsResponseSchema.parse(
      (await req(base, "/api/v1/seo/diagnostics", { cookie: ownerCookie })).json,
    );
    check(
      reloadedBranch.releaseId === release2Id &&
        reloadedBranch.generation === 2 &&
        reloadedSitemap.status === 200 &&
        !reloadedSitemap.text.includes("/private") &&
        reloadedDiagnostics.latestScanId === scan2.scanId &&
        reloadedDiagnostics.releaseId === release2Id,
      "SEO metadata/sitemap/diagnostics did not persist after restart",
    );
    pass(
      `M06.A ${dialect}: branch metadata, sitemap exclusions and current release2 diagnostics persisted after restart`,
    );
    void branchDesignResponse;
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M06.A checks passed\n");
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
