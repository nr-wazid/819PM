#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

interface Options {
  readonly concurrency: number;
  readonly outDir: string;
  readonly names: string[];
}

function parseArgs(argv: string[]): Options {
  let concurrency = 2;
  let outDir = "/tmp/opencode/verify-selected";
  const names: string[] = [];
  for (const arg of argv) {
    if (arg.startsWith("--concurrency=")) {
      const value = Number(arg.slice("--concurrency=".length));
      if (!Number.isSafeInteger(value) || value < 1 || value > 16) {
        throw new Error("--concurrency must be an integer between 1 and 16");
      }
      concurrency = value;
    } else if (arg.startsWith("--out=")) {
      outDir = arg.slice("--out=".length);
    } else if (arg === "--all") {
      // no-op: no names means all verifiers
    } else if (!arg.startsWith("--")) {
      names.push(...arg.split(",").filter((entry) => entry.length > 0));
    }
  }
  return { concurrency, outDir, names };
}

function discoverNames(): string[] {
  return readdirSync("scripts")
    .filter((name) => name.endsWith("-verify.ts"))
    .map((name) => name.slice(0, -"-verify.ts".length))
    .sort();
}

async function runOne(name: string, outDir: string): Promise<boolean> {
  const script = join("scripts", `${name}-verify.ts`);
  const logPath = join(outDir, `${name}.log`);
  const log = createWriteStream(logPath);
  const child = spawn(process.execPath, [script], {
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk: Buffer) => log.write(chunk));
  child.stderr?.on("data", (chunk: Buffer) => log.write(chunk));
  const code = await new Promise<number>((resolve) => {
    child.once("error", () => resolve(1));
    child.once("exit", (exitCode) => resolve(exitCode ?? 1));
  });
  await new Promise<void>((resolve) => log.end(() => resolve()));
  if (code !== 0) {
    process.stderr.write(`FAIL ${name} (log: ${logPath})\n`);
  }
  return code === 0;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const available = new Set(discoverNames());
  const names = options.names.length > 0 ? options.names : [...available].sort();
  const unknown = names.filter((name) => !available.has(name));
  if (unknown.length > 0) {
    throw new Error(`Unknown verifier(s): ${unknown.join(", ")}`);
  }
  mkdirSync(options.outDir, { recursive: true });
  const queue = [...names];
  let passed = 0;
  let failed = 0;
  const workers = Array.from({ length: Math.min(options.concurrency, queue.length) }, async () => {
    for (;;) {
      const name = queue.shift();
      if (!name) return;
      const ok = await runOne(name, options.outDir);
      if (ok) {
        passed += 1;
        process.stdout.write(`PASS ${name}\n`);
      } else {
        failed += 1;
      }
    }
  });
  await Promise.all(workers);
  process.stdout.write(
    `TOTAL=${names.length} PASS=${passed} FAIL=${failed} OUT=${options.outDir}\n`,
  );
  if (failed > 0) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
