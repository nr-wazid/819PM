import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));

export interface IncrementEntry {
  readonly id: string;
  readonly requires: readonly string[];
  readonly outcome: string;
  readonly moduleId: string;
  readonly moduleName: string;
  readonly source: string;
  readonly phase: number;
  readonly orderIndex: number;
}

interface BaselineIncrement {
  readonly id: string;
  readonly requires?: string[];
  readonly outcome?: string;
}

interface BaselineModule {
  readonly module: string;
  readonly name: string;
  readonly source: string;
  readonly first_phase: number;
  readonly increments: BaselineIncrement[];
}

interface BaselineFile {
  readonly modules: BaselineModule[];
}

export function loadBaseline(): IncrementEntry[] {
  const raw = JSON.parse(
    readFileSync(join(ROOT, "specs/testing/baseline.json"), "utf8"),
  ) as BaselineFile;
  const entries: IncrementEntry[] = [];
  let orderIndex = 0;
  for (const module of raw.modules) {
    for (const increment of module.increments ?? []) {
      entries.push({
        id: increment.id,
        requires: increment.requires ?? [],
        outcome: increment.outcome ?? "",
        moduleId: module.module,
        moduleName: module.name,
        source: module.source,
        phase: module.first_phase,
        orderIndex,
      });
      orderIndex += 1;
    }
  }
  return entries;
}

export function normId(id: string): string {
  return id.replaceAll(".", "");
}

export function lowerId(id: string): string {
  return normId(id).toLowerCase();
}

export function evidenceDir(id: string): string {
  return join(ROOT, "specs/testing/evidence", normId(id));
}

export function evidenceMd(id: string): string {
  return join(ROOT, "specs/testing/evidence", `${normId(id)}.md`);
}

export function rel(path: string): string {
  return relative(ROOT, path).replaceAll("\\", "/");
}

export function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function sha256File(path: string): string {
  return sha256(readFileSync(path));
}

export function readHeadlineIds(mdPath: string): string[] {
  if (!existsSync(mdPath)) return [];
  const firstLine = readFileSync(mdPath, "utf8").split(/\r?\n/, 1)[0] ?? "";
  return [...firstLine.matchAll(/M\d+(?:\.[A-Z])?|UI\.\d+/g)].map((match) => match[0]);
}

export interface LegacyEvidence {
  readonly md: string;
  readonly ids: readonly string[];
  readonly hasPassClaim: boolean;
}

export function listLegacyEvidence(): LegacyEvidence[] {
  const evidenceRoot = join(ROOT, "specs/testing/evidence");
  if (!existsSync(evidenceRoot)) return [];
  return readdirSync(evidenceRoot)
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) => {
      const md = join(evidenceRoot, name);
      const content = readFileSync(md, "utf8");
      return {
        md: name,
        ids: readHeadlineIds(md),
        hasPassClaim: /\bPASS\b/.test(content),
      };
    });
}

export interface Gen2Result {
  readonly role?: string;
  readonly incrementId?: string;
  readonly verdict?: string;
  readonly fingerprint?: string;
  readonly head?: string;
  readonly timestamp?: string;
  readonly failures?: readonly string[];
  readonly commands?: ReadonlyArray<{
    readonly name: string;
    readonly command: string;
    readonly exitCode: number;
    readonly passLines?: number;
    readonly log?: string;
  }>;
}

export function readGen2Result(id: string, file = "verify-result.json"): Gen2Result | null {
  const path = join(evidenceDir(id), file);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Gen2Result;
  } catch {
    return null;
  }
}

export type CompletionKind = "gen2" | "legacy" | "incomplete";

export interface IncrementStatus {
  readonly id: string;
  readonly status: CompletionKind;
  readonly legacyMd?: string;
  readonly gen2Verdict?: string;
}

export function computeStatus(): {
  entries: IncrementEntry[];
  statuses: Map<string, IncrementStatus>;
} {
  const entries = loadBaseline();
  const legacy = listLegacyEvidence();
  const legacyByIncrement = new Map<string, string>();
  for (const ev of legacy) {
    if (!ev.hasPassClaim) continue;
    for (const id of ev.ids) legacyByIncrement.set(id, ev.md);
  }
  const statuses = new Map<string, IncrementStatus>();
  for (const entry of entries) {
    const gen2 = readGen2Result(entry.id, "verify-result.json");
    const gen2Committed =
      git(["cat-file", "-e", `HEAD:specs/testing/evidence/${normId(entry.id)}/verify-result.json`])
        .status === 0;
    if (gen2Committed && gen2?.verdict === "PASS" && existsSync(evidenceMd(entry.id))) {
      statuses.set(entry.id, { id: entry.id, status: "gen2", gen2Verdict: gen2.verdict });
      continue;
    }
    const legacyMd = legacyByIncrement.get(entry.id);
    if (legacyMd) {
      statuses.set(entry.id, { id: entry.id, status: "legacy", legacyMd });
      continue;
    }
    statuses.set(entry.id, { id: entry.id, status: "incomplete" });
  }
  return { entries, statuses };
}

export function prerequisiteComplete(id: string, completed: Set<string>): boolean {
  if (completed.has(id)) return true;
  if (id.startsWith("K")) {
    const dir = join(ROOT, "specs/testing/evidence", id);
    return existsSync(dir);
  }
  return false;
}

export function isReady(entry: IncrementEntry, completed: Set<string>): boolean {
  if (completed.has(entry.id)) return false;
  return entry.requires.every((req) => prerequisiteComplete(req, completed));
}

export function completedSet(statuses: Map<string, IncrementStatus>): Set<string> {
  const set = new Set<string>();
  for (const [id, status] of statuses) if (status.status !== "incomplete") set.add(id);
  return set;
}

export interface WorkspaceChange {
  readonly status: string;
  readonly path: string;
}

export function git(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

export function headSha(): string {
  return git(["rev-parse", "HEAD"]).stdout.trim();
}

export function workspaceChanges(): WorkspaceChange[] {
  const result = spawnSync("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const raw = result.stdout ?? "";
  const parts = raw.split("\0").filter((entry) => entry.length > 0);
  const changes: WorkspaceChange[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const entry = parts[index] ?? "";
    if (entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const path = entry.slice(3);
    changes.push({ status, path });
    if (status.includes("R") || status.includes("C")) {
      const original = parts[index + 1];
      if (original) {
        changes.push({ status: "D ", path: original });
        index += 1;
      }
    }
  }
  return changes.sort((left, right) => left.path.localeCompare(right.path));
}

export function isEvidenceOutputPath(path: string): boolean {
  return (
    path.startsWith("specs/testing/evidence/") && /^specs\/testing\/evidence\/[^/]+\//.test(path)
  );
}

/**
 * Fingerprint of the code/spec workspace state (everything except generated evidence-directory
 * artifacts). Evidence markdown files are included so claims are bound to the verified state.
 */
export function workspaceFingerprint(): string {
  const paths = new Set(
    workspaceChanges()
      .map((change) => change.path)
      .filter((path) => !isEvidenceOutputPath(path)),
  );
  const entries: string[] = [];
  for (const path of [...paths].sort()) {
    const absolute = join(ROOT, path);
    let content = "MISSING";
    if (existsSync(absolute)) {
      try {
        if (statSync(absolute).isFile()) content = sha256File(absolute);
        else content = "DIRECTORY";
      } catch {
        content = "UNREADABLE";
      }
    }
    entries.push(`${path}:${content}`);
  }
  return sha256([`head:${headSha()}`, ...entries].join("\n"));
}

export interface CommandResult {
  readonly name: string;
  readonly command: string;
  readonly exitCode: number;
  readonly durationMs: number;
  readonly log: string;
  readonly sha256: string;
  readonly passLines: number;
  readonly outputTail: string;
}

export function runLogged(input: {
  readonly name: string;
  readonly bin: string;
  readonly args: readonly string[];
  readonly display: string;
  readonly logPath: string;
}): CommandResult {
  mkdirSync(dirname(input.logPath), { recursive: true });
  const started = Date.now();
  const result = spawnSync(input.bin, [...input.args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
  });
  const durationMs = Date.now() - started;
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  const combined = `${stdout}${stderr.length > 0 ? `${stdout.endsWith("\n") ? "" : "\n"}${stderr}` : ""}`;
  writeFileSync(input.logPath, combined, "utf8");
  const passLines = stdout.split(/\r?\n/).filter((line) => line.startsWith("PASS ")).length;
  return {
    name: input.name,
    command: input.display,
    exitCode: result.status ?? 1,
    durationMs,
    log: rel(input.logPath),
    sha256: sha256(combined),
    passLines,
    outputTail: combined.slice(-2000),
  };
}

export function printCommandSummary(result: CommandResult): void {
  process.stdout.write(
    `${result.exitCode === 0 ? "OK  " : "FAIL"} ${result.name} exit=${result.exitCode} passLines=${result.passLines} (${(result.durationMs / 1000).toFixed(1)}s) log=${result.log}\n`,
  );
}

export function readSchemaLevel(): number {
  const sqliteDir = join(ROOT, "packages/database/src/migrations/sqlite");
  const postgresDir = join(ROOT, "packages/database/src/migrations/postgres");
  const sqliteCount = readdirSync(sqliteDir).filter((name) => name.endsWith(".sql")).length;
  const postgresCount = readdirSync(postgresDir).filter((name) => name.endsWith(".sql")).length;
  const migrationsTs = readFileSync(join(ROOT, "packages/database/src/migrations.ts"), "utf8");
  const match = /CURRENT_SCHEMA_LEVEL\s*=\s*(\d+)/.exec(migrationsTs);
  const declared = match ? Number(match[1]) : Number.NaN;
  return sqliteCount === postgresCount && sqliteCount === declared ? declared : Number.NaN;
}
