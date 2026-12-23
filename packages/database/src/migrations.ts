import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { DatabaseDialect, MigrationDefinition } from "./types";

export const APP_COMPATIBILITY = Object.freeze({ min: "0.1.0", max: "0.1.x" });

const migrationsDirectory = fileURLToPath(new URL("./migrations", import.meta.url));

export function splitSqlStatements(sqlText: string): string[] {
  return sqlText
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

export function checksumSql(sqlText: string): string {
  return createHash("sha256").update(sqlText, "utf8").digest("hex");
}

export function listMigrations(dialect: DatabaseDialect): MigrationDefinition[] {
  const directory = `${migrationsDirectory}/${dialect}`;
  const files = readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .sort();

  const migrations: MigrationDefinition[] = [];
  for (const file of files) {
    const match = /^(\d+)_/.exec(file);
    if (!match) {
      throw new Error(`Migration file ${dialect}/${file} must start with a numeric ordinal`);
    }
    const ordinal = Number(match[1]);
    const sql = readFileSync(`${directory}/${file}`, "utf8");
    migrations.push({
      id: file.slice(0, -".sql".length),
      ordinal,
      checksum: checksumSql(sql),
      sql,
      appMin: APP_COMPATIBILITY.min,
      appMax: APP_COMPATIBILITY.max,
    });
  }

  migrations.sort((left, right) => left.ordinal - right.ordinal);
  for (let index = 0; index < migrations.length; index += 1) {
    const migration = migrations[index];
    if (!migration) {
      continue;
    }
    if (migration.ordinal !== index) {
      throw new Error(
        `Migration ordinals for ${dialect} must be contiguous starting at 0 (found ${migration.ordinal} at position ${index})`,
      );
    }
  }
  return migrations;
}

/** Mirrors the latest contiguous migration ordinal+1 for both dialects; safe in bundled runtimes. */
export const CURRENT_SCHEMA_LEVEL = 69;

export function schemaLevelFor(_dialect: DatabaseDialect): number {
  return CURRENT_SCHEMA_LEVEL;
}

export interface AppliedMigration {
  readonly migrationId: string;
  readonly checksum: string;
}

export interface MigrationPlan {
  readonly pending: readonly MigrationDefinition[];
  readonly alreadyApplied: readonly string[];
  readonly checksumVerified: number;
}

export function planMigrations(
  dialect: DatabaseDialect,
  available: readonly MigrationDefinition[],
  applied: readonly AppliedMigration[],
): MigrationPlan {
  const availableById = new Map(available.map((migration) => [migration.id, migration]));
  const appliedById = new Map(applied.map((row) => [row.migrationId, row]));

  for (const row of applied) {
    const migration = availableById.get(row.migrationId);
    if (!migration) {
      throw new Error(
        `Database records migration ${row.migrationId} (${dialect}) that is not present in this build`,
      );
    }
    if (migration.checksum !== row.checksum) {
      throw new Error(
        `Checksum mismatch for applied migration ${row.migrationId} (${dialect}); refusing to continue`,
      );
    }
  }

  const pending = available.filter((migration) => !appliedById.has(migration.id));
  const firstPendingIndex = available.findIndex((migration) => !appliedById.has(migration.id));
  if (firstPendingIndex >= 0) {
    for (let index = firstPendingIndex + 1; index < available.length; index += 1) {
      const later = available[index];
      if (later && appliedById.has(later.id)) {
        throw new Error(
          `Cannot apply ${available[firstPendingIndex]?.id} after later migration ${later.id} was already applied (${dialect})`,
        );
      }
    }
  }

  return {
    pending,
    alreadyApplied: applied.map((row) => row.migrationId),
    checksumVerified: applied.length,
  };
}
