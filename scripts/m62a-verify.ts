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
  siteMaintenanceNoticeSchema,
  siteMaintenancePolicyResponseSchema,
  siteMaintenanceUpdateResponseSchema,
  sitePublicPageResponseSchema,
  sitePublicStatusSchema,
  siteReleaseCreateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M62A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
  const card = cards[0];
  if (!card) return null;
  return (card.props as Record<string, string>).title ?? null;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m62a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m62a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m62a_${process.pid}`;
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
  const claimToken = `m62a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m62a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const adminPage = await req(base, "/admin/site");
    check(
      adminPage.status === 200 && adminPage.text.includes("Website releases"),
      "site admin page missing",
    );
    const maintenancePage = await req(base, "/maintenance");
    check(
      maintenancePage.status === 200 && maintenancePage.text.includes("Maintenance status"),
      "maintenance status page missing",
    );
    const ownerEmail = `owner-m62a-${dialect}@example.test`;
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
      body: { email: `staff-m62a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/site/maintenance"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/site/maintenance", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/site/maintenance", {
        method: "PUT",
        cookie: staffCookie,
        body: { active: true, message: "Nope" },
      }),
      403,
      "FORBIDDEN",
    );
    const initialPolicy = siteMaintenancePolicyResponseSchema.parse(
      (await req(base, "/api/v1/site/maintenance", { cookie: ownerCookie })).json,
    ).policy;
    check(
      initialPolicy.revision === 1 &&
        !initialPolicy.maintenance &&
        initialPolicy.message === "" &&
        initialPolicy.retryAt === null,
      "initial maintenance policy mismatch",
    );
    const initialStatus = sitePublicStatusSchema.parse(
      (await req(base, "/api/v1/public/site/status")).json,
    );
    check(
      !initialStatus.maintenance &&
        initialStatus.releaseId === null &&
        initialStatus.generation === 0,
      "initial public site status mismatch",
    );

    // Real published release fixture (M01) plus an unpublished Studio draft.
    const frLocale = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    localeResponseSchema.parse(frLocale.json);
    const source = await req(base, "/api/v1/translation-sources/home", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "Home" }, requiredFields: [] },
    });
    check(source.status === 200, "home source failed");
    const pathSave = await req(base, "/api/v1/translations/home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/home" },
    });
    check(pathSave.status === 200, "home path failed");
    const design = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "home", locale: "en" },
        })
      ).json,
    ).design;
    const revA = designRevisionCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/designs/${design.id}/revisions`, {
          method: "POST",
          cookie: ownerCookie,
          body: { base: null, tree: pageTree("Live Version A") },
        })
      ).json,
    ).revisionId;
    const relStudioA = await req(base, `/api/v1/designs/${design.id}/revisions/${revA}/release`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    designReleaseResponseSchema.parse(relStudioA.json);
    const revB = designRevisionCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/designs/${design.id}/revisions`, {
          method: "POST",
          cookie: ownerCookie,
          body: { base: revA, tree: pageTree("Unpublished Draft B") },
        })
      ).json,
    ).revisionId;
    const pageConfig = await req(base, "/api/v1/site/pages/home", {
      method: "PUT",
      cookie: ownerCookie,
      body: { access: "public", layoutKey: "default/wide" },
    });
    check(pageConfig.status === 200, "page config failed");
    const releaseResponse = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 0, revisionIds: [revA] },
    });
    check(releaseResponse.status === 201, `release failed: ${releaseResponse.text}`);
    const liveRelease = siteReleaseCreateResponseSchema.parse(releaseResponse.json);
    check(liveRelease.state === "active", "live release not active");
    const liveReleaseId = liveRelease.releaseId;
    const publicBefore = await req(base, "/api/v1/public/site/page?locale=en&path=/home");
    check(
      publicBefore.status === 200 &&
        publicBefore.response.headers.get("cache-control") === "no-store" &&
        pageTitle(sitePublicPageResponseSchema.parse(publicBefore.json).tree) === "Live Version A",
      "initial public page/cache policy mismatch",
    );

    // M62-2: enabling maintenance closes same origin URL even after warm response.
    expectError(
      await req(base, "/api/v1/site/maintenance", {
        method: "PUT",
        cookie: ownerCookie,
        body: { active: true, message: "" },
      }),
      400,
      "INVALID_REQUEST",
    );
    const retryAt = Date.now() + 60_000;
    const maintTrace1 = `m62a-maintenance-1-${dialect}`;
    const enableMaintenance = await req(base, "/api/v1/site/maintenance", {
      method: "PUT",
      cookie: ownerCookie,
      headers: { "x-trace-id": maintTrace1 },
      body: { active: true, message: "Upgrading booking system", retryAt },
    });
    check(enableMaintenance.status === 200, `enable maintenance failed: ${enableMaintenance.text}`);
    const enabledPolicy = siteMaintenanceUpdateResponseSchema.parse(enableMaintenance.json);
    check(enabledPolicy.version === 2, "maintenance version 2 expected");
    const policyWhileActive = siteMaintenancePolicyResponseSchema.parse(
      (await req(base, "/api/v1/site/maintenance", { cookie: ownerCookie })).json,
    ).policy;
    check(
      policyWhileActive.revision === 2 &&
        policyWhileActive.maintenance &&
        policyWhileActive.message === "Upgrading booking system" &&
        policyWhileActive.retryAt === retryAt,
      "active policy mismatch",
    );
    const statusWhileActive = sitePublicStatusSchema.parse(
      (await req(base, "/api/v1/public/site/status")).json,
    );
    check(
      statusWhileActive.maintenance &&
        statusWhileActive.message === "Upgrading booking system" &&
        statusWhileActive.retryAt === retryAt &&
        statusWhileActive.releaseId === liveReleaseId &&
        statusWhileActive.generation === 1,
      "public status while maintenance mismatch",
    );
    const closedResponse = await req(base, "/api/v1/public/site/page?locale=en&path=/home");
    check(
      closedResponse.status === 503,
      `closed page status expected 503, got ${closedResponse.status}`,
    );
    const notice = siteMaintenanceNoticeSchema.parse(closedResponse.json);
    check(
      notice.status === "maintenance" &&
        notice.message === "Upgrading booking system" &&
        notice.retryAt === retryAt &&
        closedResponse.response.headers.get("cache-control") === "no-store" &&
        Number(closedResponse.response.headers.get("retry-after") ?? "0") > 0 &&
        !closedResponse.text.includes("Live Version A"),
      "maintenance 503 response/retry/cache mismatch",
    );
    // Authenticated admin + policy paths remain available while maintenance is active.
    const adminLiveWhileActive = await req(base, "/api/v1/site", { cookie: ownerCookie });
    check(adminLiveWhileActive.status === 200, "owner lost admin site access during maintenance");
    const preferencesWhileActive = await req(base, "/api/v1/preferences");
    check(preferencesWhileActive.status === 200, "required policy endpoint unavailable");
    const siteStatusWhileActive = await req(base, "/api/v1/public/site/status");
    check(siteStatusWhileActive.status === 200, "public status unavailable during maintenance");

    // Owner recovers without public availability.
    const disableMaintenance = await req(base, "/api/v1/site/maintenance", {
      method: "PUT",
      cookie: ownerCookie,
      body: { active: false, message: "Upgrade complete" },
    });
    check(
      disableMaintenance.status === 200,
      `disable maintenance failed: ${disableMaintenance.text}`,
    );
    check(
      siteMaintenanceUpdateResponseSchema.parse(disableMaintenance.json).version === 3,
      "disable maintenance version mismatch",
    );
    const reopened = await req(base, "/api/v1/public/site/page?locale=en&path=/home");
    check(reopened.status === 200, `reopened page failed: ${reopened.text}`);
    const reopenedBody = sitePublicPageResponseSchema.parse(reopened.json);
    check(
      reopenedBody.generation === 1 &&
        reopenedBody.releaseId === liveReleaseId &&
        pageTitle(reopenedBody.tree) === "Live Version A",
      "reopening did not restore previous release",
    );
    const designAfterReopen = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    check(
      designAfterReopen.headRevision?.id === revB &&
        designAfterReopen.headRevision.status === "draft",
      "reopening published drafts or changed Studio head",
    );
    pass(
      `M62-2/3 ${dialect}: warm public URL closed 503 with retry/no-store, admin/policy available, reopening restored release1 without publishing draft B`,
    );

    // M62-1 maintenance survives server restart and owner can turn it off.
    const maintTraceRestart = `m62a-maintenance-restart-${dialect}`;
    const enableAgain = await req(base, "/api/v1/site/maintenance", {
      method: "PUT",
      cookie: ownerCookie,
      headers: { "x-trace-id": maintTraceRestart },
      body: { active: true, message: "Persisted maintenance banner", retryAt: null },
    });
    check(
      enableAgain.status === 200,
      `enable maintenance before restart failed: ${enableAgain.text}`,
    );
    check(
      siteMaintenanceUpdateResponseSchema.parse(enableAgain.json).version === 4,
      "maintenance version 4 expected",
    );
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const persistedPolicy = siteMaintenancePolicyResponseSchema.parse(
      (await req(base, "/api/v1/site/maintenance", { cookie: ownerCookie })).json,
    ).policy;
    const persistedStatus = sitePublicStatusSchema.parse(
      (await req(base, "/api/v1/public/site/status")).json,
    );
    const persistedClosed = await req(base, "/api/v1/public/site/page?locale=en&path=/home");
    check(
      persistedPolicy.revision === 4 &&
        persistedPolicy.maintenance &&
        persistedPolicy.message === "Persisted maintenance banner" &&
        persistedStatus.maintenance &&
        persistedStatus.message === "Persisted maintenance banner" &&
        persistedClosed.status === 503,
      "maintenance state did not survive restart",
    );
    const finalOff = await req(base, "/api/v1/site/maintenance", {
      method: "PUT",
      cookie: ownerCookie,
      body: { active: false },
    });
    check(
      finalOff.status === 200,
      `owner could not turn maintenance off after restart: ${finalOff.text}`,
    );
    check(
      siteMaintenanceUpdateResponseSchema.parse(finalOff.json).version === 5,
      "final maintenance version mismatch",
    );
    const finalOpen = await req(base, "/api/v1/public/site/page?locale=en&path=/home");
    check(
      finalOpen.status === 200 &&
        pageTitle(sitePublicPageResponseSchema.parse(finalOpen.json).tree) === "Live Version A" &&
        sitePublicPageResponseSchema.parse(finalOpen.json).generation === 1,
      "site did not reopen to previous release after restart",
    );
    pass(
      `M62-1 ${dialect}: active maintenance survived server restart and owner turned it off restoring release1 generation1`,
    );

    // Audit/outbox/database checks.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action = 'site.policy.changed'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      auditRows.length === 4 &&
        auditRows.some((row) => row.trace === maintTrace1) &&
        auditRows.some((row) => row.trace === maintTraceRestart) &&
        !auditText.includes("Upgrading booking system") &&
        !auditText.includes("Persisted maintenance banner") &&
        auditText.includes("messageLength"),
      "site policy audit privacy/traces mismatch",
    );
    const outboxRows = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'site.policyChanged' AND aggregate_type = 'site_policy' AND aggregate_id = 'global' ORDER BY stream_sequence",
    );
    check(
      outboxRows.length === 4 &&
        outboxRows.map((row) => Number(row.stream_sequence)).join(",") === "2,3,4,5" &&
        outboxRows[0]?.trace === maintTrace1 &&
        outboxRows[2]?.trace === maintTraceRestart &&
        (parseJson(outboxRows[0]?.payload) as Record<string, unknown>).version === 2 &&
        (parseJson(outboxRows[0]?.payload) as Record<string, unknown>).maintenance === true &&
        (parseJson(outboxRows[3]?.payload) as Record<string, unknown>).maintenance === false &&
        !JSON.stringify(outboxRows).includes("Upgrading booking system"),
      "site.policyChanged outbox mismatch",
    );
    const dbPolicy = await inspector.query<{
      count: number | string;
      revision: number | string;
      maintenance: number | boolean;
    }>(
      "SELECT (SELECT COUNT(*) FROM site_policy) AS count, revision, maintenance FROM site_policy ORDER BY revision DESC LIMIT 1",
    );
    check(
      Number(dbPolicy[0]?.count) === 5 &&
        Number(dbPolicy[0]?.revision) === 5 &&
        !dbPolicy[0]?.maintenance,
      "site_policy rows mismatch",
    );
    const dbLive = await inspector.query<{ release_id: string; generation: number | string }>(
      "SELECT release_id, generation FROM site_live WHERE singleton = ?",
      [dialect === "sqlite" ? 1 : true],
    );
    check(
      dbLive[0]?.release_id === liveReleaseId && Number(dbLive[0]?.generation) === 1,
      "maintenance changed live release pointer/generation",
    );
    const placeholders = await inspector.query<{
      scripts: number | string;
      legal: number | string;
      findings: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM site_script) AS scripts, (SELECT COUNT(*) FROM site_legal_page) AS legal, (SELECT COUNT(*) FROM site_finding) AS findings",
    );
    check(
      Number(placeholders[0]?.scripts) === 0 &&
        Number(placeholders[0]?.legal) === 0 &&
        Number(placeholders[0]?.findings) === 0,
      "M62.B/C placeholder tables should be empty",
    );
    pass(
      `M62.A ${dialect}: policy audit/outbox traces and message redaction verified; site_live/release and draft untouched`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M62.A checks passed\n");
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
