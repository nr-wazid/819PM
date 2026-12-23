#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  localeResponseSchema,
  localizationFormatResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M08B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
interface Inspector {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path, { readonly: true });
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return db.query(s).all(...p) as T[];
    },
    async close() {
      db.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  return {
    async query<T>(s: string, p: unknown[] = []) {
      let index = 0;
      const converted = s.replaceAll("?", () => `$${++index}`);
      return (await pool.query(converted, p)).rows as T[];
    },
    async close() {
      await pool.end();
    },
  };
}
function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const values =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  return values
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => value.length > 0)
    .join("; ");
}
function _parseJson(value: unknown): unknown {
  if (
    typeof value === "string" &&
    (value.startsWith("{") || value.startsWith("[") || value.startsWith('"'))
  ) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}
async function freePort(): Promise<number> {
  const { createServer } = await import("node:net");
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => resolve());
  });
  const address = listener.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return port;
}
interface Server {
  baseUrl: string;
  stop(): Promise<void>;
}
async function startServer(env: Record<string, string>, port: number): Promise<Server> {
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      NODE_ENV: "production",
      APP_URL: `http://127.0.0.1:${port}`,
      PORT: String(port),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  let live = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited: ${stderr.slice(0, 500)}`);
    try {
      if ((await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) })).status === 200) {
        live = true;
        break;
      }
    } catch {
      // starting
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(live, `server not live: ${stderr.slice(0, 500)}`);
  return {
    baseUrl,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (child.exitCode === null) child.kill("SIGKILL");
          resolve();
        }, 4000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}
async function _runWorker(env: Record<string, string>): Promise<void> {
  const args = [WORKER_ENTRY, "--once", `--worker-id=verify-worker-${process.pid}`];
  if (env.DB_DIALECT === "postgres") {
    args.push("--dialect=postgres", `--database-url=${env.DATABASE_URL ?? ""}`);
  } else {
    args.push("--dialect=sqlite", `--path=${env.SQLITE_PATH ?? ""}`);
  }
  const child = spawn(process.execPath, args, {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      NODE_ENV: "production",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const exitCode = await new Promise<number>((resolve) => {
    child.once("exit", (code) => resolve(code ?? 1));
  });
  check(
    exitCode === 0,
    `worker failed (${exitCode}): ${stderr.slice(0, 500)} ${stdout.slice(-400)}`,
  );
}
async function req(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "manual",
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, response, text };
}
function expectError(
  result: { status: number; json: unknown; text: string },
  status: number,
  code: string,
): void {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
}
function _pageTree(title: string) {
  return {
    schemaVersion: 1,
    root: {
      id: "root",
      type: "page",
      props: { title },
      children: [
        {
          id: "sec-1",
          type: "section",
          props: { title: "Section" },
          children: [{ id: "card-1", type: "card", props: { title }, children: [] }],
        },
      ],
    },
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m08b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m08b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m08b_${process.pid}`;
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE "${name}"`);
    createdDatabases.push(name);
    const url = new URL(PG_ADMIN_URL);
    url.pathname = `/${name}`;
    const target = url.toString();
    const setup = openPostgresDatabase(target);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "postgres", DATABASE_URL: target };
    inspector = pgInspector(target);
  }
  const port = await freePort();
  const claimToken = `m08b-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m08b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  const server = await startServer(serverEnv, port);
  const base = server.baseUrl;
  try {
    const localizedPage = await req(base, "/localized");
    check(
      localizedPage.status === 200 && localizedPage.text.includes("Localized content"),
      "localized page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/localized"),
      "home localized link missing",
    );
    const ownerEmail = `owner-m08b-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    for (const tag of ["fr", "ar"]) {
      const save = await req(base, `/api/v1/locales/${tag}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { fallback: "en", enabled: true },
      });
      check(save.status === 200, `locale ${tag} failed: ${save.text}`);
      localeResponseSchema.parse(save.json);
    }

    const instant = 1767225600000;
    const formatQuery = (locale: string, overrides: Record<string, string> = {}) => {
      const params = new URLSearchParams({
        locale,
        minorAmount: "1234",
        currency: "USD",
        number: "9876543.21",
        instant: String(instant),
        visitorZone: "UTC",
        branchZone: "America/Chicago",
        ...overrides,
      });
      return `/api/v1/public/localization/format?${params.toString()}`;
    };
    const en = localizationFormatResponseSchema.parse((await req(base, formatQuery("en"))).json);
    check(
      en.locale === "en" &&
        en.direction === "ltr" &&
        en.money.minorAmount === 1234 &&
        en.money.currency === "USD" &&
        en.money.formatted.includes("12.34") &&
        en.number.value === 9876543.21 &&
        en.number.formatted === "9,876,543.21" &&
        en.instant.epochMs === instant &&
        en.instant.isoUtc === "2026-01-01T00:00:00.000Z" &&
        en.instant.visitorZone === "UTC" &&
        en.instant.branchZone === "America/Chicago" &&
        en.instant.visitor !== en.instant.branch &&
        en.instant.visitor.includes("2026") &&
        en.instant.branch.includes("2025") &&
        en.longTextSample.length > 150,
      `en formatting mismatch: ${JSON.stringify(en)}`,
    );
    const fr = localizationFormatResponseSchema.parse((await req(base, formatQuery("fr"))).json);
    check(
      fr.locale === "fr" &&
        fr.direction === "ltr" &&
        fr.money.minorAmount === en.money.minorAmount &&
        fr.money.currency === en.money.currency &&
        fr.money.formatted !== en.money.formatted &&
        fr.number.value === en.number.value &&
        fr.number.formatted !== en.number.formatted &&
        fr.instant.epochMs === en.instant.epochMs &&
        fr.instant.isoUtc === en.instant.isoUtc &&
        fr.instant.visitor !== fr.instant.branch,
      `fr locale switch preserved amount/instant mismatch: ${JSON.stringify(fr)}`,
    );
    const ar = localizationFormatResponseSchema.parse((await req(base, formatQuery("ar"))).json);
    check(
      ar.locale === "ar" &&
        ar.direction === "rtl" &&
        ar.money.minorAmount === 1234 &&
        ar.money.currency === "USD" &&
        ar.instant.epochMs === instant &&
        ar.instant.isoUtc === en.instant.isoUtc &&
        ar.money.formatted.length > 0,
      `ar RTL formatting mismatch: ${JSON.stringify(ar)}`,
    );
    const jpy = localizationFormatResponseSchema.parse(
      (await req(base, formatQuery("en", { minorAmount: "1234", currency: "JPY" }))).json,
    );
    check(
      jpy.money.currency === "JPY" &&
        jpy.money.minorAmount === 1234 &&
        jpy.money.formatted.includes("1,234") &&
        !jpy.money.formatted.includes("12.34"),
      `JPY minor digits mismatch: ${JSON.stringify(jpy.money)}`,
    );
    // Branch timezone defaults from active location when branchZone omitted.
    const locationSave = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Branch Format",
        zone: "America/New_York",
        address: { line1: "1 Time St", city: "Metro" },
      },
    });
    check(locationSave.status === 201, `location save failed: ${locationSave.text}`);
    const withoutBranchZone = localizationFormatResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/public/localization/format?locale=en&minorAmount=1234&currency=USD&number=1&instant=${instant}&visitorZone=UTC`,
        )
      ).json,
    );
    check(
      withoutBranchZone.instant.branchZone === "America/New_York" &&
        withoutBranchZone.instant.visitor !== withoutBranchZone.instant.branch,
      "branch timezone did not use active location",
    );

    expectError(await req(base, formatQuery("en", { currency: "usd" })), 400, "INVALID_REQUEST");
    expectError(
      await req(base, formatQuery("en", { visitorZone: "Not/AZone" })),
      400,
      "INVALID_REQUEST",
    );
    expectError(await req(base, formatQuery("en", { minorAmount: "12x" })), 400, "INVALID_REQUEST");
    expectError(await req(base, formatQuery("en", { instant: "-1" })), 400, "INVALID_REQUEST");
    expectError(await req(base, formatQuery("zz")), 400, "INVALID_REQUEST");
    pass(
      `M08.B ${dialect}: en/fr/ar formatting preserved minor amount USD 12.34 and instant iso/epoch; visitor vs branch zones differed; RTL ar, zero-decimal JPY and branch default zone verified; invalid currency/zone/number/instant/locale rejected`,
    );
    void inspector;
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M08.B checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // best effort
    }
  }
  await adminPool.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
  for (const path of cleanupPaths) {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
  }
}
