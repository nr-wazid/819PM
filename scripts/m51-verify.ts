#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  authorizeResponseSchema,
  claimOwnerResponseSchema,
  exportResponseSchema,
  grantChangeResponseSchema,
  roleListResponseSchema,
  rolePreviewResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M51_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path, { readonly: true });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return db.query(sqlText).all(...params) as T[];
    },
    async close() {
      db.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      let index = 0;
      const converted = sqlText.replaceAll("?", () => `$${++index}`);
      return (await pool.query(converted, params)).rows as T[];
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
  check(port > 0, "port allocation failed");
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
      // still starting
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
  result: { status: number; json: unknown; response: Response },
  status: number,
  code?: string,
) {
  check(
    result.status === status,
    `expected ${status}, got ${result.status}: ${JSON.stringify(result.json)}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success, `error schema mismatch: ${JSON.stringify(result.json)}`);
  if (code) check(parsed.data.code === code, `expected ${code}, got ${parsed.data.code}`);
  check(result.response.headers.get("x-trace-id") === parsed.data.traceId, "trace header mismatch");
  return parsed.data;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m51-"));
const cleanupPaths: string[] = [];

interface ScenarioSetup {
  env: Record<string, string>;
  inspector: Inspector;
  workerArgs: string[];
  workerEnv: Record<string, string>;
}

async function setupDialect(dialect: "sqlite" | "postgres"): Promise<ScenarioSetup> {
  if (dialect === "sqlite") {
    const path = join(workDir, "m51.sqlite");
    cleanupPaths.push(path);
    const handle = openSqliteDatabase(path);
    await handle.migrate();
    await bootstrapInstallation(handle);
    await handle.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: sqliteInspector(path),
      workerArgs: ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m51", "--once"],
      workerEnv: {} as Record<string, string>,
    };
  }
  const name = `svc_m51_${process.pid}`;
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
  return {
    env: { DB_DIALECT: "postgres", DATABASE_URL: target },
    inspector: pgInspector(target),
    workerArgs: ["--dialect=postgres", "--worker-id=w-m51", "--once"],
    workerEnv: { DATABASE_URL: target },
  };
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const setup = await setupDialect(dialect);
  const port = await freePort();
  const claimToken = `m51-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...setup.env,
    BETTER_AUTH_SECRET: `m51-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  const server = await startServer(serverEnv, port);
  const base = server.baseUrl;
  const { inspector } = setup;
  try {
    // Owner claim + sign in.
    const ownerEmail = `owner-${dialect}@example.test`;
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
    const activateExports = await req(base, "/api/v1/modules/exports/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 1 },
    });
    check(
      activateExports.status === 200,
      `activate exports module failed: ${activateExports.text}`,
    );

    // Create receptionist account (untouched by policy yet) and capture its sign-up session cookie.
    const receptionistEmail = `reception-${dialect}@example.test`;
    const receptionistSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: receptionistEmail, password: PASSWORD, name: "Reception" },
    });
    check(
      receptionistSignUp.status === 200,
      `receptionist sign-up failed: ${receptionistSignUp.text}`,
    );
    const receptionistUser = (receptionistSignUp.json as { user?: { id?: string } }).user;
    check(typeof receptionistUser?.id === "string", "receptionist userId missing");
    const receptionistId = receptionistUser.id;
    const receptionistCookie = cookieHeader(receptionistSignUp.response);
    check(receptionistCookie.length > 0, "receptionist sign-up did not set a session cookie");
    const rolesPage = await req(base, "/admin/roles");
    check(
      rolesPage.status === 200 && rolesPage.text.includes("Roles and access"),
      "roles administration page missing",
    );
    expectError(await req(base, "/api/v1/roles", { cookie: receptionistCookie }), 403, "FORBIDDEN");

    // M51-1: grant receptionist at branch-a only; preview and scope checks.
    const grant = await req(base, "/api/v1/roles/receptionist/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: receptionistId, scopeKey: "branch-a", enabled: true },
    });
    check(grant.status === 200, `grant failed: ${grant.text}`);
    const grantResult = grantChangeResponseSchema.parse(grant.json);
    check(
      grantResult.policyRevision === 2,
      `expected policy revision 2, got ${grantResult.policyRevision}`,
    );
    const grantTrace = grant.response.headers.get("x-trace-id");
    const roleRows = await inspector.query<{ id: string; name: string; system: number | boolean }>(
      "SELECT id, name, system FROM policy_role WHERE name = 'receptionist'",
    );
    check(roleRows.length === 1, "receptionist role not created");
    const receptionistRoleId = roleRows[0]?.id ?? "";
    const ruleCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_rule WHERE role_id = ?",
      [receptionistRoleId],
    );
    check(Number(ruleCount[0]?.count) === 4, "receptionist rules count mismatch");
    const grantRows = await inspector.query<{ id: string; scope_key: string }>(
      "SELECT id, scope_key FROM policy_grant WHERE user_id = ? AND role_id = ?",
      [receptionistId, receptionistRoleId],
    );
    check(grantRows.length === 1 && grantRows[0]?.scope_key === "branch-a", "grant scope mismatch");
    const revisionAfterGrant = await inspector.query<{ revision: number | string }>(
      "SELECT revision FROM policy_head",
    );
    check(
      Number(revisionAfterGrant[0]?.revision) === 2,
      "policy head revision mismatch after grant",
    );
    const grantAudit = await inspector.query<{ trace: string; action: string }>(
      "SELECT trace, action FROM audit WHERE action = 'policy.grant.change'",
    );
    check(
      grantAudit.length === 1 && grantAudit[0]?.trace === grantTrace,
      "grant audit trace mismatch",
    );
    const policyEvents = await inspector.query<{
      payload: unknown;
      event_type: string;
      trace: string;
    }>(
      "SELECT event_type, payload, trace FROM outbox WHERE event_type = 'policy.changed' ORDER BY occurred_at, id",
    );
    check(
      policyEvents.length === 1 &&
        policyEvents[0]?.trace === grantTrace &&
        parseJson(policyEvents[0]?.payload).roleId === receptionistRoleId &&
        parseJson(policyEvents[0]?.payload).revision === 2,
      "policy.changed outbox event mismatch",
    );

    const rolesList = await req(base, "/api/v1/roles", { cookie: ownerCookie });
    check(rolesList.status === 200, "roles list failed");
    const parsedRoles = roleListResponseSchema.parse(rolesList.json);
    check(
      parsedRoles.roles.some((role) => role.name === "owner") &&
        parsedRoles.roles.some(
          (role) =>
            role.name === "receptionist" &&
            role.rules.some((rule) => rule.ability === "data.export"),
        ),
      "roles list missing owner or receptionist rules",
    );
    const preview = await req(base, "/api/v1/roles/receptionist/preview?scopeKey=branch-a", {
      cookie: ownerCookie,
    });
    check(preview.status === 200, "role preview failed");
    const parsedPreview = rolePreviewResponseSchema.parse(preview.json);
    check(
      parsedPreview.abilities.includes("appointments.read") &&
        parsedPreview.abilities.includes("data.export"),
      "preview abilities missing",
    );

    const allowedA = await req(
      base,
      "/api/v1/policy/authorize?ability=appointments.read&scopeKey=branch-a",
      { cookie: receptionistCookie },
    );
    check(allowedA.status === 200, "authorize branch-a failed");
    const decisionA = authorizeResponseSchema.parse(allowedA.json);
    check(
      decisionA.allowed === true && decisionA.policyRevision === 2,
      "branch-a grant should allow read",
    );
    const deniedB = await req(
      base,
      "/api/v1/policy/authorize?ability=appointments.read&scopeKey=branch-b",
      { cookie: receptionistCookie },
    );
    const decisionB = authorizeResponseSchema.parse(deniedB.json);
    check(
      decisionB.allowed === false && decisionB.reason === "scope_mismatch",
      "branch-b should be denied",
    );
    expectError(
      await req(base, "/api/v1/installation", { cookie: receptionistCookie }),
      403,
      "FORBIDDEN",
    );
    check(
      (await req(base, "/api/v1/installation", { cookie: ownerCookie })).status === 200,
      "owner private read failed",
    );
    pass(
      `M51-1 ${dialect}: receptionist branch-a grant allowed matching read and excluded branch-b/installation`,
    );

    // M51-3: queued export started before revocation cannot deliver afterward.
    const export1 = await req(base, "/api/v1/exports", {
      method: "POST",
      cookie: receptionistCookie,
      body: { scopeKey: "branch-a" },
    });
    check(export1.status === 202, `export enqueue failed: ${export1.status} ${export1.text}`);
    const job1 = exportResponseSchema.parse(export1.json).jobId;
    const worker1 = spawnSync(process.execPath, [WORKER_CLI, ...setup.workerArgs], {
      env: { ...process.env, ...setup.workerEnv },
      encoding: "utf8",
      timeout: 30_000,
    });
    check(worker1.status === 0, `worker failed: ${worker1.stderr || worker1.stdout}`);
    const delivered = await inspector.query<{ payload: unknown; aggregate_id: string }>(
      "SELECT aggregate_id, payload FROM outbox WHERE event_type = 'export.delivered'",
    );
    check(
      delivered.length === 1 &&
        delivered[0]?.aggregate_id === job1 &&
        parseJson(delivered[0]?.payload).userId === receptionistId &&
        parseJson(delivered[0]?.payload).scopeKey === "branch-a",
      "authorized queued export was not delivered",
    );
    const export2 = await req(base, "/api/v1/exports", {
      method: "POST",
      cookie: receptionistCookie,
      body: { scopeKey: "branch-a" },
    });
    check(export2.status === 202, "second export enqueue failed");
    const job2 = exportResponseSchema.parse(export2.json).jobId;

    const revoke = await req(base, "/api/v1/roles/receptionist/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: receptionistId, scopeKey: "branch-a", enabled: false },
    });
    check(revoke.status === 200, `revoke failed: ${revoke.text}`);
    const revoked = grantChangeResponseSchema.parse(revoke.json);
    check(revoked.policyRevision === 3, "revoke policy revision mismatch");
    const grantAfterRevoke = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_grant WHERE user_id = ?",
      [receptionistId],
    );
    check(Number(grantAfterRevoke[0]?.count) === 0, "revoked grant still persisted");
    const deniedAfterRevoke = await req(
      base,
      "/api/v1/policy/authorize?ability=appointments.read&scopeKey=branch-a",
      { cookie: receptionistCookie },
    );
    check(
      authorizeResponseSchema.parse(deniedAfterRevoke.json).allowed === false,
      "revocation should deny next check immediately",
    );
    expectError(
      await req(base, "/api/v1/exports", {
        method: "POST",
        cookie: receptionistCookie,
        body: { scopeKey: "branch-a" },
      }),
      403,
      "FORBIDDEN",
    );
    const worker2 = spawnSync(process.execPath, [WORKER_CLI, ...setup.workerArgs], {
      env: { ...process.env, ...setup.workerEnv },
      encoding: "utf8",
      timeout: 30_000,
    });
    check(worker2.status === 0, `worker 2 failed: ${worker2.stderr || worker2.stdout}`);
    const job2Row = await inspector.query<{ state: string; attempt: number | string }>(
      "SELECT state, attempt FROM job WHERE id = ?",
      [job2],
    );
    check(job2Row[0]?.state === "failed", "revoked export job should be failed");
    const job2Attempt = await inspector.query<{ result: string }>(
      "SELECT result FROM job_attempt WHERE job_id = ?",
      [job2],
    );
    check(job2Attempt[0]?.result === "denied", "revoked export attempt should be denied");
    const deliveredAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'export.delivered'",
    );
    check(Number(deliveredAfter[0]?.count) === 1, "revoked queued export still delivered");
    const deniedExportAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'export.denied'",
    );
    check(Number(deniedExportAudit[0]?.count) === 1, "revoked export denial audit missing");
    const secondPolicyEvent = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'policy.changed'",
    );
    check(Number(secondPolicyEvent[0]?.count) === 2, "policy.changed events missing after revoke");
    pass(
      `M51-3 ${dialect}: revoking grant immediately denied reads and stopped queued export delivery`,
    );

    // M51-2: two owners removing each other concurrently leave at least one owner.
    const owner2Email = `owner2-${dialect}@example.test`;
    const owner2SignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: owner2Email, password: PASSWORD, name: "Owner Two" },
    });
    check(owner2SignUp.status === 200, `owner2 sign-up failed: ${owner2SignUp.text}`);
    const owner2Id = (owner2SignUp.json as { user?: { id?: string } }).user?.id;
    check(typeof owner2Id === "string", "owner2 id missing");
    const owner2Cookie = cookieHeader(owner2SignUp.response);
    check(owner2Cookie.length > 0, "owner2 sign-up cookie missing");
    const grantOwner2 = await req(base, "/api/v1/roles/owner/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: owner2Id, scopeKey: "installation", enabled: true },
    });
    check(grantOwner2.status === 200, `grant owner2 failed: ${grantOwner2.text}`);
    const grantOwner2Revision = grantChangeResponseSchema.parse(grantOwner2.json).policyRevision;
    const ownerCountBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_grant g JOIN policy_role r ON r.id = g.role_id WHERE r.name = 'owner'",
    );
    check(Number(ownerCountBefore[0]?.count) === 2, "expected two owner grants");

    const [removeOwner2, removeOwner1] = await Promise.all([
      req(base, "/api/v1/roles/owner/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: owner2Id, scopeKey: "installation", enabled: false },
      }),
      req(base, "/api/v1/roles/owner/grants", {
        method: "PUT",
        cookie: owner2Cookie,
        body: { userId: ownerId, scopeKey: "installation", enabled: false },
      }),
    ]);
    const successes = [removeOwner2, removeOwner1].filter((result) => result.status === 200);
    const denials = [removeOwner2, removeOwner1].filter((result) => result.status === 403);
    check(
      successes.length === 1 && denials.length === 1,
      `two owners removing each other must leave one: ${JSON.stringify([removeOwner2.status, removeOwner1.status])}`,
    );
    const ownerCountAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_grant g JOIN policy_role r ON r.id = g.role_id WHERE r.name = 'owner'",
    );
    check(Number(ownerCountAfter[0]?.count) === 1, "owner removal race eliminated all owners");
    const revisionAfterOwnerRemoval = await inspector.query<{ revision: number | string }>(
      "SELECT revision FROM policy_head",
    );
    const remainingOwnerId = removeOwner2.status === 200 ? ownerId : owner2Id;
    const remainingCookie = removeOwner2.status === 200 ? ownerCookie : owner2Cookie;
    const lastOwnerAttempt = await req(base, "/api/v1/roles/owner/grants", {
      method: "PUT",
      cookie: remainingCookie,
      body: { userId: remainingOwnerId, scopeKey: "installation", enabled: false },
    });
    expectError(lastOwnerAttempt, 409, "LAST_OWNER");
    const ownerCountFinal = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_grant g JOIN policy_role r ON r.id = g.role_id WHERE r.name = 'owner'",
    );
    check(Number(ownerCountFinal[0]?.count) === 1, "last owner protection failed");
    const revisionFinal = await inspector.query<{ revision: number | string }>(
      "SELECT revision FROM policy_head",
    );
    check(
      Number(revisionFinal[0]?.revision) === Number(revisionAfterOwnerRemoval[0]?.revision) &&
        Number(revisionFinal[0]?.revision) === grantOwner2Revision + 1,
      "last owner rejection must not change policy revision",
    );
    pass(
      `M51-2 ${dialect}: concurrent owner removals left exactly one owner and rejected last-owner removal`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M51 checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // best-effort cleanup
    }
  }
  await adminPool.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
  for (const path of cleanupPaths) {
    rmSync(path, { force: true });
    rmSync(`${path}-wal`, { force: true });
    rmSync(`${path}-shm`, { force: true });
  }
}
