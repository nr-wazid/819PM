#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  acknowledgeSecurityAlertResponseSchema,
  acknowledgeSessionWarningResponseSchema,
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  securityAlertListResponseSchema,
  sessionWarningListResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M53B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const WRONG_PASSWORD = "wrong-password-value-12345";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJsonColumn(value: unknown): Record<string, unknown> {
  return typeof value === "string"
    ? (JSON.parse(value) as Record<string, unknown>)
    : ((value ?? {}) as Record<string, unknown>);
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m53b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m53b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m53b_${process.pid}`;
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
  const claimToken = `m53b-claim-token-${dialect}-${process.pid}`;
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m53b-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m53b-${dialect}@example.test`;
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
    check(ownerSignIn.status === 200, `owner sign-in failed: ${ownerSignIn.text}`);
    check(hasSessionCookie(ownerSignIn.response), "owner sign-in did not set session cookie");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    const staffEmail = `staff-m53b-${dialect}@example.test`;
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: staffEmail, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, `staff sign-up failed: ${staffSignUp.text}`);
    const staffId = (staffSignUp.json as { user?: { id?: string } }).user?.id;
    check(typeof staffId === "string" && staffId.length > 0, "staff id missing");
    const staffCookie = cookieHeader(staffSignUp.response);
    check(staffCookie.length > 0, "staff cookie missing");

    const staffSuccessBefore = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM login_record WHERE user_id = ? AND method = 'password' AND outcome = 'success'",
          [staffId],
        )
      )[0]?.count ?? 0,
    );

    const securityPage = await req(base, "/admin/security");
    check(
      securityPage.status === 200 && securityPage.text.includes("Security alerts"),
      "security center page missing",
    );
    const accountPage = await req(base, "/account");
    check(
      accountPage.status === 200 && accountPage.text.includes("Account and devices"),
      "account page missing",
    );

    // Five failed password attempts trigger durable per-account throttle and one alert.
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const failed = await req(base, "/api/auth/sign-in/email", {
        method: "POST",
        body: { email: ownerEmail, password: WRONG_PASSWORD },
      });
      check(
        failed.status === 401 || failed.status === 400,
        `failed sign-in ${attempt} should be rejected: ${failed.status} ${failed.text}`,
      );
      check(!hasSessionCookie(failed.response), "failed sign-in issued a session");
    }
    const throttleRows = await inspector.query<{
      key: string;
      failures: number | string;
      locked_until: number | string | null;
    }>('SELECT "key", failures, locked_until FROM login_throttle');
    check(throttleRows.length === 1, "throttle row count mismatch");
    check(Number(throttleRows[0]?.failures) === 5, "throttle failure count mismatch");
    check(Number(throttleRows[0]?.locked_until ?? 0) > Date.now(), "throttle lock not active");
    check(!String(throttleRows[0]?.key).includes(ownerEmail), "throttle key must not store email");

    const failureRecords = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM login_record WHERE user_id = ? AND method = 'password' AND outcome = 'failure'",
      [ownerId],
    );
    check(Number(failureRecords[0]?.count) === 5, "failure login records mismatch");

    const alertsAfterLock = await inspector.query<{
      id: string;
      rule: string;
      fingerprint: string;
      severity: string;
      state: string;
      occurrences: number | string;
      acknowledged_at: number | string | null;
    }>(
      "SELECT id, rule, fingerprint, severity, state, occurrences, acknowledged_at FROM security_alert",
    );
    check(alertsAfterLock.length === 1, "expected one aggregated security alert");
    const alert = alertsAfterLock[0]!;
    check(
      alert.rule === "login.repeated_failures" &&
        alert.severity === "warning" &&
        alert.state === "open" &&
        Number(alert.occurrences) === 1 &&
        alert.acknowledged_at === null,
      "security alert fields mismatch",
    );
    check(
      alert.fingerprint.length === 64 && !alert.fingerprint.includes(ownerEmail),
      "alert fingerprint must be a non-reversible hash",
    );
    const warningsAfterLock = await inspector.query<{
      id: string;
      user_id: string;
      kind: string;
      alert_id: string;
      acknowledged_at: number | string | null;
    }>("SELECT id, user_id, kind, alert_id, acknowledged_at FROM session_warning");
    check(
      warningsAfterLock.length === 1 &&
        warningsAfterLock[0]?.user_id === ownerId &&
        warningsAfterLock[0]?.kind === "sign_in_throttled" &&
        warningsAfterLock[0]?.alert_id === alert.id &&
        warningsAfterLock[0]?.acknowledged_at === null,
      "session warning not created for affected owner",
    );
    const warningId = warningsAfterLock[0]!.id;
    const openedAudit = await inspector.query<{ trace: string; change: unknown }>(
      "SELECT trace, change FROM audit WHERE action = 'security.alert.opened'",
    );
    check(openedAudit.length === 1, "security.alert.opened audit missing");
    const openedText = JSON.stringify(openedAudit[0]?.change);
    check(
      !openedText.includes(ownerEmail) &&
        !openedText.includes(WRONG_PASSWORD) &&
        parseJsonColumn(openedAudit[0]?.change).alertId === alert.id,
      "alert audit leaked private input or missed alertId",
    );
    const alertedEvents = await inspector.query<{
      aggregate_id: string;
      payload: unknown;
      trace: string;
      event_type: string;
    }>(
      "SELECT aggregate_id, payload, trace, event_type FROM outbox WHERE event_type = 'security.alerted'",
    );
    check(alertedEvents.length === 1, "security.alerted outbox event missing");
    check(
      alertedEvents[0]?.aggregate_id === alert.id &&
        alertedEvents[0]?.trace === openedAudit[0]?.trace &&
        parseJsonColumn(alertedEvents[0]?.payload).alertId === alert.id &&
        parseJsonColumn(alertedEvents[0]?.payload).severity === "warning" &&
        parseJsonColumn(alertedEvents[0]?.payload).rule === "login.repeated_failures",
      "security.alerted outbox payload mismatch",
    );
    pass(
      `M53-B ${dialect}: five failed sign-ins locked the account, recorded failures and opened one alerted session warning`,
    );

    // Locked account rejects even the correct password; other accounts remain unaffected.
    const lockedAttempt = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(
      lockedAttempt.status === 429,
      `locked sign-in should be 429, got ${lockedAttempt.status}`,
    );
    check(
      (lockedAttempt.json as { code?: string } | null)?.code === "LOGIN_THROTTLED",
      `locked sign-in code mismatch: ${lockedAttempt.text}`,
    );
    check(!hasSessionCookie(lockedAttempt.response), "locked sign-in issued session");
    const failureRecordsAfterLocked = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM login_record WHERE user_id = ? AND method = 'password' AND outcome = 'failure'",
      [ownerId],
    );
    check(
      Number(failureRecordsAfterLocked[0]?.count) === 5,
      "blocked sign-in attempt should not increment failure count",
    );
    const alertsAfterBlocked = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM security_alert",
    );
    check(Number(alertsAfterBlocked[0]?.count) === 1, "blocked attempt duplicated alerts");
    const staffSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: staffEmail, password: PASSWORD },
    });
    check(staffSignIn.status === 200, "other account sign-in should not be locked");
    check(hasSessionCookie(staffSignIn.response), "staff sign-in did not issue session");
    const staffSuccessAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM login_record WHERE user_id = ? AND method = 'password' AND outcome = 'success'",
      [staffId],
    );
    check(
      Number(staffSuccessAfter[0]?.count) === staffSuccessBefore + 1,
      "successful sign-in login record not appended",
    );
    const ownerPrivate = await req(base, "/api/v1/installation", { cookie: ownerCookie });
    check(ownerPrivate.status === 200, "existing owner session should remain valid");
    pass(
      `M53-B ${dialect}: active lock rejects correct password with 429 while other accounts stay usable`,
    );

    // Session warnings are private per user and acknowledgeable only by their owner.
    const ownerWarningsRes = await req(base, "/api/v1/security/session-warnings", {
      cookie: ownerCookie,
    });
    check(ownerWarningsRes.status === 200, "owner warning list failed");
    const ownerWarnings = sessionWarningListResponseSchema.parse(ownerWarningsRes.json);
    check(
      ownerWarnings.warnings.length === 1 &&
        ownerWarnings.warnings[0]?.id === warningId &&
        ownerWarnings.warnings[0]?.acknowledgedAt === null &&
        ownerWarnings.warnings[0]?.message.includes("repeated failed attempts") &&
        !ownerWarningsRes.text.includes(ownerEmail),
      "owner session warning response mismatch",
    );
    const staffWarningsRes = await req(base, "/api/v1/security/session-warnings", {
      cookie: staffCookie,
    });
    check(
      staffWarningsRes.status === 200 &&
        sessionWarningListResponseSchema.parse(staffWarningsRes.json).warnings.length === 0,
      "staff should not see owner's warning",
    );
    expectError(
      await req(base, `/api/v1/security/session-warnings/${warningId}/acknowledge`, {
        method: "POST",
        cookie: staffCookie,
        body: {},
      }),
      404,
      "NOT_FOUND",
    );
    expectError(await req(base, "/api/v1/security/session-warnings"), 401, "UNAUTHENTICATED");
    const ackWarning = await req(
      base,
      `/api/v1/security/session-warnings/${warningId}/acknowledge`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(ackWarning.status === 200, `warning acknowledge failed: ${ackWarning.text}`);
    const ackWarningBody = acknowledgeSessionWarningResponseSchema.parse(ackWarning.json);
    check(
      ackWarningBody.warning.id === warningId && ackWarningBody.warning.acknowledgedAt !== null,
      "warning acknowledgement response mismatch",
    );
    const warningRowAfter = await inspector.query<{ acknowledged_at: number | string | null }>(
      "SELECT acknowledged_at FROM session_warning WHERE id = ?",
      [warningId],
    );
    check(warningRowAfter[0]?.acknowledged_at !== null, "warning not persisted acknowledged");
    pass(
      `M53-B ${dialect}: session warning is user-private, persisted and acknowledgeable only by owner`,
    );

    // Security center API: permission gating, filters, acknowledgement reason and audit.
    const alertsRes = await req(base, "/api/v1/security/alerts", { cookie: ownerCookie });
    check(alertsRes.status === 200, `owner alerts list failed: ${alertsRes.text}`);
    const parsedAlerts = securityAlertListResponseSchema.parse(alertsRes.json);
    check(
      parsedAlerts.alerts.length === 1 &&
        parsedAlerts.alerts[0]?.id === alert.id &&
        parsedAlerts.alerts[0]?.state === "open" &&
        !alertsRes.text.includes(ownerEmail),
      "security alert list mismatch",
    );
    const openOnly = await req(base, "/api/v1/security/alerts?state=open&severity=warning", {
      cookie: ownerCookie,
    });
    check(
      securityAlertListResponseSchema.parse(openOnly.json).alerts.length === 1,
      "alert filter should match open warning",
    );
    expectError(
      await req(base, "/api/v1/security/alerts?state=closed", { cookie: ownerCookie }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/security/alerts", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(await req(base, "/api/v1/security/alerts"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, `/api/v1/security/alerts/${alert.id}/acknowledge`, {
        method: "POST",
        cookie: ownerCookie,
        body: { reason: "   " },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/security/alerts/${alert.id}/acknowledge`, {
        method: "POST",
        cookie: staffCookie,
        body: { reason: "not allowed" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/security/alerts/unknown-alert/acknowledge", {
        method: "POST",
        cookie: ownerCookie,
        body: { reason: "Unknown alert check" },
      }),
      404,
      "NOT_FOUND",
    );
    const reason = "Owner confirmed failed sign-ins and rotated the password.";
    const acknowledge = await req(base, `/api/v1/security/alerts/${alert.id}/acknowledge`, {
      method: "POST",
      cookie: ownerCookie,
      body: { reason },
    });
    check(acknowledge.status === 200, `alert acknowledge failed: ${acknowledge.text}`);
    const ackBody = acknowledgeSecurityAlertResponseSchema.parse(acknowledge.json);
    check(
      ackBody.alert.state === "acknowledged" &&
        ackBody.alert.acknowledgedBy === ownerId &&
        ackBody.alert.acknowledgementReason === reason &&
        ackBody.alert.acknowledgedAt !== null &&
        ackBody.alert.revision === 2,
      "acknowledged alert response mismatch",
    );
    const ackAudit = await inspector.query<{ change: unknown; target_key: string }>(
      "SELECT change, target_key FROM audit WHERE action = 'security.alert.acknowledged'",
    );
    check(
      ackAudit.length === 1 &&
        ackAudit[0]?.target_key === `alert:${alert.id}` &&
        parseJsonColumn(ackAudit[0]?.change).hasReason === true &&
        !JSON.stringify(ackAudit[0]?.change).includes(reason),
      "alert acknowledgement audit missing or leaked reason text",
    );
    const alertRowAcknowledged = await inspector.query<{
      state: string;
      acknowledgement_reason: string;
      acknowledged_by: string;
      acknowledged_at: number | string | null;
      revision: number | string;
    }>(
      "SELECT state, acknowledgement_reason, acknowledged_by, acknowledged_at, revision FROM security_alert WHERE id = ?",
      [alert.id],
    );
    check(
      alertRowAcknowledged[0]?.state === "acknowledged" &&
        alertRowAcknowledged[0]?.acknowledgement_reason === reason &&
        alertRowAcknowledged[0]?.acknowledged_by === ownerId &&
        Number(alertRowAcknowledged[0]?.revision) === 2,
      "acknowledged alert DB state mismatch",
    );
    const filteredAcknowledged = await req(base, "/api/v1/security/alerts?state=acknowledged", {
      cookie: ownerCookie,
    });
    check(
      securityAlertListResponseSchema.parse(filteredAcknowledged.json).alerts.length === 1,
      "acknowledged filter mismatch",
    );
    pass(
      `M53-B ${dialect}: security center requires security.review, filters alerts, stores reason and audits acknowledgement`,
    );

    // Simulate lock expiry; repeated failures reopen and update the same alert row.
    await inspector.write(
      "UPDATE login_throttle SET failures = 0, window_started_at = 0, locked_until = 0",
    );
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const failed = await req(base, "/api/auth/sign-in/email", {
        method: "POST",
        body: { email: ownerEmail, password: WRONG_PASSWORD },
      });
      check(
        failed.status === 401 || failed.status === 400,
        `second-cycle failed sign-in ${attempt} rejected unexpectedly: ${failed.status}`,
      );
    }
    const alertsAfterRecurrence = await inspector.query<{
      count: number | string;
    }>("SELECT COUNT(*) AS count FROM security_alert");
    check(Number(alertsAfterRecurrence[0]?.count) === 1, "recurrence created duplicate alert");
    const reopenedAlert = await inspector.query<{
      state: string;
      occurrences: number | string;
      acknowledged_at: number | string | null;
      acknowledged_by: string | null;
      acknowledgement_reason: string | null;
      revision: number | string;
    }>(
      "SELECT state, occurrences, acknowledged_at, acknowledged_by, acknowledgement_reason, revision FROM security_alert WHERE id = ?",
      [alert.id],
    );
    check(
      reopenedAlert[0]?.state === "open" &&
        Number(reopenedAlert[0]?.occurrences) === 2 &&
        reopenedAlert[0]?.acknowledged_at === null &&
        reopenedAlert[0]?.acknowledged_by === null &&
        reopenedAlert[0]?.acknowledgement_reason === null &&
        Number(reopenedAlert[0]?.revision) === 3,
      "repeated failures did not reopen and update the same alert",
    );
    const updatedAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'security.alert.updated'",
    );
    check(
      updatedAudit.length === 1 &&
        parseJsonColumn(updatedAudit[0]?.change).occurrences === 2 &&
        parseJsonColumn(updatedAudit[0]?.change).reopened === true,
      "security.alert.updated audit mismatch",
    );
    const alertedEventsAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'security.alerted'",
    );
    check(Number(alertedEventsAfter[0]?.count) === 2, "security.alerted event count mismatch");
    const warningRowsAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM session_warning WHERE user_id = ?",
      [ownerId],
    );
    check(Number(warningRowsAfter[0]?.count) === 2, "recurrence session warning missing");
    const reopenedList = securityAlertListResponseSchema.parse(
      (await req(base, "/api/v1/security/alerts", { cookie: ownerCookie })).json,
    );
    check(
      reopenedList.alerts.length === 1 &&
        reopenedList.alerts[0]?.state === "open" &&
        reopenedList.alerts[0]?.occurrences === 2 &&
        reopenedList.alerts[0]?.acknowledgedAt === null,
      "reopened alert API mismatch",
    );
    pass(
      `M53-B ${dialect}: repeated failures update/reopen one alert, bump revision, emit one more alert event and add a warning`,
    );

    // Lock expiry + successful login clears throttle counters.
    await inspector.write(
      "UPDATE login_throttle SET failures = 0, window_started_at = 0, locked_until = 0",
    );
    const successAfterExpiry = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(
      successAfterExpiry.status === 200,
      `sign-in after expiry failed: ${successAfterExpiry.status} ${successAfterExpiry.text}`,
    );
    check(hasSessionCookie(successAfterExpiry.response), "sign-in after expiry missing session");
    const throttleAfterSuccess = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM login_throttle",
    );
    check(
      Number(throttleAfterSuccess[0]?.count) === 0,
      "successful sign-in did not clear throttle",
    );
    const ownerSuccessRecords = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM login_record WHERE user_id = ? AND method = 'password' AND outcome = 'success'",
      [ownerId],
    );
    check(
      Number(ownerSuccessRecords[0]?.count) === 2,
      "successful sign-in after lock missing login record",
    );
    pass(
      `M53-B ${dialect}: successful sign-in clears throttle after lock expiry and records login`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M53.B checks passed\n");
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
