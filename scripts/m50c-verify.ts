#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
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
  process.env.M50C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const MAILPIT_URL = process.env.M50C_MAILPIT_URL ?? "http://localhost:8025";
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
function setCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
}
function cookieHeader(response: Response): string {
  return setCookies(response)
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => value.length > 0)
    .join("; ");
}
function hasSessionCookie(response: Response): boolean {
  return setCookies(response).some((cookie) => {
    const [pair, ...attributes] = cookie.split(";");
    const [name, value = ""] = (pair ?? "").split("=");
    if (!(name ?? "").endsWith("session_token")) return false;
    if (value.length === 0) return false;
    if (attributes.some((attribute) => /^\s*max-age=0$/i.test(attribute))) return false;
    return true;
  });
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
function errorCode(result: { json: unknown; text: string }): string | null {
  if (result.json && typeof result.json === "object") {
    const direct = (result.json as { code?: unknown }).code;
    if (typeof direct === "string") return direct;
    const nested = (result.json as { body?: { code?: unknown } }).body?.code;
    if (typeof nested === "string") return nested;
  }
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  return parsed.success ? parsed.data.code : null;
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

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Decode(input: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of input.replaceAll("=", "").toUpperCase()) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) throw new Error("Invalid base32 secret");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}
function totpAt(secretBase32: string, timeMs: number): string {
  const counter = Math.floor(timeMs / 30_000);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", base32Decode(secretBase32)).update(buffer).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const code =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}
function wrongTotp(secretBase32: string): string {
  const used = new Set(
    [-1, 0, 1].map((offset) => totpAt(secretBase32, Date.now() + offset * 30_000)),
  );
  for (let value = 100_000; value < 1_000_000; value += 1) {
    const candidate = String(value);
    if (!used.has(candidate)) return candidate;
  }
  throw new Error("Could not generate an invalid TOTP");
}
function parseChange(value: unknown): Record<string, unknown> {
  return typeof value === "string"
    ? (JSON.parse(value) as Record<string, unknown>)
    : ((value ?? {}) as Record<string, unknown>);
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m50c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m50c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m50c_${process.pid}`;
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
      BETTER_AUTH_SECRET: `m50c-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m50c-claim-token-${dialect}-${process.pid}`,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const email = `owner-m50c-${dialect}-${process.pid}@example.test`;
    const claimToken = `m50c-claim-token-${dialect}-${process.pid}`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);

    // M50.C: enrollment with recovery codes.
    const signIn1 = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: PASSWORD },
    });
    check(signIn1.status === 200, `initial sign-in failed: ${signIn1.text}`);
    check(
      !hasSessionCookie(signIn1.response) === false,
      "initial sign-in should set session cookie",
    );
    const cookie1 = cookieHeader(signIn1.response);
    check(cookie1.includes("session_token"), "initial session cookie missing");

    const enable = await req(base, "/api/auth/two-factor/enable", {
      method: "POST",
      cookie: cookie1,
      body: { password: PASSWORD, method: "totp" },
    });
    check(enable.status === 200, `two-factor enable failed: ${enable.status} ${enable.text}`);
    const enableData = enable.json as {
      method?: string;
      totpURI?: string;
      backupCodes?: string[];
    };
    check(enableData.method === "totp", "enable response method mismatch");
    check(
      typeof enableData.totpURI === "string" && enableData.totpURI.startsWith("otpauth://totp/"),
      "totpURI missing",
    );
    check(
      Array.isArray(enableData.backupCodes) && enableData.backupCodes.length === 10,
      "backup codes count mismatch",
    );
    check(
      enableData.backupCodes.every((code) => /^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/.test(code)),
      "backup code format mismatch",
    );
    check(!enable.text.includes(PASSWORD), "enable response leaked password");
    const totpUrl = new URL(enableData.totpURI);
    const secret = totpUrl.searchParams.get("secret") ?? "";
    check(secret.length > 0, "totp secret missing from URI");
    const backupCodes = enableData.backupCodes;
    const backupCode = backupCodes[0]!;

    const twoFactorRows = await inspector.query<{
      secret: string;
      backup_codes: string;
      verified: boolean | number;
    }>("SELECT secret, backup_codes, verified FROM two_factor");
    check(twoFactorRows.length === 1, "two_factor row missing");
    check(!twoFactorRows[0]!.secret.includes(secret), "TOTP secret stored in plaintext");
    check(!twoFactorRows[0]!.backup_codes.includes(backupCode), "backup codes stored in plaintext");
    check(!twoFactorRows[0]!.verified, "two_factor should require enrollment verification");
    const userBeforeVerify = await inspector.query<{ two_factor_enabled: boolean | number }>(
      'SELECT two_factor_enabled FROM "user" WHERE email = ?',
      [email],
    );
    check(
      Boolean(userBeforeVerify[0]?.two_factor_enabled) === false,
      "user enabled 2FA before verification",
    );

    const auditStart = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action = 'mfa.enrollment_started'",
    );
    check(auditStart.length === 1, "mfa.enrollment_started audit missing");
    check(
      !JSON.stringify(auditStart[0]?.change).includes(secret),
      "enrollment audit leaked TOTP secret",
    );
    check(
      !JSON.stringify(auditStart[0]?.change).includes(backupCode),
      "enrollment audit leaked backup code",
    );

    const enrollCode = totpAt(secret, Date.now());
    const verifyEnroll = await req(base, "/api/auth/two-factor/verify-totp", {
      method: "POST",
      cookie: cookie1,
      body: { code: enrollCode },
    });
    check(
      verifyEnroll.status === 200,
      `enrollment verify failed: ${verifyEnroll.status} ${verifyEnroll.text}`,
    );
    const enrolledUser = (
      verifyEnroll.json as { user?: { email?: string; twoFactorEnabled?: boolean } }
    ).user;
    check(enrolledUser?.email === email, "enrollment response user mismatch");
    const afterEnroll = await inspector.query<{ verified: boolean | number }>(
      "SELECT verified FROM two_factor",
    );
    check(Boolean(afterEnroll[0]?.verified) === true, "two_factor verified flag missing");
    const userAfterEnroll = await inspector.query<{ two_factor_enabled: boolean | number }>(
      'SELECT two_factor_enabled FROM "user" WHERE email = ?',
      [email],
    );
    check(
      Boolean(userAfterEnroll[0]?.two_factor_enabled) === true,
      "user twoFactorEnabled not set",
    );
    const enabledAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'mfa.enabled'",
    );
    check(Number(enabledAudit[0]?.count) === 1, "mfa.enabled audit missing");

    // Password sign-in now requires a second factor challenge.
    const signIn2 = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: PASSWORD },
    });
    check(signIn2.status === 200, `2FA sign-in step failed: ${signIn2.status} ${signIn2.text}`);
    const redirect = signIn2.json as { twoFactorRedirect?: boolean; twoFactorMethods?: string[] };
    check(redirect.twoFactorRedirect === true, "2FA sign-in did not return twoFactorRedirect");
    check(
      redirect.twoFactorMethods?.includes("totp") === true,
      "TOTP not offered as second factor",
    );
    check(!hasSessionCookie(signIn2.response), "2FA step 1 must not issue a session");
    const challenge2 = cookieHeader(signIn2.response);
    check(challenge2.includes("two_factor"), "2FA challenge cookie missing");

    const wrongCode = wrongTotp(secret);
    const invalidAttempt = await req(base, "/api/auth/two-factor/verify-totp", {
      method: "POST",
      cookie: challenge2,
      body: { code: wrongCode },
    });
    check(
      invalidAttempt.status === 401,
      `invalid TOTP should be 401, got ${invalidAttempt.status}`,
    );
    check(
      errorCode(invalidAttempt) === "INVALID_CODE",
      `invalid TOTP code mismatch: ${invalidAttempt.text}`,
    );
    check(!hasSessionCookie(invalidAttempt.response), "invalid TOTP issued session");
    const usedAfterInvalid = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM mfa_used_code",
    );
    check(Number(usedAfterInvalid[0]?.count) === 0, "failed TOTP attempt left used-code claim");

    const usedCode = totpAt(secret, Date.now());
    const verifyTotp = await req(base, "/api/auth/two-factor/verify-totp", {
      method: "POST",
      cookie: challenge2,
      body: { code: usedCode },
    });
    check(verifyTotp.status === 200, `valid TOTP failed: ${verifyTotp.status} ${verifyTotp.text}`);
    check(hasSessionCookie(verifyTotp.response), "valid TOTP did not issue session");
    const sessionCookieA = cookieHeader(verifyTotp.response);
    const sessionA = await req(base, "/api/auth/get-session", { cookie: sessionCookieA });
    check(
      (sessionA.json as { user?: { email?: string; twoFactorEnabled?: boolean } } | null)?.user
        ?.email === email,
      "TOTP session is not authenticated as owner",
    );
    const usedRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM mfa_used_code WHERE kind = 'totp'",
    );
    check(Number(usedRows[0]?.count) === 1, "used TOTP code not recorded");
    const totpAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'mfa.totp_verified'",
    );
    check(Number(totpAudit[0]?.count) === 1, "mfa.totp_verified audit missing");
    const totpLogin = await inspector.query<{ method: string }>(
      "SELECT method FROM login_record WHERE method = 'mfa_totp'",
    );
    check(totpLogin.length === 1, "MFA TOTP login record missing");
    pass(
      `M50-C ${dialect}: MFA enrolls with encrypted secret and recovery codes, verifies real TOTP, audits enrollment`,
    );

    const mfaPage = await fetch(`${base}/account/mfa`);
    check(mfaPage.status === 200, `MFA settings page status ${mfaPage.status}`);
    check((await mfaPage.text()).includes("Two-factor authentication"), "MFA page heading missing");

    // Reset the in-memory auth rate-limit window before the reuse/recovery checks.
    await new Promise((resolve) => setTimeout(resolve, 10_500));

    // Magic-link sign-in cannot bypass enrolled MFA.
    const magicRequest = await req(base, "/api/auth/sign-in/magic-link", {
      method: "POST",
      body: { email, callbackURL: "/account" },
    });
    check(
      magicRequest.status === 200,
      `magic link request failed: ${magicRequest.status} ${magicRequest.text}`,
    );
    const magicUrl = await waitForMailUrl(
      email,
      "Sign in to Service Business Platform",
      "/api/auth/magic-link/verify",
    );
    const sessionsBeforeMagic = Number(
      (
        await inspector.query<{ count: number | string }>('SELECT COUNT(*) AS count FROM "session"')
      )[0]?.count,
    );
    const magicVerify = await fetch(magicUrl, { redirect: "manual" });
    check(
      [302, 303, 307, 308].includes(magicVerify.status),
      `magic link verify for MFA user should redirect, got ${magicVerify.status}`,
    );
    check(!hasSessionCookie(magicVerify), "magic link bypassed MFA and issued a session");
    const magicLocation = magicVerify.headers.get("location") ?? "";
    check(
      magicLocation.includes("error=mfa_required"),
      `magic link MFA block location mismatch: ${magicLocation}`,
    );
    const sessionsAfterMagic = Number(
      (
        await inspector.query<{ count: number | string }>('SELECT COUNT(*) AS count FROM "session"')
      )[0]?.count,
    );
    check(
      sessionsAfterMagic === sessionsBeforeMagic,
      "magic link bypassed MFA and created a session",
    );
    const magicBlockedAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'mfa.magic_link_blocked'",
    );
    check(Number(magicBlockedAudit[0]?.count) === 1, "mfa.magic_link_blocked audit missing");
    pass(`M50-C ${dialect}: magic-link sign-in cannot bypass enrolled MFA`);

    const signIn3 = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: PASSWORD },
    });
    check(
      (signIn3.json as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect === true,
      "second 2FA sign-in challenge missing",
    );
    const challenge3 = cookieHeader(signIn3.response);
    const sessionsBeforeReuse = Number(
      (
        await inspector.query<{ count: number | string }>('SELECT COUNT(*) AS count FROM "session"')
      )[0]?.count,
    );
    const reusedTotp = await req(base, "/api/auth/two-factor/verify-totp", {
      method: "POST",
      cookie: challenge3,
      body: { code: usedCode },
    });
    check(
      reusedTotp.status === 401,
      `reused TOTP should be 401, got ${reusedTotp.status} ${reusedTotp.text}`,
    );
    check(
      errorCode(reusedTotp) === "CODE_ALREADY_USED",
      `reused TOTP error mismatch: ${reusedTotp.text}`,
    );
    check(!hasSessionCookie(reusedTotp.response), "reused TOTP issued a session");
    const sessionsAfterTotpReuse = Number(
      (
        await inspector.query<{ count: number | string }>('SELECT COUNT(*) AS count FROM "session"')
      )[0]?.count,
    );
    check(sessionsAfterTotpReuse === sessionsBeforeReuse, "reused TOTP created a session");

    const recovery = await req(base, "/api/auth/two-factor/verify-backup-code", {
      method: "POST",
      cookie: challenge3,
      body: { code: backupCode },
    });
    check(recovery.status === 200, `recovery code failed: ${recovery.status} ${recovery.text}`);
    check(hasSessionCookie(recovery.response), "recovery code did not issue session");
    const sessionCookieB = cookieHeader(recovery.response);
    const sessionB = await req(base, "/api/auth/get-session", { cookie: sessionCookieB });
    check(
      (sessionB.json as { user?: { email?: string } } | null)?.user?.email === email,
      "recovery session not authenticated",
    );
    const sessionsAfterRecovery = Number(
      (
        await inspector.query<{ count: number | string }>('SELECT COUNT(*) AS count FROM "session"')
      )[0]?.count,
    );
    check(sessionsAfterRecovery === sessionsBeforeReuse + 1, "recovery session count mismatch");
    const recoveryAudit = await inspector.query<{
      change: unknown;
      actor_key: string;
      target_key: string;
    }>("SELECT change, actor_key, target_key FROM audit WHERE action = 'mfa.recovery_used'");
    check(recoveryAudit.length === 1, "mfa.recovery_used audit missing");
    check(
      parseChange(recoveryAudit[0]?.change).method === "backup_code",
      "recovery audit change mismatch",
    );
    check(
      !JSON.stringify(recoveryAudit[0]?.change).includes(backupCode),
      "recovery audit leaked backup code",
    );
    const recoveryLogin = await inspector.query<{ method: string }>(
      "SELECT method FROM login_record WHERE method = 'mfa_recovery'",
    );
    check(recoveryLogin.length === 1, "MFA recovery login record missing");

    // A consumed recovery code cannot grant another session.
    const signIn4 = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: PASSWORD },
    });
    check(
      (signIn4.json as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect === true,
      "third 2FA challenge missing",
    );
    const challenge4 = cookieHeader(signIn4.response);
    const reusedRecovery = await req(base, "/api/auth/two-factor/verify-backup-code", {
      method: "POST",
      cookie: challenge4,
      body: { code: backupCode },
    });
    check(
      reusedRecovery.status === 401,
      `reused recovery code should be 401, got ${reusedRecovery.status}`,
    );
    check(
      errorCode(reusedRecovery) === "INVALID_BACKUP_CODE",
      `reused recovery error mismatch: ${reusedRecovery.text}`,
    );
    check(!hasSessionCookie(reusedRecovery.response), "reused recovery code issued session");
    const sessionsAfterRecoveryReuse = Number(
      (
        await inspector.query<{ count: number | string }>('SELECT COUNT(*) AS count FROM "session"')
      )[0]?.count,
    );
    check(
      sessionsAfterRecoveryReuse === sessionsAfterRecovery,
      "reused recovery code created a session",
    );
    const recoveryAuditAfterReuse = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'mfa.recovery_used'",
    );
    check(
      Number(recoveryAuditAfterReuse[0]?.count) === 1,
      "failed recovery attempt audited as recovery used",
    );
    pass(
      `M50-C ${dialect}: used TOTP and recovery codes cannot grant a second session; recovery is audited without leaking codes`,
    );

    // Disable MFA and confirm password-only sign-in again.
    const disable = await req(base, "/api/auth/two-factor/disable", {
      method: "POST",
      cookie: sessionCookieB,
      body: { password: PASSWORD },
    });
    check(disable.status === 200, `disable MFA failed: ${disable.status} ${disable.text}`);
    const twoFactorAfterDisable = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM two_factor",
    );
    check(Number(twoFactorAfterDisable[0]?.count) === 0, "disabling MFA did not remove two_factor");
    const userAfterDisable = await inspector.query<{ two_factor_enabled: boolean | number }>(
      'SELECT two_factor_enabled FROM "user" WHERE email = ?',
      [email],
    );
    check(
      Boolean(userAfterDisable[0]?.two_factor_enabled) === false,
      "disabling MFA did not unset user flag",
    );
    const disabledAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'mfa.disabled'",
    );
    check(Number(disabledAudit[0]?.count) === 1, "mfa.disabled audit missing");
    const signIn5 = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: PASSWORD },
    });
    check(signIn5.status === 200, `post-disable sign-in failed: ${signIn5.status}`);
    check(hasSessionCookie(signIn5.response), "post-disable sign-in did not issue a session");
    check(
      (signIn5.json as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect !== true,
      "disabled MFA still requires a second factor",
    );
    const session5 = await req(base, "/api/auth/get-session", {
      cookie: cookieHeader(signIn5.response),
    });
    check(
      (session5.json as { user?: { email?: string } } | null)?.user?.email === email,
      "post-disable session invalid",
    );
    pass(
      `M50-C ${dialect}: disabling MFA requires password, clears factors and restores normal sign-in`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M50.C checks passed\n");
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
