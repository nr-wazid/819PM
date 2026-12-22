#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  moduleListResponseSchema,
  moduleTransitionResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M54_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m54-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m54.sqlite");
    cleanupPaths.push(path);
    const handle = openSqliteDatabase(path);
    await handle.migrate();
    await bootstrapInstallation(handle);
    await handle.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m54_${process.pid}`;
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE "${name}"`);
    createdDatabases.push(name);
    const url = new URL(PG_ADMIN_URL);
    url.pathname = `/${name}`;
    const target = url.toString();
    const handle = openPostgresDatabase(target);
    await handle.migrate();
    await bootstrapInstallation(handle);
    await handle.close();
    env = { DB_DIALECT: "postgres", DATABASE_URL: target };
    inspector = pgInspector(target);
  }
  const claimToken = `m54-claim-token-${dialect}-${process.pid}`;
  const port = await freePort();
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m54-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, "owner claim failed");
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    void ownerId;
    const signIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signIn.status === 200, "owner sign-in failed");
    const cookie = cookieHeader(signIn.response);
    const modulesPage = await req(base, "/admin/modules");
    check(
      modulesPage.status === 200 && modulesPage.text.includes("Modules"),
      "modules administration page missing",
    );

    const listInit = await req(base, "/api/v1/modules", { cookie });
    check(listInit.status === 200, `modules list failed: ${listInit.status}`);
    const initData = moduleListResponseSchema.parse(listInit.json);
    const exportsInit = initData.modules.find((mod) => mod.key === "exports");
    check(exportsInit?.activation.state === "inactive", "exports must start inactive");
    check(
      exportsInit.activation.config.format === "json" &&
        exportsInit.dependencies.includes("authorization") &&
        initData.registeredRoutes.includes("/api/v1/exports") === false,
      "initial exports activation/deps/route state mismatch",
    );
    const authInit = initData.modules.find((mod) => mod.key === "authorization");
    check(
      authInit?.dependants.includes("exports") && authInit?.dependants.includes("security"),
      "authorization dependants missing exports/security",
    );
    check(
      authInit?.blockedBy.includes("exports") === false &&
        authInit?.blockedBy.includes("security") === true,
      "blockedBy should list active dependants (security)",
    );
    expectError(
      await req(base, "/api/v1/exports", {
        method: "POST",
        cookie,
        body: { scopeKey: "branch-a" },
      }),
      403,
      "MODULE_DISABLED",
    );

    // M54-1 enable dependent feature and observe route registered once.
    const enable = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie,
      body: { target: "active", generation: 1 },
    });
    check(enable.status === 200, `enable exports failed: ${enable.status} ${enable.text}`);
    const enabled = moduleTransitionResponseSchema.parse(enable.json);
    check(enabled.state === "active" && enabled.generation === 2, "enable response mismatch");
    const enableTrace = enable.response.headers.get("x-trace-id") ?? "";
    const listAfter = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie })).json,
    );
    const exportsActive = listAfter.modules.find((mod) => mod.key === "exports");
    check(
      exportsActive?.activation.state === "active" &&
        exportsActive.activation.generation === 2 &&
        exportsActive.activation.config.format === "json",
      "exports active state/config mismatch",
    );
    const routeCount = listAfter.registeredRoutes.filter(
      (route) => route === "/api/v1/exports",
    ).length;
    check(routeCount === 1, `exports route registration count ${routeCount}`);
    const moduleAudit = await inspector.query<{
      trace: string;
      change: unknown;
      actor_key: string;
    }>(
      "SELECT trace, change, actor_key FROM audit WHERE action = 'module.transition' AND target_key = 'module:exports'",
    );
    check(
      moduleAudit.length === 1 &&
        moduleAudit[0]?.trace === enableTrace &&
        parseJson(moduleAudit[0]?.change).generation === 2 &&
        moduleAudit[0]?.change !== undefined,
      "module.transition audit correlation mismatch",
    );
    const moduleEvent = await inspector.query<{ payload: unknown; trace: string }>(
      "SELECT payload, trace FROM outbox WHERE event_type = 'module.changed' AND aggregate_id = 'exports'",
    );
    check(
      moduleEvent.length === 1 &&
        moduleEvent[0]?.trace === enableTrace &&
        parseJson(moduleEvent[0]?.payload).generation === 2 &&
        parseJson(moduleEvent[0]?.payload).state === "active",
      "module.changed outbox event mismatch",
    );
    expectError(
      await req(base, "/api/v1/exports", {
        method: "POST",
        cookie,
        body: { scopeKey: "branch-a" },
      }),
      403,
      "FORBIDDEN",
    );
    const blockAuth = await req(base, "/api/v1/modules/authorization/transition", {
      method: "POST",
      cookie,
      body: { target: "inactive", generation: 1 },
    });
    const blockError = expectError(blockAuth, 409, "DEPENDANTS_ACTIVE");
    check(
      blockError.message.includes("security") && blockError.message.includes("exports"),
      "dependants error must list blocking modules",
    );
    expectError(
      await req(base, "/api/v1/modules/core/transition", {
        method: "POST",
        cookie,
        body: { target: "inactive", generation: 1 },
      }),
      409,
      "CORE_MODULE",
    );
    expectError(
      await req(base, "/api/v1/modules/exports/transition", {
        method: "POST",
        cookie,
        body: { target: "inactive", generation: 1 },
      }),
      409,
      "STALE_GENERATION",
    );
    pass(
      `M54-1 ${dialect}: enabled exports dependent feature, route registered once, audit/outbox recorded, core/dependants/stale guards enforced`,
    );

    // M54-2 dependency cycle and incompatible version rejection.
    const now = Date.now();
    for (const [key, version, requires] of [
      ["cycle-a", "1.0.0", [{ key: "cycle-b", version: "1.0.0" }]],
      ["cycle-b", "1.0.0", [{ key: "cycle-a", version: "1.0.0" }]],
      ["bad-version", "1.0.0", [{ key: "core", version: "9.9.9" }]],
    ] as const) {
      await inspector.write(
        "INSERT INTO manifest (key, version, requires, provides, config_schema) VALUES (?, ?, ?, ?, ?)",
        [key, version, JSON.stringify(requires), JSON.stringify({ routes: [] }), "{}"],
      );
      await inspector.write(
        "INSERT INTO activation (key, state, config, generation, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?)",
        [key, "inactive", "{}", 1, now, 1],
      );
    }
    const cycleResult = await req(base, "/api/v1/modules/cycle-a/transition", {
      method: "POST",
      cookie,
      body: { target: "active", generation: 1 },
    });
    const cycleError = expectError(cycleResult, 409, "DEPENDENCY_CYCLE");
    check(
      cycleError.message.includes("cycle-a -> cycle-b -> cycle-a"),
      `cycle message missing exact path: ${cycleError.message}`,
    );
    const cycleState = await inspector.query<{ state: string; generation: number | string }>(
      "SELECT state, generation FROM activation WHERE key = 'cycle-a'",
    );
    check(
      cycleState[0]?.state === "inactive" && Number(cycleState[0]?.generation) === 1,
      "cycle rejection changed activation",
    );
    const versionResult = await req(base, "/api/v1/modules/bad-version/transition", {
      method: "POST",
      cookie,
      body: { target: "active", generation: 1 },
    });
    const versionError = expectError(versionResult, 409, "DEPENDENCY_VERSION");
    check(versionError.message.includes("9.9.9"), "version error missing requirement");
    pass(
      `M54-2 ${dialect}: cycle rejected with exact path cycle-a -> cycle-b -> cycle-a and incompatible version rejected`,
    );

    // M54-3 failed transition keeps config/state; retry succeeds without duplicate routes.
    const disable = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie,
      body: { target: "inactive", generation: 2 },
    });
    check(disable.status === 200, `disable exports failed: ${disable.text}`);
    check(
      moduleTransitionResponseSchema.parse(disable.json).state === "inactive" &&
        moduleTransitionResponseSchema.parse(disable.json).generation === 3,
      "disable response mismatch",
    );
    const afterDisable = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie })).json,
    );
    const disabledModule = afterDisable.modules.find((mod) => mod.key === "exports");
    check(
      disabledModule?.activation.config.format === "json" &&
        disabledModule.activation.state === "inactive" &&
        afterDisable.registeredRoutes.includes("/api/v1/exports") === false,
      "disable should retain config and remove route",
    );
    if (dialect === "sqlite") {
      await inspector.write(
        "CREATE TRIGGER fail_module_transition BEFORE UPDATE ON activation WHEN NEW.key = 'exports' AND NEW.state = 'active' BEGIN SELECT RAISE(ABORT, 'forced transition failure'); END",
      );
    } else {
      await inspector.write(
        "CREATE OR REPLACE FUNCTION fail_module_fn() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced transition failure'; END $$",
      );
      await inspector.write(
        `CREATE TRIGGER fail_module_transition BEFORE UPDATE ON activation FOR EACH ROW WHEN (NEW."key" = 'exports' AND NEW.state = 'active') EXECUTE FUNCTION fail_module_fn()`,
      );
    }
    const failedEnable = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie,
      body: { target: "active", generation: 3 },
    });
    expectError(failedEnable, 500, "INTERNAL_ERROR");
    const afterFailure = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie })).json,
    );
    const failedModule = afterFailure.modules.find((mod) => mod.key === "exports");
    check(
      failedModule?.activation.state === "inactive" &&
        failedModule.activation.generation === 3 &&
        failedModule.activation.config.format === "json" &&
        afterFailure.registeredRoutes.includes("/api/v1/exports") === false,
      "failed transition must preserve inactive state, config and route removal",
    );
    const failedRow = await inspector.query<{ stage: string; generation: number | string }>(
      "SELECT stage, generation FROM transition WHERE key = 'exports' AND stage = 'failed'",
    );
    check(
      failedRow.length === 1 && Number(failedRow[0]?.generation) === 4,
      "failed transition row missing",
    );
    if (dialect === "sqlite") {
      await inspector.write("DROP TRIGGER fail_module_transition");
    } else {
      await inspector.write("DROP TRIGGER fail_module_transition ON activation");
      await inspector.write("DROP FUNCTION fail_module_fn()");
    }
    const retryEnable = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie,
      body: { target: "active", generation: 3 },
    });
    check(retryEnable.status === 200, `retry enable failed: ${retryEnable.text}`);
    const retryParsed = moduleTransitionResponseSchema.parse(retryEnable.json);
    check(
      retryParsed.state === "active" && retryParsed.generation === 4,
      "retry enable response mismatch",
    );
    const afterRetry = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie })).json,
    );
    const reenabled = afterRetry.modules.find((mod) => mod.key === "exports");
    check(
      reenabled?.activation.state === "active" &&
        reenabled.activation.generation === 4 &&
        reenabled.activation.config.format === "json",
      "re-enabled module lost retained config",
    );
    check(
      afterRetry.registeredRoutes.filter((route) => route === "/api/v1/exports").length === 1 &&
        new Set(afterRetry.registeredRoutes).size === afterRetry.registeredRoutes.length,
      "re-enable registered duplicate routes",
    );
    const stages = await inspector.query<{ generation: number | string; stage: string }>(
      "SELECT generation, stage FROM transition WHERE key = 'exports' ORDER BY generation, stage",
    );
    check(
      stages.some((row) => Number(row.generation) === 2 && row.stage === "activate") &&
        stages.some((row) => Number(row.generation) === 3 && row.stage === "disable") &&
        stages.some((row) => Number(row.generation) === 4 && row.stage === "failed") &&
        stages.some((row) => Number(row.generation) === 4 && row.stage === "activate"),
      "transition stage history incomplete",
    );
    expectError(
      await req(base, "/api/v1/exports", {
        method: "POST",
        cookie,
        body: { scopeKey: "branch-a" },
      }),
      403,
      "FORBIDDEN",
    );
    pass(
      `M54-3 ${dialect}: failed transition kept retained config and prior state; retry re-enabled with route registered once`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M54 checks passed\n");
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
