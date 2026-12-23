#!/usr/bin/env bun
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, rel } from "./lib";

const MIGRATIONS_TS = join(ROOT, "packages/database/src/migrations.ts");
const COMPARISON_PATTERN = /(schema_level(?:\]|\))?\s*===\s*)(\d+)/g;
const TEXT_PATTERN = /(schema(?: level)?\s+)(\d{1,4})\b/gi;

function migrationFiles(dialect: "sqlite" | "postgres"): string[] {
  return readdirSync(join(ROOT, "packages/database/src/migrations", dialect))
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

export function declaredSchemaLevel(): number {
  const source = readFileSync(MIGRATIONS_TS, "utf8");
  const match = /CURRENT_SCHEMA_LEVEL\s*=\s*(\d+)/.exec(source);
  if (!match)
    throw new Error("CURRENT_SCHEMA_LEVEL was not found in packages/database/src/migrations.ts");
  return Number(match[1]);
}

export function verifyMigrationLevel(): {
  ok: boolean;
  declared: number;
  sqlite: number;
  postgres: number;
  messages: string[];
} {
  const messages: string[] = [];
  const declared = declaredSchemaLevel();
  const sqliteFiles = migrationFiles("sqlite");
  const postgresFiles = migrationFiles("postgres");
  if (sqliteFiles.length !== declared) {
    messages.push(
      `sqlite migration count ${sqliteFiles.length} does not match CURRENT_SCHEMA_LEVEL ${declared}`,
    );
  }
  if (postgresFiles.length !== declared) {
    messages.push(
      `postgres migration count ${postgresFiles.length} does not match CURRENT_SCHEMA_LEVEL ${declared}`,
    );
  }
  const sqliteIds = new Set(sqliteFiles.map((name) => name.replace(/\.sql$/, "")));
  for (const name of postgresFiles) {
    const id = name.replace(/\.sql$/, "");
    if (!sqliteIds.has(id)) messages.push(`postgres migration ${id} has no sqlite counterpart`);
  }
  for (const [index, name] of sqliteFiles.entries()) {
    const ordinal = Number(/^(\d+)_/.exec(name)?.[1] ?? Number.NaN);
    if (ordinal !== index)
      messages.push(`sqlite migration ${name} is not at contiguous ordinal ${index}`);
  }
  return {
    ok: messages.length === 0,
    declared,
    sqlite: sqliteFiles.length,
    postgres: postgresFiles.length,
    messages,
  };
}

function verifierScripts(): string[] {
  return readdirSync(join(ROOT, "scripts"))
    .filter((name) => name.endsWith("-verify.ts"))
    .sort()
    .map((name) => join(ROOT, "scripts", name));
}

function syncText(
  text: string,
  target: number,
): { text: string; replacements: number; values: number[] } {
  const values: number[] = [];
  let replacements = 0;
  let next = text.replace(COMPARISON_PATTERN, (match, prefix: string, digits: string) => {
    const value = Number(digits);
    values.push(value);
    if (value === target) return match;
    replacements += 1;
    return `${prefix}${target}`;
  });
  next = next.replace(TEXT_PATTERN, (match, prefix: string, digits: string) => {
    const value = Number(digits);
    values.push(value);
    if (value === target) return match;
    replacements += 1;
    return `${prefix}${target}`;
  });
  return { text: next, replacements, values };
}

function main(): void {
  const args = process.argv.slice(2);
  const levelInfo = verifyMigrationLevel();
  if (!levelInfo.ok) {
    for (const message of levelInfo.messages)
      process.stderr.write(`SCHEMA LEVEL ERROR: ${message}\n`);
    process.exitCode = 1;
    return;
  }
  const target = levelInfo.declared;
  const sync = args.includes("--sync");
  let totalReplacements = 0;
  let mismatchedFiles = 0;
  const mismatchedValues = new Set<number>();
  for (const file of verifierScripts()) {
    const original = readFileSync(file, "utf8");
    const { text, replacements, values } = syncText(original, target);
    for (const value of values) if (value !== target) mismatchedValues.add(value);
    if (replacements > 0) {
      if (sync) {
        writeFileSync(file, text, "utf8");
        process.stdout.write(`SYNC ${rel(file)}: ${replacements} schema literal(s) -> ${target}\n`);
        totalReplacements += replacements;
      } else {
        mismatchedFiles += 1;
        process.stderr.write(
          `SCHEMA MISMATCH ${rel(file)}: ${replacements} literal(s) differ from ${target}\n`,
        );
      }
    }
  }
  if (sync) {
    process.stdout.write(
      `SCHEMA SYNC OK level=${target} filesUpdated=${mismatchedFiles} replacements=${totalReplacements}\n`,
    );
    return;
  }
  if (mismatchedFiles > 0) {
    process.stderr.write(
      `Schema literal check failed: ${mismatchedFiles} verifier script(s) reference ${[...mismatchedValues].join(", ")} instead of CURRENT_SCHEMA_LEVEL=${target}. Run: bun scripts/gate/bump-schema.ts --sync\n`,
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `SCHEMA LEVEL OK ${target} (sqlite=${levelInfo.sqlite}, postgres=${levelInfo.postgres}, verifiers=${verifierScripts().length})\n`,
  );
}

if (import.meta.main) main();
