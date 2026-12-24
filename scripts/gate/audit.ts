#!/usr/bin/env bun
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CommandResult,
  headSha,
  printCommandSummary,
  ROOT,
  runLogged,
  workspaceFingerprint,
} from "./lib";
import { checkProtected } from "./protected";
import { buildQueue } from "./queue";

interface Options {
  readonly label: string;
  readonly concurrency: number;
}

function parseArgs(argv: string[]): Options {
  let label = "";
  let concurrency = 6;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--label") {
      index += 1;
      label = argv[index] ?? "";
    } else if (arg.startsWith("--label=")) {
      label = arg.slice("--label=".length);
    } else if (arg === "--concurrency") {
      index += 1;
      concurrency = Number(argv[index] ?? "6");
    } else if (arg.startsWith("--concurrency=")) {
      concurrency = Number(arg.slice("--concurrency=".length));
    }
  }
  if (!label) throw new Error("Usage: bun scripts/gate/audit.ts --label <label> [--concurrency=6]");
  if (!/^[A-Za-z0-9_-]+$/.test(label))
    throw new Error("--label must contain only letters, digits, dashes or underscores");
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw new Error("--concurrency must be an integer between 1 and 8");
  }
  return { label, concurrency };
}

function discoverVerifiers(): string[] {
  return readdirSync(join(ROOT, "scripts"))
    .filter((name) => name.endsWith("-verify.ts"))
    .map((name) => name.slice(0, -"-verify.ts".length))
    .sort();
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const startedAt = new Date().toISOString();
  const auditDir = join(ROOT, "specs/testing/evidence/AUDITS", options.label);
  mkdirSync(auditDir, { recursive: true });
  const failures: string[] = [];
  const commands: CommandResult[] = [];

  const protectedResult = checkProtected();
  if (!protectedResult.ok)
    failures.push(...protectedResult.violations.map((violation) => `Protected: ${violation}`));

  const fast: Array<{ name: string; args: string[]; display: string }> = [
    { name: "lint", args: ["run", "lint"], display: "bun run lint" },
    { name: "typecheck", args: ["run", "typecheck"], display: "bun run typecheck" },
    { name: "unit", args: ["run", "test"], display: "bun run test" },
    { name: "build", args: ["run", "build"], display: "bun run build" },
    { name: "smoke", args: ["run", "smoke"], display: "bun run smoke" },
    {
      name: "schema-level",
      args: ["scripts/gate/bump-schema.ts", "--check"],
      display: "bun scripts/gate/bump-schema.ts --check",
    },
    { name: "parity", args: ["scripts/gate/parity.ts"], display: "bun scripts/gate/parity.ts" },
  ];
  for (const item of fast) {
    const result = runLogged({
      name: item.name,
      bin: process.execPath,
      args: item.args,
      display: item.display,
      logPath: join(auditDir, `${item.name}.log`),
    });
    commands.push(result);
    printCommandSummary(result);
    if (result.exitCode !== 0) failures.push(`Command failed: ${item.name}`);
  }
  const fastFailed = commands.some((command) => command.exitCode !== 0);
  const verifierNames = discoverVerifiers();
  let passed = 0;
  let failed = 0;
  if (fastFailed) {
    failures.push("Fast/static checks failed; verifiers were not executed.");
  } else {
    const queue = [...verifierNames];
    const workers = Array.from(
      { length: Math.min(options.concurrency, queue.length) },
      async () => {
        for (;;) {
          const name = queue.shift();
          if (!name) return;
          const script = join("scripts", `${name}-verify.ts`);
          const result = runLogged({
            name: `verify:${name}`,
            bin: process.execPath,
            args: [script],
            display: `bun ${script}`,
            logPath: join(auditDir, `${name}.log`),
          });
          commands.push(result);
          printCommandSummary(result);
          if (result.exitCode === 0) passed += 1;
          else {
            failed += 1;
            failures.push(`Verifier failed: ${name}`);
          }
        }
      },
    );
    await Promise.all(workers);
  }

  const verdict = failures.length === 0 ? "PASS" : "FAIL";
  const summary = buildQueue();
  const completedPhases = summary.phases
    .filter((phase) => phase.complete)
    .map((phase) => phase.phase);
  const record = {
    label: options.label,
    head: headSha(),
    startedAt,
    finishedAt: new Date().toISOString(),
    fingerprint: workspaceFingerprint(),
    verdict,
    failures,
    protectedOk: protectedResult.ok,
    passed,
    failed,
    total: verifierNames.length,
    gen2VerifiedCount: summary.gen2Completed,
    completedPhases,
    commands: commands.map((command) => ({
      name: command.name,
      command: command.command,
      exitCode: command.exitCode,
      durationMs: command.durationMs,
      log: command.log,
      sha256: command.sha256,
      passLines: command.passLines,
    })),
  };
  writeFileSync(
    join(auditDir, "sweep-result.json"),
    `${JSON.stringify(record, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(
    join(ROOT, "specs/testing/evidence/AUDITS/latest.json"),
    `${JSON.stringify(
      {
        label: record.label,
        head: record.head,
        timestamp: record.finishedAt,
        verdict: record.verdict,
        gen2VerifiedCount: record.gen2VerifiedCount,
        completedPhases: record.completedPhases,
        failures: record.failures,
        passed: record.passed,
        total: record.total,
        parity:
          record.commands.find((command) => command.name === "parity")?.exitCode === 0
            ? "ok"
            : "fail",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  process.stdout.write(
    `\nAUDIT ${options.label}: ${verdict} (verifiers ${passed}/${verifierNames.length} passed, ${failed} failed; failures ${failures.length})\n`,
  );
  if (verdict !== "PASS") process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`AUDIT ERROR: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
