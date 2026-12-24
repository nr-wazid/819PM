#!/usr/bin/env bun
import { parseSearchProviderSettings } from "@sbp/core";
import { type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { createWorkerLogger } from "./logger";
import { storageFromEnv } from "./media-process";
import { runDueJobsOnce, type WorkerMode } from "./runtime";

interface CliOptions {
  dialect: "sqlite" | "postgres";
  path?: string;
  databaseUrl?: string;
  workerId: string;
  mode: WorkerMode;
  once: boolean;
  pollMs: number;
  leaseMs: number;
  batchSize: number;
}

function parseOptions(argv: string[]): CliOptions {
  let dialect = process.env.DB_DIALECT ?? "sqlite";
  let path = process.env.SQLITE_PATH ?? "data/service_platform.sqlite";
  let databaseUrl = process.env.DATABASE_URL;
  let workerId = `worker-${process.pid}`;
  const mode: WorkerMode = "separate";
  let once = false;
  let pollMs = 1000;
  let leaseMs = 30_000;
  let batchSize = 10;

  for (const arg of argv) {
    if (arg.startsWith("--dialect=")) dialect = arg.slice("--dialect=".length);
    else if (arg.startsWith("--path=")) path = arg.slice("--path=".length);
    else if (arg.startsWith("--database-url=")) databaseUrl = arg.slice("--database-url=".length);
    else if (arg.startsWith("--worker-id=")) workerId = arg.slice("--worker-id=".length);
    else if (arg === "--once") once = true;
    else if (arg.startsWith("--poll-ms=")) pollMs = Number(arg.slice("--poll-ms=".length));
    else if (arg.startsWith("--lease-ms=")) leaseMs = Number(arg.slice("--lease-ms=".length));
    else if (arg.startsWith("--batch-size=")) batchSize = Number(arg.slice("--batch-size=".length));
    else if (arg.startsWith("--mode=")) {
      const value = arg.slice("--mode=".length);
      if (value !== "separate" && value !== "local") throw new Error(`Invalid mode: ${value}`);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (dialect !== "sqlite" && dialect !== "postgres") {
    throw new Error("Provide --dialect=sqlite or --dialect=postgres");
  }
  if (!Number.isSafeInteger(pollMs) || pollMs < 10) throw new Error("poll-ms must be >= 10");
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 100) throw new Error("lease-ms must be >= 100");
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new Error("batch-size must be >= 1");

  return { dialect, path, databaseUrl, workerId, mode, once, pollMs, leaseMs, batchSize };
}

function open(options: CliOptions): DatabaseHandle {
  if (options.dialect === "sqlite") {
    if (!options.path) throw new Error("SQLite path required");
    return openSqliteDatabase(options.path);
  }
  if (!options.databaseUrl) {
    throw new Error("DATABASE_URL or --database-url is required for PostgreSQL");
  }
  return openPostgresDatabase(options.databaseUrl);
}

try {
  const options = parseOptions(process.argv.slice(2));
  const searchProviderParsed = parseSearchProviderSettings(process.env);
  if (searchProviderParsed.errors.length > 0) {
    throw new Error(
      `Search provider configuration invalid: ${searchProviderParsed.errors.join(" ")}`,
    );
  }
  if (
    searchProviderParsed.settings.kind !== "native" &&
    (process.env.BETTER_AUTH_SECRET ?? "").length < 32
  ) {
    throw new Error(
      "External search provider requires BETTER_AUTH_SECRET with at least 32 characters.",
    );
  }
  const logger = createWorkerLogger();
  const database = open(options);
  const storage = storageFromEnv(process.env);
  let stopping = false;
  process.on("SIGTERM", () => {
    stopping = true;
  });
  process.on("SIGINT", () => {
    stopping = true;
  });

  try {
    do {
      const summary = await runDueJobsOnce(database, {
        workerId: options.workerId,
        mode: options.mode,
        leaseMs: options.leaseMs,
        batchSize: options.batchSize,
        storage,
        ...(process.env.DOCUMENT_SCANNER_UNAVAILABLE === "1"
          ? { documentScannerUnavailable: true }
          : {}),
        ...(process.env.BETTER_AUTH_SECRET
          ? { betterAuthSecret: process.env.BETTER_AUTH_SECRET }
          : {}),
        ...(process.env.APP_URL ? { appUrl: process.env.APP_URL } : {}),
        searchProvider: searchProviderParsed.settings,
        logger,
      });
      logger.info(
        {
          event: "worker.poll",
          workerId: options.workerId,
          mode: options.mode,
          isolated: summary.isolated,
          claimed: summary.claimed,
          completed: summary.completed,
          retried: summary.retried,
          failed: summary.failed,
          paused: summary.paused,
          leaseLost: summary.leaseLost,
        },
        "worker poll finished",
      );
      if (options.once) {
        break;
      }
      if (!stopping) {
        await new Promise((resolve) => setTimeout(resolve, options.pollMs));
      }
    } while (!stopping && !options.once);
  } finally {
    await database.close();
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Worker failed: ${message}\n`);
  process.exit(1);
}
