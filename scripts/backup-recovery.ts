#!/usr/bin/env bun
import { randomUUID } from "node:crypto";
import { type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import {
  BackupFailure,
  performBackup,
  performCutover,
  performOffsiteCopy,
  performRestore,
  verifyOffsiteCopy,
} from "../apps/web/src/backup";
import { loadConfig } from "../apps/web/src/config";

interface CliArgs {
  command: string;
  options: Map<string, string | true>;
}

function parseArgs(argv: string[]): CliArgs {
  const command = argv[0] ?? "";
  const options = new Map<string, string | true>();
  for (const arg of argv.slice(1)) {
    if (!arg.startsWith("--")) throw new Error(`Unknown argument: ${arg}`);
    const body = arg.slice(2);
    const separator = body.indexOf("=");
    if (separator >= 0) {
      options.set(body.slice(0, separator), body.slice(separator + 1));
    } else {
      options.set(body, true);
    }
  }
  return { command, options };
}

function textOption(args: CliArgs, name: string): string {
  const value = args.options.get(name);
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Provide --${name}=<value>.`);
  }
  return value;
}

function flagOption(args: CliArgs, name: string): boolean {
  return args.options.get(name) === true || args.options.get(name) === "true";
}

function openDatabase(config: ReturnType<typeof loadConfig>): DatabaseHandle {
  if (config.dbDialect === "postgres") {
    return openPostgresDatabase(config.databaseUrl ?? "");
  }
  return openSqliteDatabase(config.sqlitePath ?? "data/service_platform.sqlite");
}

try {
  const args = parseArgs(process.argv.slice(2));
  if (!["backup", "restore", "cutover", "list", "copy", "verify-copy"].includes(args.command)) {
    throw new Error(
      "Use backup --destination=<ref>, restore --backup-id=<id> --target=<ref> --bucket=<bucket>, cutover --restore-id=<id> --confirm-target=<ref> --deletions-reconciled --external-effects-reconciled --permissions-reconciled, copy --backup-id=<id>, verify-copy --backup-id=<id> --copy-id=<id>, or list.",
    );
  }
  const env: Record<string, string | undefined> = {
    APP_URL: process.env.APP_URL ?? "http://localhost:3000",
    BETTER_AUTH_SECRET:
      process.env.BETTER_AUTH_SECRET ?? "operator-cli-backup-secret-0123456789abcdef",
    INSTALL_CLAIM_TOKEN: process.env.INSTALL_CLAIM_TOKEN ?? "operator-cli-claim-token",
    ...process.env,
  };
  const dialect = args.options.get("dialect");
  if (typeof dialect === "string") env.DB_DIALECT = dialect;
  const path = args.options.get("path");
  if (typeof path === "string") env.SQLITE_PATH = path;
  const databaseUrl = args.options.get("database-url");
  if (typeof databaseUrl === "string") env.DATABASE_URL = databaseUrl;
  const config = loadConfig(env);
  const database = openDatabase(config);
  const traceId = randomUUID();
  const at = Date.now();
  const actorKey = "operator:cli";
  try {
    if (args.command === "backup") {
      const destinationRef = textOption(args, "destination");
      const backup = await performBackup({
        config,
        database,
        destinationRef,
        kind: "disaster",
        actorKey,
        traceId,
        at,
      });
      process.stdout.write(
        `${JSON.stringify({ backupId: backup.id, state: backup.state, destinationRef, schemaVersion: backup.schemaVersion, objectCount: (await database.transaction((tx) => tx.backup.listBackupObjects(backup.id))).length })}\n`,
      );
    } else if (args.command === "restore") {
      const restore = await performRestore({
        config,
        database,
        backupId: textOption(args, "backup-id"),
        targetRef: textOption(args, "target"),
        targetStorageBucket: textOption(args, "bucket"),
        actorKey,
        traceId,
        at,
      });
      process.stdout.write(
        `${JSON.stringify({ restoreId: restore.id, state: restore.state, report: restore.report })}\n`,
      );
    } else if (args.command === "cutover") {
      const restore = await performCutover({
        config,
        database,
        restoreId: textOption(args, "restore-id"),
        confirmTarget: textOption(args, "confirm-target"),
        deletionsReconciled: flagOption(args, "deletions-reconciled"),
        externalEffectsReconciled: flagOption(args, "external-effects-reconciled"),
        permissionsReconciled: flagOption(args, "permissions-reconciled"),
        actorKey,
        traceId,
        at,
      });
      process.stdout.write(
        `${JSON.stringify({ restoreId: restore.id, state: restore.state, cutoverAt: restore.cutoverAt })}\n`,
      );
    } else {
      const listed = await database.transaction(async (tx) => ({
        backups: await tx.backup.listBackups(),
        restores: await tx.backup.listRestores(),
      }));
      process.stdout.write(
        `${JSON.stringify({
          backups: listed.backups.map((backup) => ({
            id: backup.id,
            state: backup.state,
            destinationRef: backup.destinationRef,
            verifiedAt: backup.verifiedAt,
          })),
          restores: listed.restores.map((restore) => ({
            id: restore.id,
            state: restore.state,
            backupId: restore.backupId,
            targetRef: restore.targetRef,
          })),
        })}\n`,
      );
    }
  } finally {
    await database.close();
  }
} catch (error) {
  const code = error instanceof BackupFailure ? error.code : "operator_cli_failed";
  const message =
    error instanceof BackupFailure
      ? error.message
      : error instanceof Error
        ? error.message
        : "Operator recovery command failed.";
  process.stderr.write(`${JSON.stringify({ error: code, message })}\n`);
  process.exit(1);
}
