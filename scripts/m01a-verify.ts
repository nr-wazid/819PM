#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  designDetailResponseSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  localeResponseSchema,
  siteActivateResponseSchema,
  siteLiveResponseSchema,
  sitePageResponseSchema,
  sitePreviewResponseSchema,
  sitePublicPageResponseSchema,
  siteReleaseCreateResponseSchema,
  siteReleaseDetailResponseSchema,
  siteReleaseListResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M01A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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

function pageTree(title: string, extra?: Record<string, unknown>) {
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
              props: { title, ...(extra ?? {}) },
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
const workDir = mkdtempSync(join(WORK_DIR, "m01a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m01a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m01a_${process.pid}`;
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
  const claimToken = `m01a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m01a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const sitePage = await req(base, "/admin/site");
    check(
      sitePage.status === 200 && sitePage.text.includes("Website releases"),
      "Site admin page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/site"),
      "home page site link missing",
    );
    const ownerEmail = `owner-m01a-${dialect}@example.test`;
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
      body: { email: `staff-m01a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/site"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/site", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/site/releases", {
        method: "POST",
        cookie: staffCookie,
        body: { baseGeneration: 0, revisionIds: ["x"] },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/public/site/page?locale=en&path=/home"),
      404,
      "SITE_PAGE_NOT_FOUND",
    );

    // Localization metadata and paths.
    const fr = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(fr.status === 200, `fr locale setup failed: ${fr.text}`);
    localeResponseSchema.parse(fr.json);
    for (const [subject, enPath, frPath, frHeading] of [
      ["home", "/home", "/accueil", "Accueil"],
      ["offers", "/offers", null, null],
    ] as const) {
      const source = await req(base, `/api/v1/translation-sources/${subject}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields: { heading: subject }, requiredFields: [] },
      });
      check(source.status === 200, `source ${subject} failed: ${source.text}`);
      const enSave = await req(base, `/api/v1/translations/${subject}/en`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: {}, path: enPath },
      });
      check(enSave.status === 200, `en path ${subject} failed: ${enSave.text}`);
      if (frPath && frHeading) {
        const frSave = await req(base, `/api/v1/translations/${subject}/fr`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { sourceVersion: 1, fields: { heading: frHeading }, path: frPath },
        });
        check(frSave.status === 200, `fr path ${subject} failed: ${frSave.text}`);
      }
    }

    // Studio designs/revisions: released A/B/C(draft) for en home, released fr home.
    const designEn = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "home", locale: "en" },
        })
      ).json,
    ).design;
    const designFr = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "home", locale: "fr" },
        })
      ).json,
    ).design;
    async function saveAndRelease(
      designId: string,
      baseRevision: string | null,
      title: string,
      release: boolean,
      extra?: Record<string, unknown>,
    ): Promise<string> {
      const saved = designRevisionCreateResponseSchema.parse(
        (
          await req(base, `/api/v1/designs/${designId}/revisions`, {
            method: "POST",
            cookie: ownerCookie,
            body: { base: baseRevision, tree: pageTree(title, extra) },
          })
        ).json,
      );
      if (release) {
        const released = await req(
          base,
          `/api/v1/designs/${designId}/revisions/${saved.revisionId}/release`,
          { method: "POST", cookie: ownerCookie, body: {} },
        );
        check(released.status === 200, `studio release ${title} failed: ${released.text}`);
        designReleaseResponseSchema.parse(released.json);
      }
      return saved.revisionId;
    }
    const revA = await saveAndRelease(designEn.id, null, "Version A", true);
    const revB = await saveAndRelease(designEn.id, revA, "Version B", true);
    const revC = await saveAndRelease(designEn.id, revB, "Version C", false);
    const revFr = await saveAndRelease(designFr.id, null, "Accueil", true);
    const designDraftHead = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designEn.id}`, { cookie: ownerCookie })).json,
    );
    check(
      designDraftHead.headRevision?.id === revC && designDraftHead.headRevision.status === "draft",
      "Studio latest draft head was not revC",
    );

    // Page config/layout.
    const pageConfig = sitePageResponseSchema.parse(
      (
        await req(base, "/api/v1/site/pages/home", {
          method: "PUT",
          cookie: ownerCookie,
          body: { access: "public", layoutKey: "default/wide" },
        })
      ).json,
    ).page;
    check(
      pageConfig.key === "home" &&
        pageConfig.access === "public" &&
        pageConfig.layoutKey === "default/wide",
      "page configuration mismatch",
    );
    expectError(
      await req(base, "/api/v1/site/pages/home", {
        method: "PUT",
        cookie: ownerCookie,
        body: { layoutKey: "default/missing" },
      }),
      400,
      "INVALID_REQUEST",
    );

    // M01-1 two releases, rollback, latest draft survives.
    const initialLive = siteLiveResponseSchema.parse(
      (await req(base, "/api/v1/site", { cookie: ownerCookie })).json,
    );
    check(
      initialLive.generation === 0 && initialLive.releaseId === null,
      "initial live site mismatch",
    );
    const rel1Trace = `m01a-rel1-${dialect}`;
    const release1Response = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": rel1Trace },
      body: { baseGeneration: 0, revisionIds: [revA, revFr] },
    });
    check(release1Response.status === 201, `release1 failed: ${release1Response.text}`);
    const release1Body = siteReleaseCreateResponseSchema.parse(release1Response.json);
    check(release1Body.state === "active", "release1 not active");
    const release1Id = release1Body.releaseId;
    const live1 = siteLiveResponseSchema.parse(
      (await req(base, "/api/v1/site", { cookie: ownerCookie })).json,
    );
    check(
      live1.generation === 1 &&
        live1.releaseId === release1Id &&
        live1.release?.generation === 1 &&
        live1.release.state === "active",
      "live generation 1 mismatch",
    );
    const pubPage1 = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      pubPage1.generation === 1 &&
        pubPage1.releaseId === release1Id &&
        pubPage1.pageKey === "home" &&
        pubPage1.layoutKey === "default/wide" &&
        pubPage1.layouts.join(",") === "default,default/wide" &&
        pageTitle(pubPage1.tree) === "Version A" &&
        pubPage1.assets.length === 0 &&
        pubPage1.menus.length === 0,
      "release1 public en page mismatch",
    );
    const pubFr1 = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=fr&path=/accueil")).json,
    );
    check(
      pubFr1.locale === "fr" && pageTitle(pubFr1.tree) === "Accueil",
      "release1 localized fr page mismatch",
    );
    const release2Response = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 1, revisionIds: [revB, revFr] },
    });
    check(release2Response.status === 201, `release2 failed: ${release2Response.text}`);
    const release2Id = siteReleaseCreateResponseSchema.parse(release2Response.json).releaseId;
    const pubPage2 = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      pubPage2.generation === 2 &&
        pubPage2.releaseId === release2Id &&
        pageTitle(pubPage2.tree) === "Version B",
      "release2 public page mismatch",
    );
    const designHeadBeforeRollback = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designEn.id}`, { cookie: ownerCookie })).json,
    );
    check(designHeadBeforeRollback.headRevision?.id === revC, "draft revC missing before rollback");
    const rollback = await req(base, `/api/v1/site/releases/${release1Id}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 2 },
    });
    check(rollback.status === 200, `rollback failed: ${rollback.text}`);
    const rollbackBody = siteActivateResponseSchema.parse(rollback.json);
    check(
      rollbackBody.releaseId === release1Id &&
        rollbackBody.state === "active" &&
        rollbackBody.generation === 3,
      "rollback response mismatch",
    );
    const pubAfterRollback = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      pubAfterRollback.generation === 3 &&
        pubAfterRollback.releaseId === release1Id &&
        pageTitle(pubAfterRollback.tree) === "Version A",
      "rollback did not restore Version A",
    );
    const designHeadAfterRollback = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designEn.id}`, { cookie: ownerCookie })).json,
    );
    check(
      designHeadAfterRollback.headRevision?.id === revC &&
        designHeadAfterRollback.headRevision.status === "draft" &&
        designHeadAfterRollback.revisions.length === 3,
      "rollback did not preserve latest draft revC",
    );
    const releasesAfterRollback = siteReleaseListResponseSchema.parse(
      (await req(base, "/api/v1/site/releases", { cookie: ownerCookie })).json,
    );
    check(
      releasesAfterRollback.live.generation === 3 &&
        releasesAfterRollback.releases.find((r) => r.id === release1Id)?.state === "active" &&
        releasesAfterRollback.releases.find((r) => r.id === release2Id)?.state === "superseded",
      "release states after rollback mismatch",
    );

    // M01-3 parallel readers during promotion see complete old or new layout only.
    const activatePromise = req(base, `/api/v1/site/releases/${release2Id}/activate`, {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 3 },
    });
    const readers = await Promise.all(
      Array.from({ length: 24 }, () =>
        req(base, "/api/v1/public/site/page?locale=en&path=/home").then((response) => ({
          status: response.status,
          body: response.status === 200 ? sitePublicPageResponseSchema.parse(response.json) : null,
        })),
      ),
    );
    const activateResult = await activatePromise;
    check(activateResult.status === 200, `parallel activation failed: ${activateResult.text}`);
    for (const reader of readers) {
      check(
        reader.status === 200 && reader.body !== null,
        "parallel reader did not see a full page",
      );
      const body = reader.body;
      const title = pageTitle(body.tree);
      check(
        (body.generation === 3 && body.releaseId === release1Id && title === "Version A") ||
          (body.generation === 4 && body.releaseId === release2Id && title === "Version B"),
        `parallel reader saw mixed/partial page: gen=${body.generation} release=${body.releaseId} title=${title}`,
      );
    }
    const liveAfterParallel = siteLiveResponseSchema.parse(
      (await req(base, "/api/v1/site", { cookie: ownerCookie })).json,
    );
    check(
      liveAfterParallel.generation === 4 &&
        liveAfterParallel.releaseId === release2Id &&
        liveAfterParallel.release?.state === "active",
      "parallel activation did not promote release2 at generation 4",
    );
    pass(
      `M01-1/3 ${dialect}: two releases, rollback restored Version A with draft revC intact; ${readers.length} parallel readers saw only complete gen3/gen4 pages`,
    );

    // M01-2 failed preparation and stale base leave live site intact.
    const releasesBeforeStale = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM site_release",
    );
    const staleAttempt = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 2, revisionIds: [revA, revFr] },
    });
    expectError(staleAttempt, 409, "STALE_GENERATION");
    check(
      staleAttempt.text.includes("4"),
      `stale error missing current generation: ${staleAttempt.text}`,
    );
    const releasesAfterStale = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM site_release",
    );
    check(
      Number(releasesAfterStale[0]?.count) === Number(releasesBeforeStale[0]?.count),
      "stale base created a release row",
    );

    const designOffers = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "offers", locale: "en" },
        })
      ).json,
    ).design;
    const badAssetRev = await saveAndRelease(designOffers.id, null, "Offers", true, {
      assetVersionId: "missing-asset-version",
    });
    const failedAsset = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 4, revisionIds: [badAssetRev] },
    });
    check(
      failedAsset.status === 201,
      `failed asset release should return 201: ${failedAsset.text}`,
    );
    const failedAssetBody = siteReleaseCreateResponseSchema.parse(failedAsset.json);
    check(failedAssetBody.state === "failed", "asset failure did not yield failed state");
    const failedAssetDetail = siteReleaseDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/site/releases/${failedAssetBody.releaseId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      failedAssetDetail.release.state === "failed" &&
        failedAssetDetail.release.failureCode === "asset_render_failed" &&
        JSON.stringify(failedAssetDetail.release.failureDetail).includes("missing-asset-version") &&
        failedAssetDetail.manifest === null,
      "failed asset release detail mismatch",
    );
    const failedAssetRoutes = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM site_route WHERE release_id = ?",
      [failedAssetBody.releaseId],
    );
    check(Number(failedAssetRoutes[0]?.count) === 0, "failed release wrote routes");

    // Unreleased design revision failure.
    const unreleased = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 4, revisionIds: [revC] },
    });
    check(unreleased.status === 201, "unreleased release response unexpected");
    const unreleasedBody = siteReleaseCreateResponseSchema.parse(unreleased.json);
    check(unreleasedBody.state === "failed", "unreleased revision should fail preparation");
    const unreleasedDetail = siteReleaseDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/site/releases/${unreleasedBody.releaseId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      unreleasedDetail.release.failureCode === "revision_not_released",
      "unreleased failure code mismatch",
    );

    // Reserved path failure.
    const reservedPathSave = await req(base, "/api/v1/translations/home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/admin" },
    });
    check(reservedPathSave.status === 200, `reserved path setup failed: ${reservedPathSave.text}`);
    const reservedRelease = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 4, revisionIds: [revA, revFr] },
    });
    check(reservedRelease.status === 201, "reserved path release response unexpected");
    const reservedBody = siteReleaseCreateResponseSchema.parse(reservedRelease.json);
    check(reservedBody.state === "failed", "reserved path release should fail");
    const reservedDetail = siteReleaseDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/site/releases/${reservedBody.releaseId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      reservedDetail.release.failureCode === "reserved_path",
      `reserved path failure code mismatch: ${reservedDetail.release.failureCode}`,
    );
    const restorePath = await req(base, "/api/v1/translations/home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/home" },
    });
    check(restorePath.status === 200, "restore home path failed");
    const liveAfterFailures = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      liveAfterFailures.generation === 4 &&
        liveAfterFailures.releaseId === release2Id &&
        pageTitle(liveAfterFailures.tree) === "Version B",
      "failed preparations altered live site",
    );
    pass(
      `M01-2 ${dialect}: stale base rejected 409 and asset/unreleased/reserved-path failures were recorded as failed releases without touching live gen4`,
    );

    // Private previews and protected page access.
    expectError(
      await req(base, "/api/v1/site/preview", {
        method: "POST",
        body: { revisionId: revC },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/site/preview", {
        method: "POST",
        cookie: staffCookie,
        body: { revisionId: revC },
      }),
      403,
      "FORBIDDEN",
    );
    const preview = sitePreviewResponseSchema.parse(
      (
        await req(base, "/api/v1/site/preview", {
          method: "POST",
          cookie: ownerCookie,
          body: { revisionId: revC },
        })
      ).json,
    );
    check(
      preview.valid &&
        preview.page?.designRevisionId === revC &&
        pageTitle({ root: preview.page.tree.root as Record<string, unknown> }) === "Version C" &&
        preview.dependencies.length >= 3,
      "private preview mismatch",
    );
    const liveAfterPreview = siteLiveResponseSchema.parse(
      (await req(base, "/api/v1/site", { cookie: ownerCookie })).json,
    );
    check(
      liveAfterPreview.generation === 4 && liveAfterPreview.releaseId === release2Id,
      "preview changed live site",
    );

    const protectPage = await req(base, "/api/v1/site/pages/home", {
      method: "PUT",
      cookie: ownerCookie,
      body: { access: "protected" },
    });
    check(protectPage.status === 200, `protect page failed: ${protectPage.text}`);
    const release3 = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 4, revisionIds: [revB, revFr] },
    });
    check(release3.status === 201, `protected release failed: ${release3.text}`);
    const release3Body = siteReleaseCreateResponseSchema.parse(release3.json);
    check(release3Body.state === "active", "protected release not active");
    expectError(
      await req(base, "/api/v1/public/site/page?locale=en&path=/home"),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/public/site/page?locale=en&path=/home", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    const protectedOwner = await req(base, "/api/v1/public/site/page?locale=en&path=/home", {
      cookie: ownerCookie,
    });
    check(
      protectedOwner.status === 200 &&
        sitePublicPageResponseSchema.parse(protectedOwner.json).access === "protected",
      "owner could not view protected page",
    );
    // Restore public access and publish release4 for restart/public persistence.
    const publicPageConfig = await req(base, "/api/v1/site/pages/home", {
      method: "PUT",
      cookie: ownerCookie,
      body: { access: "public" },
    });
    check(publicPageConfig.status === 200, "restore public page failed");
    const release4 = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 5, revisionIds: [revB, revFr] },
    });
    check(release4.status === 201, `release4 failed: ${release4.text}`);
    const release4Body = siteReleaseCreateResponseSchema.parse(release4.json);
    check(release4Body.state === "active", "release4 not active");
    const release4Id = release4Body.releaseId;
    pass(
      `M01.A ${dialect}: previews stayed private without changing live, protected page checked access before serving, public restored`,
    );

    // Audit/outbox/database checks.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'site.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      auditRows.some((row) => row.action === "site.page.updated") &&
        auditRows.some((row) => row.action === "site.published" && row.trace === rel1Trace) &&
        auditRows.some((row) => row.action === "site.release_failed"),
      "site audit rows/traces missing",
    );
    for (const marker of [
      "Version A",
      "Version B",
      "Version C",
      "Accueil",
      "missing-asset-version",
    ]) {
      check(!auditText.includes(marker), `site audit leaked content ${marker}`);
    }
    const outboxRows = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'site.published' AND aggregate_type = 'site' AND aggregate_id = 'live' ORDER BY stream_sequence",
    );
    check(
      outboxRows.length === 6 &&
        outboxRows.every((row, index) => Number(row.stream_sequence) === index + 1) &&
        outboxRows[0]?.trace === rel1Trace &&
        (parseJson(outboxRows[0]?.payload) as Record<string, unknown>).generation === 1 &&
        (parseJson(outboxRows[0]?.payload) as Record<string, unknown>).releaseId === release1Id,
      `site.published outbox mismatch: count=${outboxRows.length}`,
    );
    const dbLive = await inspector.query<{ release_id: string; generation: number | string }>(
      "SELECT release_id, generation FROM site_live WHERE singleton = ?",
      [dialect === "sqlite" ? 1 : true],
    );
    check(
      dbLive[0]?.release_id === release4Id && Number(dbLive[0]?.generation) === 6,
      "site_live row mismatch",
    );
    const dbRoutes = await inspector.query<{ locale: string; path: string; kind: string }>(
      "SELECT locale, path, kind FROM site_route WHERE release_id = ? ORDER BY locale",
      [release4Id],
    );
    check(
      dbRoutes.length === 2 &&
        dbRoutes.some(
          (row) => row.locale === "en" && row.path === "/home" && row.kind === "page",
        ) &&
        dbRoutes.some((row) => row.locale === "fr" && row.path === "/accueil"),
      "active release route rows mismatch",
    );
    const dbFailed = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM site_release WHERE state = 'failed'",
    );
    check(Number(dbFailed[0]?.count) === 3, "failed release count mismatch");
    const dbDep = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM site_dependency WHERE release_id = ?",
      [release4Id],
    );
    check(Number(dbDep[0]?.count) >= 4, "site dependency rows missing");
    const rev1Detail = siteReleaseDetailResponseSchema.parse(
      (await req(base, `/api/v1/site/releases/${release1Id}`, { cookie: ownerCookie })).json,
    );
    check(
      rev1Detail.manifest?.pages.some(
        (page) =>
          page.locale === "en" &&
          page.path === "/home" &&
          page.designRevisionId === revA &&
          pageTitle({ root: page.tree.root as Record<string, unknown> }) === "Version A",
      ) === true,
      "frozen release1 manifest was not retained",
    );
    pass(
      `M01.A ${dialect}: site audit/outbox redaction and generation stream/route/dependency/frozen manifest rows verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedLive = siteLiveResponseSchema.parse(
      (await req(base, "/api/v1/site", { cookie: ownerCookie })).json,
    );
    const reloadedPublic = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const reloadedFr = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=fr&path=/accueil")).json,
    );
    const reloadedDraft = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designEn.id}`, { cookie: ownerCookie })).json,
    );
    check(
      reloadedLive.generation === 6 &&
        reloadedLive.releaseId === release4Id &&
        reloadedPublic.generation === 6 &&
        reloadedPublic.releaseId === release4Id &&
        pageTitle(reloadedPublic.tree) === "Version B" &&
        reloadedFr.locale === "fr" &&
        pageTitle(reloadedFr.tree) === "Accueil" &&
        reloadedDraft.headRevision?.id === revC &&
        reloadedDraft.headRevision.status === "draft",
      "site/release/public/draft state did not persist after restart",
    );
    pass(
      `M01.A ${dialect}: live generation 6 public pages and Studio draft revC persisted after restart`,
    );
    void release3Body;
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M01.A checks passed\n");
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
