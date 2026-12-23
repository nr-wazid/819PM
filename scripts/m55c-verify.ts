#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { bootstrapInstallation, type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";
import { createWorkerLogger } from "../apps/worker/src/logger";
import {
  createBullMqWakeAdapter,
  createCloudflareQueuesWakeAdapter,
} from "../apps/worker/src/queue-adapters";
import { runQueueCrashDuplicateSuite } from "../apps/worker/src/queue-suite";

const WORK_DIR = "/tmp/opencode";
const PG_ADMIN_URL =
  process.env.M55C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const REDIS_URL = process.env.M55C_REDIS_URL ?? "redis://127.0.0.1:6379";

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
  return {
    async query<T>(s: string, p: unknown[] = []) {
      let index = 0;
      const converted = s.replaceAll("?", () => `$${++index}`);
      return (await pool.query(converted, p)).rows as T[];
    },
    async close() {
      await pool.end();
    },
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m55c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let handle: DatabaseHandle;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m55c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    handle = openSqliteDatabase(path);
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m55c_${process.pid}`;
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
    handle = openPostgresDatabase(target);
    inspector = pgInspector(target);
  }
  const logger = createWorkerLogger({ level: "silent" });
  const probeCount = async (): Promise<number> => {
    const rows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM probe",
    );
    return Number(rows[0]?.count ?? 0);
  };
  try {
    const adapters = [
      {
        name: "bullmq",
        factory: (scenario: string) =>
          createBullMqWakeAdapter({
            queueName: `m55c-${dialect}-${scenario}-${process.pid}-${randomUUID().slice(0, 8)}`,
            redisUrl: REDIS_URL,
          }),
      },
      {
        name: "cloudflare",
        factory: (scenario: string) =>
          createCloudflareQueuesWakeAdapter({
            queueName: `m55c-${dialect}-${scenario}-${process.pid}-${randomUUID().slice(0, 8)}`,
          }),
      },
    ] as const;
    for (const adapter of adapters) {
      const result = await runQueueCrashDuplicateSuite({
        database: handle,
        adapterFactory: adapter.factory,
        workerId: `w-m55c-${adapter.name}`,
        mode: "local",
        logger,
        probeCount,
        runId: `${dialect}-${adapter.name}-${process.pid}`,
      });
      check(
        result.duplicate.deliveries >= 2 &&
          result.duplicate.probeDelta === 1 &&
          result.duplicate.auditCount === 1 &&
          result.duplicate.attempt === 1,
        `${adapter.name} duplicate result mismatch`,
      );
      check(
        result.crash.deliveries >= 2 &&
          result.crash.probeDelta === 1 &&
          result.crash.auditCount === 1 &&
          result.crash.attempt === 2 &&
          result.crash.staleStatus === "lease_lost",
        `${adapter.name} crash result mismatch`,
      );
      pass(
        `M55-C ${dialect} ${adapter.name}: duplicate delivery and crashed-worker lease suite produced one persisted effect and rejected stale lease (${JSON.stringify(result)})`,
      );
    }
  } finally {
    await handle.close();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M55.C checks passed\n");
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
