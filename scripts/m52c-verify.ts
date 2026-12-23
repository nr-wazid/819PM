#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  backupCreateResponseSchema,
  claimOwnerResponseSchema,
  crmContactDetailResponseSchema,
  preferencesListResponseSchema,
  privacyExportDocumentSchema,
  privacyHoldListResponseSchema,
  privacyHoldResponseSchema,
  privacyRequestProcessResponseSchema,
  privacyRequestResponseSchema,
  privacyRetentionRuleListResponseSchema,
  privacyRetentionRuleResponseSchema,
  privacyRetentionRunResponseSchema,
  restoreResponseSchema,
  scopeRecordListResponseSchema,
} from "@sbp/contracts";
import { createObjectStorage } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M52C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const EMAIL_MARKER = "ada.m52c@example.test";
const INVOICE_TITLE = "Invoice INV-1001";
const INVOICE_DETAIL = "Paid invoice marker retained";
const RECOVERY_SECRET = "m52c-separate-recovery-key-0123456789abcdef";
const PG_DUMP_COMMAND = "docker exec 819pm-postgres pg_dump -U postgres -Fc -d {database}";
const PG_RESTORE_COMMAND =
  "docker exec -i 819pm-postgres pg_restore -U postgres --no-owner --exit-on-error -d {database}";
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson(value: unknown): Record<string, unknown> {
  return typeof value === "string"
    ? (JSON.parse(value) as Record<string, unknown>)
    : ((value ?? {}) as Record<string, unknown>);
}
interface Inspector {
  query<T>(sqlText: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const read = new Database(path, { readonly: true });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return read.query(sqlText).all(...params) as T[];
    },
    async close() {
      read.close();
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
    async query<T>(sqlText: string, params: unknown[] = []) {
      return (await pool.query(convert(sqlText), params)).rows as T[];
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
    .map((raw) => raw.split(";")[0] ?? "")
    .filter((pair) => pair.length > 0)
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
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(
    result.status === status && parsed.success && parsed.data.code === code,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
}
function pgDbUrl(databaseName: string): string {
  const url = new URL(PG_ADMIN_URL);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m52c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const ledgerPath = join(workDir, `ledger-${dialect}.jsonl`);
  const backupRoot = join(workDir, `backups-${dialect}`);
  const restoreRoot = join(workDir, `restores-${dialect}`);
  const manifestPointer = join(workDir, `backup-manifest-${dialect}.json`);
  const targetBucket = `m52c-${dialect}-${process.pid}-${Date.now().toString(36)}`.slice(0, 63);
  const targetRef = dialect === "sqlite" ? "restored-m52c" : `m52c_${process.pid}`.slice(0, 63);
  if (dialect === "postgres") createdDatabases.push(targetRef);
  let env: Record<string, string>;
  let inspector: Inspector;
  let handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  let sqlitePath: string | null = null;
  let sqliteTargetPath: string | null = null;
  let targetDbUrl: string | null = null;
  if (dialect === "sqlite") {
    sqlitePath = join(workDir, "m52c.sqlite");
    cleanupPaths.push(sqlitePath);
    const setup = openSqliteDatabase(sqlitePath);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: sqlitePath };
    inspector = sqliteInspector(sqlitePath);
    handle = openSqliteDatabase(sqlitePath);
    workerArgs = ["--dialect=sqlite", `--path=${sqlitePath}`, "--worker-id=w-m52c", "--once"];
    workerEnv = {};
    sqliteTargetPath = join(restoreRoot, `${targetRef}.sqlite`);
  } else {
    const name = `svc_m52c_${process.pid}`;
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE "${name}"`);
    createdDatabases.push(name);
    await adminPool.query(`DROP DATABASE IF EXISTS "${targetRef}" WITH (FORCE)`);
    targetDbUrl = pgDbUrl(name);
    const setup = openPostgresDatabase(targetDbUrl);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "postgres", DATABASE_URL: targetDbUrl };
    inspector = pgInspector(targetDbUrl);
    handle = openPostgresDatabase(targetDbUrl);
    workerArgs = ["--dialect=postgres", "--worker-id=w-m52c", "--once"];
    workerEnv = { DATABASE_URL: targetDbUrl };
    targetDbUrl = pgDbUrl(targetRef);
  }
  const runWorker = () => {
    const result = spawnSync(process.execPath, [WORKER_CLI, ...workerArgs], {
      env: { ...process.env, ...workerEnv },
      encoding: "utf8",
      timeout: 40_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const authSecret = `m52c-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const claimToken = `m52c-claim-token-${dialect}-${process.pid}`;
  const serverEnv: Record<string, string> = {
    ...env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: authSecret,
    INSTALL_CLAIM_TOKEN: claimToken,
    ERASURE_LEDGER_PATH: ledgerPath,
    BACKUP_ROOT_DIR: backupRoot,
    RESTORE_ROOT_DIR: restoreRoot,
    BACKUP_MANIFEST_PATH: manifestPointer,
    RECOVERY_KEY_REF: "env:BACKUP_RECOVERY_KEY",
    BACKUP_RECOVERY_KEY: RECOVERY_SECRET,
    PG_DUMP_COMMAND,
    PG_RESTORE_COMMAND,
  };
  const sourceStorage = createObjectStorage({
    endpoint: STORAGE_ENV.S3_ENDPOINT,
    region: STORAGE_ENV.S3_REGION,
    accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
    secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
    bucket: STORAGE_ENV.S3_BUCKET,
  });
  await sourceStorage.ensureBucket();
  const port = await freePort();
  const server = await startServer(serverEnv, port);
  const base = server.baseUrl;
  let freshServer: Server | null = null;
  let targetInspector: Inspector | null = null;
  try {
    const ownerEmail = `owner-m52c-${dialect}@example.test`;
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
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const subject = `user:${ownerId}`;

    // Seed linked contact, scope records (including preserved invoice), marketing consent, and search index.
    const intake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Ada Erasure",
        channels: [
          { kind: "email", value: EMAIL_MARKER, verified: true },
          { kind: "subject", value: subject, verified: true },
        ],
        source: "m52c",
        activity: { sourceKey: `m52c-intake-${dialect}`, kind: "enquiry" },
      },
    });
    check(intake.status === 201, `contact intake failed: ${intake.text}`);
    const contactId = String((intake.json as { contact?: { id?: string } }).contact?.id ?? "");
    check(contactId.length > 0, "contact id missing");
    for (const [title, detail] of [
      [INVOICE_TITLE, INVOICE_DETAIL],
      ["Marketing profile", "Should be erased unless held"],
    ] as const) {
      const record = await req(base, "/api/v1/scope-records", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          businessKey: "business-acme",
          locationKey: "branch-a",
          ownerUserId: ownerId,
          assignedUserId: null,
          title,
          detail,
        },
      });
      check(record.status === 201, `scope record create failed: ${record.text}`);
    }
    const grantMarketing = await req(base, "/api/v1/preferences/marketing_email", {
      method: "PUT",
      cookie: ownerCookie,
      body: { channel: "email", choice: "granted", policyVersion: 1 },
    });
    check(grantMarketing.status === 200, `marketing grant failed: ${grantMarketing.text}`);
    const reindex = await req(base, "/api/v1/search/reindex", {
      method: "POST",
      cookie: ownerCookie,
      body: { audience: "staff" },
    });
    check(reindex.status === 202, `search reindex failed: ${reindex.text}`);
    runWorker();
    const searchBefore = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'staff' AND subject = ?",
      [`contact:${contactId}`],
    );
    check(Number(searchBefore[0]?.count) >= 1, "contact search row seed missing");
    const consentBefore = await inspector.query<{ choice: string }>(
      "SELECT c.choice FROM preference p JOIN consent c ON c.id = p.decision_id WHERE p.subject = ? AND p.purpose = 'marketing_email'",
      [subject],
    );
    check(
      consentBefore.length === 1 && consentBefore[0]?.choice === "granted",
      "consent seed missing",
    );

    const readRole = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "records-auditor",
        rules: [{ ability: "records.read", scope: "installation" }],
      },
    });
    check(readRole.status === 200 || readRole.status === 201, `read role failed: ${readRole.text}`);
    const readGrant = await req(base, "/api/v1/roles/records-auditor/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: ownerId, scopeKey: "installation", enabled: true },
    });
    check(readGrant.status === 200, `read grant failed: ${readGrant.text}`);

    // Capture a backup before erasure so restore-time replay must reapply the erasure.
    const backup = await req(base, "/api/v1/backups", {
      method: "POST",
      cookie: ownerCookie,
      body: { destinationRef: "before-erasure", kind: "disaster" },
    });
    check(backup.status === 201, `backup failed: ${backup.text}`);
    const backupId = backupCreateResponseSchema.parse(backup.json).backupId;
    const backupDir = join(backupRoot, "before-erasure");
    check(existsSync(join(backupDir, "manifest.json")), "backup manifest missing");
    pass(
      `M52.C-seed ${dialect}: pre-erasure backup captured with consent grant and linked contact`,
    );

    // Holds: create, list, release a temporary consent hold, keep the invoice/scope_record hold active.
    const tempHold = await req(base, "/api/v1/privacy/holds", {
      method: "POST",
      cookie: ownerCookie,
      body: { subject, dataClass: "marketing_consent", reason: "Temporary review" },
    });
    check(tempHold.status === 201, `temp hold failed: ${tempHold.text}`);
    const tempHoldId = privacyHoldResponseSchema.parse(tempHold.json).hold.id;
    const activeHolds = privacyHoldListResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/privacy/holds?subject=${encodeURIComponent(subject)}&state=active`,
          {
            cookie: ownerCookie,
          },
        )
      ).json,
    );
    check(
      activeHolds.holds.length === 1 && activeHolds.holds[0]?.id === tempHoldId,
      "active hold listing mismatch",
    );
    const releaseTemp = await req(base, `/api/v1/privacy/holds/${tempHoldId}/release`, {
      method: "POST",
      cookie: ownerCookie,
      body: { reason: "Review finished" },
    });
    check(releaseTemp.status === 200, `hold release failed: ${releaseTemp.text}`);
    const releasedHold = privacyHoldResponseSchema.parse(releaseTemp.json).hold;
    check(
      releasedHold.state === "released" && releasedHold.releasedAt !== null,
      "hold release state mismatch",
    );
    const keepHold = await req(base, "/api/v1/privacy/holds", {
      method: "POST",
      cookie: ownerCookie,
      body: { subject, dataClass: "scope_record", reason: "Tax retention hold" },
    });
    check(keepHold.status === 201, `scope record hold failed: ${keepHold.text}`);
    const keepHoldId = privacyHoldResponseSchema.parse(keepHold.json).hold.id;
    pass(`M52.C-1 ${dialect}: hold created, listed, released, and active retention hold persisted`);

    // Erasure request + processing with held class retained.
    const eraseReq = await req(base, "/api/v1/privacy/requests", {
      method: "POST",
      cookie: ownerCookie,
      body: { kind: "erasure" },
    });
    check(eraseReq.status === 201, `erasure request failed: ${eraseReq.text}`);
    const eraseBody = privacyRequestResponseSchema.parse(eraseReq.json);
    check(
      eraseBody.request.kind === "erasure" &&
        eraseBody.request.state === "pending" &&
        eraseBody.request.subject === subject &&
        eraseBody.request.verifiedVia === "session",
      "erasure request response mismatch",
    );
    const eraseId = eraseBody.request.id;
    expectError(
      await req(base, "/api/v1/privacy/requests", {
        method: "POST",
        body: { kind: "erasure" },
      }),
      401,
      "IDENTITY_REQUIRED",
    );
    const processed = await req(base, `/api/v1/privacy/requests/${eraseId}/process`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(processed.status === 200, `erasure process failed: ${processed.text}`);
    const processedBody = privacyRequestProcessResponseSchema.parse(processed.json);
    const byClass = new Map(processedBody.results.map((entry) => [entry.dataClass, entry]));
    check(
      processedBody.partial === true &&
        processedBody.request.state === "partially_completed" &&
        processedBody.request.holdReason === "Tax retention hold" &&
        byClass.get("marketing_consent")?.action === "erased" &&
        byClass.get("crm_contact")?.action === "anonymized" &&
        byClass.get("scope_record")?.action === "retained" &&
        byClass.get("scope_record")?.holdReason === "Tax retention hold" &&
        byClass.get("search_index")?.action === "erased",
      `erasure results mismatch: ${JSON.stringify(processedBody)}`,
    );
    const consentsAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM consent WHERE subject = ?",
      [subject],
    );
    const prefsAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM preference WHERE subject = ?",
      [subject],
    );
    check(
      Number(consentsAfter[0]?.count) === 0 && Number(prefsAfter[0]?.count) === 0,
      "consent/preference rows survived erasure",
    );
    const contactAfter = await inspector.query<{
      display: string;
      fields: unknown;
    }>("SELECT display, fields FROM crm_contact WHERE id = ?", [contactId]);
    check(
      contactAfter.length === 1 &&
        contactAfter[0]?.display === "Erased contact" &&
        JSON.stringify(parseJson(contactAfter[0]?.fields)) === "{}",
      "contact was not anonymized",
    );
    const channelRows = await inspector.query<{ kind: string; normalized: string }>(
      "SELECT kind, normalized FROM crm_channel WHERE contact_id = ?",
      [contactId],
    );
    check(
      channelRows.length > 0 &&
        channelRows.every((row) => row.kind === "subject") &&
        !JSON.stringify(channelRows).includes(EMAIL_MARKER),
      "contact channels retained email/phone after erasure",
    );
    const scopeRecordsAfter = await inspector.query<{ title: string; detail: string }>(
      "SELECT title, detail FROM scope_record WHERE owner_user_id = ? ORDER BY title",
      [ownerId],
    );
    check(
      scopeRecordsAfter.length === 2 &&
        scopeRecordsAfter.some(
          (row) => row.title === INVOICE_TITLE && row.detail === INVOICE_DETAIL,
        ),
      "held invoice/scope records did not remain preserved",
    );
    const searchAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'staff' AND subject = ?",
      [`contact:${contactId}`],
    );
    check(Number(searchAfter[0]?.count) === 0, "search row survived erasure");
    const erasureEvents = await inspector.query<{ action: string; data_class: string }>(
      "SELECT action, data_class FROM privacy_erasure_event WHERE request_id = ?",
      [eraseId],
    );
    check(erasureEvents.length === 4, "erasure event rows mismatch");
    const ledgerLines = existsSync(ledgerPath)
      ? readFileSync(ledgerPath, "utf8")
          .split(/\r?\n/)
          .filter((line) => line.trim().length > 0)
          .map((line) => parseJson(line))
      : [];
    check(
      ledgerLines.some((entry) => entry.kind === "erasure" && entry.requestId === eraseId) &&
        !readFileSync(ledgerPath, "utf8").includes(EMAIL_MARKER),
      "erasure ledger entry missing or leaked email",
    );
    const prefsAfterErase = preferencesListResponseSchema.parse(
      (await req(base, "/api/v1/preferences", { cookie: ownerCookie })).json,
    );
    check(
      prefsAfterErase.preferences.find(
        (pref) => pref.purpose === "marketing_email" && pref.channel === "email",
      )?.effective === "denied",
      "marketing consent still effective after erasure",
    );
    pass(
      `M52.C-2 ${dialect}: erasure removed consent, anonymized contact, purged search index and preserved held invoice`,
    );

    // Restore the pre-erasure backup; erasure ledger must be replayed on the restored target.
    const restoreResult = await req(base, `/api/v1/backups/${backupId}/restores`, {
      method: "POST",
      cookie: ownerCookie,
      body: { targetRef, targetStorageBucket: targetBucket },
    });
    check(restoreResult.status === 201, `restore failed: ${restoreResult.text}`);
    const restore = restoreResponseSchema.parse(restoreResult.json).restore;
    const replay = restore.report.erasureReplay as
      | {
          entries?: number;
          applied?: number;
          results?: Array<{ dataClass?: string; action?: string }>;
        }
      | undefined;
    check(
      restore.state === "verified" &&
        restore.report.isolated === true &&
        restore.report.sendsDisabled === true &&
        typeof replay?.entries === "number" &&
        replay.entries >= 1 &&
        typeof replay.applied === "number" &&
        replay.applied >= 1 &&
        Array.isArray(replay.results) &&
        replay.results.some(
          (entry) => entry.dataClass === "marketing_consent" && entry.action === "replayed",
        ),
      `restore erasure replay report mismatch: ${JSON.stringify(restore.report)}`,
    );
    const targetPath =
      dialect === "sqlite" ? (sqliteTargetPath as string) : (targetDbUrl as string);
    check(
      dialect === "sqlite" ? existsSync(targetPath) : targetPath !== null,
      "restored target database missing",
    );
    targetInspector = dialect === "sqlite" ? sqliteInspector(targetPath) : pgInspector(targetPath);
    const targetConsents = await targetInspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM consent WHERE subject = ?",
      [subject],
    );
    const targetPrefs = await targetInspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM preference WHERE subject = ?",
      [subject],
    );
    check(
      Number(targetConsents[0]?.count) === 0 && Number(targetPrefs[0]?.count) === 0,
      "restore replay revived marketing consent",
    );
    const targetRecords = await targetInspector.query<{ title: string }>(
      "SELECT title FROM scope_record WHERE owner_user_id = ? ORDER BY title",
      [ownerId],
    );
    check(
      targetRecords.length === 2 && targetRecords.some((row) => row.title === INVOICE_TITLE),
      "restore replay lost the preserved held invoice",
    );
    const targetContact = await targetInspector.query<{ display: string }>(
      "SELECT display FROM crm_contact WHERE id = ?",
      [contactId],
    );
    const targetChannels = await targetInspector.query<{ kind: string }>(
      "SELECT kind FROM crm_channel WHERE contact_id = ?",
      [contactId],
    );
    check(
      targetContact.length === 1 &&
        targetContact[0]?.display === "Erased contact" &&
        targetChannels.length > 0 &&
        targetChannels.every((row) => row.kind === "subject"),
      "restore replay did not anonymize the contact",
    );
    const targetSearch = await targetInspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM search_row WHERE audience = 'staff' AND subject = ?",
      [`contact:${contactId}`],
    );
    check(Number(targetSearch[0]?.count) === 0, "restore replay revived search row");
    const replayEvents = await targetInspector.query<{ action: string; count: number | string }>(
      "SELECT action, COUNT(*) AS count FROM privacy_erasure_event WHERE request_id = ? GROUP BY action",
      [`replay:${restore.id}`],
    );
    check(
      replayEvents.some((row) => row.action === "replayed" && Number(row.count) >= 3),
      "restore replay did not record erasure history",
    );
    pass(
      `M52.C-3 ${dialect}: restore replayed erasure ledger, anonymized contact, purged search row and preserved held invoice`,
    );

    // Fresh server on the restored target shows user-visible suppression.
    const freshPort = await freePort();
    freshServer = await startServer(
      {
        ...STORAGE_ENV,
        ...(dialect === "sqlite"
          ? { DB_DIALECT: "sqlite", SQLITE_PATH: targetPath }
          : { DB_DIALECT: "postgres", DATABASE_URL: targetPath }),
        BETTER_AUTH_SECRET: authSecret,
        INSTALL_CLAIM_TOKEN: claimToken,
        ERASURE_LEDGER_PATH: ledgerPath,
      },
      freshPort,
    );
    const freshPrefs = preferencesListResponseSchema.parse(
      (await req(freshServer.baseUrl, "/api/v1/preferences", { cookie: ownerCookie })).json,
    );
    check(
      freshPrefs.preferences.find(
        (pref) => pref.purpose === "marketing_email" && pref.channel === "email",
      )?.effective === "denied",
      "fresh restored server revived marketing consent",
    );
    const freshRecords = scopeRecordListResponseSchema.parse(
      (await req(freshServer.baseUrl, "/api/v1/scope-records", { cookie: ownerCookie })).json,
    );
    check(
      freshRecords.items.some((record) => record.title === INVOICE_TITLE),
      "fresh restored server lost preserved invoice",
    );
    const freshContact = crmContactDetailResponseSchema.parse(
      (await req(freshServer.baseUrl, `/api/v1/contacts/${contactId}`, { cookie: ownerCookie }))
        .json,
    );
    check(
      freshContact.contact.display === "Erased contact" &&
        freshContact.channels.every((channel) => channel.kind === "subject"),
      "fresh restored server displayed contact instead of erased state",
    );
    await freshServer.stop();
    freshServer = null;
    pass(
      `M52.C-4 ${dialect}: fresh host on restored target served denied marketing consent, preserved invoice and erased contact`,
    );

    // Retention rules, held skip and delete behavior.
    const exportReq = await req(base, "/api/v1/privacy/requests", {
      method: "POST",
      cookie: ownerCookie,
      body: { kind: "export", scopeKey: "installation", expiresInMs: 60_000 },
    });
    check(exportReq.status === 201, `export before retention failed: ${exportReq.text}`);
    const exportBody = privacyRequestResponseSchema.parse(exportReq.json);
    check(exportBody.export !== undefined, "export summary missing");
    const exportReqId = exportBody.request.id;
    const ruleExport = await req(base, "/api/v1/privacy/retention/rules/export_artifact", {
      method: "PUT",
      cookie: ownerCookie,
      body: { retentionDays: 0, action: "delete", enabled: true },
    });
    check(ruleExport.status === 200, `export retention rule failed: ${ruleExport.text}`);
    check(
      privacyRetentionRuleResponseSchema.parse(ruleExport.json).rule.dataClass ===
        "export_artifact",
      "export rule response mismatch",
    );
    const ruleRequest = await req(base, "/api/v1/privacy/retention/rules/data_request", {
      method: "PUT",
      cookie: ownerCookie,
      body: { retentionDays: 0, action: "delete", enabled: false },
    });
    check(ruleRequest.status === 200, `request retention rule failed: ${ruleRequest.text}`);
    const ruleListResp = await req(base, "/api/v1/privacy/retention/rules", {
      cookie: ownerCookie,
    });
    const ruleList = privacyRetentionRuleListResponseSchema.parse(ruleListResp.json);
    check(ruleList.rules.length === 2, "retention rule list mismatch");
    const exportHold = await req(base, "/api/v1/privacy/holds", {
      method: "POST",
      cookie: ownerCookie,
      body: { subject, dataClass: "export_artifact", reason: "Retention dispute" },
    });
    check(exportHold.status === 201, `export artifact hold failed: ${exportHold.text}`);
    const exportHoldId = privacyHoldResponseSchema.parse(exportHold.json).hold.id;
    const firstRun = await req(base, "/api/v1/privacy/retention/run", {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(firstRun.status === 200, `retention run failed: ${firstRun.text}`);
    const firstRunBody = privacyRetentionRunResponseSchema.parse(firstRun.json);
    const exportRun = firstRunBody.rules.find((rule) => rule.dataClass === "export_artifact");
    check(
      exportRun !== undefined && exportRun.affected === 0 && exportRun.skippedHeld >= 1,
      `held export was not skipped: ${JSON.stringify(firstRunBody)}`,
    );
    const exportStill = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM privacy_export WHERE request_id = ?",
      [exportReqId],
    );
    check(Number(exportStill[0]?.count) === 1, "held export artifact was deleted");
    const releaseExportHold = await req(base, `/api/v1/privacy/holds/${exportHoldId}/release`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(
      releaseExportHold.status === 200,
      `export hold release failed: ${releaseExportHold.text}`,
    );
    const secondRunResp = await req(base, "/api/v1/privacy/retention/run", {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    const secondRun = privacyRetentionRunResponseSchema.parse(secondRunResp.json);
    const exportRun2 = secondRun.rules.find((rule) => rule.dataClass === "export_artifact");
    check(
      exportRun2 !== undefined && exportRun2.affected >= 1 && exportRun2.skippedHeld === 0,
      `released export artifact was not deleted: ${JSON.stringify(secondRun)}`,
    );
    const exportGone = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM privacy_export WHERE request_id = ?",
      [exportReqId],
    );
    check(
      Number(exportGone[0]?.count) === 0,
      "expired export artifact still present after retention",
    );
    const enableRequestRule = await req(base, "/api/v1/privacy/retention/rules/data_request", {
      method: "PUT",
      cookie: ownerCookie,
      body: { retentionDays: 0, action: "delete", enabled: true },
    });
    check(
      enableRequestRule.status === 200,
      `enable request rule failed: ${enableRequestRule.text}`,
    );
    const thirdRunResp = await req(base, "/api/v1/privacy/retention/run", {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    const thirdRun = privacyRetentionRunResponseSchema.parse(thirdRunResp.json);
    const requestRun = thirdRun.rules.find((rule) => rule.dataClass === "data_request");
    check(
      requestRun !== undefined && requestRun.affected >= 1,
      `completed requests were not deleted by retention: ${JSON.stringify(thirdRun)}`,
    );
    const requestsLeft = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM data_request WHERE id = ?",
      [exportReqId],
    );
    check(Number(requestsLeft[0]?.count) === 0, "completed request survived retention");
    const erasureHistoryLeft = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM privacy_erasure_event WHERE request_id = ?",
      [eraseId],
    );
    check(Number(erasureHistoryLeft[0]?.count) === 4, "retention deleted erasure history");
    const ledgerStill = readFileSync(ledgerPath, "utf8");
    check(
      ledgerStill.includes(eraseId) && !ledgerStill.includes(EMAIL_MARKER),
      "erasure ledger changed or leaked content during retention",
    );
    pass(
      `M52.C-5 ${dialect}: retention skipped held export artifact, deleted it after release, purged completed requests and kept erasure history`,
    );
  } finally {
    if (freshServer) await freshServer.stop();
    if (targetInspector) await targetInspector.close();
    await server.stop();
    await handle.close();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M52.C checks passed\n");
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
