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
  exportResponseSchema,
  moduleListResponseSchema,
  moduleTransitionResponseSchema,
  sitePublicPageResponseSchema,
  siteReleaseCreateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";
import { createWorkerLogger } from "../apps/worker/src/logger";
import { finalizeExportJob, runDueJobsOnce } from "../apps/worker/src/runtime";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M54B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
    : (value as Record<string, unknown>);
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
  write(sqlText: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const read = new Database(path, { readonly: true });
  const writeDb = new Database(path);
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return read.query(sqlText).all(...params) as T[];
    },
    async write(sqlText: string, params: unknown[] = []) {
      writeDb.query(sqlText).run(...params);
    },
    async close() {
      read.close();
      writeDb.close();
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
    async write(sqlText: string, params: unknown[] = []) {
      await pool.query(convert(sqlText), params);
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
  options: { method?: string; body?: unknown; cookie?: string } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl };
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

function pageTree(title: string, action?: string) {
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
              props: { title, ...(action ? { action } : {}) },
              children: [],
            },
          ],
        },
      ],
    },
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m54b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let workerHandle: DatabaseHandle;
  if (dialect === "sqlite") {
    const path = join(workDir, "m54b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    workerHandle = openSqliteDatabase(path);
  } else {
    const name = `svc_m54b_${process.pid}`;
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
  const claimToken = `m54b-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m54b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  const silentLogger = createWorkerLogger({ level: "silent" });
  try {
    const modulesPage = await req(base, "/admin/modules");
    check(
      modulesPage.status === 200 && modulesPage.text.includes("Modules"),
      "modules administration page missing",
    );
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

    const receptionistEmail = `receptionist-${dialect}@example.test`;
    const receptionistSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: receptionistEmail, password: PASSWORD, name: "Receptionist" },
    });
    check(receptionistSignUp.status === 200, "receptionist sign-up failed");
    const receptionistId = (receptionistSignUp.json as { user?: { id?: string } }).user?.id;
    check(typeof receptionistId === "string", "receptionist id missing");
    const receptionistCookie = cookieHeader(receptionistSignUp.response);
    const grant = await req(base, "/api/v1/roles/receptionist/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: receptionistId, scopeKey: "branch-a", enabled: true },
    });
    check(grant.status === 200, `receptionist grant failed: ${grant.text}`);

    const initialModules = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    check(
      initialModules.registeredRoutes.includes("/api/v1/exports") === false &&
        initialModules.registeredSearch.includes("exports.runs") === false,
      "exports routes/search should start unregistered",
    );
    expectError(
      await req(base, "/api/v1/exports", {
        method: "POST",
        cookie: receptionistCookie,
        body: { scopeKey: "branch-a" },
      }),
      403,
      "MODULE_DISABLED",
    );

    const enable = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 1 },
    });
    check(enable.status === 200, `enable exports failed: ${enable.text}`);
    const enabled = moduleTransitionResponseSchema.parse(enable.json);
    check(enabled.state === "active" && enabled.generation === 2, "enable generation mismatch");
    const afterEnable = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    check(
      afterEnable.registeredRoutes.filter((route) => route === "/api/v1/exports").length === 1 &&
        afterEnable.registeredSearch.filter((entry) => entry === "exports.runs").length === 1,
      "exports route/search registration mismatch after enable",
    );

    // Publish a live page carrying an action owned by the exports module.
    const source = await req(base, "/api/v1/translation-sources/home", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "Home" }, requiredFields: [] },
    });
    check(source.status === 200, `translation source failed: ${source.text}`);
    const pathSave = await req(base, "/api/v1/translations/home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/home" },
    });
    check(pathSave.status === 200, `translation path failed: ${pathSave.text}`);
    const design = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "home", locale: "en" },
        })
      ).json,
    ).design;
    const revActionSaved = designRevisionCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/designs/${design.id}/revisions`, {
          method: "POST",
          cookie: ownerCookie,
          body: { base: null, tree: pageTree("Home", "exports.run") },
        })
      ).json,
    );
    const revActionReleased = await req(
      base,
      `/api/v1/designs/${design.id}/revisions/${revActionSaved.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(
      revActionReleased.status === 200,
      `release action design failed: ${revActionReleased.text}`,
    );
    designReleaseResponseSchema.parse(revActionReleased.json);
    const release1 = siteReleaseCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/site/releases", {
          method: "POST",
          cookie: ownerCookie,
          body: { baseGeneration: 0, revisionIds: [revActionSaved.revisionId] },
        })
      ).json,
    );
    check(release1.state === "active", "site release with action not active");
    const publicWithAction = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      JSON.stringify(publicWithAction.tree).includes('"action":"exports.run"'),
      "public page missing published action",
    );

    // Published action prevents disabling module and is visible in module review.
    const modulesWithAction = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    const exportsWithAction = modulesWithAction.modules.find((mod) => mod.key === "exports");
    check(
      exportsWithAction?.liveActions.length === 1 &&
        exportsWithAction.liveActions[0]?.action === "exports.run" &&
        exportsWithAction.liveActions[0]?.pageKey === "home" &&
        exportsWithAction.liveActions[0]?.path === "/home" &&
        exportsWithAction.liveActions[0]?.releaseId === release1.releaseId,
      `published action review mismatch: ${JSON.stringify(exportsWithAction?.liveActions)}`,
    );
    const refused = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "inactive", generation: 2 },
    });
    const refusedError = expectError(refused, 409, "MODULE_IN_USE");
    check(
      refusedError.message.includes("exports.run") &&
        refusedError.message.includes("home") &&
        refusedError.message.includes("/home"),
      `live action refusal message missing detail: ${refusedError.message}`,
    );
    const stillActive = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    const exportsStillActive = stillActive.modules.find((mod) => mod.key === "exports");
    check(
      exportsStillActive?.activation.state === "active" &&
        exportsStillActive.activation.generation === 2 &&
        stillActive.registeredRoutes.includes("/api/v1/exports") &&
        stillActive.registeredSearch.includes("exports.runs") &&
        exportsStillActive.liveActions.length === 1,
      "refused disable changed module state/route/search/actions",
    );
    const transitionAuditAfterRefusal = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'module.transition' AND target_key = 'module:exports'",
    );
    check(
      Number(transitionAuditAfterRefusal[0]?.count) === 1,
      "refused disable wrote module transition audit",
    );
    pass(
      `M54.B ${dialect}: published exports.run action blocks disable with review detail; route/search stay registered and audit unchanged`,
    );

    // Pending work pauses while module is inactive.
    const exportJob1Response = await req(base, "/api/v1/exports", {
      method: "POST",
      cookie: receptionistCookie,
      body: { scopeKey: "branch-a" },
    });
    check(
      exportJob1Response.status === 202,
      `export job1 enqueue failed: ${exportJob1Response.text}`,
    );
    const job1 = exportResponseSchema.parse(exportJob1Response.json).jobId;
    const job1Pending = await inspector.query<{
      state: string;
      module_key: string | null;
      module_generation: number | string | null;
    }>("SELECT state, module_key, module_generation FROM job WHERE id = ?", [job1]);
    check(
      job1Pending[0]?.state === "pending" &&
        job1Pending[0]?.module_key === "exports" &&
        job1Pending[0]?.module_generation === null,
      `job1 module binding mismatch: ${JSON.stringify(job1Pending[0])}`,
    );

    // Drain the published action with a new release, then disable.
    const revPlainSaved = designRevisionCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/designs/${design.id}/revisions`, {
          method: "POST",
          cookie: ownerCookie,
          body: { base: revActionSaved.revisionId, tree: pageTree("Home") },
        })
      ).json,
    );
    const revPlainReleased = await req(
      base,
      `/api/v1/designs/${design.id}/revisions/${revPlainSaved.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(
      revPlainReleased.status === 200,
      `release drained design failed: ${revPlainReleased.text}`,
    );
    designReleaseResponseSchema.parse(revPlainReleased.json);
    const release2 = siteReleaseCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/site/releases", {
          method: "POST",
          cookie: ownerCookie,
          body: { baseGeneration: 1, revisionIds: [revPlainSaved.revisionId] },
        })
      ).json,
    );
    check(release2.state === "active", "drained site release not active");
    const publicDrained = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      JSON.stringify(publicDrained.tree).includes("exports.run") === false &&
        publicDrained.generation === 2,
      "drained release still contains published action",
    );
    const drainedModules = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    check(
      drainedModules.modules.every((mod) => mod.liveActions.length === 0),
      "drained live actions still present",
    );
    const disable = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "inactive", generation: 2 },
    });
    check(disable.status === 200, `disable exports after drain failed: ${disable.text}`);
    const disabled = moduleTransitionResponseSchema.parse(disable.json);
    check(
      disabled.state === "inactive" && disabled.generation === 3,
      "disable generation mismatch",
    );
    const afterDisable = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    check(
      afterDisable.registeredRoutes.includes("/api/v1/exports") === false &&
        afterDisable.registeredSearch.length === 0,
      "disable did not unregister route/search",
    );
    expectError(
      await req(base, "/api/v1/exports", {
        method: "POST",
        cookie: receptionistCookie,
        body: { scopeKey: "branch-a" },
      }),
      403,
      "MODULE_DISABLED",
    );
    const pausedRun = await runDueJobsOnce(workerHandle, {
      workerId: "w-m54b-paused",
      mode: "separate",
      leaseMs: 60_000,
      batchSize: 10,
      logger: silentLogger,
    });
    check(
      !pausedRun.results.some((result) => result.jobId === job1) && pausedRun.paused === 0,
      `inactive module job should not be claimed: ${JSON.stringify(pausedRun)}`,
    );
    const job1StillPending = await inspector.query<{
      state: string;
      attempt: number | string;
      module_generation: number | string | null;
    }>("SELECT state, attempt, module_generation FROM job WHERE id = ?", [job1]);
    check(
      job1StillPending[0]?.state === "pending" &&
        Number(job1StillPending[0]?.attempt) === 0 &&
        job1StillPending[0]?.module_generation === null,
      `paused job changed unexpectedly: ${JSON.stringify(job1StillPending[0])}`,
    );
    const earlyDelivered = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'export.delivered' AND aggregate_id = ?",
      [job1],
    );
    check(
      Number(earlyDelivered[0]?.count) === 0,
      "paused export job delivered while module inactive",
    );

    // Re-enable resumes pending work at the new generation.
    const reenable = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 3 },
    });
    check(reenable.status === 200, `re-enable exports failed: ${reenable.text}`);
    const reenabled = moduleTransitionResponseSchema.parse(reenable.json);
    check(
      reenabled.state === "active" && reenabled.generation === 4,
      "re-enable generation mismatch",
    );
    const afterReenable = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    check(
      afterReenable.registeredRoutes.filter((route) => route === "/api/v1/exports").length === 1 &&
        afterReenable.registeredSearch.filter((entry) => entry === "exports.runs").length === 1,
      "re-enable did not restore route/search once",
    );
    const resumedRun = await runDueJobsOnce(workerHandle, {
      workerId: "w-m54b-resumed",
      mode: "separate",
      leaseMs: 60_000,
      batchSize: 10,
      logger: silentLogger,
    });
    check(
      resumedRun.completed === 1 && resumedRun.claimed === 1,
      `paused job did not resume once: ${JSON.stringify(resumedRun)}`,
    );
    const job1Done = await inspector.query<{
      state: string;
      module_generation: number | string | null;
    }>("SELECT state, module_generation FROM job WHERE id = ?", [job1]);
    check(
      job1Done[0]?.state === "completed" && Number(job1Done[0]?.module_generation) === 4,
      `resumed job binding mismatch: ${JSON.stringify(job1Done[0])}`,
    );
    const delivered1 = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'export.delivered' AND aggregate_id = ?",
      [job1],
    );
    check(Number(delivered1[0]?.count) === 1, "resumed export job not delivered once");
    pass(
      `M54.B ${dialect}: pending exports job paused while inactive and resumed at generation 4 after re-enable with single route/search registration`,
    );

    // Stale worker claimed at generation 4 must stop after disable/re-enable generation 6.
    const exportJob2Response = await req(base, "/api/v1/exports", {
      method: "POST",
      cookie: receptionistCookie,
      body: { scopeKey: "branch-a" },
    });
    check(
      exportJob2Response.status === 202,
      `export job2 enqueue failed: ${exportJob2Response.text}`,
    );
    const job2 = exportResponseSchema.parse(exportJob2Response.json).jobId;
    const job2TraceRow = await inspector.query<{ trace: string }>(
      "SELECT trace FROM job WHERE id = ?",
      [job2],
    );
    const job2Trace = job2TraceRow[0]?.trace ?? "";
    const claimNow = Date.now();
    const claimed = await workerHandle.transaction(async (tx) =>
      tx.jobs.claimNextDue({ now: claimNow, leaseMs: 60_000 }),
    );
    check(
      claimed?.job.id === job2 &&
        claimed.job.moduleKey === "exports" &&
        claimed.job.moduleGeneration === 4,
      `stale test claim mismatch: ${JSON.stringify(claimed?.job)}`,
    );
    const disableWhileLeased = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "inactive", generation: 4 },
    });
    check(
      disableWhileLeased.status === 200,
      `disable leased module failed: ${disableWhileLeased.text}`,
    );
    const reenableWhileLeased = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 5 },
    });
    check(
      reenableWhileLeased.status === 200,
      `re-enable leased module failed: ${reenableWhileLeased.text}`,
    );
    moduleTransitionResponseSchema.parse(reenableWhileLeased.json);
    const staleFinalize = await finalizeExportJob({
      database: workerHandle,
      claimed,
      workerId: "w-m54b-stale",
      mode: "separate",
      now: claimNow,
      maxAttempts: 3,
      logger: silentLogger,
    });
    check(staleFinalize === "paused", `stale worker status mismatch: ${staleFinalize}`);
    const job2Paused = await inspector.query<{
      state: string;
      module_generation: number | string | null;
    }>("SELECT state, module_generation FROM job WHERE id = ?", [job2]);
    check(
      job2Paused[0]?.state === "pending" && Number(job2Paused[0]?.module_generation) === 4,
      `stale job should be pending: ${JSON.stringify(job2Paused[0])}`,
    );
    const staleDelivered = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'export.delivered' AND aggregate_id = ?",
      [job2],
    );
    check(Number(staleDelivered[0]?.count) === 0, "stale worker delivered export");
    const pauseAudit = await inspector.query<{ change: unknown; trace: string; actor_key: string }>(
      "SELECT change, trace, actor_key FROM audit WHERE action = 'job.module_paused'",
    );
    const pauseChange = parseJson(pauseAudit[0]?.change);
    check(
      pauseAudit.length === 1 &&
        pauseAudit[0]?.trace === job2Trace &&
        pauseAudit[0]?.actor_key === "worker:w-m54b-stale" &&
        pauseChange.moduleKey === "exports" &&
        pauseChange.claimedGeneration === 4 &&
        pauseChange.currentGeneration === 6 &&
        pauseChange.moduleState === "active",
      `stale module pause audit mismatch: ${JSON.stringify(pauseAudit)}`,
    );
    const job2AttemptsAfterPause = await inspector.query<{
      number: number | string;
      result: string;
    }>("SELECT number, result FROM job_attempt WHERE job_id = ? ORDER BY number", [job2]);
    check(
      job2AttemptsAfterPause.length === 1 &&
        Number(job2AttemptsAfterPause[0]?.number) === 1 &&
        job2AttemptsAfterPause[0]?.result === "module_paused",
      `stale attempt result mismatch: ${JSON.stringify(job2AttemptsAfterPause)}`,
    );
    const finalRun = await runDueJobsOnce(workerHandle, {
      workerId: "w-m54b-final",
      mode: "separate",
      leaseMs: 60_000,
      batchSize: 10,
      logger: silentLogger,
    });
    check(
      finalRun.claimed === 1 && finalRun.completed === 1 && finalRun.results[0]?.jobId === job2,
      `replacement worker did not finish job: ${JSON.stringify(finalRun)}`,
    );
    const job2Done = await inspector.query<{
      state: string;
      module_generation: number | string | null;
    }>("SELECT state, module_generation FROM job WHERE id = ?", [job2]);
    check(
      job2Done[0]?.state === "completed" && Number(job2Done[0]?.module_generation) === 6,
      `job2 completion binding mismatch: ${JSON.stringify(job2Done[0])}`,
    );
    const job2Attempts = await inspector.query<{ number: number | string; result: string }>(
      "SELECT number, result FROM job_attempt WHERE job_id = ? ORDER BY number",
      [job2],
    );
    check(
      job2Attempts.length === 2 &&
        job2Attempts[0]?.result === "module_paused" &&
        job2Attempts[1]?.result === "ok",
      `job2 attempts mismatch: ${JSON.stringify(job2Attempts)}`,
    );
    const deliveredAll = await inspector.query<{ aggregate_id: string; count: number | string }>(
      "SELECT aggregate_id, COUNT(*) AS count FROM outbox WHERE event_type = 'export.delivered' GROUP BY aggregate_id ORDER BY aggregate_id",
    );
    check(
      deliveredAll.length === 2 &&
        deliveredAll.every((row) => Number(row.count) === 1) &&
        deliveredAll.some((row) => row.aggregate_id === job1) &&
        deliveredAll.some((row) => row.aggregate_id === job2),
      `export delivery counts mismatch: ${JSON.stringify(deliveredAll)}`,
    );
    const moduleAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'module.transition' AND target_key = 'module:exports' ORDER BY at",
    );
    const moduleAuditText = moduleAudit
      .map((row) => JSON.stringify(parseJson(row.change)))
      .join(" ");
    check(
      moduleAudit.length === 5 &&
        !moduleAuditText.includes("userId") &&
        !moduleAuditText.includes("scopeKey") &&
        !moduleAuditText.includes("branch-a") &&
        !JSON.stringify(pauseAudit).includes("branch-a"),
      `module/job audit leaked payload fields: ${moduleAuditText}`,
    );
    const moduleEvents = await inspector.query<{
      payload: unknown;
      stream_sequence: number | string;
    }>(
      "SELECT payload, stream_sequence FROM outbox WHERE event_type = 'module.changed' AND aggregate_id = 'exports' ORDER BY stream_sequence",
    );
    check(
      moduleEvents.length === 5 &&
        moduleEvents.map((row) => Number(row.stream_sequence)).join(",") === "2,3,4,5,6" &&
        moduleEvents.map((row) => parseJson(row.payload).state).join(",") ===
          "active,inactive,active,inactive,active",
      `module.changed stream mismatch: ${JSON.stringify(moduleEvents)}`,
    );
    pass(
      `M54.B ${dialect}: stale worker at generation 4 stopped after replacement to generation 6, job paused then completed once at generation 6; audit/outbox redacted`,
    );

    // Restart persistence: live drained page, registrations, paused/complete jobs survive.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedModules = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    const reloadedExports = reloadedModules.modules.find((mod) => mod.key === "exports");
    check(
      reloadedExports?.activation.state === "active" &&
        reloadedExports.activation.generation === 6 &&
        reloadedExports.liveActions.length === 0 &&
        reloadedModules.registeredRoutes.filter((route) => route === "/api/v1/exports").length ===
          1 &&
        reloadedModules.registeredSearch.filter((entry) => entry === "exports.runs").length === 1,
      "restarted module state/registration mismatch",
    );
    const reloadedPage = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      reloadedPage.generation === 2 && !JSON.stringify(reloadedPage.tree).includes("exports.run"),
      "restarted public page still carries drained action",
    );
    const reloadedJobs = await inspector.query<{ id: string; state: string }>(
      "SELECT id, state FROM job WHERE id IN (?, ?) ORDER BY id",
      [job1, job2],
    );
    check(
      reloadedJobs.length === 2 && reloadedJobs.every((row) => row.state === "completed"),
      `restarted job states mismatch: ${JSON.stringify(reloadedJobs)}`,
    );
    const reloadedPauseAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'job.module_paused'",
    );
    check(
      Number(reloadedPauseAudit[0]?.count) === 1,
      "restarted job.module_paused audit count mismatch",
    );
    pass(
      `M54.B ${dialect}: drained page, single route/search registration, generation 6 and paused-then-completed jobs persisted after restart`,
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
  process.stdout.write("M54.B checks passed\n");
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
