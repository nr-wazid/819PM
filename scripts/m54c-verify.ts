#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  extensionListResponseSchema,
  extensionResponseSchema,
  moduleListResponseSchema,
  moduleTransitionResponseSchema,
  thirdPartyModuleResponseSchema,
  thirdPartyModuleValidationResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M54C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson(value: unknown): Record<string, unknown> {
  return typeof value === "string"
    ? (JSON.parse(value) as Record<string, unknown>)
    : ((value ?? {}) as Record<string, unknown>);
}
function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const values =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  return values
    .map((v) => v.split(";")[0] ?? "")
    .filter((v) => v.length > 0)
    .join("; ");
}
interface Inspector {
  query<T>(sqlText: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const read = new Database(path, { readonly: true });
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return read.query(sqlText).all(...params) as T[];
    },
    async close() {
      read.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  const convert = (sqlText: string) => {
    let index = 0;
    return sqlText.replaceAll("?", () => `$${++index}`);
  };
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return (await pool.query(convert(sqlText), params)).rows as T[];
    },
    async close() {
      await pool.end();
    },
  };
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
    if (child.exitCode !== null) throw new Error(`server exited: ${stderr.slice(0, 400)}`);
    try {
      const probe = await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) });
      if (probe.status === 200) {
        live = true;
        break;
      }
    } catch {
      // starting
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(live, `server not live: ${stderr.slice(0, 400)}`);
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
  result: { status: number; json: unknown; response: Response; text: string },
  status: number,
  code: string,
) {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status}: ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
  check(result.response.headers.get("x-trace-id") === parsed.data.traceId, "trace mismatch");
  return parsed.data;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m54c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m54c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m54c_${process.pid}`;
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
  const claimToken = `m54c-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m54c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const ownerEmail = `owner-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const signIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(signIn.response);

    const fullManifest = {
      apiMajor: 1,
      key: "third-party-notes",
      version: "1.0.0",
      displayName: "Third Party Notes",
      description: "Third-party notes module with declared capabilities",
      scopes: ["content.read"],
      permissions: ["content.read"],
      routes: ["/api/v1/third-party-notes"],
      actions: ["third-party-notes.run"],
      searchRegistrations: ["third-party-notes.index"],
      jobs: ["third-party-notes.sync"],
    };
    const installExtension = async (
      manifest: Record<string, unknown>,
      trust: "trusted" | "untrusted",
      key: string,
    ) => {
      const response = await req(base, "/api/v1/developer/extensions/install", {
        method: "POST",
        cookie: ownerCookie,
        headers: {
          "x-sbp-intent": "developer.extension.install",
          "idempotency-key": key,
        },
        body: { manifest, trust },
      });
      check(response.status === 201, `extension install failed: ${response.text}`);
      return extensionResponseSchema.parse(response.json).extension;
    };
    const extFull = await installExtension(fullManifest, "trusted", `m54c-ext-full-${dialect}`);
    check(
      extFull.key === "third-party-notes" && extFull.trust === "trusted" && extFull.revision === 1,
      "trusted extension install mismatch",
    );
    const untrustedRejected = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": `m54c-ext-untrusted-${dialect}`,
      },
      body: {
        manifest: { ...fullManifest, key: "untrusted-ext" },
        trust: "untrusted",
      },
    });
    expectError(untrustedRejected, 400, "EXTENSION_INCOMPATIBLE");

    const configSchema = {
      type: "object",
      propertyMarker: "m54c-schema-marker",
    };
    const baseModule = {
      key: "third-party-notes",
      version: "1.0.0",
      requires: [{ key: "authorization", version: "1.0.0" }],
      provides: {
        routes: ["/api/v1/third-party-notes"],
        actions: ["third-party-notes.run"],
        searchRegistrations: ["third-party-notes.index"],
        jobs: ["third-party-notes.sync"],
      },
      configSchema,
    };
    const validate = async (body: Record<string, unknown>) => {
      const response = await req(base, "/api/v1/modules/third-party/validate", {
        method: "POST",
        cookie: ownerCookie,
        body,
      });
      check(response.status === 200, `validate failed: ${response.text}`);
      return thirdPartyModuleValidationResponseSchema.parse(response.json);
    };
    const validation = await validate({
      extensionKey: "third-party-notes",
      manifest: baseModule,
    });
    check(
      validation.valid === true &&
        validation.issues.length === 0 &&
        validation.capabilities.length === 4 &&
        validation.capabilities.some(
          (capability) =>
            capability.kind === "route" && capability.key === "/api/v1/third-party-notes",
        ) &&
        validation.capabilities.some(
          (capability) =>
            capability.kind === "search" && capability.key === "third-party-notes.index",
        ),
      `valid module validation mismatch: ${JSON.stringify(validation)}`,
    );
    const undeclaredValidation = await validate({
      extensionKey: "third-party-notes",
      manifest: {
        ...baseModule,
        provides: {
          ...baseModule.provides,
          routes: ["/api/v1/third-party-notes", "/api/v1/undeclared-route"],
        },
      },
    });
    check(
      undeclaredValidation.valid === false &&
        undeclaredValidation.issues.some(
          (issue) =>
            issue.code === "undeclared_capability" &&
            issue.kind === "route" &&
            issue.key === "/api/v1/undeclared-route",
        ),
      `undeclared validation mismatch: ${JSON.stringify(undeclaredValidation)}`,
    );
    const missingValidation = await validate({
      extensionKey: "missing-ext",
      manifest: {
        key: "missing-ext",
        version: "1.0.0",
        requires: [],
        provides: {},
      },
    });
    check(
      missingValidation.valid === false &&
        missingValidation.issues.some((issue) => issue.code === "extension_missing"),
      "missing extension validation mismatch",
    );
    const mismatchValidation = await validate({
      extensionKey: "third-party-notes",
      manifest: { ...baseModule, version: "9.9.9" },
    });
    check(
      mismatchValidation.valid === false &&
        mismatchValidation.issues.some((issue) => issue.code === "extension_version_mismatch"),
      "extension version mismatch validation missing",
    );
    pass(
      `M54.C ${dialect}: M60 validation accepted declared capabilities and reported undeclared/missing/mismatched manifests`,
    );

    const register = async (body: Record<string, unknown>) =>
      req(base, "/api/v1/modules/third-party", {
        method: "POST",
        cookie: ownerCookie,
        body,
      });
    expectError(
      await register({
        extensionKey: "third-party-notes",
        manifest: {
          ...baseModule,
          provides: { ...baseModule.provides, routes: ["/api/v1/evil"] },
        },
      }),
      409,
      "UNDECLARED_CAPABILITY",
    );
    expectError(
      await register({
        extensionKey: "third-party-notes",
        manifest: { ...baseModule, key: "other-key" },
      }),
      409,
      "EXTENSION_INCOMPATIBLE",
    );
    expectError(
      await register({
        extensionKey: "missing-ext",
        manifest: {
          key: "missing-ext",
          version: "1.0.0",
          requires: [],
          provides: {},
        },
      }),
      404,
      "EXTENSION_NOT_FOUND",
    );
    const noRowsAfterInvalid = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM manifest WHERE key IN ('third-party-notes', 'other-key', 'missing-ext')",
    );
    check(Number(noRowsAfterInvalid[0]?.count) === 0, "invalid registration created manifest rows");
    const validRegistration = await register({
      extensionKey: "third-party-notes",
      manifest: baseModule,
    });
    check(validRegistration.status === 201, `registration failed: ${validRegistration.text}`);
    const registered = thirdPartyModuleResponseSchema.parse(validRegistration.json).module;
    check(
      registered.key === "third-party-notes" &&
        registered.version === "1.0.0" &&
        registered.state === "inactive" &&
        registered.generation === 1 &&
        registered.requires.length === 1 &&
        registered.capabilities.length === 4 &&
        registered.provides.routes?.[0] === "/api/v1/third-party-notes",
      `registered module mismatch: ${JSON.stringify(registered)}`,
    );
    const manifestRow = await inspector.query<{
      source: string;
      extension_key: string;
      version: string;
    }>("SELECT source, extension_key, version FROM manifest WHERE key = 'third-party-notes'");
    check(
      manifestRow.length === 1 &&
        manifestRow[0]?.source === "third-party" &&
        manifestRow[0]?.extension_key === "third-party-notes" &&
        manifestRow[0]?.version === "1.0.0",
      `third-party manifest row mismatch: ${JSON.stringify(manifestRow)}`,
    );
    const activationRow = await inspector.query<{
      state: string;
      generation: number | string;
    }>("SELECT state, generation FROM activation WHERE key = 'third-party-notes'");
    check(
      activationRow[0]?.state === "inactive" && Number(activationRow[0]?.generation) === 1,
      "registered activation row mismatch",
    );
    const registeredAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'module.manifest_registered' AND target_key = 'module:third-party-notes'",
    );
    check(
      registeredAudit.length === 1 &&
        parseJson(registeredAudit[0]?.change).extensionKey === "third-party-notes" &&
        parseJson(registeredAudit[0]?.change).capabilityCount === 4,
      "module.manifest_registered audit mismatch",
    );
    const registeredEvent = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'module.manifest_registered' AND aggregate_id = 'third-party-notes'",
    );
    check(
      registeredEvent.length === 1 && parseJson(registeredEvent[0]?.payload).version === "1.0.0",
      "module.manifest_registered outbox mismatch",
    );
    expectError(
      await register({ extensionKey: "third-party-notes", manifest: baseModule }),
      409,
      "MODULE_ALREADY_EXISTS",
    );
    const duplicateAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'module.manifest_registered'",
    );
    check(Number(duplicateAudit[0]?.count) === 1, "duplicate registration wrote audit");
    pass(
      `M54.C ${dialect}: undeclared/mismatched/missing registrations rejected; valid manifest stored inactive as third-party with audit/outbox`,
    );

    // Replace extension manifest without declaring the route -> activation must refuse.
    const brokenManifest = {
      apiMajor: 1,
      key: "third-party-notes",
      version: "1.0.0",
      displayName: "Third Party Notes",
      description: "Third-party notes module without declared route",
      scopes: ["content.read"],
      permissions: ["content.read"],
      actions: ["third-party-notes.run"],
      searchRegistrations: ["third-party-notes.index"],
      jobs: ["third-party-notes.sync"],
    };
    await installExtension(brokenManifest, "trusted", `m54c-ext-broken-${dialect}`);
    const rejectedActivation = await req(base, "/api/v1/modules/third-party-notes/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 1 },
    });
    const activationError = expectError(rejectedActivation, 409, "UNDECLARED_CAPABILITY");
    check(
      activationError.message.includes("route") &&
        activationError.message.includes("/api/v1/third-party-notes"),
      `activation rejection detail missing: ${activationError.message}`,
    );
    const activationAfterReject = await inspector.query<{
      state: string;
      generation: number | string;
    }>("SELECT state, generation FROM activation WHERE key = 'third-party-notes'");
    const transitionsAfterReject = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM transition WHERE key = 'third-party-notes'",
    );
    const moduleAuditAfterReject = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'module.transition' AND target_key = 'module:third-party-notes'",
    );
    const moduleEventsAfterReject = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'module.changed' AND aggregate_id = 'third-party-notes'",
    );
    const listAfterReject = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    const notesAfterReject = listAfterReject.modules.find((mod) => mod.key === "third-party-notes");
    check(
      activationAfterReject[0]?.state === "inactive" &&
        Number(activationAfterReject[0]?.generation) === 1 &&
        Number(transitionsAfterReject[0]?.count) === 0 &&
        Number(moduleAuditAfterReject[0]?.count) === 0 &&
        Number(moduleEventsAfterReject[0]?.count) === 0 &&
        notesAfterReject?.source === "third-party" &&
        notesAfterReject.extensionKey === "third-party-notes" &&
        listAfterReject.registeredRoutes.includes("/api/v1/third-party-notes") === false,
      "rejected activation changed state/registry/events",
    );
    pass(
      `M54.C ${dialect}: undeclared route capability rejected activation with no state transition, routes or audit/outbox change`,
    );

    // Restore declarations, activate, disable, replace, reject re-enable, restore and re-enable.
    const restored = await installExtension(
      fullManifest,
      "trusted",
      `m54c-ext-restored-${dialect}`,
    );
    check(restored.revision === 3, "restored extension revision mismatch");
    const activate = await req(base, "/api/v1/modules/third-party-notes/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 1 },
    });
    check(activate.status === 200, `activate failed: ${activate.text}`);
    const activated = moduleTransitionResponseSchema.parse(activate.json);
    check(activated.state === "active" && activated.generation === 2, "activate mismatch");
    const activeList = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    const activeNotes = activeList.modules.find((mod) => mod.key === "third-party-notes");
    check(
      activeNotes?.activation.state === "active" &&
        activeNotes.activation.generation === 2 &&
        activeNotes.source === "third-party" &&
        activeList.registeredRoutes.filter((route) => route === "/api/v1/third-party-notes")
          .length === 1 &&
        activeList.registeredSearch.filter((entry) => entry === "third-party-notes.index")
          .length === 1,
      "active module registry mismatch",
    );
    const transitionStages = await inspector.query<{ stage: string }>(
      "SELECT stage FROM transition WHERE key = 'third-party-notes' ORDER BY generation, stage",
    );
    check(
      transitionStages.some((row) => row.stage === "prepare") &&
        transitionStages.some((row) => row.stage === "activate"),
      "activation transition stages missing",
    );
    const disable = await req(base, "/api/v1/modules/third-party-notes/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "inactive", generation: 2 },
    });
    check(disable.status === 200, `disable failed: ${disable.text}`);
    check(
      moduleTransitionResponseSchema.parse(disable.json).generation === 3,
      "disable gen mismatch",
    );
    await installExtension(brokenManifest, "trusted", `m54c-ext-broken2-${dialect}`);
    expectError(
      await req(base, "/api/v1/modules/third-party-notes/transition", {
        method: "POST",
        cookie: ownerCookie,
        body: { target: "active", generation: 3 },
      }),
      409,
      "UNDECLARED_CAPABILITY",
    );
    await installExtension(fullManifest, "trusted", `m54c-ext-restored2-${dialect}`);
    const reactivate = await req(base, "/api/v1/modules/third-party-notes/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 3 },
    });
    check(reactivate.status === 200, `reactivate failed: ${reactivate.text}`);
    check(
      moduleTransitionResponseSchema.parse(reactivate.json).generation === 4,
      "reactivate generation mismatch",
    );
    pass(
      `M54.C ${dialect}: restored declarations activated module once; second declaration removal rejected re-enable; restore re-enabled at generation 4`,
    );

    // Auto-activated dependency must also pass M60 validation before any change commits.
    const childManifest = {
      apiMajor: 1,
      key: "third-party-child",
      version: "1.0.0",
      displayName: "Third Party Child",
      scopes: ["content.read"],
      permissions: ["content.read"],
    };
    await installExtension(childManifest, "trusted", `m54c-ext-child-${dialect}`);
    const childModuleManifest = {
      key: "third-party-child",
      version: "1.0.0",
      requires: [{ key: "third-party-notes", version: "1.0.0" }],
      provides: {},
      configSchema: { type: "object" },
    };
    const childValidation = await validate({
      extensionKey: "third-party-child",
      manifest: childModuleManifest,
    });
    check(childValidation.valid === true, "child validation failed");
    const childRegister = await register({
      extensionKey: "third-party-child",
      manifest: childModuleManifest,
    });
    check(childRegister.status === 201, `child register failed: ${childRegister.text}`);
    const disableNotes = await req(base, "/api/v1/modules/third-party-notes/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "inactive", generation: 4 },
    });
    check(disableNotes.status === 200, `disable notes before child failed: ${disableNotes.text}`);
    await installExtension(brokenManifest, "trusted", `m54c-ext-broken3-${dialect}`);
    const childBlocked = await req(base, "/api/v1/modules/third-party-child/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 1 },
    });
    const childBlockedError = expectError(childBlocked, 409, "UNDECLARED_CAPABILITY");
    check(
      childBlockedError.message.includes("/api/v1/third-party-notes"),
      "child activation rejection did not name dependency capability",
    );
    const afterChildBlocked = await inspector.query<{
      key: string;
      state: string;
      generation: number | string;
    }>(
      "SELECT key, state, generation FROM activation WHERE key IN ('third-party-notes', 'third-party-child') ORDER BY key",
    );
    const blockedMap = new Map(
      afterChildBlocked.map((row) => [
        row.key,
        { state: row.state, generation: Number(row.generation) },
      ]),
    );
    check(
      blockedMap.get("third-party-notes")?.state === "inactive" &&
        blockedMap.get("third-party-notes")?.generation === 5 &&
        blockedMap.get("third-party-child")?.state === "inactive" &&
        blockedMap.get("third-party-child")?.generation === 1,
      `auto-dependency rejection partially activated modules: ${JSON.stringify(afterChildBlocked)}`,
    );
    const blockedTransitions = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM transition WHERE key = 'third-party-child'",
    );
    check(Number(blockedTransitions[0]?.count) === 0, "blocked child left transition stages");
    await installExtension(fullManifest, "trusted", `m54c-ext-final-${dialect}`);
    const childActivate = await req(base, "/api/v1/modules/third-party-child/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 1 },
    });
    check(childActivate.status === 200, `child activate failed: ${childActivate.text}`);
    const childActivated = moduleTransitionResponseSchema.parse(childActivate.json);
    check(
      childActivated.state === "active" && childActivated.generation === 2,
      "child activation response mismatch",
    );
    const dependencyList = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    const notesAfterChild = dependencyList.modules.find((mod) => mod.key === "third-party-notes");
    const childAfter = dependencyList.modules.find((mod) => mod.key === "third-party-child");
    check(
      notesAfterChild?.activation.state === "active" &&
        notesAfterChild.activation.generation === 6 &&
        childAfter?.activation.state === "active" &&
        childAfter.activation.generation === 2 &&
        dependencyList.registeredRoutes.filter((route) => route === "/api/v1/third-party-notes")
          .length === 1,
      `auto-dependency activation mismatch: ${JSON.stringify({ notesAfterChild, childAfter })}`,
    );
    pass(
      `M54.C ${dialect}: invalid auto-activated dependency blocked child activation atomically; restored declarations activated dependency and child once`,
    );

    // Audit/outbox redaction and counts.
    const moduleAudits = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'module.%'",
    );
    const auditText = moduleAudits
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      moduleAudits.some((row) => row.action === "module.manifest_registered") &&
        moduleAudits.some((row) => row.action === "module.transition") &&
        !auditText.includes("m54c-schema-marker") &&
        !auditText.includes("/api/v1/third-party-notes") &&
        !auditText.includes("third-party-notes.run"),
      `module audit redaction/content mismatch: ${auditText}`,
    );
    const moduleRows = await inspector.query<{
      key: string;
      source: string;
      extension_key: string;
    }>("SELECT key, source, extension_key FROM manifest WHERE source = 'third-party' ORDER BY key");
    check(
      moduleRows.length === 2 &&
        moduleRows[0]?.key === "third-party-child" &&
        moduleRows[0]?.extension_key === "third-party-child" &&
        moduleRows[1]?.key === "third-party-notes" &&
        moduleRows[1]?.extension_key === "third-party-notes",
      `third-party manifest rows mismatch: ${JSON.stringify(moduleRows)}`,
    );
    const events = await inspector.query<{ event_type: string; count: number | string }>(
      "SELECT event_type, COUNT(*) AS count FROM outbox WHERE event_type IN ('module.manifest_registered', 'module.changed') GROUP BY event_type ORDER BY event_type",
    );
    const eventMap = new Map(events.map((row) => [row.event_type, Number(row.count)]));
    check(
      eventMap.get("module.manifest_registered") === 2 && eventMap.get("module.changed") === 6,
      `module outbox counts mismatch: ${JSON.stringify(events)}`,
    );
    pass(`M54.C ${dialect}: third-party sources, redacted audit and outbox event counts verified`);

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedModules = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    const reloadedNotes = reloadedModules.modules.find((mod) => mod.key === "third-party-notes");
    const reloadedChild = reloadedModules.modules.find((mod) => mod.key === "third-party-child");
    const reloadedExtensions = extensionListResponseSchema.parse(
      (await req(base, "/api/v1/developer/extensions", { cookie: ownerCookie })).json,
    );
    check(
      reloadedNotes?.activation.state === "active" &&
        reloadedNotes.activation.generation === 6 &&
        reloadedNotes.source === "third-party" &&
        reloadedChild?.activation.state === "active" &&
        reloadedChild.activation.generation === 2 &&
        reloadedModules.registeredRoutes.filter((route) => route === "/api/v1/third-party-notes")
          .length === 1 &&
        reloadedModules.registeredSearch.filter((entry) => entry === "third-party-notes.index")
          .length === 1 &&
        reloadedExtensions.extensions.some(
          (extension) => extension.key === "third-party-notes" && extension.trust === "trusted",
        ) &&
        reloadedExtensions.extensions.some((extension) => extension.key === "third-party-child"),
      "third-party modules/extensions did not persist after restart",
    );
    pass(
      `M54.C ${dialect}: third-party manifests, extension registry, active generations and single route/search registrations persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M54.C checks passed\n");
} catch (error) {
  const message =
    error instanceof Error
      ? `${error.stack ?? error.message} ${JSON.stringify((error as { issues?: unknown }).issues ?? null)}`
      : String(error);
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
