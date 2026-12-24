#!/usr/bin/env bun
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, rel, sha256File } from "./lib";

const PROTECTED_FILES = [
  "AGENTS.md",
  "PRODUCT.md",
  "FEATURES.md",
  "DECISIONS.md",
  "ARCHITECTURE.md",
  "ROADMAP.md",
  "TASKS.md",
  "TECH_STACK.md",
  "VALIDATION.md",
  "CODEX_PROMPT.md",
  "README.md",
  "QUALITY.md",
  "specs/testing/baseline.json",
  "specs/testing/README.md",
  "specs/testing/packet.md",
  "specs/testing/perspectives.md",
  "specs/testing/field-checks.md",
  "specs/testing/journeys.md",
  "docs/operations/testing.md",
  "docs/operations/generation-2.md",
  "docs/operations/ui.md",
  ".opencode/opencode.jsonc",
  ".githooks/pre-commit",
];

const PROTECTED_DIRS = [
  "specs/modules",
  ".opencode/agents",
  ".opencode/instructions",
  "scripts/gate",
];

const MANIFEST_PATH = join(ROOT, "scripts/gate/protected.json");
const MANIFEST_EXCLUDED = new Set(["scripts/gate/protected.json"]);

function walk(directory: string, collected: string[]): void {
  const absolute = join(ROOT, directory);
  if (!existsSync(absolute)) return;
  for (const name of readdirSync(absolute).sort()) {
    const childRel = `${directory}/${name}`;
    if (MANIFEST_EXCLUDED.has(childRel)) continue;
    const childAbs = join(ROOT, childRel);
    if (statSync(childAbs).isDirectory()) walk(childRel, collected);
    else collected.push(childRel);
  }
}

export function protectedFileList(): string[] {
  const files = new Set<string>();
  for (const file of PROTECTED_FILES) {
    if (existsSync(join(ROOT, file))) files.add(file);
  }
  for (const dir of PROTECTED_DIRS) {
    const collected: string[] = [];
    walk(dir, collected);
    for (const file of collected) files.add(file);
  }
  return [...files].sort();
}

export function buildManifest(): Record<string, string> {
  const manifest: Record<string, string> = {};
  for (const file of protectedFileList()) manifest[file] = sha256File(join(ROOT, file));
  return manifest;
}

export interface ProtectedCheckResult {
  readonly ok: boolean;
  readonly violations: readonly string[];
  readonly manifestCount: number;
}

export function checkProtected(): ProtectedCheckResult {
  const violations: string[] = [];
  if (!existsSync(MANIFEST_PATH)) {
    return {
      ok: false,
      violations: ["Protected manifest scripts/gate/protected.json is missing."],
      manifestCount: 0,
    };
  }
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as Record<string, string>;
  for (const [file, expected] of Object.entries(manifest)) {
    const absolute = join(ROOT, file);
    if (!existsSync(absolute)) {
      violations.push(`Protected file deleted: ${file}`);
      continue;
    }
    const actual = sha256File(absolute);
    if (actual !== expected) violations.push(`Protected file modified: ${file}`);
  }
  for (const file of protectedFileList()) {
    if (!(file in manifest)) violations.push(`Unlisted file added under protected path: ${file}`);
  }
  return { ok: violations.length === 0, violations, manifestCount: Object.keys(manifest).length };
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.includes("--write")) {
    const manifest = buildManifest();
    writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    process.stdout.write(
      `Wrote ${rel(MANIFEST_PATH)} with ${Object.keys(manifest).length} protected files.\n`,
    );
    return;
  }
  if (args.includes("--list")) {
    for (const file of protectedFileList()) process.stdout.write(`${file}\n`);
    return;
  }
  const result = checkProtected();
  if (result.ok) {
    process.stdout.write(`PROTECTED OK (${result.manifestCount} files unchanged)\n`);
    return;
  }
  for (const violation of result.violations)
    process.stderr.write(`PROTECTED VIOLATION: ${violation}\n`);
  process.exitCode = 1;
}

if (import.meta.main) main();
