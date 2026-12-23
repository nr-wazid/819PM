#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Client } from "pg";
import { ROOT, readSchemaLevel } from "./lib";

interface ColumnInfo {
  readonly name: string;
}

const WORK_DIR = "/tmp/opencode";
const PG_ADMIN_URL =
  process.env.GATE_PG_ADMIN_URL ??
  process.env.PG_ADMIN_URL ??
  "postgres://postgres:postgres@localhost:5432/postgres";

function sqliteSchema(path: string): Map<string, Set<string>> {
  const db = new Database(path, { readonly: true });
  const tables = db
    .query(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all() as Array<{ name: string }>;
  const map = new Map<string, Set<string>>();
  for (const { name } of tables) {
    if (name.startsWith("__drizzle")) continue;
    const columns = db
      .query(`PRAGMA table_info("${name.replaceAll('"', '""')}")`)
      .all() as ColumnInfo[];
    map.set(name.toLowerCase(), new Set(columns.map((column) => column.name.toLowerCase())));
  }
  db.close();
  return map;
}

async function postgresSchema(url: string): Promise<Map<string, Set<string>>> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const tables = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
    );
    const map = new Map<string, Set<string>>();
    for (const { table_name: table } of tables.rows) {
      if (table.startsWith("__drizzle")) continue;
      const columns = await client.query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY column_name",
        [table],
      );
      map.set(
        table.toLowerCase(),
        new Set(columns.rows.map((column) => column.column_name.toLowerCase())),
      );
    }
    return map;
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const level = readSchemaLevel();
  if (Number.isNaN(level)) throw new Error("CURRENT_SCHEMA_LEVEL does not match migration counts");
  const workDir = mkdtempSync(join(WORK_DIR, "gate-parity-"));
  const sqlitePath = join(workDir, "parity.sqlite");
  const dbName = `gate_parity_${process.pid}_${Math.floor(Math.random() * 1_000_000)}`;
  const adminUrl = new URL(PG_ADMIN_URL);
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${dbName}"`);
    const targetUrl = new URL(PG_ADMIN_URL);
    targetUrl.pathname = `/${dbName}`;

    const sqlite = openSqliteDatabase(sqlitePath);
    await sqlite.migrate();
    await sqlite.close();
    const postgres = openPostgresDatabase(targetUrl.toString());
    await postgres.migrate();
    await postgres.close();

    const sqliteTables = sqliteSchema(sqlitePath);
    const postgresTables = await postgresSchema(targetUrl.toString());
    const problems: string[] = [];
    for (const table of sqliteTables.keys()) {
      if (!postgresTables.has(table))
        problems.push(`table ${table} exists in sqlite but not postgres`);
    }
    for (const table of postgresTables.keys()) {
      if (!sqliteTables.has(table))
        problems.push(`table ${table} exists in postgres but not sqlite`);
    }
    for (const [table, sqliteColumns] of sqliteTables) {
      const postgresColumns = postgresTables.get(table);
      if (!postgresColumns) continue;
      for (const column of sqliteColumns) {
        if (!postgresColumns.has(column))
          problems.push(`column ${table}.${column} exists in sqlite but not postgres`);
      }
      for (const column of postgresColumns) {
        if (!sqliteColumns.has(column))
          problems.push(`column ${table}.${column} exists in postgres but not sqlite`);
      }
    }
    if (problems.length > 0) {
      for (const problem of problems) process.stderr.write(`PARITY MISMATCH: ${problem}\n`);
      process.exitCode = 1;
      return;
    }
    process.stdout.write(
      `PARITY OK schema=${level} tables=${sqliteTables.size} columns=${[...sqliteTables.values()].reduce((sum, set) => sum + set.size, 0)} (sqlite=postgres, cwd=${ROOT})\n`,
    );
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => undefined);
    await admin.end().catch(() => undefined);
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`PARITY ERROR: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
