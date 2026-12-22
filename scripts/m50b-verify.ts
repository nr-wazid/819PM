#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { apiErrorResponseSchema, claimOwnerResponseSchema } from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M50B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const MAILPIT_URL = process.env.M50B_MAILPIT_URL ?? "http://localhost:8025";
const PASSWORD = "correct horse battery staple";
const NEW_PASSWORD = "new correct horse battery staple";
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
interface Inspector {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  write(sql: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const read = new Database(path, { readonly: true });
  const writeDb = new Database(path);
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return read.query(s).all(...p) as T[];
    },
    async write(s: string, p: unknown[] = []) {
      writeDb.query(s).run(...p);
    },
    async close() {
      read.close();
      writeDb.close();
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
    async write(s: string, p: unknown[] = []) {
      await pool.query(convert(s), p);
    },
    async close() {
      await pool.end();
    },
  };
}
function extractSetCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
}
function cookieHeader(response: Response): string {
  return extractSetCookies(response)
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
async function waitForMailUrl(
  recipient: string,
  subject: string,
  urlPart: string,
): Promise<string> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const list = (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=200`).then((r) =>
      r.json(),
    )) as {
      messages?: Array<{ ID: string; Subject: string; To?: Array<{ Address?: string } | string> }>;
    };
    for (const message of list.messages ?? []) {
      if (message.Subject !== subject) continue;
      const recipients = (message.To ?? []).map((entry) =>
        typeof entry === "string" ? entry : (entry.Address ?? ""),
      );
      if (!recipients.some((entry) => entry.includes(recipient))) continue;
      const detail = (await fetch(`${MAILPIT_URL}/api/v1/message/${message.ID}`).then((r) =>
        r.json(),
      )) as { Text?: string; HTML?: string };
      const body = `${detail.Text ?? ""}\n${detail.HTML ?? ""}`;
      const match = body.match(
        new RegExp(`https?://[^\\s"'<>]+${urlPart.replaceAll("/", "\\/")}[^\\s"'<>]*`),
      );
      if (match?.[0]) return match[0].replaceAll("&amp;", "&");
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`mail for ${recipient} with ${urlPart} not found`);
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m50b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m50b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m50b_${process.pid}`;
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
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m50b-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m50b-claim-token-${dialect}-${process.pid}`,
      SMTP_HOST: "localhost",
      SMTP_PORT: "1025",
      SMTP_FROM: "no-reply@sbp.test",
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m50b-${dialect}-${process.pid}@example.test`;
    const claimToken = `m50b-claim-token-${dialect}-${process.pid}`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, "claim failed");
    claimOwnerResponseSchema.parse(claim.json);
    const signIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signIn.status === 200, "owner sign-in failed");
    const oldSessionCookie = cookieHeader(signIn.response);

    // Passwordless magic link via Mailpit: works, reused fails, expired fails.
    const magicRequest = await req(base, "/api/auth/sign-in/magic-link", {
      method: "POST",
      body: { email: ownerEmail, callbackURL: "/account" },
    });
    check(magicRequest.status === 200, `magic link request failed: ${magicRequest.text}`);
    const magicUrl = await waitForMailUrl(
      ownerEmail,
      "Sign in to Service Business Platform",
      "/api/auth/magic-link/verify",
    );
    const magicVerify = await fetch(magicUrl, { redirect: "manual" });
    check(
      magicVerify.status >= 300 && magicVerify.status < 400,
      `magic verify status ${magicVerify.status}`,
    );
    const magicCookie = cookieHeader(magicVerify);
    check(magicCookie.includes("better-auth"), "magic link did not issue a session");
    const magicSession = await req(base, "/api/auth/get-session", { cookie: magicCookie });
    check(
      (magicSession.json as { user?: { email?: string } } | null)?.user?.email === ownerEmail,
      "magic link session wrong user",
    );
    const sessionCountBeforeReplay = Number(
      (
        await inspector.query<{ count: number | string }>('SELECT COUNT(*) AS count FROM "session"')
      )[0]?.count,
    );
    const magicReplay = await fetch(magicUrl, { redirect: "manual" });
    check(!cookieHeader(magicReplay).includes("better-auth"), "reused magic link issued a session");
    const sessionCountAfterReplay = Number(
      (
        await inspector.query<{ count: number | string }>('SELECT COUNT(*) AS count FROM "session"')
      )[0]?.count,
    );
    check(
      sessionCountAfterReplay === sessionCountBeforeReplay,
      "reused magic link created a session",
    );
    const magicRequest2 = await req(base, "/api/auth/sign-in/magic-link", {
      method: "POST",
      body: { email: ownerEmail, callbackURL: "/account" },
    });
    check(magicRequest2.status === 200, "second magic link request failed");
    const expiredMagicUrl = await waitForMailUrl(
      ownerEmail,
      "Sign in to Service Business Platform",
      "/api/auth/magic-link/verify",
    );
    if (dialect === "sqlite") await inspector.write("UPDATE verification SET expires_at = 0");
    else await inspector.write("UPDATE verification SET expires_at = to_timestamp(0)");
    const expiredMagic = await fetch(expiredMagicUrl, { redirect: "manual" });
    check(
      !cookieHeader(expiredMagic).includes("better-auth"),
      "expired magic link issued a session",
    );
    const sessionCountAfterExpired = Number(
      (
        await inspector.query<{ count: number | string }>('SELECT COUNT(*) AS count FROM "session"')
      )[0]?.count,
    );
    check(
      sessionCountAfterExpired === sessionCountBeforeReplay,
      "expired magic link created a session",
    );
    pass(
      `M50-B ${dialect}: passwordless email magic link works once through Mailpit, reused and expired links fail`,
    );

    // Password recovery via Mailpit, uniform responses, reusable/expired token fails, old session invalid.
    const resetPage = await req(base, "/reset-password");
    check(
      resetPage.status === 200 && resetPage.text.includes("Reset password"),
      "reset password page missing",
    );
    const resetRequest = await req(base, "/api/auth/request-password-reset", {
      method: "POST",
      body: { email: ownerEmail, redirectTo: "/reset-password" },
    });
    check(resetRequest.status === 200, "reset request failed");
    const unknownReset = await req(base, "/api/auth/request-password-reset", {
      method: "POST",
      body: { email: `unknown-${dialect}@example.test`, redirectTo: "/reset-password" },
    });
    check(unknownReset.status === 200, "unknown reset request failed");
    check(
      (resetRequest.json as { message?: string })?.message ===
        (unknownReset.json as { message?: string })?.message,
      "reset responses must be uniform for known and unknown addresses",
    );
    const resetLink = await waitForMailUrl(
      ownerEmail,
      "Reset your password",
      "/api/auth/reset-password/",
    );
    const resetCallback = await fetch(resetLink, { redirect: "manual" });
    check(
      resetCallback.status >= 300 && resetCallback.status < 400,
      "reset callback did not redirect",
    );
    const location = resetCallback.headers.get("location") ?? "";
    check(location.includes("/reset-password"), "reset callback did not target reset UI");
    const resetToken = new URL(location, base).searchParams.get("token") ?? "";
    check(resetToken.length > 0, "reset token missing");
    const reset = await req(base, "/api/auth/reset-password", {
      method: "POST",
      body: { newPassword: NEW_PASSWORD, token: resetToken },
    });
    check(reset.status === 200, `password reset failed: ${reset.text}`);
    const reusedReset = await req(base, "/api/auth/reset-password", {
      method: "POST",
      body: { newPassword: "another correct horse battery staple", token: resetToken },
    });
    check(reusedReset.status === 400, `reused reset token status ${reusedReset.status}`);
    const oldSessionAfter = await req(base, "/api/v1/installation", { cookie: oldSessionCookie });
    check(oldSessionAfter.status === 401, "password reset must invalidate old sessions");
    const oldLogin = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(oldLogin.status !== 200, "old password still accepted after reset");
    const newLogin = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: NEW_PASSWORD },
    });
    check(newLogin.status === 200, "new password login failed");
    const newCookie = cookieHeader(newLogin.response);
    const newSession = await req(base, "/api/auth/get-session", { cookie: newCookie });
    check(
      (newSession.json as { user?: { email?: string } } | null)?.user?.email === ownerEmail,
      "new session wrong user",
    );
    pass(
      `M50-B ${dialect}: password recovery through mail works, reused token fails, old password/session invalid, responses uniform`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M50.B checks passed\n");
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
