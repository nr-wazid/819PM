#!/usr/bin/env bun
import { type ChildProcess, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  apiVersionResponseSchema,
  liveResponseSchema,
  readyResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const serverEntry = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));

function fail(message: string): never {
  process.stderr.write(`FAIL: ${message}\n`);
  process.exit(1);
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) {
    fail(message);
  }
}

function expectedMajorFromArgs(argv: string[]): number {
  const raw = argv.find((arg) => arg.startsWith("--expected-major="));
  if (!raw) {
    return 1;
  }
  const value = raw.slice("--expected-major=".length);
  const parsed = Number(value);
  check(Number.isInteger(parsed) && parsed > 0, `invalid --expected-major=${value}`);
  return parsed;
}

async function freePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    listener.once("error", rejectListen);
    listener.listen(0, "127.0.0.1", () => resolveListen());
  });
  const address = listener.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  await new Promise<void>((resolveClose, rejectClose) => {
    listener.close((error) => (error ? rejectClose(error) : resolveClose()));
  });
  check(port > 0, "could not allocate a local test port");
  return port;
}

function cleanBaseEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "production",
    BETTER_AUTH_SECRET: "k01-smoke-auth-secret-at-least-32-chars",
    INSTALL_CLAIM_TOKEN: "k01-smoke-claim-token",
    DB_DIALECT: "sqlite",
    SQLITE_PATH: `/tmp/opencode/k01-smoke-${process.pid}.sqlite`,
  };
  if (process.env.PATH) env.PATH = process.env.PATH;
  if (process.env.HOME) env.HOME = process.env.HOME;
  if (process.env.TMPDIR) env.TMPDIR = process.env.TMPDIR;
  return env;
}

interface Exited {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<Exited> {
  return new Promise((resolveExit, rejectExit) => {
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      rejectExit(new Error("process did not exit in time"));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      rejectExit(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolveExit({ code, signal, stdout, stderr });
    });
  });
}

async function expectStartupFailure(
  name: string,
  env: Record<string, string>,
  forbidden: string[] = [],
): Promise<void> {
  const child: ChildProcess = spawn(process.execPath, [serverEntry], {
    cwd: rootDir,
    env: { ...cleanBaseEnv(), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = await waitForExit(child, 10_000);
  check(exited.code !== 0, `${name}: server exited with code ${exited.code}`);
  const output = `${exited.stdout}\n${exited.stderr}`;
  check(output.includes("Startup configuration error:"), `${name}: missing clear startup error`);
  for (const value of forbidden) {
    check(!output.includes(value), `${name}: startup error echoed a supplied value`);
  }
  process.stdout.write(`PASS K01-2 startup failure (${name})\n`);
}

async function requestJson(path: string, baseUrl: string): Promise<Response> {
  return fetch(`${baseUrl}${path}`, { redirect: "manual" });
}

async function main(): Promise<void> {
  const expectedMajor = expectedMajorFromArgs(process.argv.slice(2));
  const smokeDbPath = `/tmp/opencode/k01-smoke-${process.pid}.sqlite`;
  for (const suffix of ["", "-wal", "-shm"]) rmSync(`${smokeDbPath}${suffix}`, { force: true });
  const smokeDb = openSqliteDatabase(smokeDbPath);
  await smokeDb.migrate();
  await bootstrapInstallation(smokeDb);
  await smokeDb.close();
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server: ChildProcess = spawn(process.execPath, [serverEntry], {
    cwd: rootDir,
    env: {
      ...cleanBaseEnv(),
      APP_URL: baseUrl,
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";
  server.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  server.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  try {
    const deadline = Date.now() + 30_000;
    let liveReady = false;
    while (Date.now() < deadline) {
      if (server.exitCode !== null) {
        fail(`production server exited early (${server.exitCode}): ${stderr || stdout}`);
      }
      try {
        const probe = await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) });
        if (probe.status === 200) {
          liveReady = true;
          break;
        }
      } catch {
        // Server is still starting.
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
    }
    check(liveReady, `production server did not become live: ${stderr || stdout}`);

    // K01-1: version contract from the real production process.
    const versionResponse = await requestJson("/api/v1/version", baseUrl);
    check(versionResponse.status === 200, `version status ${versionResponse.status}`);
    check(
      (versionResponse.headers.get("content-type") ?? "").startsWith("application/json"),
      "version content-type is not JSON",
    );
    const versionJson: unknown = await versionResponse.json();
    const parsedVersion = apiVersionResponseSchema.safeParse(versionJson);
    check(parsedVersion.success, `version body violates schema: ${JSON.stringify(versionJson)}`);
    check(
      parsedVersion.data.apiMajor === expectedMajor,
      `expected apiMajor ${expectedMajor} but received ${parsedVersion.data.apiMajor}`,
    );
    process.stdout.write(`PASS K01-1 production version contract {apiMajor:${expectedMajor}}\n`);

    // Probes are available on the same port.
    const live = await requestJson("/live", baseUrl);
    check(live.status === 200, `/live status ${live.status}`);
    check(live.headers.get("content-type")?.startsWith("application/json") === true, "/live JSON");
    check(liveResponseSchema.safeParse(await live.json()).success, "/live body schema");
    check(live.headers.get("cache-control") === "no-store", "/live cache-control");

    const ready = await requestJson("/ready", baseUrl);
    check(ready.status === 200, `/ready status ${ready.status}`);
    check(
      ready.headers.get("content-type")?.startsWith("application/json") === true,
      "/ready JSON",
    );
    check(readyResponseSchema.safeParse(await ready.json()).success, "/ready body schema");
    check(ready.headers.get("cache-control") === "no-store", "/ready cache-control");
    process.stdout.write("PASS K01-1 probes on the single web port\n");

    // K01-2: typed JSON 404 with matching trace id, not HTML.
    for (const path of ["/api/v1/not-a-route", "/api/v1/a/b/c"]) {
      const response = await requestJson(path, baseUrl);
      check(response.status === 404, `${path} status ${response.status}`);
      check(
        (response.headers.get("content-type") ?? "").startsWith("application/json"),
        `${path} content-type is not JSON`,
      );
      check(response.headers.get("cache-control") === "no-store", `${path} cache-control`);
      const traceHeader = response.headers.get("x-trace-id");
      const text = await response.text();
      check(!text.trimStart().startsWith("<"), `${path} returned HTML`);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        fail(`${path} body is not valid JSON`);
      }
      const parsed = apiErrorResponseSchema.safeParse(json);
      check(parsed.success, `${path} error body violates schema`);
      check(parsed.data.code === "NOT_FOUND", `${path} code ${parsed.data.code}`);
      check(parsed.data.retryable === false, `${path} retryable`);
      check(Boolean(traceHeader), `${path} missing trace header`);
      check(parsed.data.traceId === traceHeader, `${path} traceId does not match header`);
    }
    process.stdout.write("PASS K01-2 typed JSON 404 with matching trace id\n");
  } finally {
    if (server.exitCode === null) {
      server.kill("SIGTERM");
      await new Promise<void>((resolveStop) => {
        const timer = setTimeout(() => {
          if (server.exitCode === null) server.kill("SIGKILL");
          resolveStop();
        }, 3000);
        server.once("exit", () => {
          clearTimeout(timer);
          resolveStop();
        });
      });
    }
  }

  // K01-2: invalid configuration fails startup clearly and never echoes values.
  await expectStartupFailure("missing APP_URL", {});
  const secretMarker = "secret-marker-not-a-url";
  await expectStartupFailure("malformed APP_URL", { APP_URL: secretMarker }, [secretMarker]);
  await expectStartupFailure(
    "malformed PORT",
    {
      APP_URL: "http://localhost:3000",
      PORT: "not-a-port",
    },
    ["not-a-port"],
  );

  const probes: ChildProcess = spawn(process.execPath, [serverEntry], {
    cwd: rootDir,
    env: { ...cleanBaseEnv(), APP_URL: "ftp://example.test" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const probeResult = await waitForExit(probes, 10_000);
  const probeOutput = `${probeResult.stdout}\n${probeResult.stderr}`;
  check(probeResult.code !== 0, "ftp APP_URL should fail startup");
  check(probeOutput.includes("APP_URL"), "ftp APP_URL error must name APP_URL");
  check(!probeOutput.includes("ftp://example.test"), "startup error echoed APP_URL value");
  process.stdout.write("PASS K01-2 startup error omits supplied values\n");

  process.stdout.write("K01 smoke checks passed\n");
}

await main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  fail(message);
});
