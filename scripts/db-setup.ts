#!/usr/bin/env bun
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { bootstrapInstallation, type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";

interface CliOptions {
  dialect: "sqlite" | "postgres";
  path?: string;
  databaseUrl?: string;
}

function parseOptions(argv: string[]): CliOptions {
  let dialect = process.env.DB_DIALECT;
  let path = process.env.SQLITE_PATH;
  let databaseUrl = process.env.DATABASE_URL;

  for (const arg of argv) {
    if (arg.startsWith("--dialect=")) dialect = arg.slice("--dialect=".length);
    else if (arg.startsWith("--path=")) path = arg.slice("--path=".length);
    else if (arg.startsWith("--database-url=")) databaseUrl = arg.slice("--database-url=".length);
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (dialect !== "sqlite" && dialect !== "postgres") {
    throw new Error("Provide --dialect=sqlite or --dialect=postgres (or set DB_DIALECT)");
  }
  return { dialect, path, databaseUrl };
}

async function open(options: CliOptions): Promise<DatabaseHandle> {
  if (options.dialect === "sqlite") {
    const path = options.path ?? "data/service_platform.sqlite";
    mkdirSync(dirname(path), { recursive: true });
    return openSqliteDatabase(path);
  }
  if (!options.databaseUrl) {
    throw new Error("DATABASE_URL or --database-url is required for --dialect=postgres");
  }
  return openPostgresDatabase(options.databaseUrl);
}

try {
  const options = parseOptions(process.argv.slice(2));
  const database = await open(options);
  try {
    const migration = await database.migrate();
    const installation = await bootstrapInstallation(database);
    process.stdout.write(
      `${JSON.stringify(
        {
          dialect: database.dialect,
          databaseIdentity: database.databaseIdentity,
          migration,
          installation,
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
  process.stderr.write(`Database setup failed: ${message}\n`);
  process.exit(1);
}
