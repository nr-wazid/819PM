#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  auditListResponseSchema,
  authorizeResponseSchema,
  claimOwnerResponseSchema,
  grantChangeResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M53_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}

interface Inspector {
  query<T>(sqlText: string, params?: unknown[]): Promise<T[]>;
  write(sqlText: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}
function makeSqliteInspector(path: string): Inspector {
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
function makePgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      let index = 0;
      const converted = sqlText.replaceAll("?", () => `$${++index}`);
      return (await pool.query(converted, params)).rows as T[];
    },
    async write(sqlText: string, params: unknown[] = []) {
      let index = 0;
      const converted = sqlText.replaceAll("?", () => `$${++index}`);
      await pool.query(converted, params);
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
  result: { status: number; json: unknown; response: Response },
  status: number,
  code: string,
) {
  check(result.status === status, `expected ${status}, got ${result.status}`);
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success, "error schema mismatch");
  check(parsed.data.code === code, `expected ${code}, got ${parsed.data.code}`);
  check(result.response.headers.get("x-trace-id") === parsed.data.traceId, "trace mismatch");
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m53-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m53.sqlite");
    cleanupPaths.push(path);
    const handle = openSqliteDatabase(path);
    await handle.migrate();
    await bootstrapInstallation(handle);
    await handle.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = makeSqliteInspector(path);
  } else {
    const name = `svc_m53_${process.pid}`;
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
    inspector = makePgInspector(target);
  }
  const claimToken = `m53-claim-token-${dialect}-${process.pid}`;
  const port = await freePort();
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m53-auth-secret-${dialect}-0123456789abcdef0123456789`,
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
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    const staffEmail = `staff-${dialect}@example.test`;
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: staffEmail, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffId = (staffSignUp.json as { user?: { id?: string } }).user?.id;
    check(typeof staffId === "string", "staff id missing");
    const staffCookie = cookieHeader(staffSignUp.response);
    check(staffCookie.length > 0, "staff cookie missing");

    const grantA = await req(base, "/api/v1/roles/receptionist/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "branch-a", enabled: true },
    });
    check(grantA.status === 200, "grant branch-a failed");
    const grantTrace = grantA.response.headers.get("x-trace-id") ?? "";
    check(grantTrace.length > 0, "grant trace header missing");
    grantChangeResponseSchema.parse(grantA.json);

    // M53-1: audit query shows actor/target/outcome/trace for role change.
    const auditStaff = await req(
      base,
      `/api/v1/audit?target=${encodeURIComponent(`user:${staffId}`)}`,
      { cookie: ownerCookie },
    );
    check(auditStaff.status === 200, `audit query failed: ${auditStaff.status}`);
    const parsedAudit = auditListResponseSchema.parse(auditStaff.json);
    const roleChange = parsedAudit.items.find(
      (item) => item.action === "policy.grant.change" && item.trace === grantTrace,
    );
    check(roleChange !== undefined, "role change audit row missing");
    check(roleChange.actorKey === `user:${ownerId}`, "audit actor mismatch");
    check(roleChange.targetKey === `user:${staffId}`, "audit target mismatch");
    check(roleChange.outcome === "success", "audit outcome mismatch");
    check(
      roleChange.change.roleId !== undefined && roleChange.change.scopeKey === "branch-a",
      "audit change missing fields",
    );
    const auditText = auditStaff.text;
    for (const secret of [staffEmail, PASSWORD, claimToken]) {
      check(!auditText.includes(secret), "audit response leaked sensitive value");
    }
    const traceQuery = await req(base, `/api/v1/audit?trace=${encodeURIComponent(grantTrace)}`, {
      cookie: ownerCookie,
    });
    const traceParsed = auditListResponseSchema.parse(traceQuery.json);
    check(
      traceParsed.items.length >= 1 && traceParsed.items.every((item) => item.trace === grantTrace),
      "audit trace filter includes wrong rows",
    );
    pass(
      `M53-1 ${dialect}: audit query returned role change actor, target, outcome and matching trace`,
    );

    // Pagination over a second role change for the same target.
    const grantB = await req(base, "/api/v1/roles/receptionist/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "branch-b", enabled: true },
    });
    check(grantB.status === 200, "grant branch-b failed");
    const page1 = await req(
      base,
      `/api/v1/audit?target=${encodeURIComponent(`user:${staffId}`)}&limit=1`,
      { cookie: ownerCookie },
    );
    check(page1.status === 200, "audit page 1 failed");
    const p1 = auditListResponseSchema.parse(page1.json);
    check(p1.items.length === 1 && p1.next !== null, "audit page 1 pagination mismatch");
    const page2 = await req(
      base,
      `/api/v1/audit?target=${encodeURIComponent(`user:${staffId}`)}&limit=1&cursor=${encodeURIComponent(p1.next)}`,
      { cookie: ownerCookie },
    );
    check(page2.status === 200, "audit page 2 failed");
    const p2 = auditListResponseSchema.parse(page2.json);
    check(
      p2.items.length === 1 && p2.items[0]?.id !== p1.items[0]?.id && p2.next === null,
      "audit page 2 pagination mismatch",
    );
    pass(`M53-1 ${dialect}: audit keyset cursor pagination returned stable non-duplicated pages`);

    // Sensitive fields redacted on read even if present in a raw legacy row.
    const redactId = `audit-redact-${dialect}`;
    const redactAt = Date.now() + 5000;
    await inspector.write(
      `INSERT INTO audit (id, actor_key, action, target_key, outcome, change, trace, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        redactId,
        "system",
        "test.sensitive",
        "audit:redact",
        "success",
        JSON.stringify({
          visibleReason: "role previewed",
          token: "secret-token-value",
          password: "hunter2-secret",
          nested: { email: "private@example.test", safe: "ok" },
        }),
        "trace-redact",
        redactAt,
      ],
    );
    const redacted = await req(base, "/api/v1/audit?target=audit:redact", { cookie: ownerCookie });
    check(redacted.status === 200, "redaction audit query failed");
    const redactedParsed = auditListResponseSchema.parse(redacted.json);
    const redactedItem = redactedParsed.items.find((item) => item.id === redactId);
    check(redactedItem !== undefined, "redaction row missing");
    check(
      redactedItem.change.visibleReason === "role previewed",
      "safe audit change field missing",
    );
    check(
      redactedItem.change.token === "[redacted]" &&
        redactedItem.change.password === "[redacted]" &&
        (redactedItem.change.nested as Record<string, unknown>)?.email === "[redacted]",
      "sensitive audit change fields not redacted",
    );
    for (const secret of ["secret-token-value", "hunter2-secret", "private@example.test"]) {
      check(!redacted.text.includes(secret), "redacted audit response leaked secret");
    }
    pass(`M53-1 ${dialect}: audit change allowlist redacted sensitive fields (F-U privacy)`);

    // M53-2: user without security.review receives no rows or counts.
    const deniedAudit = await req(base, "/api/v1/audit", { cookie: staffCookie });
    expectError(deniedAudit, 403, "FORBIDDEN");
    check(
      !deniedAudit.text.includes(ownerEmail) && !deniedAudit.text.includes(grantTrace),
      "denied audit leaked data",
    );
    expectError(await req(base, "/api/v1/audit"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/audit?limit=500", { cookie: ownerCookie }),
      400,
      "INVALID_REQUEST",
    );
    pass(`M53-2 ${dialect}: user without security.review got 403 with no audit rows/counts`);

    // M53-3: force audit persistence failure -> grant change rolled back.
    const before = await inspector.query<{ revision: number | string }>(
      "SELECT revision FROM policy_head",
    );
    const grantsBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_grant WHERE user_id = ? AND scope_key = 'branch-a'",
      [staffId],
    );
    const eventsBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'policy.changed'",
    );
    if (dialect === "sqlite") {
      await inspector.write(
        "CREATE TRIGGER fail_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'forced audit failure'); END",
      );
    } else {
      await inspector.write(
        "CREATE OR REPLACE FUNCTION fail_audit_fn() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced audit failure'; END $$",
      );
      await inspector.write(
        "CREATE TRIGGER fail_audit BEFORE INSERT ON audit FOR EACH ROW EXECUTE FUNCTION fail_audit_fn()",
      );
    }
    const failedRevoke = await req(base, "/api/v1/roles/receptionist/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "branch-a", enabled: false },
    });
    expectError(failedRevoke, 500, "INTERNAL_ERROR");
    const afterFail = await inspector.query<{ revision: number | string }>(
      "SELECT revision FROM policy_head",
    );
    const grantsAfterFail = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_grant WHERE user_id = ? AND scope_key = 'branch-a'",
      [staffId],
    );
    const eventsAfterFail = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'policy.changed'",
    );
    check(
      Number(afterFail[0]?.revision) === Number(before[0]?.revision),
      "failed audit changed policy revision",
    );
    check(
      Number(grantsAfterFail[0]?.count) === Number(grantsBefore[0]?.count),
      "failed audit changed grants",
    );
    check(
      Number(eventsAfterFail[0]?.count) === Number(eventsBefore[0]?.count),
      "failed audit wrote outbox event",
    );
    const stillAllowed = await req(
      base,
      "/api/v1/policy/authorize?ability=appointments.read&scopeKey=branch-a",
      { cookie: staffCookie },
    );
    check(
      authorizeResponseSchema.parse(stillAllowed.json).allowed === true,
      "failed revoke changed effective rights",
    );
    if (dialect === "sqlite") {
      await inspector.write("DROP TRIGGER fail_audit");
    } else {
      await inspector.write("DROP TRIGGER fail_audit ON audit");
      await inspector.write("DROP FUNCTION fail_audit_fn()");
    }
    const retryRevoke = await req(base, "/api/v1/roles/receptionist/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "branch-a", enabled: false },
    });
    check(retryRevoke.status === 200, "retry revoke failed after trigger removal");
    const afterRetry = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_grant WHERE user_id = ? AND scope_key = 'branch-a'",
      [staffId],
    );
    check(Number(afterRetry[0]?.count) === 0, "retry revoke did not remove grant");
    pass(`M53-3 ${dialect}: forced audit write failure rolled back grant change; retry succeeded`);
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M53 checks passed\n");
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
