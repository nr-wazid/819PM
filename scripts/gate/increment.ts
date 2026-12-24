#!/usr/bin/env bun
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CommandResult,
  evidenceDir,
  evidenceMd,
  git,
  headSha,
  loadBaseline,
  lowerId,
  normId,
  printCommandSummary,
  ROOT,
  runLogged,
  workspaceChanges,
  workspaceFingerprint,
} from "./lib";
import { checkProtected } from "./protected";

interface SelectedVerifier {
  readonly name: string;
  readonly reasons: readonly string[];
}

interface Options {
  readonly id: string;
  readonly role: "builder" | "verifier";
  readonly milestone: boolean;
  readonly concurrency: number;
  readonly extra: string[];
}

function parseArgs(argv: string[]): Options {
  let id = "";
  let role: "builder" | "verifier" = "builder";
  let milestone = false;
  let concurrency = 4;
  const extra: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    const next = (): string => {
      index += 1;
      return argv[index] ?? "";
    };
    if (arg === "--id") {
      id = next();
    } else if (arg.startsWith("--id=")) {
      id = arg.slice("--id=".length);
    } else if (arg === "--role") {
      const value = next();
      if (value !== "builder" && value !== "verifier")
        throw new Error("--role must be builder or verifier");
      role = value;
    } else if (arg.startsWith("--role=")) {
      const value = arg.slice("--role=".length);
      if (value !== "builder" && value !== "verifier")
        throw new Error("--role must be builder or verifier");
      role = value;
    } else if (arg === "--milestone") {
      milestone = true;
    } else if (arg === "--concurrency") {
      concurrency = Number(next());
    } else if (arg.startsWith("--concurrency=")) {
      concurrency = Number(arg.slice("--concurrency=".length));
    } else if (arg === "--with") {
      extra.push(
        ...next()
          .split(",")
          .filter((entry) => entry.length > 0),
      );
    } else if (arg.startsWith("--with=")) {
      extra.push(
        ...arg
          .slice("--with=".length)
          .split(",")
          .filter((entry) => entry.length > 0),
      );
    } else if (!arg.startsWith("--") && id === "") {
      id = arg;
    }
  }
  if (!id)
    throw new Error(
      "Usage: bun scripts/gate/increment.ts --id <Mxx.y|UI.n> [--role builder|verifier] [--milestone] [--concurrency=4] [--with=verifier,...]",
    );
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw new Error("--concurrency must be an integer between 1 and 8");
  }
  return { id, role, milestone, concurrency, extra };
}

function discoverVerifiers(): string[] {
  return readdirSync(join(ROOT, "scripts"))
    .filter((name) => name.endsWith("-verify.ts"))
    .map((name) => name.slice(0, -"-verify.ts".length))
    .sort();
}

interface DiffReview {
  readonly failures: string[];
  readonly warnings: string[];
  readonly modifiedExistingVerifiers: string[];
  readonly schemaBumpOnlyVerifiers: string[];
}

const FORBIDDEN_ADDED_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "@ts-ignore", regex: /@ts-ignore/ },
  { label: "@ts-expect-error", regex: /@ts-expect-error/ },
  { label: "as any", regex: /\bas\s+any\b/ },
  { label: "biome-ignore", regex: /biome-ignore/ },
  { label: "skipped/focused test", regex: /\b(?:it|test|describe)\.(?:skip|only)\(|\.skip\(/ },
];

function isSchemaLiteralLine(line: string): boolean {
  return (
    /schema/i.test(line) && /(schema_level\)?|schema(?: level)?)\s*(?:===?|=)?\s*\d+/i.test(line)
  );
}

function reviewChanges(): DiffReview {
  const failures: string[] = [];
  const warnings: string[] = [];
  const modifiedExistingVerifiers: string[] = [];
  const schemaBumpOnlyVerifiers: string[] = [];
  const changes = workspaceChanges();

  for (const change of changes) {
    if (change.path.startsWith("specs/testing/evidence/")) continue;
    const deleted = change.status.includes("D");
    const untracked = change.status.trim() === "??";
    if (
      deleted &&
      (/^scripts\/.*-verify\.ts$/.test(change.path) || /\.test\.ts$/.test(change.path))
    ) {
      failures.push(`Deleted existing test/verifier: ${change.path}`);
      continue;
    }
    if (
      !untracked &&
      !change.status.startsWith("A") &&
      /^scripts\/.*-verify\.ts$/.test(change.path)
    ) {
      const diff = git(["diff", "HEAD", "-U0", "--", change.path]).stdout;
      const changedLines = diff
        .split("\n")
        .filter(
          (line) =>
            (line.startsWith("+") || line.startsWith("-")) &&
            !line.startsWith("+++") &&
            !line.startsWith("---"),
        )
        .map((line) => line.slice(1));
      const nonSchemaLines = changedLines.filter((line) => !isSchemaLiteralLine(line));
      if (nonSchemaLines.length === 0) {
        schemaBumpOnlyVerifiers.push(change.path);
      } else {
        modifiedExistingVerifiers.push(change.path);
        warnings.push(`Existing verifier modified (requires verifier scrutiny): ${change.path}`);
      }
    }
    if (!/\.(ts|tsx|js|mjs|cjs)$/.test(change.path)) continue;
    if (change.path.startsWith(".opencode/") || change.path.startsWith("scripts/gate/")) continue;
    const addedLines: Array<{ line: number; text: string }> = [];
    if (untracked) {
      const lines = readFileSync(join(ROOT, change.path), "utf8").split(/\r?\n/);
      for (const [index, text] of lines.entries()) addedLines.push({ line: index + 1, text });
    } else {
      const diff = git(["diff", "HEAD", "-U0", "--", change.path]).stdout;
      let currentLine = 0;
      for (const raw of diff.split("\n")) {
        const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
        if (hunk) {
          currentLine = Number(hunk[1]);
          continue;
        }
        if (raw.startsWith("+") && !raw.startsWith("+++")) {
          addedLines.push({ line: currentLine, text: raw.slice(1) });
          currentLine += 1;
        }
      }
    }
    for (const added of addedLines) {
      for (const pattern of FORBIDDEN_ADDED_PATTERNS) {
        if (pattern.regex.test(added.text)) {
          failures.push(
            `Forbidden added pattern (${pattern.label}) in ${change.path}:${added.line}`,
          );
        }
      }
    }
  }
  return { failures, warnings, modifiedExistingVerifiers, schemaBumpOnlyVerifiers };
}

function selectVerifiers(input: {
  readonly lower: string;
  readonly changedCodePaths: readonly string[];
  readonly milestone: boolean;
  readonly extra: readonly string[];
  readonly modifiedExistingVerifiers: readonly string[];
}): { selected: SelectedVerifier[]; missingSliceVerifier: boolean } {
  const available = new Set(discoverVerifiers());
  const reasons = new Map<string, Set<string>>();
  const add = (name: string, reason: string): void => {
    if (!available.has(name)) return;
    const set = reasons.get(name) ?? new Set<string>();
    set.add(reason);
    reasons.set(name, set);
  };

  if (input.milestone) {
    for (const name of available) add(name, "milestone full sweep");
  }
  if (available.has(input.lower)) add(input.lower, "slice verifier");
  else if (!input.milestone) {
    return { selected: [], missingSliceVerifier: true };
  }

  const paths = input.changedCodePaths;
  const has = (prefix: string): boolean => paths.some((path) => path.startsWith(prefix));
  if (has("packages/permissions/") || has("packages/contracts/") || has("apps/web/src/http/")) {
    add("m50", "permissions/contracts/http boundary changed");
  }
  if (has("packages/database/") || has("packages/contracts/")) {
    add("m58a", "schema/backup baseline boundary changed");
  }
  if (has("packages/database/")) {
    add("k02", "database layer changed");
    add("k03", "worker/database foundation changed");
  }
  if (has("apps/worker/")) add("k03", "worker runtime changed");
  if (
    has("apps/web/src/http/") ||
    has("apps/web/src/runtime.ts") ||
    has("apps/web/src/booking") ||
    has("apps/web/src/documents/") ||
    has("apps/web/src/quotes/") ||
    has("apps/web/src/orders/") ||
    has("apps/web/src/payments/") ||
    has("packages/database/")
  ) {
    add("e2e-critical", "critical journey boundary changed");
  }
  for (const verifierPath of input.modifiedExistingVerifiers) {
    const name = verifierPath.replace(/^scripts\//, "").replace(/-verify\.ts$/, "");
    add(name, "existing verifier modified (must pass)");
  }
  for (const name of input.extra) add(name, "explicitly requested");

  const selected = [...reasons.entries()]
    .map(([name, set]) => ({ name, reasons: [...set].sort() }))
    .sort((left, right) => left.name.localeCompare(right.name));
  return { selected, missingSliceVerifier: false };
}

async function runVerifiers(
  selected: readonly SelectedVerifier[],
  logDir: string,
  concurrency: number,
): Promise<CommandResult[]> {
  const queue = [...selected];
  const results: CommandResult[] = [];
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (;;) {
      const next = queue.shift();
      if (!next) return;
      const script = join("scripts", `${next.name}-verify.ts`);
      const result = runLogged({
        name: `verify:${next.name}`,
        bin: process.execPath,
        args: [script],
        display: `bun ${script}`,
        logPath: join(logDir, `${next.name}.log`),
      });
      results.push(result);
      printCommandSummary(result);
    }
  });
  await Promise.all(workers);
  return results.sort((left, right) => left.name.localeCompare(right.name));
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const normalized = normId(options.id);
  const lower = lowerId(options.id);
  const entries = loadBaseline();
  const isUiWorkstream = /^UI\.\d+$/.test(options.id);
  const entry = entries.find((candidate) => candidate.id === options.id);
  if (!entry && !isUiWorkstream) throw new Error(`Unknown increment ID: ${options.id}`);
  const dir = evidenceDir(options.id);
  const logDir = options.role === "verifier" ? join(dir, "verified") : dir;
  mkdirSync(logDir, { recursive: true });

  const protectedResult = checkProtected();
  const review = reviewChanges();
  const changes = workspaceChanges();
  const changedCodePaths = changes
    .map((change) => change.path)
    .filter((path) => !path.startsWith("specs/testing/evidence/"));
  const selection = selectVerifiers({
    lower,
    changedCodePaths,
    milestone: options.milestone,
    extra: options.extra,
    modifiedExistingVerifiers: review.modifiedExistingVerifiers,
  });

  const failures: string[] = [];
  const warnings: string[] = [...review.warnings];
  if (!protectedResult.ok)
    failures.push(...protectedResult.violations.map((v) => `Protected: ${v}`));
  if (selection.missingSliceVerifier)
    failures.push(`Slice verifier script scripts/${lower}-verify.ts is missing`);
  if (!existsSync(evidenceMd(options.id)))
    warnings.push(`Evidence markdown not found yet: specs/testing/evidence/${normalized}.md`);
  failures.push(...review.failures);

  const fingerprint = workspaceFingerprint();
  const commands: CommandResult[] = [];
  const skippedVerifiers: string[] = [];
  const extraNotes: Record<string, unknown> = {};

  if (protectedResult.ok && !selection.missingSliceVerifier) {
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
    ];
    for (const item of fast) {
      const result = runLogged({
        name: item.name,
        bin: process.execPath,
        args: item.args,
        display: item.display,
        logPath: join(logDir, `${lower}-${item.name}.log`),
      });
      commands.push(result);
      printCommandSummary(result);
    }
    const databaseChanged = changedCodePaths.some((path) => path.startsWith("packages/database/"));
    if (databaseChanged || options.milestone) {
      const parity = runLogged({
        name: "parity",
        bin: process.execPath,
        args: ["scripts/gate/parity.ts"],
        display: "bun scripts/gate/parity.ts",
        logPath: join(logDir, `${lower}-parity.log`),
      });
      commands.push(parity);
      printCommandSummary(parity);
    } else {
      extraNotes.parity = "skipped (no packages/database change)";
    }
    const fastFailed = commands.some((command) => command.exitCode !== 0);
    if (fastFailed) {
      skippedVerifiers.push(...selection.selected.map((item) => item.name));
      failures.push("Fast checks failed; verifiers were not executed.");
    } else {
      const verifierResults = await runVerifiers(selection.selected, logDir, options.concurrency);
      commands.push(...verifierResults);
      for (const result of verifierResults) {
        if (result.exitCode !== 0) failures.push(`Verifier failed: ${result.name}`);
      }
    }
  } else {
    failures.push("Gate prerequisites failed; commands were not executed.");
  }

  for (const command of commands) {
    if (command.exitCode !== 0)
      failures.push(
        `Command failed: ${command.name} (exit ${command.exitCode}, log ${command.log})`,
      );
  }

  const verdict = failures.length === 0 ? "PASS" : "FAIL";
  const resultPath =
    options.role === "verifier" ? join(dir, "verify-result.json") : join(dir, "gate-result.json");
  const payload = {
    role: options.role,
    incrementId: options.id,
    timestamp: new Date().toISOString(),
    head: headSha(),
    fingerprint,
    verdict,
    failures,
    warnings,
    changedFiles: changes.map((change) => ({
      status: change.status.trim() || "??",
      path: change.path,
    })),
    schemaBumpOnlyVerifiers: review.schemaBumpOnlyVerifiers,
    modifiedExistingVerifiers: review.modifiedExistingVerifiers,
    protectedOk: protectedResult.ok,
    selectedVerifiers: selection.selected,
    skippedVerifiers,
    commands: commands.map((command) => ({
      name: command.name,
      command: command.command,
      exitCode: command.exitCode,
      durationMs: command.durationMs,
      log: command.log,
      sha256: command.sha256,
      passLines: command.passLines,
    })),
    notes: extraNotes,
  };
  writeFileSync(resultPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  process.stdout.write(
    `\nGATE ${options.role.toUpperCase()} ${options.id}: ${verdict} (exit ${verdict === "PASS" ? 0 : 1})\n`,
  );
  process.stdout.write(`  fingerprint=${fingerprint}\n`);
  process.stdout.write(`  result=${resultPath.replace(`${ROOT}/`, "")}\n`);
  if (selection.selected.length > 0) {
    process.stdout.write(
      `  selected=${selection.selected.map((item) => `${item.name}[${item.reasons.join("; ")}]`).join(", ")}\n`,
    );
  }
  for (const failure of failures) process.stdout.write(`  FAILURE: ${failure}\n`);
  for (const warning of warnings) process.stdout.write(`  WARNING: ${warning}\n`);
  if (verdict !== "PASS") process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`GATE ERROR: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
