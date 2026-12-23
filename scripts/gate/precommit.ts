#!/usr/bin/env bun
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { ROOT, readHeadlineIds } from "./lib";
import { checkProtected } from "./protected";

function gitStagedFiles(): string[] {
  const result = spawnSync("git", ["diff", "--cached", "--name-status", "-z"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const parts = (result.stdout ?? "").split("\0").filter((entry) => entry.length > 0);
  const files: Array<{ status: string; path: string }> = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    files.push({ status: parts[index] ?? "", path: parts[index + 1] ?? "" });
  }
  return files.map((entry) => `${entry.status} ${entry.path}`);
}

function stagedPaths(): Array<{ status: string; path: string }> {
  return gitStagedFiles().map((entry) => ({ status: entry.slice(0, 1), path: entry.slice(2) }));
}

const FORBIDDEN: Array<{ label: string; regex: RegExp }> = [
  { label: "@ts-ignore", regex: /@ts-ignore/ },
  { label: "@ts-expect-error", regex: /@ts-expect-error/ },
  { label: "as any", regex: /\bas\s+any\b/ },
  { label: "biome-ignore", regex: /biome-ignore/ },
  { label: "skipped/focused test", regex: /\b(?:it|test|describe)\.(?:skip|only)\(|\.skip\(/ },
];

function main(): void {
  const errors: string[] = [];
  const warnings: string[] = [];
  const protectedResult = checkProtected();
  if (!protectedResult.ok) errors.push(...protectedResult.violations.map((v) => `Protected: ${v}`));

  const staged = stagedPaths();
  for (const file of staged) {
    if (
      file.status === "D" &&
      (/^scripts\/.*-verify\.ts$/.test(file.path) || /\.test\.ts$/.test(file.path))
    ) {
      errors.push(`Staged deletion of existing test/verifier: ${file.path}`);
    }
    if (
      file.status === "M" &&
      (/^scripts\/.*-verify\.ts$/.test(file.path) || /\.test\.ts$/.test(file.path))
    ) {
      warnings.push(`Existing test/verifier modified: ${file.path}`);
    }
  }

  const diff =
    spawnSync("git", ["diff", "--cached", "-U0", "--", "."], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
    }).stdout ?? "";
  let currentFile = "";
  let currentLine = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("+++ b/")) {
      currentFile = raw.slice(6);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (hunk) {
      currentLine = Number(hunk[1]);
      continue;
    }
    if (!raw.startsWith("+") || raw.startsWith("+++")) continue;
    const text = raw.slice(1);
    const scanned =
      /\.(ts|tsx|js|mjs|cjs)$/.test(currentFile) &&
      !currentFile.startsWith(".opencode/") &&
      !currentFile.startsWith("scripts/gate/");
    if (scanned) {
      for (const pattern of FORBIDDEN) {
        if (pattern.regex.test(text)) {
          errors.push(
            `Forbidden added pattern (${pattern.label}) in ${currentFile}:${currentLine}`,
          );
        }
      }
    }
    currentLine += 1;
  }

  const schemaCheck = spawnSync(process.execPath, ["scripts/gate/bump-schema.ts", "--check"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if ((schemaCheck.status ?? 1) !== 0) {
    errors.push(`Schema-level check failed: ${(schemaCheck.stderr || schemaCheck.stdout).trim()}`);
  }

  const evidenceIds = new Set<string>();
  for (const file of staged) {
    if (!/^specs\/testing\/evidence\/[^/]+\.md$/.test(file.path)) continue;
    if (file.path.includes("/AUDITS/")) continue;
    try {
      const ids = readHeadlineIds(join(ROOT, file.path));
      for (const id of ids) evidenceIds.add(id);
    } catch {
      warnings.push(`Could not read staged evidence markdown: ${file.path}`);
    }
  }
  for (const id of [...evidenceIds].sort()) {
    const check = spawnSync(process.execPath, ["scripts/gate/evidence.ts", "--id", id], {
      cwd: ROOT,
      encoding: "utf8",
    });
    if ((check.status ?? 1) !== 0) {
      errors.push(`Evidence check failed for ${id}: ${(check.stderr || check.stdout).trim()}`);
    }
  }

  for (const warning of warnings) process.stderr.write(`PRECOMMIT WARNING: ${warning}\n`);
  if (errors.length > 0) {
    for (const error of errors) process.stderr.write(`PRECOMMIT BLOCKED: ${error}\n`);
    process.stderr.write(
      "Commit rejected by scripts/gate/precommit.ts (do not bypass with --no-verify).\n",
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `PRECOMMIT OK protected=${protectedResult.manifestCount} evidence=${evidenceIds.size}\n`,
  );
}

if (import.meta.main) main();
