#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  evidenceDir,
  evidenceMd,
  lowerId,
  normId,
  ROOT,
  readGen2Result,
  workspaceFingerprint,
} from "./lib";
import { checkProtected } from "./protected";

function parseUnitCounts(log: string): { files: number | null; tests: number | null } {
  const files = /Test Files\s+(\d+)\s+passed/.exec(log);
  const tests = /Tests\s+(\d+)\s+passed/.exec(log);
  return { files: files ? Number(files[1]) : null, tests: tests ? Number(tests[1]) : null };
}

function parsePassMentions(md: string): number[] {
  const candidates = new Set<number>();
  for (const line of md.split(/\r?\n/)) {
    if (!/PASS/i.test(line)) continue;
    if (!/lines?|total|per dialect/i.test(line)) continue;
    for (const match of line.matchAll(/\b(\d+)\b/g)) candidates.add(Number(match[1]));
  }
  return [...candidates].sort((a, b) => a - b);
}

function main(): void {
  const args = process.argv.slice(2);
  const id =
    args.find((arg) => !arg.startsWith("--")) ??
    args.find((arg) => arg.startsWith("--id="))?.slice(5) ??
    "";
  if (!id) {
    process.stderr.write("Usage: bun scripts/gate/evidence.ts --id <Mxx.y>\n");
    process.exitCode = 1;
    return;
  }
  const issues: string[] = [];
  const warnings: string[] = [];
  const mdPath = evidenceMd(id);
  if (!existsSync(mdPath)) {
    process.stderr.write(`EVIDENCE FAIL ${id}: ${mdPath.replace(`${ROOT}/`, "")} is missing\n`);
    process.exitCode = 1;
    return;
  }
  const md = readFileSync(mdPath, "utf8");
  for (const marker of [
    "Assignment",
    "Outcome",
    "Scope",
    "Excluded",
    "Checks",
    "After execution",
    "Status:",
    "Static/unit",
    "Verification",
    "Gaps",
  ]) {
    if (!md.includes(marker))
      issues.push(`Evidence markdown is missing required section/field: ${marker}`);
  }
  if (!/self-review/i.test(md))
    issues.push("Evidence status must state that it is self-review/local proof only");

  const protectedResult = checkProtected();
  if (!protectedResult.ok) issues.push(...protectedResult.violations.map((v) => `Protected: ${v}`));

  const dir = evidenceDir(id);
  const builderResult = readGen2Result(id, "gate-result.json");
  const verifyResult = readGen2Result(id, "verify-result.json");
  if (!builderResult)
    issues.push("Builder gate-result.json is missing; run bun scripts/gate/increment.ts --id <ID>");
  else if (builderResult.verdict !== "PASS")
    issues.push("Builder gate-result.json verdict is not PASS");

  if (!verifyResult) {
    issues.push(
      "Independent verifier verify-result.json is missing; verifier must run bun scripts/gate/increment.ts --id <ID> --role verifier",
    );
  } else {
    if (verifyResult.verdict !== "PASS")
      issues.push("Verifier verify-result.json verdict is not PASS");
    const current = workspaceFingerprint();
    if (verifyResult.fingerprint !== current) {
      issues.push(
        `Workspace fingerprint changed after verifier gate (verified=${verifyResult.fingerprint}, current=${current}); re-run the verifier gate on the final workspace`,
      );
    }
    const lower = lowerId(id);
    const commands = verifyResult.commands ?? [];
    const sliceVerify = commands.find((command) => command.name === `verify:${lower}`);
    if (!sliceVerify) issues.push(`Verifier result has no verify:${lower} command`);
    else if (sliceVerify.exitCode !== 0)
      issues.push(`Verifier slice command failed with exit ${sliceVerify.exitCode}`);
    else {
      const passLines = sliceVerify.passLines ?? 0;
      if (passLines < 1) issues.push(`Verifier slice command logged 0 PASS lines`);
      const mentions = parsePassMentions(md);
      if (mentions.length === 0) {
        warnings.push(
          "Evidence markdown does not state explicit PASS line counts; verifier should confirm manually",
        );
      } else if (
        !mentions.some((n) => n === passLines || n * 2 === passLines || n === passLines * 2)
      ) {
        issues.push(
          `Evidence PASS-line claims (${mentions.join(", ")}) do not match fresh verifier log (${passLines} PASS lines)`,
        );
      }
    }
    const unitCommand = commands.find((command) => command.name === "unit");
    if (unitCommand && unitCommand.log) {
      const unitLog = readFileSync(join(ROOT, unitCommand.log), "utf8");
      const counts = parseUnitCounts(unitLog);
      const mdCounts =
        /\*\*(\d+)\s+files?\s*\/\s*(\d+)\s+tests?\*\*|(\d+)\s+files?\s*\/\s*(\d+)\s+tests?/i.exec(
          md,
        );
      if (mdCounts && counts.files !== null && counts.tests !== null) {
        const mdFiles = Number(mdCounts[1] ?? mdCounts[3]);
        const mdTests = Number(mdCounts[2] ?? mdCounts[4]);
        if (mdFiles !== counts.files || mdTests !== counts.tests) {
          issues.push(
            `Evidence unit counts (${mdFiles} files / ${mdTests} tests) do not match fresh unit log (${counts.files} files / ${counts.tests} tests)`,
          );
        }
      }
    }
    const schemaCommand = commands.find((command) => command.name === "schema-level");
    if (schemaCommand?.log) {
      const schemaLog = readFileSync(join(ROOT, schemaCommand.log), "utf8");
      const levelMatch = /SCHEMA LEVEL OK (\d+)/.exec(schemaLog);
      if (levelMatch) {
        const level = Number(levelMatch[1]);
        for (const mention of md.matchAll(/schema(?: level)?\s+(\d+)\b/gi)) {
          if (Number(mention[1]) !== level) {
            issues.push(
              `Evidence mentions schema ${mention[1]} but fresh schema level is ${level}`,
            );
          }
        }
      }
    }
  }
  if (warnings.length > 0) {
    for (const warning of warnings) process.stdout.write(`EVIDENCE WARNING ${id}: ${warning}\n`);
  }
  if (issues.length > 0) {
    for (const issue of issues) process.stderr.write(`EVIDENCE FAIL ${id}: ${issue}\n`);
    process.exitCode = 1;
    return;
  }
  const verify = readGen2Result(id, "verify-result.json");
  const slice = verify?.commands?.find((command) => command.name === `verify:${lowerId(id)}`);
  process.stdout.write(
    `EVIDENCE OK ${id}: markdown=${normId(id)}.md, fresh verify PASS (${slice?.passLines ?? 0} PASS lines), fingerprint=${verify?.fingerprint?.slice(0, 12)}\n`,
  );
  if (id && dir.length === 0) process.stdout.write("");
}

main();
