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
  sitePublicPageResponseSchema,
  siteReleaseCreateResponseSchema,
  siteReleaseDetailResponseSchema,
  siteScheduleListResponseSchema,
  siteScheduleResponseSchema,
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
  process.env.M01B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m01b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerHandle: DatabaseHandle;
  if (dialect === "sqlite") {
    const path = join(workDir, "m01b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    workerHandle = openSqliteDatabase(path);
  } else {
    const name = `svc_m01b_${process.pid}`;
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
  const claimToken = `m01b-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m01b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  const silentLogger = createWorkerLogger({ level: "silent" });
  const runWorkerAt = async (now: number) =>
    runDueJobsOnce(workerHandle, {
      workerId: `w-m01b-${now}`,
      mode: "separate",
      clock: fixedClock(now),
      leaseMs: 60_000,
      batchSize: 50,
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

    // Localization paths and designs for home and menu.
    for (const [subject, enPath] of [
      ["home", "/home"],
      ["menu", "/menu"],
    ] as const) {
      const source = await req(base, `/api/v1/translation-sources/${subject}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields: { heading: subject }, requiredFields: [] },
      });
      check(source.status === 200, `translation source ${subject} failed: ${source.text}`);
      const pathSave = await req(base, `/api/v1/translations/${subject}/en`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: {}, path: enPath },
      });
      check(pathSave.status === 200, `translation path ${subject} failed: ${pathSave.text}`);
    }
    const designHome = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "home", locale: "en" },
        })
      ).json,
    ).design;
    const designMenu = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "menu", locale: "en" },
        })
      ).json,
    ).design;
    const saveAndRelease = async (designId: string, baseRev: string | null, title: string) => {
      const saved = designRevisionCreateResponseSchema.parse(
        (
          await req(base, `/api/v1/designs/${designId}/revisions`, {
            method: "POST",
            cookie: ownerCookie,
            body: { base: baseRev, tree: pageTree(title) },
          })
        ).json,
      );
      const released = await req(
        base,
        `/api/v1/designs/${designId}/revisions/${saved.revisionId}/release`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(released.status === 200, `design release ${title} failed: ${released.text}`);
      designReleaseResponseSchema.parse(released.json);
      return saved.revisionId;
    };
    const homeOne = await saveAndRelease(designHome.id, null, "Home One");
    const homeTwo = await saveAndRelease(designHome.id, homeOne, "Home Two");
    const homeThree = await saveAndRelease(designHome.id, homeTwo, "Home Three");
    const homeFour = await saveAndRelease(designHome.id, homeThree, "Home Four");
    const menuOne = await saveAndRelease(designMenu.id, null, "Menu One");
    const menuTwo = await saveAndRelease(designMenu.id, menuOne, "Menu Two");
    const menuThree = await saveAndRelease(designMenu.id, menuTwo, "Menu Three");

    const publishDirect = async (baseGeneration: number, revisionIds: string[]) => {
      const response = await req(base, "/api/v1/site/releases", {
        method: "POST",
        cookie: ownerCookie,
        body: { baseGeneration, revisionIds },
      });
      check(response.status === 201, `direct release failed: ${response.text}`);
      const parsed = siteReleaseCreateResponseSchema.parse(response.json);
      check(parsed.state === "active", "direct release not active");
      return parsed.releaseId;
    };
    const publishInitial = await publishDirect(0, [homeOne, menuOne]);
    const initial = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      initial.releaseId === publishInitial &&
        initial.generation === 1 &&
        pageTitle(initial.tree) === "Home One",
      "initial live site mismatch",
    );

    const createSchedule = async (body: Record<string, unknown>, expectedStatus = 201) => {
      const response = await req(base, "/api/v1/site/schedules", {
        method: "POST",
        cookie: ownerCookie,
        body,
      });
      check(
        response.status === expectedStatus,
        `schedule create expected ${expectedStatus}, got ${response.status}: ${response.text}`,
      );
      return siteScheduleResponseSchema.parse(response.json).schedule;
    };
    const getSchedule = async (id: string) =>
      siteScheduleResponseSchema.parse(
        (await req(base, `/api/v1/site/schedules/${id}`, { cookie: ownerCookie })).json,
      ).schedule;
    const getPublic = async (path: string) =>
      sitePublicPageResponseSchema.parse(
        (await req(base, `/api/v1/public/site/page?locale=en&path=${path}`)).json,
      );
    const expectPageMissing = async (path: string) => {
      expectError(
        await req(base, `/api/v1/public/site/page?locale=en&path=${path}`),
        404,
        "SITE_PAGE_NOT_FOUND",
      );
    };

    const invalidPast = await req(base, "/api/v1/site/schedules", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        action: "publish",
        scope: "site",
        revisionIds: [homeTwo],
        baseGeneration: 1,
        scheduledAt: Date.now() - 1000,
      },
    });
    expectError(invalidPast, 400, "INVALID_REQUEST");
    const staleSchedule = await req(base, "/api/v1/site/schedules", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        action: "publish",
        scope: "site",
        revisionIds: [homeTwo],
        baseGeneration: 9,
        scheduledAt: Date.now() + 60_000,
      },
    });
    expectError(staleSchedule, 409, "STALE_GENERATION");
    const wrongPagePublish = await req(base, "/api/v1/site/schedules", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        action: "publish",
        scope: "page",
        pageKey: "home",
        locale: "en",
        revisionIds: [menuThree],
        baseGeneration: 1,
        scheduledAt: Date.now() + 60_000,
      },
    });
    expectError(wrongPagePublish, 400, "INVALID_REQUEST");
    const missingTargetUnpublish = await req(base, "/api/v1/site/schedules", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        action: "unpublish",
        scope: "page",
        pageKey: "offers",
        baseGeneration: 1,
        scheduledAt: Date.now() + 60_000,
      },
    });
    expectError(missingTargetUnpublish, 400, "INVALID_REQUEST");

    // 1. Scheduled whole-site publish.
    const t1 = Date.now() + 60_000;
    const schedPublishSite = await createSchedule({
      action: "publish",
      scope: "site",
      revisionIds: [homeTwo, menuTwo],
      baseGeneration: 1,
      scheduledAt: t1,
    });
    check(
      schedPublishSite.state === "scheduled" &&
        schedPublishSite.action === "publish" &&
        schedPublishSite.scope === "site" &&
        schedPublishSite.baseGeneration === 1 &&
        schedPublishSite.baseReleaseId === publishInitial &&
        schedPublishSite.releaseId !== null &&
        schedPublishSite.scheduledAt === t1,
      `publish site schedule mismatch: ${JSON.stringify(schedPublishSite)}`,
    );
    const preparedPublish = siteReleaseDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/site/releases/${schedPublishSite.releaseId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      preparedPublish.release.state === "ready" &&
        preparedPublish.release.generation === null &&
        preparedPublish.manifest?.pages.some((page) => page.pageKey === "home") === true &&
        pageTitle((await getPublic("/home")).tree) === "Home One",
      "scheduled publish should prepare ready release without changing live site",
    );
    const scheduledAudit = await inspector.query<{ trace: string; change: unknown }>(
      "SELECT trace, change FROM audit WHERE action = 'site.scheduled' AND target_key = ?",
      [`site_schedule:${schedPublishSite.id}`],
    );
    check(
      scheduledAudit.length === 1 &&
        parseJson(scheduledAudit[0]?.change).scheduleId === schedPublishSite.id &&
        parseJson(scheduledAudit[0]?.change).action === "publish",
      "site.scheduled audit mismatch",
    );
    const run1 = await runWorkerAt(t1 + 1000);
    check(run1.completed >= 1, "scheduled publish worker did not complete");
    const appliedPublishSite = await getSchedule(schedPublishSite.id);
    check(
      appliedPublishSite.state === "applied" &&
        appliedPublishSite.appliedGeneration === 2 &&
        appliedPublishSite.failureCode === null,
      `scheduled publish site not applied: ${JSON.stringify(appliedPublishSite)}`,
    );
    const liveAfterPublish = await getPublic("/home");
    const menuAfterPublish = await getPublic("/menu");
    check(
      liveAfterPublish.generation === 2 &&
        liveAfterPublish.releaseId === schedPublishSite.releaseId &&
        pageTitle(liveAfterPublish.tree) === "Home Two" &&
        pageTitle(menuAfterPublish.tree) === "Menu Two",
      "scheduled whole-site publish did not activate release",
    );
    pass(
      `M01.B ${dialect}: scheduled whole-site publish prepared ready release, kept old live page, then activated generation 2 at due time`,
    );

    // 2. Scheduled single-page publish.
    const t2 = t1 + 60_000;
    const schedPublishPage = await createSchedule({
      action: "publish",
      scope: "page",
      pageKey: "home",
      locale: "en",
      revisionIds: [homeThree],
      baseGeneration: 2,
      scheduledAt: t2,
    });
    await runWorkerAt(t2 + 1000);
    const appliedPublishPage = await getSchedule(schedPublishPage.id);
    const homeAfterPagePublish = await getPublic("/home");
    const menuAfterPagePublish = await getPublic("/menu");
    check(
      appliedPublishPage.state === "applied" &&
        appliedPublishPage.appliedGeneration === 3 &&
        homeAfterPagePublish.generation === 3 &&
        homeAfterPagePublish.releaseId === schedPublishPage.releaseId &&
        pageTitle(homeAfterPagePublish.tree) === "Home Three" &&
        pageTitle(menuAfterPagePublish.tree) === "Menu Two",
      "scheduled single-page publish mismatch",
    );
    pass(`M01.B ${dialect}: scheduled single-page publish updated home only at generation 3`);

    // 3. Scheduled single-page unpublish.
    const t3 = t2 + 60_000;
    const schedUnpublishPage = await createSchedule({
      action: "unpublish",
      scope: "page",
      pageKey: "menu",
      locale: "en",
      baseGeneration: 3,
      scheduledAt: t3,
    });
    await runWorkerAt(t3 + 1000);
    const appliedUnpublishPage = await getSchedule(schedUnpublishPage.id);
    const homeAfterUnpublish = await getPublic("/home");
    await expectPageMissing("/menu");
    const unpublishRelease = siteReleaseDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/site/releases/${schedUnpublishPage.releaseId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      appliedUnpublishPage.state === "applied" &&
        appliedUnpublishPage.appliedGeneration === 4 &&
        homeAfterUnpublish.generation === 4 &&
        pageTitle(homeAfterUnpublish.tree) === "Home Three" &&
        unpublishRelease.manifest?.pages.length === 1 &&
        unpublishRelease.manifest.pages[0]?.pageKey === "home" &&
        unpublishRelease.manifest.routes.length === 1 &&
        unpublishRelease.manifest.routes[0]?.path === "/home",
      "scheduled single-page unpublish mismatch",
    );
    pass(
      `M01.B ${dialect}: scheduled single-page unpublish removed menu route at generation 4 while home stayed served`,
    );

    // 4. Scheduled single-page expiration.
    const t4 = t3 + 60_000;
    const schedExpirePage = await createSchedule({
      action: "expire",
      scope: "page",
      pageKey: "home",
      locale: "en",
      baseGeneration: 4,
      scheduledAt: t4,
    });
    await runWorkerAt(t4 + 1000);
    const appliedExpirePage = await getSchedule(schedExpirePage.id);
    await expectPageMissing("/home");
    const expirePageRelease = siteReleaseDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/site/releases/${schedExpirePage.releaseId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      appliedExpirePage.state === "applied" &&
        appliedExpirePage.appliedGeneration === 5 &&
        expirePageRelease.manifest?.pages.length === 0 &&
        expirePageRelease.manifest.routes.length === 0,
      "scheduled single-page expiration mismatch",
    );
    pass(`M01.B ${dialect}: scheduled single-page expiration removed last page at generation 5`);

    // Restore both pages directly, then expire whole site.
    const restore6 = await publishDirect(5, [homeThree, menuTwo]);
    const t5 = t4 + 60_000;
    const schedExpireSite = await createSchedule({
      action: "expire",
      scope: "site",
      baseGeneration: 6,
      scheduledAt: t5,
    });
    await runWorkerAt(t5 + 1000);
    const appliedExpireSite = await getSchedule(schedExpireSite.id);
    await expectPageMissing("/home");
    await expectPageMissing("/menu");
    check(
      appliedExpireSite.state === "applied" &&
        appliedExpireSite.appliedGeneration === 7 &&
        restore6.length > 0,
      "scheduled whole-site expiration mismatch",
    );
    pass(
      `M01.B ${dialect}: scheduled whole-site expiration removed all pages and routes at generation 7`,
    );

    // Restore and schedule unpublish whole site.
    await publishDirect(7, [homeThree, menuTwo]);
    const t6 = t5 + 60_000;
    const schedUnpublishSite = await createSchedule({
      action: "unpublish",
      scope: "site",
      baseGeneration: 8,
      scheduledAt: t6,
    });
    await runWorkerAt(t6 + 1000);
    const appliedUnpublishSite = await getSchedule(schedUnpublishSite.id);
    await expectPageMissing("/home");
    check(
      appliedUnpublishSite.state === "applied" && appliedUnpublishSite.appliedGeneration === 9,
      "scheduled whole-site unpublish mismatch",
    );
    pass(`M01.B ${dialect}: scheduled whole-site unpublish removed the site at generation 9`);

    // Missed job rechecks its base: another release advances generation before due job runs.
    await publishDirect(9, [homeThree, menuTwo]);
    const tMiss = t6 + 60_000;
    const schedMiss = await createSchedule({
      action: "publish",
      scope: "site",
      revisionIds: [homeFour],
      baseGeneration: 10,
      scheduledAt: tMiss,
    });
    const competingReleaseId = await publishDirect(10, [homeThree, menuTwo]);
    const runMissed = await runWorkerAt(tMiss + 1000);
    check(runMissed.completed >= 1, "missed schedule worker did not process job");
    const missed = await getSchedule(schedMiss.id);
    check(
      missed.state === "missed" &&
        missed.failureCode === "base_changed" &&
        missed.appliedGeneration === null &&
        parseJson(missed.failureDetail).expectedBaseGeneration === 10 &&
        parseJson(missed.failureDetail).currentGeneration === 11 &&
        missed.releaseId !== null,
      `missed schedule mismatch: ${JSON.stringify(missed)}`,
    );
    const liveAfterMiss = await getPublic("/home");
    const preparedMiss = siteReleaseDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/site/releases/${missed.releaseId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      liveAfterMiss.generation === 11 &&
        liveAfterMiss.releaseId === competingReleaseId &&
        pageTitle(liveAfterMiss.tree) === "Home Three" &&
        preparedMiss.release.state === "ready" &&
        preparedMiss.release.generation === null &&
        preparedMiss.manifest?.pages.some(
          (page) => page.pageKey === "home" && page.designRevisionId === homeFour,
        ) === true,
      "missed schedule should leave newer live release and prepared release untouched",
    );
    const scheduleJobs = await inspector.query<{ id: string; state: string; payload: unknown }>(
      "SELECT id, state, payload FROM job WHERE kind = 'site.schedule' ORDER BY created_at ASC, id ASC",
    );
    const missedJob = scheduleJobs.find(
      (job) => parseJson(job.payload).scheduleId === schedMiss.id,
    );
    const missedAttempt = missedJob
      ? await inspector.query<{ result: string }>(
          "SELECT result FROM job_attempt WHERE job_id = ? ORDER BY number DESC LIMIT 1",
          [missedJob.id],
        )
      : [];
    check(
      missedJob?.state === "completed" &&
        missed.state === "missed" &&
        missedAttempt[0]?.result === "missed",
      `missed job row mismatch: ${JSON.stringify({ missedJob, missedAttempt })}`,
    );
    const missedAudit = await inspector.query<{ change: unknown; trace: string }>(
      "SELECT change, trace FROM audit WHERE action = 'site.schedule_missed' AND target_key = ?",
      [`site_schedule:${schedMiss.id}`],
    );
    check(
      missedAudit.length === 1 &&
        parseJson(missedAudit[0]?.change).expectedBaseGeneration === 10 &&
        parseJson(missedAudit[0]?.change).currentGeneration === 11,
      "missed schedule audit mismatch",
    );
    const missedEvent = await inspector.query<{ payload: unknown; trace: string }>(
      "SELECT payload, trace FROM outbox WHERE event_type = 'site.schedule_missed' AND aggregate_id = ?",
      [schedMiss.id],
    );
    check(
      missedEvent.length === 1 &&
        parseJson(missedEvent[0]?.payload).reason === "base_changed" &&
        parseJson(missedEvent[0]?.payload).currentGeneration === 11,
      "missed schedule outbox mismatch",
    );
    pass(
      `M01.B ${dialect}: missed job rechecked its base, marked schedule missed at expected gen 10 vs current 11 without overwriting newer live release`,
    );

    // Cancel scheduled action before due time.
    const tCancel = tMiss + 60_000;
    const schedCancel = await createSchedule({
      action: "expire",
      scope: "page",
      pageKey: "home",
      locale: "en",
      baseGeneration: 11,
      scheduledAt: tCancel,
    });
    const cancelResponse = await req(base, `/api/v1/site/schedules/${schedCancel.id}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(cancelResponse.status === 200, `cancel failed: ${cancelResponse.text}`);
    const cancelled = siteScheduleResponseSchema.parse(cancelResponse.json).schedule;
    check(
      cancelled.state === "cancelled" && cancelled.appliedGeneration === null,
      "cancel state mismatch",
    );
    const cancelledRelease = siteReleaseDetailResponseSchema.parse(
      (await req(base, `/api/v1/site/releases/${schedCancel.releaseId}`, { cookie: ownerCookie }))
        .json,
    );
    check(
      cancelledRelease.release.state === "failed" &&
        cancelledRelease.release.failureCode === "schedule_cancelled",
      "cancelled schedule release was not marked failed",
    );
    const cancelJobs = await inspector.query<{ id: string; state: string; payload: unknown }>(
      "SELECT id, state, payload FROM job WHERE kind = 'site.schedule' ORDER BY created_at ASC, id ASC",
    );
    const cancelJob = cancelJobs.find(
      (job) => parseJson(job.payload).scheduleId === schedCancel.id,
    );
    const cancelJobState = cancelJob
      ? await inspector.query<{ state: string }>("SELECT state FROM job WHERE id = ?", [
          cancelJob.id,
        ])
      : [];
    check(
      cancelJobState.length === 1 && cancelJobState[0]?.state === "cancelled",
      "schedule job not cancelled",
    );
    await runWorkerAt(tCancel + 1000);
    const stillCancelled = await getSchedule(schedCancel.id);
    const liveAfterCancel = await getPublic("/home");
    check(
      stillCancelled.state === "cancelled" &&
        liveAfterCancel.generation === 11 &&
        pageTitle(liveAfterCancel.tree) === "Home Three",
      "cancelled schedule applied after due time",
    );
    expectError(
      await req(base, `/api/v1/site/schedules/${schedCancel.id}/cancel`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "SITE_SCHEDULE_NOT_CANCELLABLE",
    );
    pass(
      `M01.B ${dialect}: cancelled schedule kept release failed and job cancelled, did not apply at due time`,
    );

    // List, DB/audit/outbox invariants.
    const schedulesList = siteScheduleListResponseSchema.parse(
      (await req(base, "/api/v1/site/schedules", { cookie: ownerCookie })).json,
    );
    check(
      schedulesList.schedules.length === 8 &&
        schedulesList.schedules.filter((s) => s.state === "applied").length === 6 &&
        schedulesList.schedules.filter((s) => s.state === "missed").length === 1 &&
        schedulesList.schedules.filter((s) => s.state === "cancelled").length === 1,
      `schedule list mismatch: ${schedulesList.schedules.map((s) => s.state).join(",")}`,
    );
    const dbScheduleStates = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM site_schedule GROUP BY state ORDER BY state",
    );
    const stateMap = new Map(dbScheduleStates.map((row) => [row.state, Number(row.count)]));
    check(
      stateMap.get("applied") === 6 &&
        stateMap.get("missed") === 1 &&
        stateMap.get("cancelled") === 1,
      `DB schedule states mismatch: ${JSON.stringify(dbScheduleStates)}`,
    );
    const releaseCounts = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM site_release GROUP BY state ORDER BY state",
    );
    const releaseStateMap = new Map(releaseCounts.map((row) => [row.state, Number(row.count)]));
    check(
      releaseStateMap.get("active") === 1 &&
        releaseStateMap.get("superseded") === 10 &&
        releaseStateMap.get("ready") === 1 &&
        releaseStateMap.get("failed") === 1,
      `DB release states mismatch: ${JSON.stringify(releaseCounts)}`,
    );
    const liveDb = await inspector.query<{ generation: number | string; release_id: string }>(
      "SELECT generation, release_id FROM site_live WHERE singleton = ?",
      [dialect === "sqlite" ? 1 : true],
    );
    check(
      Number(liveDb[0]?.generation) === 11 && liveDb[0]?.release_id === competingReleaseId,
      "DB live pointer mismatch",
    );
    const attack = await inspector.query<{ action: string; count: number | string }>(
      "SELECT action, COUNT(*) AS count FROM audit WHERE action IN ('site.scheduled', 'site.schedule_applied', 'site.schedule_missed', 'site.schedule_cancelled') GROUP BY action ORDER BY action",
    );
    const auditMap = new Map(attack.map((row) => [row.action, Number(row.count)]));
    check(
      auditMap.get("site.scheduled") === 8 &&
        auditMap.get("site.schedule_applied") === 6 &&
        auditMap.get("site.schedule_missed") === 1 &&
        auditMap.get("site.schedule_cancelled") === 1,
      `schedule audit counts mismatch: ${JSON.stringify(attack)}`,
    );
    const siteAuditRows = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action LIKE 'site.%'",
    );
    const siteAuditText = siteAuditRows
      .map((row) => JSON.stringify(parseJson(row.change)))
      .join(" ");
    check(
      !siteAuditText.includes("Home One") &&
        !siteAuditText.includes("Home Two") &&
        !siteAuditText.includes("Home Three") &&
        !siteAuditText.includes("Home Four") &&
        !siteAuditText.includes("Menu Two"),
      "site schedule audit leaked page content titles",
    );
    const scheduleEvents = await inspector.query<{ event_type: string; count: number | string }>(
      "SELECT event_type, COUNT(*) AS count FROM outbox WHERE event_type IN ('site.scheduled', 'site.schedule_applied', 'site.schedule_missed', 'site.schedule_cancelled') GROUP BY event_type ORDER BY event_type",
    );
    const eventMap = new Map(scheduleEvents.map((row) => [row.event_type, Number(row.count)]));
    check(
      eventMap.get("site.scheduled") === 8 &&
        eventMap.get("site.schedule_applied") === 6 &&
        eventMap.get("site.schedule_missed") === 1,
      `schedule outbox counts mismatch: ${JSON.stringify(scheduleEvents)}`,
    );
    const publishedEvents = await inspector.query<{ stream_sequence: number | string }>(
      "SELECT stream_sequence FROM outbox WHERE event_type = 'site.published' AND aggregate_type = 'site' AND aggregate_id = 'live' ORDER BY stream_sequence",
    );
    check(
      publishedEvents.length === 11 &&
        publishedEvents.every((row, index) => Number(row.stream_sequence) === index + 1),
      `site.published sequential stream mismatch: count=${publishedEvents.length}`,
    );
    const jobStates = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM job WHERE kind = 'site.schedule' GROUP BY state ORDER BY state",
    );
    const jobMap = new Map(jobStates.map((row) => [row.state, Number(row.count)]));
    check(
      jobMap.get("completed") === 7 && jobMap.get("cancelled") === 1,
      `site.schedule job states mismatch: ${JSON.stringify(jobStates)}`,
    );
    check(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM site_schedule",
        )
      ).at(0)?.count !== undefined,
      "schedule table missing",
    );
    pass(
      `M01.B ${dialect}: list, DB states, audit/outbox counts, sequential site stream and redaction verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedSchedules = siteScheduleListResponseSchema.parse(
      (await req(base, "/api/v1/site/schedules", { cookie: ownerCookie })).json,
    );
    const reloadedLive = await getPublic("/home");
    const reloadedMissed = reloadedSchedules.schedules.find((s) => s.id === schedMiss.id);
    check(
      reloadedSchedules.schedules.length === 8 &&
        reloadedMissed?.state === "missed" &&
        reloadedMissed.failureCode === "base_changed" &&
        reloadedLive.generation === 11 &&
        reloadedLive.releaseId === competingReleaseId &&
        pageTitle(reloadedLive.tree) === "Home Three",
      "restart did not persist schedules or live state",
    );
    pass(
      `M01.B ${dialect}: applied/missed/cancelled schedules and live generation 11 persisted after restart`,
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
  process.stdout.write("M01.B checks passed\n");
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
