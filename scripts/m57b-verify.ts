#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  connectionSummarySchema,
  healthDetailResponseSchema,
  providerProbeResponseSchema,
  readyResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M57B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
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
const workDir = mkdtempSync(join(WORK_DIR, "m57b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m57b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
  } else {
    const name = `svc_m57b_${process.pid}`;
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
  }

  // Slow provider: answers /scopes only after 500ms so a 100ms probe times out.
  const slowProviderPort = await freePort();
  const slowProvider: HttpServer = createHttpServer((request, response) => {
    if (request.url !== "/scopes") {
      response.writeHead(404);
      response.end();
      return;
    }
    if (request.headers.authorization !== "Bearer slow-probe-secret-marker") {
      response.writeHead(401);
      response.end("denied");
      return;
    }
    setTimeout(() => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ scopes: ["slow.scope"] }));
    }, 500);
  });
  await new Promise<void>((resolve) =>
    slowProvider.listen(slowProviderPort, "127.0.0.1", () => resolve()),
  );
  const slowProviderUrl = `http://127.0.0.1:${slowProviderPort}`;

  const backupManifestPath = join(workDir, `backup-manifest-${dialect}.json`);
  const port = await freePort();
  const claimToken = `m57b-claim-token-${dialect}-${process.pid}`;
  const baseEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m57b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
    BACKUP_MANIFEST_PATH: backupManifestPath,
    BACKUP_MAX_AGE_MS: "60000",
    PROVIDER_PROBE_TIMEOUT_MS: "100",
    STORAGE_QUOTA_BYTES: "10737418240",
  };
  let server = await startServer(baseEnv, port);
  let base = server.baseUrl;
  try {
    const healthPage = await req(base, "/admin/health");
    check(
      healthPage.status === 200 && healthPage.text.includes("System health"),
      "health admin page missing",
    );
    const live = await req(base, "/live");
    check(
      live.status === 200 && JSON.stringify(live.json) === JSON.stringify({ status: "ok" }),
      "live mismatch",
    );
    const ready = await req(base, "/ready");
    check(
      ready.status === 200 && readyResponseSchema.safeParse(ready.json).success,
      "ready mismatch",
    );

    const ownerEmail = `owner-m57b-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const signIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(signIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m57b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);
    expectError(await req(base, "/api/v1/health/detail"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/health/detail", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );

    const initialDetail = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const initialQuota = initialDetail.checks.find((item) => item.key === "storage.quota");
    check(
      initialQuota?.state === "ok" &&
        initialQuota.detailCode === "ok" &&
        initialQuota.essential === false &&
        typeof initialQuota.metrics?.usedBytes === "number" &&
        Number(initialQuota.metrics.usedBytes) > 0 &&
        initialQuota.metrics.quotaBytes === 10737418240,
      "initial storage quota check mismatch",
    );
    const initialBackup = initialDetail.checks.find((item) => item.key === "backup.latest");
    check(
      initialBackup?.state === "unknown" &&
        initialBackup.detailCode === "backup_missing" &&
        initialBackup.essential === false &&
        initialBackup.repairAction !== null,
      "missing backup manifest check mismatch",
    );
    const initialUptime = initialDetail.checks.find((item) => item.key === "uptime");
    check(
      initialUptime?.state === "ok" &&
        initialUptime.essential === false &&
        Number(initialUptime.metrics?.uptimeMs ?? 0) > 0,
      "uptime check mismatch",
    );
    pass(
      `M57-B ${dialect}: storage quota and uptime checks appear with metrics; missing backup reports backup_missing`,
    );

    // Backup age probe reads manifest state: stale -> degraded incident, invalid -> failed, fresh -> recovered.
    writeFileSync(
      backupManifestPath,
      JSON.stringify({
        backupId: "backup-old",
        schemaVersion: "15",
        verifiedAt: Date.now() - 120_000,
      }),
    );
    const staleDetail = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const staleBackup = staleDetail.checks.find((item) => item.key === "backup.latest");
    check(
      staleBackup?.state === "degraded" &&
        staleBackup.detailCode === "backup_stale" &&
        Number(staleBackup.metrics?.ageMs ?? 0) > 60_000 &&
        staleBackup.incident?.worst === "degraded" &&
        staleBackup.incident.restoredAt === null,
      "stale backup check mismatch",
    );
    writeFileSync(backupManifestPath, "{ invalid json");
    const invalidDetail = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const invalidBackup = invalidDetail.checks.find((item) => item.key === "backup.latest");
    check(
      invalidBackup?.state === "failed" &&
        invalidBackup.detailCode === "backup_unverified" &&
        invalidBackup.incident?.worst === "failed",
      "invalid backup manifest check mismatch",
    );
    const readyDuringBackupIssues = await req(base, "/ready");
    check(
      readyDuringBackupIssues.status === 200 &&
        readyResponseSchema.safeParse(readyDuringBackupIssues.json).success,
      "backup probe issues must not make readiness unready",
    );
    writeFileSync(
      backupManifestPath,
      JSON.stringify({
        backupId: "backup-fresh",
        schemaVersion: "15",
        verifiedAt: Date.now() - 1000,
      }),
    );
    const freshDetail = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const freshBackup = freshDetail.checks.find((item) => item.key === "backup.latest");
    check(
      freshBackup?.state === "ok" &&
        freshBackup.detailCode === "backup_fresh" &&
        freshBackup.incident?.restoredAt !== null &&
        Number(freshBackup.metrics?.maxAgeMs) === 60_000,
      "fresh backup check mismatch",
    );
    pass(
      `M57-B ${dialect}: backup age probe distinguishes missing, stale degraded, invalid failed, fresh recovery without blocking /ready`,
    );

    // Provider probes: internal success and slow provider bounded timeout while readiness stays fast.
    const internalConn = connectionSummarySchema.parse(
      (
        await req(base, "/api/v1/connections", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            kind: "internal",
            provider: "internal",
            label: "Internal probe",
            config: {},
            scopes: [],
          },
        })
      ).json,
    );
    const internalProbe = await req(base, "/api/v1/health/provider-probes", {
      method: "POST",
      cookie: ownerCookie,
      body: { connectionId: internalConn.id },
    });
    check(
      internalProbe.status === 200,
      `internal provider probe failed: ${internalProbe.status} ${internalProbe.text}`,
    );
    const internalProbeBody = providerProbeResponseSchema.parse(internalProbe.json);
    check(
      internalProbeBody.probes.length === 1 &&
        internalProbeBody.probes[0]?.state === "ok" &&
        internalProbeBody.probes[0]?.detailCode === "ok" &&
        internalProbeBody.probes[0]?.key === `provider:${internalConn.id}`,
      "internal provider probe response mismatch",
    );
    const afterInternal = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const internalCheck = afterInternal.checks.find(
      (item) => item.key === `provider:${internalConn.id}`,
    );
    check(
      internalCheck?.state === "ok" && internalCheck.essential === false,
      "internal provider probe check missing from health detail",
    );
    expectError(
      await req(base, "/api/v1/health/provider-probes", {
        method: "POST",
        cookie: staffCookie,
        body: { connectionId: internalConn.id },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/health/provider-probes", { method: "POST", body: {} }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/health/provider-probes", {
        method: "POST",
        cookie: ownerCookie,
        body: { connectionId: "missing-connection" },
      }),
      404,
      "CONNECTION_NOT_FOUND",
    );

    const slowConn = connectionSummarySchema.parse(
      (
        await req(base, "/api/v1/connections", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            kind: "slow",
            provider: "test",
            label: "Slow provider",
            config: { baseUrl: slowProviderUrl },
            scopes: ["slow.scope"],
            secret: "slow-probe-secret-marker",
          },
        })
      ).json,
    );
    const slowStart = Date.now();
    const slowProbePromise = req(base, "/api/v1/health/provider-probes", {
      method: "POST",
      cookie: ownerCookie,
      body: { connectionId: slowConn.id },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const readyStart = Date.now();
    const readyDuringTimeout = await req(base, "/ready");
    const readyDurationMs = Date.now() - readyStart;
    const slowProbe = await slowProbePromise;
    const probeDurationMs = Date.now() - slowStart;
    check(
      readyDuringTimeout.status === 200 &&
        readyResponseSchema.safeParse(readyDuringTimeout.json).success &&
        readyDurationMs < 250,
      `readiness hung or failed during provider timeout (${readyDurationMs}ms, ${readyDuringTimeout.status})`,
    );
    check(
      slowProbe.status === 200,
      `slow provider probe failed: ${slowProbe.status} ${slowProbe.text}`,
    );
    const slowProbeBody = providerProbeResponseSchema.parse(slowProbe.json);
    check(
      slowProbeBody.probes.length === 1 &&
        slowProbeBody.probes[0]?.state === "failed" &&
        slowProbeBody.probes[0]?.detailCode === "provider_timeout" &&
        probeDurationMs < 450,
      `provider timeout probe mismatch: ${slowProbe.text} duration=${probeDurationMs}ms`,
    );
    const afterTimeout = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const timeoutCheck = afterTimeout.checks.find((item) => item.key === `provider:${slowConn.id}`);
    check(
      timeoutCheck?.state === "failed" &&
        timeoutCheck.detailCode === "provider_timeout" &&
        timeoutCheck.essential === false &&
        timeoutCheck.incident?.worst === "failed" &&
        timeoutCheck.incident.restoredAt === null,
      "timed-out provider probe check/incident missing from health detail",
    );
    const readyAfterTimeout = await req(base, "/ready");
    check(
      readyAfterTimeout.status === 200 &&
        readyResponseSchema.safeParse(readyAfterTimeout.json).success,
      "ready must stay ready after provider timeout",
    );
    pass(
      `M57-B ${dialect}: provider probes return bounded provider_timeout (${probeDurationMs}ms vs 500ms upstream) while /ready answered in ${readyDurationMs}ms`,
    );

    // Storage quota exceeded after restart: failed probe/incident, readiness remains status-ready.
    await server.stop();
    server = await startServer({ ...baseEnv, STORAGE_QUOTA_BYTES: "1" }, port);
    base = server.baseUrl;
    const exceededDetail = healthDetailResponseSchema.parse(
      (await req(base, "/api/v1/health/detail", { cookie: ownerCookie })).json,
    );
    const exceededQuota = exceededDetail.checks.find((item) => item.key === "storage.quota");
    check(
      exceededQuota?.state === "failed" &&
        exceededQuota.detailCode === "storage_quota_exceeded" &&
        exceededQuota.essential === false &&
        Number(exceededQuota.metrics?.usedBytes ?? 0) > 1 &&
        exceededQuota.metrics?.quotaBytes === 1 &&
        exceededQuota.incident?.worst === "failed" &&
        exceededQuota.incident.restoredAt === null,
      "storage quota exceeded check mismatch",
    );
    const readyQuota = await req(base, "/ready");
    check(
      readyQuota.status === 200 && readyResponseSchema.safeParse(readyQuota.json).success,
      "storage quota warning must not expose or fail public readiness",
    );
    const readyQuotaBody = JSON.stringify(readyQuota.json);
    check(
      !readyQuotaBody.includes("quota") && !readyQuotaBody.includes("storage"),
      "ready response leaked quota diagnostics",
    );
    const pageAfterQuota = await req(base, "/admin/health");
    check(
      pageAfterQuota.status === 200 && pageAfterQuota.text.includes("System health"),
      "health page unavailable after quota failure",
    );
    pass(
      `M57-B ${dialect}: storage quota exceeded opens failed optional check and incident while /ready stays status-ready`,
    );
  } finally {
    await server.stop();
    await new Promise<void>((resolve) => slowProvider.close(() => resolve()));
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M57.B checks passed\n");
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
