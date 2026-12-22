#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  markNoticeReadResponseSchema,
  noticeListResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M56_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
  const convert = (s: string) => {
    let i = 0;
    return s.replaceAll("?", () => `$${++i}`);
  };
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return (await pool.query(convert(s), p)).rows as T[];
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
      : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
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
      if ((await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) })).status === 200) {
        live = true;
        break;
      }
    } catch {
      /* starting */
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
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(
    result.status === status && parsed.success && parsed.data.code === code,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
  check(
    result.response.headers.get("x-trace-id") === (parsed.success ? parsed.data.traceId : ""),
    "trace mismatch",
  );
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m56-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  let handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m56.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    handle = openSqliteDatabase(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m56", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m56_${process.pid}`;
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
    handle = openPostgresDatabase(target);
    workerArgs = ["--dialect=postgres", "--worker-id=w-m56", "--once"];
    workerEnv = { DATABASE_URL: target };
  }
  const runWorker = () => {
    const result = spawnSync(process.execPath, [WORKER_CLI, ...workerArgs], {
      env: { ...process.env, ...workerEnv },
      encoding: "utf8",
      timeout: 30_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const port = await freePort();
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m56-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m56-claim-token-${dialect}-${process.pid}`,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-${dialect}@example.test`;
    const claimToken = `m56-claim-token-${dialect}-${process.pid}`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, "claim failed");
    const owner1Id = claimOwnerResponseSchema.parse(claim.json).userId;
    const signIn1 = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    const cookie1 = cookieHeader(signIn1.response);
    const owner2Email = `owner2-${dialect}@example.test`;
    const signUp2 = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: owner2Email, password: PASSWORD, name: "Owner Two" },
    });
    check(signUp2.status === 200, "owner2 signup failed");
    const owner2Id = (signUp2.json as { user?: { id?: string } }).user?.id;
    check(typeof owner2Id === "string", "owner2 id missing");
    const cookie2 = cookieHeader(signUp2.response);
    const grantOwner2 = await req(base, "/api/v1/roles/owner/grants", {
      method: "PUT",
      cookie: cookie1,
      body: { userId: owner2Id, scopeKey: "installation", enabled: true },
    });
    check(grantOwner2.status === 200, "grant owner2 failed");
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    const staffCookie = cookieHeader(staffSignUp.response);
    const page = await req(base, "/notices");
    check(page.status === 200 && page.text.includes("Notifications"), "notices page missing");

    // M56-1 duplicate health event -> one unread notice per entitled owner, none for staff.
    const sourceKey = `health:scheduled_work:100:failed`;
    for (const [n, trace] of [
      [1, "trace-m56-dup-1"],
      [2, "trace-m56-dup-2"],
    ] as const) {
      await handle.transaction(async (tx) =>
        tx.jobs.enqueue({
          kind: "notice.event",
          dedupeKey: `m56:dup${n}:${dialect}`,
          dueAt: Date.now() - 1000,
          payload: {
            sourceKey,
            kind: "health.incident",
            target: "/admin/health",
            severity: "critical",
          },
          trace,
          now: Date.now() - 1000,
        }),
      );
    }
    runWorker();
    runWorker();
    const notices = await inspector.query<{
      id: string;
      recipient_user_id: string;
      read_at: number | string | null;
      source_key: string;
    }>("SELECT id, recipient_user_id, read_at, source_key FROM notice WHERE source_key = ?", [
      sourceKey,
    ]);
    check(notices.length === 2, `duplicate event created ${notices.length} notices`);
    const byRecipient = new Map(notices.map((n) => [n.recipient_user_id, n]));
    check(
      byRecipient.has(owner1Id) && byRecipient.has(owner2Id),
      "entitled recipients missing notices",
    );
    check(
      notices.every((n) => n.read_at === null),
      "new notices should be unread",
    );
    const staffNotices = await inspector.query<{ count: number | string }>(
      'SELECT COUNT(*) AS count FROM notice WHERE recipient_user_id = (SELECT id FROM "user" WHERE email = ?)',
      [`staff-${dialect}@example.test`],
    );
    check(Number(staffNotices[0]?.count) === 0, "ineligible staff received notice");
    const createdEvents = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'notice.created'",
    );
    check(Number(createdEvents[0]?.count) === 2, "notice.created outbox count mismatch");
    pass(
      `M56-1 ${dialect}: duplicate health event produced one unread notice for each of two entitled owners and none for staff`,
    );

    const list1 = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices", { cookie: cookie1 })).json,
    );
    const list2 = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices", { cookie: cookie2 })).json,
    );
    const staffList = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices", { cookie: staffCookie })).json,
    );
    check(
      list1.unreadCount === 1 &&
        list1.notices.length === 1 &&
        list1.notices[0]?.accessible === true &&
        list1.notices[0]?.target === "/admin/health",
      "owner1 inbox mismatch",
    );
    check(list2.unreadCount === 1 && list2.notices.length === 1, "owner2 inbox mismatch");
    check(
      staffList.unreadCount === 0 && staffList.notices.length === 0,
      "staff inbox should be empty",
    );
    const notice1Id = list1.notices[0]?.id ?? "";

    // M56-2 other user cannot read; owner read settles across two devices.
    expectError(
      await req(base, `/api/v1/notices/${notice1Id}/read`, {
        method: "POST",
        cookie: cookie2,
        body: {},
      }),
      404,
      "NOT_FOUND",
    );
    const afterAttempt = await inspector.query<{ read_at: number | string | null }>(
      "SELECT read_at FROM notice WHERE id = ?",
      [notice1Id],
    );
    check(afterAttempt[0]?.read_at === null, "other user's read attempt changed notice");
    const signInDevice2 = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
      headers: { "user-agent": "Device2/1.0" },
    });
    check(signInDevice2.status === 200, "owner1 second device sign-in failed");
    const cookie1b = cookieHeader(signInDevice2.response);
    const read = await req(base, `/api/v1/notices/${notice1Id}/read`, {
      method: "POST",
      cookie: cookie1,
      body: {},
    });
    check(read.status === 200, `mark read failed: ${read.text}`);
    const readAt = markNoticeReadResponseSchema.parse(read.json).readAt;
    const readAgain = await req(base, `/api/v1/notices/${notice1Id}/read`, {
      method: "POST",
      cookie: cookie1,
      body: {},
    });
    check(
      markNoticeReadResponseSchema.parse(readAgain.json).readAt === readAt,
      "mark read should be idempotent",
    );
    const device2List = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices", { cookie: cookie1b })).json,
    );
    check(
      device2List.unreadCount === 0 && device2List.notices[0]?.readAt === readAt,
      "second device count did not settle",
    );
    const owner2List = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices", { cookie: cookie2 })).json,
    );
    check(owner2List.unreadCount === 1, "owner2 notice must remain unread");
    pass(
      `M56-2 ${dialect}: other user's read changed nothing; owner read was idempotent and second device saw count settle`,
    );

    // M56-3 reconnect polling recovers missed items.
    for (const [n, key] of [
      [2, "health:job:2:failed"],
      [3, "health:job:3:failed"],
    ] as const) {
      await handle.transaction(async (tx) =>
        tx.jobs.enqueue({
          kind: "notice.event",
          dedupeKey: `m56:missed${n}:${dialect}`,
          dueAt: Date.now() - 1000,
          payload: {
            sourceKey: key,
            kind: "health.incident",
            target: "/admin/health",
            severity: "warning",
          },
          trace: `trace-m56-missed-${n}`,
          now: Date.now() - 1000,
        }),
      );
    }
    runWorker();
    const reconnected = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices", { cookie: cookie1b })).json,
    );
    check(
      reconnected.notices.length === 3 && reconnected.unreadCount === 2,
      "polling did not recover missed notices",
    );
    check(
      reconnected.notices[0]?.readAt === null &&
        reconnected.notices[1]?.readAt === null &&
        reconnected.notices[2]?.readAt === readAt,
      "inbox order should be unread first, newest first",
    );
    const unreadOnly = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?state=unread", { cookie: cookie1 })).json,
    );
    check(
      unreadOnly.notices.length === 2 && unreadOnly.unreadCount === 2,
      "unread filter mismatch",
    );
    pass(
      `M56-3 ${dialect}: polling after reconnect recovered all missed notices with unread count and ordering`,
    );

    // Permission revocation hides target but retains history.
    const revoke = await req(base, "/api/v1/roles/owner/grants", {
      method: "PUT",
      cookie: cookie2,
      body: { userId: owner1Id, scopeKey: "installation", enabled: false },
    });
    check(revoke.status === 200, "revoke owner1 permission failed");
    const revokedList = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices", { cookie: cookie1 })).json,
    );
    check(
      revokedList.notices.length === 3 &&
        revokedList.notices.every(
          (notice) => notice.accessible === false && notice.target === null,
        ),
      "revoked permission should hide deep-link target but retain history",
    );
    const stillPermitted = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices", { cookie: cookie2 })).json,
    );
    check(
      stillPermitted.notices.every(
        (notice) => notice.accessible === true && notice.target === "/admin/health",
      ),
      "remaining owner should still access target",
    );
    pass(
      `M56-FS ${dialect}: revoked recipient lost deep-link targets while notice history remained`,
    );
  } finally {
    await server.stop();
    await handle.close();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M56 checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      /* best effort */
    }
  }
  await adminPool.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
  for (const path of cleanupPaths)
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
}
