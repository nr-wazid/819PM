#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  installationResponseSchema,
  setupStatusResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, listMigrations, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const CONTRACTS = {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  installationResponseSchema,
  setupStatusResponseSchema,
};

type Dialect = "sqlite" | "postgres";

interface Inspector {
  query<T>(sqlText: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}

function parseJsonColumn(value: unknown): Record<string, unknown> {
  if (typeof value === "string") return JSON.parse(value) as Record<string, unknown>;
  return value as Record<string, unknown>;
}

function makeSqliteInspector(path: string): Inspector {
  let database = new Database(path, { readonly: true });
  return {
    async query<T>(sqlText: string, params: unknown[] = []): Promise<T[]> {
      if (!database) {
        database = new Database(path, { readonly: true });
      }
      return database.query(sqlText).all(...params) as T[];
    },
    async close() {
      database.close();
    },
  };
}

function makePgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  return {
    async query<T>(sqlText: string, params: unknown[] = []): Promise<T[]> {
      let index = 0;
      const converted = sqlText.replaceAll("?", () => `$${++index}`);
      const result = await pool.query(converted, params);
      return result.rows as T[];
    },
    async close() {
      await pool.end();
    },
  };
}

function extractCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
}

function cookieHeader(response: Response): string {
  return extractCookies(response)
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => value.length > 0)
    .join("; ");
}

interface ServerHandle {
  child: ReturnType<typeof spawn>;
  baseUrl: string;
  stop(): Promise<void>;
}

async function startServer(env: Record<string, string>, port: number): Promise<ServerHandle> {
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
    if (child.exitCode !== null) {
      throw new Error(
        `production server exited early (${child.exitCode}): ${stderr.slice(0, 500)}`,
      );
    }
    try {
      const probe = await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) });
      if (probe.status === 200) {
        live = true;
        break;
      }
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(live, `production server did not become live: ${stderr.slice(0, 500)}`);
  return {
    child,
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
  check(port > 0, "could not allocate port");
  return port;
}

async function jsonRequest(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; json: unknown; response: Response; text: string }> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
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

function expectApiError(
  result: { status: number; json: unknown; response: Response },
  status: number,
  code: string,
): void {
  check(result.status === status, `expected ${status}, got ${result.status}`);
  const parsed = CONTRACTS.apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success, `error response did not match contract: ${JSON.stringify(result.json)}`);
  check(parsed.data.code === code, `expected error code ${code}, got ${parsed.data.code}`);
  const header = result.response.headers.get("x-trace-id");
  check(header === parsed.data.traceId, "trace header does not match body traceId");
  check(
    (result.response.headers.get("content-type") ?? "").includes("application/json"),
    "error content type is not JSON",
  );
}

const adminUrl =
  process.env.M50_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const adminPool = new Pool({ connectionString: adminUrl, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m50-"));
const cleanupPaths: string[] = [];

async function createPgDatabase(name: string): Promise<string> {
  await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await adminPool.query(`CREATE DATABASE "${name}"`);
  createdDatabases.push(name);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

async function setupDatabase(
  dialect: Dialect,
): Promise<{ env: Record<string, string>; inspector: Inspector }> {
  if (dialect === "sqlite") {
    const path = join(workDir, "m50.sqlite");
    cleanupPaths.push(path);
    const handle = openSqliteDatabase(path);
    await handle.migrate();
    await bootstrapInstallation(handle);
    await handle.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: makeSqliteInspector(path),
    };
  }
  const name = `svc_m50_${process.pid}`;
  const url = await createPgDatabase(name);
  const handle = openPostgresDatabase(url);
  await handle.migrate();
  await bootstrapInstallation(handle);
  await handle.close();
  return {
    env: { DB_DIALECT: "postgres", DATABASE_URL: url },
    inspector: makePgInspector(url),
  };
}

async function scenario(dialect: Dialect): Promise<void> {
  const { env, inspector } = await setupDatabase(dialect);
  const port = await freePort();
  const claimToken = `m50-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m50-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  const baseUrl = server.baseUrl;

  try {
    // Pages reachable and accessible-form attributes present.
    for (const [path, expected] of [
      ["/", "Service Business Platform"],
      ["/setup", "First-time setup"],
      ["/sign-in", "Sign in"],
      ["/account", "Account and devices"],
    ] as const) {
      const page = await fetch(`${baseUrl}${path}`);
      check(page.status === 200, `${path} page status ${page.status}`);
      const html = await page.text();
      check(html.includes(expected), `${path} page missing expected content`);
    }
    const signInHtml = (await (await fetch(`${baseUrl}/sign-in`)).text()).toLowerCase();
    check(signInHtml.includes('type="email"'), "sign-in page lacks email input");
    check(signInHtml.includes('autocomplete="username"'), "sign-in email lacks autocomplete");
    check(
      signInHtml.includes('autocomplete="current-password"'),
      "sign-in password lacks autocomplete",
    );
    check(signInHtml.includes("required"), "sign-in form lacks required fields");

    const statusBefore = await jsonRequest(baseUrl, "/api/v1/setup/status");
    check(statusBefore.status === 200, "setup status should be 200");
    check(
      CONTRACTS.setupStatusResponseSchema.safeParse(statusBefore.json).success &&
        (statusBefore.json as { claimed: boolean }).claimed === false &&
        (statusBefore.json as { claimInProgress: boolean }).claimInProgress === false,
      "setup status before claim mismatch",
    );

    expectApiError(await jsonRequest(baseUrl, "/api/v1/installation"), 401, "UNAUTHENTICATED");

    const wrongProof = await jsonRequest(baseUrl, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: "owner-wrong@example.test",
        credential: "correct horse battery staple",
        claimProof: "wrong-proof-value",
      },
    });
    expectApiError(wrongProof, 403, "INVALID_CLAIM_PROOF");
    const wrongProofText = JSON.stringify(wrongProof.json);
    check(!wrongProofText.includes("wrong-proof-value"), "error echoed claim proof");

    const invalidBody = await jsonRequest(baseUrl, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: "not-an-email", credential: "short", claimProof: claimToken },
    });
    expectApiError(invalidBody, 400, "INVALID_REQUEST");

    const beforeUsers = await inspector.query<{ count: number | string }>(
      'SELECT COUNT(*) AS count FROM "user"',
    );
    check(Number(beforeUsers[0]?.count) === 0, "invalid claims should not create users");

    // M50-2: race two valid claims.
    const password = "correct horse battery staple";
    const emailA = `owner-a-${dialect}@example.test`;
    const emailB = `owner-b-${dialect}@example.test`;
    const claimBody = (email: string) => ({
      method: "POST",
      body: { email, credential: password, claimProof: claimToken },
    });
    const [claimA, claimB] = await Promise.all([
      jsonRequest(baseUrl, "/api/v1/setup/claim", claimBody(emailA)),
      jsonRequest(baseUrl, "/api/v1/setup/claim", claimBody(emailB)),
    ]);
    const results = [
      { email: emailA, result: claimA },
      { email: emailB, result: claimB },
    ];
    const winners = results.filter((entry) => entry.result.status === 201);
    const losers = results.filter((entry) => entry.result.status === 409);
    check(
      winners.length === 1 && losers.length === 1,
      "claim race must produce one 201 and one 409",
    );
    const winner = winners[0];
    check(winner, "missing winner");
    const loser = losers[0];
    check(loser, "missing loser");
    const claimBodyResult = CONTRACTS.claimOwnerResponseSchema.safeParse(winner.result.json);
    check(claimBodyResult.success, "claim success body does not match strict schema");
    check(
      Object.keys(winner.result.json as object).join(",") === "userId",
      "claim success body contains unexpected fields",
    );
    const claimTrace = winner.result.response.headers.get("x-trace-id");
    check(Boolean(claimTrace), "claim response missing x-trace-id");
    expectApiError(loser.result, 409, "CLAIM_CONFLICT");
    const winnerUserId = claimBodyResult.data.userId;
    const winnerEmail = winner.email;

    const users = await inspector.query<{ id: string; email: string }>(
      'SELECT id, email FROM "user"',
    );
    check(users.length === 1 && users[0]?.id === winnerUserId, "exactly one auth user must exist");
    check(users[0]?.email === winnerEmail, "persisted user email mismatch");
    const claimRows = await inspector.query<{
      claimed_by: string | null;
      claimed_at: number | string | null;
      pending_email: string | null;
    }>("SELECT claimed_by, claimed_at, pending_email FROM install_claim");
    check(
      claimRows.length === 1 &&
        claimRows[0]?.claimed_by === winnerUserId &&
        Number(claimRows[0]?.claimed_at) >= 0 &&
        claimRows[0]?.pending_email === null,
      "install claim final state mismatch",
    );
    const policyCounts = await inspector.query<{
      roles: number | string;
      rules: number | string;
      grants: number | string;
      revision: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM policy_role WHERE name = 'owner') AS roles,
        (SELECT COUNT(*) FROM policy_rule) AS rules,
        (SELECT COUNT(*) FROM policy_grant WHERE user_id = ?) AS grants,
        (SELECT revision FROM policy_head) AS revision`,
      [winnerUserId],
    );
    check(
      Number(policyCounts[0]?.roles) === 1 &&
        Number(policyCounts[0]?.rules) === 46 &&
        Number(policyCounts[0]?.grants) === 1 &&
        Number(policyCounts[0]?.revision) === 1,
      "owner bootstrap role/rule/grant policy mismatch",
    );
    const audits = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action = 'identity.claimed'",
    );
    check(audits.length === 1 && audits[0]?.trace === claimTrace, "claim audit trace mismatch");
    const claimAuditChange = parseJsonColumn(audits[0]?.change);
    check(claimAuditChange.grantId !== undefined, "claim audit change missing grant");
    const outboxRows = await inspector.query<{
      event_type: string;
      payload: unknown;
      trace: string;
    }>("SELECT event_type, payload, trace FROM outbox WHERE event_type = 'identity.claimed'");
    check(
      outboxRows.length === 1 &&
        outboxRows[0]?.trace === claimTrace &&
        parseJsonColumn(outboxRows[0]?.payload).userId === winnerUserId,
      "identity.claimed outbox event mismatch",
    );
    const loginRows = await inspector.query<{ method: string; outcome: string }>(
      "SELECT method, outcome FROM login_record WHERE user_id = ?",
      [winnerUserId],
    );
    check(
      loginRows.some((row) => row.method === "claim" && row.outcome === "success"),
      "claim login record missing",
    );

    const secondClaim = await jsonRequest(
      baseUrl,
      "/api/v1/setup/claim",
      claimBody("another@example.test"),
    );
    expectApiError(secondClaim, 409, "CLAIM_CONFLICT");
    const statusAfter = await jsonRequest(baseUrl, "/api/v1/setup/status");
    check(
      CONTRACTS.setupStatusResponseSchema.safeParse(statusAfter.json).success &&
        (statusAfter.json as { claimed: boolean }).claimed === true,
      "setup status after claim mismatch",
    );
    pass(
      `M50-2 ${dialect}: concurrent claims produced exactly one owner user, policy grant, audit trace and outbox event`,
    );

    const badSignIn = await jsonRequest(baseUrl, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: winnerEmail, password: "not-the-right-password" },
      headers: { origin: baseUrl },
    });
    check(badSignIn.status >= 400, "wrong password should fail sign-in");
    const unknownSignIn = await jsonRequest(baseUrl, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: "unknown-user@example.test", password: "not-the-right-password" },
      headers: { origin: baseUrl },
    });
    check(
      badSignIn.status === unknownSignIn.status &&
        (badSignIn.json as { message?: string })?.message ===
          (unknownSignIn.json as { message?: string })?.message,
      "sign-in errors should not distinguish known and unknown accounts",
    );

    // M50-1: sign in, sign out, restart, sign in again.
    const signInA = await jsonRequest(baseUrl, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: winnerEmail, password },
      headers: { "user-agent": "DeviceA/1.0", origin: baseUrl },
    });
    check(signInA.status === 200, `sign-in status ${signInA.status}`);
    const cookieA = cookieHeader(signInA.response);
    check(cookieA.includes("better-auth"), "sign-in did not set auth cookie");
    const sessionA = await jsonRequest(baseUrl, "/api/v1/installation", { cookie: cookieA });
    check(sessionA.status === 200, `installation read status ${sessionA.status}`);
    const installationParsed = CONTRACTS.installationResponseSchema.safeParse(sessionA.json);
    check(installationParsed.success, "installation response schema mismatch");
    check(installationParsed.data.policyRevision === 1, "policy revision mismatch");
    check(
      installationParsed.data.installation.schemaLevel === listMigrations(dialect).length,
      "installation schema level mismatch",
    );

    const signOutA = await jsonRequest(baseUrl, "/api/auth/sign-out", {
      method: "POST",
      cookie: cookieA,
      headers: { origin: baseUrl },
      body: {},
    });
    check(signOutA.status === 200, `sign-out status ${signOutA.status}: ${signOutA.text}`);
    expectApiError(
      await jsonRequest(baseUrl, "/api/v1/installation", { cookie: cookieA }),
      401,
      "UNAUTHENTICATED",
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    const restartedBase = server.baseUrl;
    const signInA2 = await jsonRequest(restartedBase, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: winnerEmail, password },
      headers: { "user-agent": "DeviceA/1.0", origin: baseUrl },
    });
    check(signInA2.status === 200, "sign-in after restart failed");
    const cookieA2 = cookieHeader(signInA2.response);
    const whoA = await jsonRequest(restartedBase, "/api/auth/get-session", { cookie: cookieA2 });
    check(
      whoA.status === 200 &&
        (whoA.json as { user?: { id?: string } } | null)?.user?.id === winnerUserId,
      "session after restart did not match claimed owner",
    );
    const installationAfterRestart = await jsonRequest(restartedBase, "/api/v1/installation", {
      cookie: cookieA2,
    });
    check(installationAfterRestart.status === 200, "private read failed after restart");
    pass(`M50-1 ${dialect}: claim, sign-out, server restart and sign-in with same owner succeeded`);

    // M50-3: second device session revoked from first device.
    const signInB = await jsonRequest(restartedBase, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: winnerEmail, password },
      headers: { "user-agent": "DeviceB/1.0", origin: restartedBase },
    });
    check(signInB.status === 200, `device B sign-in failed: ${signInB.status} ${signInB.text}`);
    const cookieB = cookieHeader(signInB.response);
    check(
      (await jsonRequest(restartedBase, "/api/v1/installation", { cookie: cookieB })).status ===
        200,
      "device B private read should work before revocation",
    );
    const listSessions = await jsonRequest(restartedBase, "/api/auth/list-sessions", {
      cookie: cookieA2,
    });
    check(listSessions.status === 200, "list sessions failed");
    const sessions = Array.isArray(listSessions.json)
      ? (listSessions.json as Array<Record<string, unknown>>)
      : [];
    const deviceBSession = sessions.find(
      (session) => typeof session.userAgent === "string" && session.userAgent.includes("DeviceB"),
    );
    check(deviceBSession !== undefined, "device B session missing from device history");
    check(typeof deviceBSession?.token === "string", "session token missing in session list");
    const revoke = await jsonRequest(restartedBase, "/api/auth/revoke-session", {
      method: "POST",
      cookie: cookieA2,
      body: { token: deviceBSession.token },
      headers: { origin: restartedBase },
    });
    check(revoke.status === 200, `revoke session status ${revoke.status}`);
    expectApiError(
      await jsonRequest(restartedBase, "/api/v1/installation", { cookie: cookieB }),
      401,
      "UNAUTHENTICATED",
    );
    check(
      (await jsonRequest(restartedBase, "/api/v1/installation", { cookie: cookieA2 })).status ===
        200,
      "device A private read should remain allowed after revoking device B",
    );
    const sessionsAfter = await jsonRequest(restartedBase, "/api/auth/list-sessions", {
      cookie: cookieA2,
    });
    const remaining = Array.isArray(sessionsAfter.json)
      ? (sessionsAfter.json as Array<Record<string, unknown>>)
      : [];
    check(
      remaining.every((session) => session.id !== deviceBSession.id),
      "revoked session still listed",
    );
    const revokedSessions = await inspector.query<{ count: number | string }>(
      'SELECT COUNT(*) AS count FROM "session" WHERE user_agent LIKE ?',
      ["%DeviceB%"],
    );
    check(Number(revokedSessions[0]?.count) === 0, "revoked session row still persisted");
    pass(`M50-3 ${dialect}: revoking one device session made its next private read fail`);

    // Session rows present before final sign-out; auth pages remain reachable.
    const sessionCount = await inspector.query<{ count: number | string }>(
      'SELECT COUNT(*) AS count FROM "session" WHERE user_id = ?',
      [winnerUserId],
    );
    check(Number(sessionCount[0]?.count) >= 1, "device A session should still exist");
    pass(`M50-1/${dialect}: production pages, setup status and device history entry points served`);
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await scenario("sqlite");
  await scenario("postgres");
  process.stdout.write("M50 checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // Best-effort cleanup.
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
