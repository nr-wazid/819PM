import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  type Clock,
  type DomainMapping,
  type EnvironmentClass,
  type InstallationRecord,
  newId,
  type OperatingState,
  systemClock,
} from "@sbp/core";
import { schemaLevelFor } from "./migrations";
import type { DatabaseHandle } from "./types";

export interface BootstrapInstallationOptions {
  readonly id?: string;
  readonly domainMappings?: readonly DomainMapping[];
  readonly environmentClass?: EnvironmentClass;
  readonly operatingState?: OperatingState;
  readonly clock?: Clock;
  readonly schemaLevel?: number;
}

export async function bootstrapInstallation(
  database: DatabaseHandle,
  options: BootstrapInstallationOptions = {},
): Promise<InstallationRecord> {
  const clock = options.clock ?? systemClock;
  return database.transaction(async (context) => {
    const existing = await context.installations.getSingleton();
    if (existing) {
      return existing;
    }
    const now = clock.nowMs();
    return context.installations.create({
      id: options.id ?? newId(),
      domainMappings: [...(options.domainMappings ?? [])],
      environmentClass: options.environmentClass ?? "standalone",
      databaseIdentity: database.databaseIdentity,
      schemaLevel: options.schemaLevel ?? schemaLevelFor(database.dialect),
      operatingState: options.operatingState ?? "active",
      createdAt: now,
      updatedAt: now,
      revision: 1,
    });
  });
}

/** SQLite's online backup mechanism: consistent copy without depending on a live file copy. */
export async function backupSqliteDatabase(sourcePath: string, backupPath: string): Promise<void> {
  if (existsSync(backupPath)) {
    throw new Error(`Backup target already exists: ${backupPath}`);
  }
  mkdirSync(dirname(backupPath), { recursive: true });
  const { Database } = await import("bun:sqlite");
  const database = new Database(sourcePath, { readonly: true });
  try {
    const escaped = backupPath.replaceAll("'", "''");
    database.exec(`VACUUM INTO '${escaped}'`);
  } finally {
    database.close();
  }
}

export async function restoreSqliteBackup(backupPath: string, targetPath: string): Promise<void> {
  if (!existsSync(backupPath)) {
    throw new Error(`Backup file not found: ${backupPath}`);
  }
  if (existsSync(targetPath)) {
    throw new Error(`Restore target already exists: ${targetPath}`);
  }
  mkdirSync(dirname(targetPath), { recursive: true });
  copyFileSync(backupPath, targetPath);

  const { Database } = await import("bun:sqlite");
  const database = new Database(targetPath, { readonly: true });
  try {
    const integrity = database.query<{ integrity_check: string }>("PRAGMA integrity_check").get();
    if (integrity?.integrity_check !== "ok") {
      throw new Error("Restored SQLite database failed integrity check");
    }
  } finally {
    database.close();
  }
}
