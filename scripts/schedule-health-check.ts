#!/usr/bin/env bun
import { newId, systemClock } from "@sbp/core";
import { type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";

interface CliOptions {
  dialect: "sqlite" | "postgres";
  path?: string;
  databaseUrl?: string;
  dueAt?: number;
  delayMs: number;
  dedupeKey?: string;
  trace?: string;
}

function parseOptions(argv: string[]): CliOptions {
  let dialect = process.env.DB_DIALECT ?? "sqlite";
  let path = process.env.SQLITE_PATH ?? "data/service_platform.sqlite";
  let databaseUrl = process.env.DATABASE_URL;
  let dueAt: number | undefined;
  let delayMs = 0;
  let dedupeKey: string | undefined;
  let trace: string | undefined;

  for (const arg of argv) {
    if (arg.startsWith("--dialect=")) dialect = arg.slice("--dialect=".length);
    else if (arg.startsWith("--path=")) path = arg.slice("--path=".length);
    else if (arg.startsWith("--database-url=")) databaseUrl = arg.slice("--database-url=".length);
    else if (arg.startsWith("--due-at=")) dueAt = Number(arg.slice("--due-at=".length));
    else if (arg.startsWith("--delay-ms=")) delayMs = Number(arg.slice("--delay-ms=".length));
    else if (arg.startsWith("--dedupe-key=")) dedupeKey = arg.slice("--dedupe-key=".length);
    else if (arg.startsWith("--trace=")) trace = arg.slice("--trace=".length);
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (dialect !== "sqlite" && dialect !== "postgres") {
    throw new Error("Provide --dialect=sqlite or --dialect=postgres");
  }
  if (dueAt !== undefined && (!Number.isSafeInteger(dueAt) || dueAt < 0)) {
    throw new Error("due-at must be a non-negative safe integer");
  }
  if (!Number.isSafeInteger(delayMs) || delayMs < 0) {
    throw new Error("delay-ms must be a non-negative safe integer");
  }
  return { dialect, path, databaseUrl, dueAt, delayMs, dedupeKey, trace };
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
  const now = systemClock.nowMs();
  const dueAt = options.dueAt ?? now + options.delayMs;
  const dedupeKey = options.dedupeKey ?? `health.check:${dueAt}`;
  const trace = options.trace ?? newId();
  const database = open(options);
  try {
    const result = await database.transaction(async (tx) =>
      tx.jobs.enqueue({
        kind: "health.check",
        dedupeKey,
        dueAt,
        priority: 0,
        payload: {},
        trace,
        now,
      }),
    );
    process.stdout.write(
      `${JSON.stringify(
        {
          dialect: database.dialect,
          databaseIdentity: database.databaseIdentity,
          created: result.created,
          job: result.job,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await database.close();
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Schedule health check failed: ${message}\n`);
  process.exit(1);
}
