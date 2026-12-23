#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  backupCopyListResponseSchema,
  backupCopyResponseSchema,
  backupCopyVerifyResponseSchema,
  backupCreateResponseSchema,
  backupOffsitePolicyResponseSchema,
  claimOwnerResponseSchema,
} from "@sbp/contracts";
import { createObjectStorage, fixedClock, sha256HexBytes } from "@sbp/core";
import { bootstrapInstallation, type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";
import { createWorkerLogger } from "../apps/worker/src/logger";
import { runDueJobsOnce } from "../apps/worker/src/runtime";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M58B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const RECOVERY_SECRET = "m58b-separate-recovery-key-0123456789abcdef";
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
const silentLogger = createWorkerLogger({ level: "silent" });

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson<T = Record<string, unknown>>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}
function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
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
  codes?: string[],
) {
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(
    result.status === status &&
      parsed.success &&
      (codes === undefined || codes.includes(parsed.data.code)),
    `expected ${status} ${codes?.join("/") ?? "error"}, got ${result.status} ${result.text}`,
  );
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m58b-"));
const cleanupPaths: string[] = [];
let databaseCounter = 0;

interface DbFixture {
  env: Record<string, string>;
  inspector: Inspector;
  handle: DatabaseHandle;
}
async function createDb(dialect: "sqlite" | "postgres"): Promise<DbFixture> {
  databaseCounter += 1;
  if (dialect === "sqlite") {
    const path = join(workDir, `m58b-${databaseCounter}.sqlite`);
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: sqliteInspector(path),
      handle: openSqliteDatabase(path),
    };
  }
  const name = `svc_m58b_${process.pid}_${databaseCounter}`;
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
  return {
    env: { DB_DIALECT: "postgres", DATABASE_URL: target },
    inspector: pgInspector(target),
    handle: openPostgresDatabase(target),
  };
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const backupRoot = join(workDir, `backups-${dialect}`);
  const manifestPointer = join(workDir, `backup-manifest-${dialect}.json`);
  const ledgerPath = join(workDir, `ledger-${dialect}.jsonl`);
  const offsiteBucket = `m58b-offsite-${dialect}-${process.pid}`.toLowerCase();
  const baseEnv = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m58b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m58b-claim-${dialect}-${process.pid}`,
    BACKUP_ROOT_DIR: backupRoot,
    BACKUP_MANIFEST_PATH: manifestPointer,
    ERASURE_LEDGER_PATH: ledgerPath,
    RECOVERY_KEY_REF: "env:BACKUP_RECOVERY_KEY",
    BACKUP_RECOVERY_KEY: RECOVERY_SECRET,
    BACKUP_OFFSITE_BUCKET: offsiteBucket,
    BACKUP_OFFSITE_PREFIX: "offsite-backups",
    BACKUP_RETENTION_KEEP: "2",
    BACKUP_OFFSITE_SCHEDULE_MINUTES: "60",
    PG_DUMP_COMMAND,
    PG_RESTORE_COMMAND,
  };
  const port = await freePort();
  const server = await startServer(baseEnv, port);
  const base = server.baseUrl;
  const offsiteStorage = createObjectStorage({
    endpoint: STORAGE_ENV.S3_ENDPOINT,
    region: STORAGE_ENV.S3_REGION,
    accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
    secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
    bucket: offsiteBucket,
  });
  await offsiteStorage.ensureBucket();
  try {
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: `owner-m58b-${dialect}@example.test`,
        credential: PASSWORD,
        claimProof: baseEnv.INSTALL_CLAIM_TOKEN,
      },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: `owner-m58b-${dialect}@example.test`, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    const noBackupSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `nobackup-m58b-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Backup",
      },
    });
    check(noBackupSignUp.status === 200, `no-backup signup failed: ${noBackupSignUp.text}`);
    const noBackupCookie = cookieHeader(noBackupSignUp.response);

    const page = await req(base, "/admin/backups");
    check(
      page.status === 200 && page.text.includes("Backup and recovery"),
      "backups admin page missing",
    );
    expectError(await req(base, "/api/v1/backups/offsite-policy"), 401, ["UNAUTHENTICATED"]);
    expectError(
      await req(base, "/api/v1/backups/offsite-policy", {
        method: "PUT",
        cookie: noBackupCookie,
        body: { enabled: true },
      }),
      403,
      ["FORBIDDEN"],
    );
    const initialPolicy = backupOffsitePolicyResponseSchema.parse(
      (await req(base, "/api/v1/backups/offsite-policy", { cookie: ownerCookie })).json,
    ).policy;
    check(
      initialPolicy.enabled === false &&
        initialPolicy.intervalMinutes === 60 &&
        initialPolicy.keep === 2 &&
        initialPolicy.scheduleId === null,
      `initial offsite policy mismatch: ${JSON.stringify(initialPolicy)}`,
    );

    async function createBackup(destinationRef: string): Promise<string> {
      const response = await req(base, "/api/v1/backups", {
        method: "POST",
        cookie: ownerCookie,
        body: { destinationRef, kind: "disaster" },
      });
      check(response.status === 201, `backup ${destinationRef} failed: ${response.text}`);
      backupCreateResponseSchema.parse(response.json);
      return (response.json as { backupId: string }).backupId;
    }
    async function copyBackup(backupId: string) {
      return req(base, `/api/v1/backups/${backupId}/copies`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      });
    }
    async function listCopies(backupId: string) {
      const response = await req(base, `/api/v1/backups/${backupId}/copies`, {
        cookie: ownerCookie,
      });
      check(response.status === 200, `list copies failed: ${response.text}`);
      return backupCopyListResponseSchema.parse(response.json).copies;
    }

    const backupA = await createBackup(`backup-a-${dialect}`);
    const copyAResponse = await copyBackup(backupA);
    check(copyAResponse.status === 201, `copy A failed: ${copyAResponse.text}`);
    const copyA = backupCopyResponseSchema.parse(copyAResponse.json).copy;
    check(
      copyA.backupId === backupA &&
        copyA.state === "verified" &&
        copyA.keyRef === "env:BACKUP_RECOVERY_KEY" &&
        copyA.archiveVersion === 1 &&
        copyA.nonce.length === 24 &&
        copyA.plaintextDigest.length === 64 &&
        copyA.ciphertextDigest.length === 64 &&
        copyA.plaintextDigest !== copyA.ciphertextDigest &&
        copyA.ciphertextBytes === copyA.plaintextBytes + 35 &&
        !copyAResponse.text.includes(RECOVERY_SECRET),
      `copy A metadata mismatch: ${copyAResponse.text}`,
    );
    const rawCopyA = await offsiteStorage.getObject(copyA.storageKey);
    check(
      rawCopyA.byteLength === copyA.ciphertextBytes &&
        sha256HexBytes(rawCopyA) === copyA.ciphertextDigest &&
        copyA.storageKey.startsWith("offsite-backups/") &&
        copyA.storageKey.endsWith(".sbpbackup.enc"),
      "offsite object bytes/digest mismatch",
    );
    const rawTextA = Buffer.from(rawCopyA).toString("latin1");
    check(
      !rawTextA.includes("SQLite format 3") &&
        !rawTextA.includes("PGDMP") &&
        !rawTextA.includes("sbp.backup.archive") &&
        !rawTextA.includes(`backup-a-${dialect}`),
      "offsite object contains plaintext backup markers",
    );
    const auditCopyA = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'backup.copy_verified' AND target_key = ?",
      [`backup_copy:${copyA.id}`],
    );
    check(
      auditCopyA.length === 1 &&
        !JSON.stringify(parseJson(auditCopyA[0]?.change)).includes(RECOVERY_SECRET) &&
        !JSON.stringify(parseJson(auditCopyA[0]?.change)).includes("dataBase64"),
      "copy audit mismatch or leaked secret/plaintext",
    );
    const copyAOutbox = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'backup.copy_verified' AND aggregate_id = ?",
      [backupA],
    );
    const payloadA = parseJson<Record<string, unknown>>(copyAOutbox[0]?.payload);
    check(
      copyAOutbox.length === 1 &&
        Object.keys(payloadA).sort().join(",") === "backupId,copyId,destinationRef" &&
        payloadA.copyId === copyA.id &&
        !JSON.stringify(payloadA).includes(RECOVERY_SECRET),
      "copy outbox mismatch",
    );
    const verifyA = await req(base, `/api/v1/backups/${backupA}/copies/${copyA.id}/verify`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(verifyA.status === 200, `verify A failed: ${verifyA.text}`);
    const verifyBodyA = backupCopyVerifyResponseSchema.parse(verifyA.json);
    check(verifyBodyA.valid === true && verifyBodyA.copy.id === copyA.id, "verify A mismatch");
    pass(
      `M58.B-1 ${dialect}: manual off-host copy encrypted with AES-256-GCM, verified by decrypt, stored under fresh key without plaintext/secret leaks`,
    );

    // Tamper detection then restore original object.
    const tampered = new Uint8Array(rawCopyA);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    await offsiteStorage.putObject({
      key: copyA.storageKey,
      bytes: tampered,
      contentType: "application/octet-stream",
    });
    expectError(
      await req(base, `/api/v1/backups/${backupA}/copies/${copyA.id}/verify`, {
        method: "POST",
        cookie: ownerCookie,
      }),
      409,
      ["BACKUP_COPY_FAILED"],
    );
    const failedVerifyAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'backup.copy_verify_failed' AND target_key = ?",
      [`backup_copy:${copyA.id}`],
    );
    check(Number(failedVerifyAudit[0]?.count) === 1, "tampered copy verify audit missing");
    await offsiteStorage.putObject({
      key: copyA.storageKey,
      bytes: rawCopyA,
      contentType: "application/octet-stream",
    });
    const verifyARestored = await req(
      base,
      `/api/v1/backups/${backupA}/copies/${copyA.id}/verify`,
      { method: "POST", cookie: ownerCookie },
    );
    check(verifyARestored.status === 200, `verify A after restore failed: ${verifyARestored.text}`);
    pass(
      `M58.B-2 ${dialect}: tampered ciphertext failed decrypt/digest verification with audit and original copy verified after restoration`,
    );

    // Failed copy preparation must not prune and records failure audit.
    const backupBroken = await createBackup(`backup-broken-${dialect}`);
    const brokenDir = join(backupRoot, `backup-broken-${dialect}`);
    const brokenManifest = JSON.parse(readFileSync(join(brokenDir, "manifest.json"), "utf8")) as {
      database: { file: string };
    };
    unlinkSync(join(brokenDir, brokenManifest.database.file));
    expectError(await copyBackup(backupBroken), 409, [
      "BACKUP_VERIFICATION_FAILED",
      "BACKUP_COPY_FAILED",
    ]);
    const failedCopyAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'backup.copy_failed' AND target_key = ?",
      [`backup:${backupBroken}`],
    );
    check(
      failedCopyAudit.length === 1 &&
        (parseJson(failedCopyAudit[0]?.change) as { backupId?: string }).backupId === backupBroken,
      "failed copy audit missing",
    );
    const copiesAfterFailed = await listCopies(backupA);
    check(
      copiesAfterFailed.length === 1 && copiesAfterFailed[0]?.id === copyA.id,
      "failed copy changed existing copies",
    );
    const verifyAfterFailed = await req(
      base,
      `/api/v1/backups/${backupA}/copies/${copyA.id}/verify`,
      { method: "POST", cookie: ownerCookie },
    );
    check(verifyAfterFailed.status === 200, "good copy lost after failed copy");
    pass(
      `M58.B-3 ${dialect}: failed copy wrote failure audit and left existing good copy/restore point intact and verifiable`,
    );

    // Rotation and retention keep newest successful copies, pruning oldest object.
    const backupC = await createBackup(`backup-c-${dialect}`);
    const copyCResponse = await copyBackup(backupC);
    check(copyCResponse.status === 201, `copy C failed: ${copyCResponse.text}`);
    const copyC = backupCopyResponseSchema.parse(copyCResponse.json).copy;
    const backupD = await createBackup(`backup-d-${dialect}`);
    const copyDResponse = await copyBackup(backupD);
    check(copyDResponse.status === 201, `copy D failed: ${copyDResponse.text}`);
    const copyD = backupCopyResponseSchema.parse(copyDResponse.json).copy;
    const copiesAfterD = backupCopyListResponseSchema.parse(
      (await req(base, "/api/v1/backups/copies", { cookie: ownerCookie })).json,
    ).copies;
    const retained = copiesAfterD.filter((copy) => copy.state !== "pruned");
    const pruned = copiesAfterD.filter((copy) => copy.state === "pruned");
    check(
      retained.length === 2 &&
        retained.some((copy) => copy.id === copyC.id) &&
        retained.some((copy) => copy.id === copyD.id) &&
        pruned.length === 1 &&
        pruned[0]?.id === copyA.id &&
        pruned[0]?.prunedAt !== null &&
        (await offsiteStorage.headObject(copyA.storageKey)).exists === false &&
        (await offsiteStorage.headObject(copyC.storageKey)).exists === true &&
        (await offsiteStorage.headObject(copyD.storageKey)).exists === true,
      `rotation/retention mismatch: ${JSON.stringify(copiesAfterD)}`,
    );
    const prunedAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'backup.copy_pruned' AND target_key = ?",
      [`backup_copy:${copyA.id}`],
    );
    check(Number(prunedAudit[0]?.count) === 1, "prune audit missing");
    pass(
      `M58.B-4 ${dialect}: rotation retained the two newest successful copies and pruned only the oldest object/row with audit`,
    );

    // Another failed copy after retention cannot prune newest good copies.
    const backupBroken2 = await createBackup(`backup-broken2-${dialect}`);
    const brokenDir2 = join(backupRoot, `backup-broken2-${dialect}`);
    const brokenManifest2 = JSON.parse(readFileSync(join(brokenDir2, "manifest.json"), "utf8")) as {
      database: { file: string };
    };
    unlinkSync(join(brokenDir2, brokenManifest2.database.file));
    expectError(await copyBackup(backupBroken2), 409, [
      "BACKUP_VERIFICATION_FAILED",
      "BACKUP_COPY_FAILED",
    ]);
    const copiesAfterSecondFailure = backupCopyListResponseSchema
      .parse((await req(base, "/api/v1/backups/copies", { cookie: ownerCookie })).json)
      .copies.filter((copy) => copy.state !== "pruned");
    check(
      copiesAfterSecondFailure.length === 2 &&
        copiesAfterSecondFailure.some((copy) => copy.id === copyC.id) &&
        copiesAfterSecondFailure.some((copy) => copy.id === copyD.id),
      "failed copy after retention pruned a good copy",
    );

    // Scheduled encrypted off-host copy via durable policy schedule and worker.
    const policyResponse = await req(base, "/api/v1/backups/offsite-policy", {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: true, intervalMinutes: 60, keep: 2 },
    });
    check(policyResponse.status === 200, `policy update failed: ${policyResponse.text}`);
    const policy = backupOffsitePolicyResponseSchema.parse(policyResponse.json).policy;
    check(
      policy.enabled === true &&
        policy.intervalMinutes === 60 &&
        policy.keep === 2 &&
        policy.scheduleId !== null &&
        policy.revision === 1,
      `policy update mismatch: ${JSON.stringify(policy)}`,
    );
    const scheduleRows = await db.inspector.query<{
      kind: string;
      enabled: boolean | number;
      next_at: number | string;
    }>("SELECT kind, enabled, next_at FROM job_schedule WHERE id = ?", [policy.scheduleId]);
    check(
      scheduleRows.length === 1 &&
        scheduleRows[0]?.kind === "backup.copy" &&
        Boolean(scheduleRows[0]?.enabled),
      "backup.copy schedule row missing",
    );
    const backupF = await createBackup(`backup-f-${dialect}`);
    const beforeTick = Date.now();
    Object.assign(process.env, {
      ...baseEnv,
      APP_URL: base,
    });
    const future = beforeTick + 61 * 60_000;
    const summary = await runDueJobsOnce(db.handle, {
      workerId: `w-m58b-${dialect}`,
      mode: "separate",
      leaseMs: 60_000,
      batchSize: 20,
      logger: silentLogger,
      clock: fixedClock(future),
      appUrl: base,
      betterAuthSecret: baseEnv.BETTER_AUTH_SECRET,
    });
    check(
      summary.scheduled >= 1 && summary.completed >= 1 && summary.failed === 0,
      `scheduled backup copy worker run mismatch: ${JSON.stringify(summary)}`,
    );
    const copiesF = await listCopies(backupF);
    check(
      copiesF.length === 1 && copiesF[0]?.state === "verified" && copiesF[0]?.backupId === backupF,
      `scheduled copy for latest backup missing: ${JSON.stringify(copiesF)}`,
    );
    const scheduledCopy = copiesF[0];
    check(scheduledCopy !== undefined, "scheduled copy missing");
    const verifyF = await req(
      base,
      `/api/v1/backups/${backupF}/copies/${scheduledCopy.id}/verify`,
      { method: "POST", cookie: ownerCookie },
    );
    check(verifyF.status === 200, `scheduled copy verify failed: ${verifyF.text}`);
    const allAfterSchedule = backupCopyListResponseSchema.parse(
      (await req(base, "/api/v1/backups/copies", { cookie: ownerCookie })).json,
    ).copies;
    const activeAfterSchedule = allAfterSchedule.filter((copy) => copy.state !== "pruned");
    check(
      activeAfterSchedule.length === 2 &&
        activeAfterSchedule.some((copy) => copy.id === copyD.id) &&
        activeAfterSchedule.some((copy) => copy.id === scheduledCopy.id) &&
        activeAfterSchedule.every((copy) => copy.id !== copyC.id),
      `scheduled copy rotation mismatch: ${JSON.stringify(allAfterSchedule)}`,
    );
    const scheduleAfter = await db.inspector.query<{
      next_at: number | string;
      last_tick_at: number | string | null;
    }>("SELECT next_at, last_tick_at FROM job_schedule WHERE id = ?", [policy.scheduleId]);
    check(
      Number(scheduleAfter[0]?.last_tick_at) === future &&
        Number(scheduleAfter[0]?.next_at) > future,
      `schedule tick mismatch: ${JSON.stringify(scheduleAfter)}`,
    );
    const policyAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'backup.offsite_policy_updated'",
    );
    check(
      policyAudit.length === 1 &&
        (parseJson(policyAudit[0]?.change) as { enabled?: boolean }).enabled === true,
      "offsite policy audit missing",
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 65, "schema level 65 not recorded");
    const backupRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM backup WHERE id IN (?, ?, ?)",
      [backupA, backupC, backupD],
    );
    check(Number(backupRows[0]?.count) === 3, "local backups removed by copy rotation");
    pass(
      `M58.B-5 ${dialect}: durable off-host copy policy scheduled a worker copy of latest backup with verified encryption, retention rotation, schedule tick and preserved local backups; schema 65 recorded`,
    );
  } finally {
    await server.stop();
    await db.handle.close();
    await db.inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M58.B checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  const issues =
    error !== null && typeof error === "object" && "issues" in error
      ? JSON.stringify((error as { issues: unknown }).issues)
      : "";
  process.stderr.write(`FAIL: ${message} ${issues}\n`);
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
