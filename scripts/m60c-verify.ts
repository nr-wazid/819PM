#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  developerSdkResponseSchema,
  extensionPreviewResponseSchema,
  extensionResponseSchema,
  thirdPartyModuleResponseSchema,
  thirdPartyModuleValidationResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M60C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : value;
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
  const convert = (s: string) => {
    let i = 0;
    return s.replaceAll("?", () => `$${++i}`);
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
function setCookies(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
}
function cookieHeader(response: Response): string {
  return setCookies(response)
    .map((raw) => raw.split(";")[0] ?? "")
    .filter((pair) => pair.length > 0)
    .join("; ");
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
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(
    result.status === status && parsed.success && parsed.data.code === code,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m60c-"));
const cleanupPaths: string[] = [];
let databaseCounter = 0;

interface DbFixture {
  env: Record<string, string>;
  inspector: Inspector;
  handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
}
async function createDb(dialect: "sqlite" | "postgres"): Promise<DbFixture> {
  databaseCounter += 1;
  if (dialect === "sqlite") {
    const path = join(workDir, `m60c-${databaseCounter}.sqlite`);
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: sqliteInspector(path),
      handle: openSqliteDatabase(path),
    };
  }
  const name = `svc_m60c_${process.pid}_${databaseCounter}`;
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
  return {
    env: { DB_DIALECT: "postgres", DATABASE_URL: target },
    inspector: pgInspector(target),
    handle: openPostgresDatabase(target),
  };
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const port = await freePort();
  const server = await startServer(
    {
      ...db.env,
      BETTER_AUTH_SECRET: `m60c-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m60c-claim-${dialect}-${process.pid}`,
      ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: `owner-m60c-${dialect}@example.test`,
        credential: PASSWORD,
        claimProof: `m60c-claim-${dialect}-${process.pid}`,
      },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: `owner-m60c-${dialect}@example.test`, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    const noDevSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `nodev-m60c-${dialect}@example.test`, password: PASSWORD, name: "No Dev" },
    });
    check(noDevSignUp.status === 200, `no-dev signup failed: ${noDevSignUp.text}`);
    const noDevCookie = cookieHeader(noDevSignUp.response);

    const developerPage = await req(base, "/admin/developer");
    check(
      developerPage.status === 200 && developerPage.text.includes("SDK contracts"),
      `developer admin SDK heading missing: ${developerPage.status}`,
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/developer"),
      "developer nav link missing",
    );
    expectError(await req(base, "/api/v1/developer/sdk"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/developer/sdk", { cookie: noDevCookie }),
      403,
      "FORBIDDEN",
    );
    const sdkResponse = await req(base, "/api/v1/developer/sdk", { cookie: ownerCookie });
    check(sdkResponse.status === 200, `SDK fetch failed: ${sdkResponse.text}`);
    const sdk = developerSdkResponseSchema.parse(sdkResponse.json);
    const expectedKinds = [
      "component",
      "route",
      "adminPage",
      "widget",
      "action",
      "provider",
      "permission",
      "subscriber",
    ];
    check(
      sdk.contractVersion === "1.0.0" &&
        sdk.apiMajor === 1 &&
        expectedKinds.every((kind) => sdk.kinds.includes(kind as never)) &&
        expectedKinds.every((kind) => {
          const contract = sdk.contracts[kind as keyof typeof sdk.contracts];
          return (
            contract !== undefined &&
            contract.schema.type === "object" &&
            Array.isArray(contract.schema.required) &&
            contract.example.kind === kind
          );
        }) &&
        sdk.installed.length === 0 &&
        sdk.rules.trustedRequiredForRegistrations === true &&
        sdk.rules.undeclaredRegistrationsRejected === true &&
        sdk.rules.partialInstallRollback === true,
      `SDK contracts mismatch: ${JSON.stringify(sdk)}`,
    );
    const opsRaw = await req(base, "/api/v1/developer/operations", { cookie: ownerCookie });
    check(opsRaw.status === 200, `operations failed: ${opsRaw.text}`);
    const opsBody = opsRaw.json as { operations: Array<{ id: string; responseSchema: unknown }> };
    check(
      opsBody.operations.some(
        (operation) =>
          operation.id === "developer.sdk" &&
          JSON.stringify(operation.responseSchema).includes("installed"),
      ),
      "developer.sdk explorer operation missing",
    );
    pass(
      `M60.C-1 ${dialect}: SDK endpoint and explorer published JSON-schema contracts for all eight registration kinds with developer.inspect authorization`,
    );

    const extensionKey = `sdk-ext-${dialect}`;
    const fullManifest = {
      apiMajor: 1,
      key: extensionKey,
      version: "1.0.0",
      displayName: "SDK Extension",
      description: "Declares SDK registration kinds",
      scopes: ["content.read"],
      permissions: ["content.read", "sdk.publish"],
      routes: ["/api/v1/sdk-example"],
      actions: ["sdk-example.run"],
      searchRegistrations: ["sdk-example.index"],
      jobs: ["sdk-example.sync"],
      components: ["sdk-example.hero", "sdk-example.card"],
      adminPages: ["/admin/sdk-example"],
      widgets: ["sdk-example.widget"],
      providers: ["sdk-example.provider"],
      subscribers: ["sdk-example.subscriber"],
    };
    const preview = await req(base, "/api/v1/developer/extensions/preview", {
      method: "POST",
      cookie: ownerCookie,
      body: { manifest: fullManifest, trust: "trusted" },
    });
    check(preview.status === 200, `valid preview failed: ${preview.text}`);
    const previewBody = extensionPreviewResponseSchema.parse(preview.json);
    check(
      previewBody.compatible === true &&
        previewBody.issues.length === 0 &&
        previewBody.changes.routeCount === 1 &&
        previewBody.changes.jobCount === 1 &&
        previewBody.changes.componentCount === 2 &&
        previewBody.changes.adminPageCount === 1 &&
        previewBody.changes.widgetCount === 1 &&
        previewBody.changes.actionCount === 1 &&
        previewBody.changes.providerCount === 1 &&
        previewBody.changes.permissionCount === 2 &&
        previewBody.changes.subscriberCount === 1 &&
        previewBody.changes.registrationCount === 10 &&
        previewBody.changes.declarative === false,
      `preview declaration counts mismatch: ${JSON.stringify(previewBody)}`,
    );
    const install = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": `m60c-install-${dialect}`,
      },
      body: { manifest: fullManifest, trust: "trusted" },
    });
    check(install.status === 201, `full extension install failed: ${install.text}`);
    const installedExtension = extensionResponseSchema.parse(install.json).extension;
    check(
      installedExtension.key === extensionKey &&
        installedExtension.manifest.components?.length === 2 &&
        installedExtension.manifest.adminPages?.[0] === "/admin/sdk-example" &&
        installedExtension.manifest.widgets?.[0] === "sdk-example.widget" &&
        installedExtension.manifest.providers?.[0] === "sdk-example.provider" &&
        installedExtension.manifest.subscribers?.[0] === "sdk-example.subscriber",
      `installed manifest declarations mismatch: ${JSON.stringify(installedExtension)}`,
    );
    const auditRows = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'extension.installed' AND target_key = ?",
      [`extension:${extensionKey}`],
    );
    check(
      auditRows.length === 1 &&
        (parseJson(auditRows[0]?.change) as Record<string, unknown>).componentCount === 2 &&
        (parseJson(auditRows[0]?.change) as Record<string, unknown>).registrationCount === 10,
      "extension install audit declaration counts mismatch",
    );
    const sdkAfter = developerSdkResponseSchema.parse(
      (await req(base, "/api/v1/developer/sdk", { cookie: ownerCookie })).json,
    );
    const installedSdk = sdkAfter.installed.find((entry) => entry.extensionKey === extensionKey);
    check(
      installedSdk?.version === "1.0.0" &&
        installedSdk.trust === "trusted" &&
        installedSdk.declarations.components.join(",") === "sdk-example.hero,sdk-example.card" &&
        installedSdk.declarations.routes[0] === "/api/v1/sdk-example" &&
        installedSdk.declarations.adminPages[0] === "/admin/sdk-example" &&
        installedSdk.declarations.widgets[0] === "sdk-example.widget" &&
        installedSdk.declarations.actions[0] === "sdk-example.run" &&
        installedSdk.declarations.providers[0] === "sdk-example.provider" &&
        installedSdk.declarations.permissions.join(",") === "content.read,sdk.publish" &&
        installedSdk.declarations.subscribers[0] === "sdk-example.subscriber",
      `SDK installed declarations mismatch: ${JSON.stringify(installedSdk)}`,
    );
    pass(
      `M60.C-2 ${dialect}: trusted extension declarations installed atomically and published in SDK installed declarations with counts-only audit`,
    );

    const dupManifest = { ...fullManifest, key: `dup-ext-${dialect}`, components: ["dup", "dup"] };
    const dupPreview = await req(base, "/api/v1/developer/extensions/preview", {
      method: "POST",
      cookie: ownerCookie,
      body: { manifest: dupManifest, trust: "trusted" },
    });
    check(dupPreview.status === 200, `duplicate preview failed: ${dupPreview.text}`);
    const dupPreviewBody = extensionPreviewResponseSchema.parse(dupPreview.json);
    check(
      dupPreviewBody.compatible === false &&
        dupPreviewBody.issues.some(
          (issue) =>
            issue.code === "registration_duplicate" && issue.field === "manifest.components[1]",
        ),
      `duplicate declaration preview mismatch: ${JSON.stringify(dupPreviewBody)}`,
    );
    expectError(
      await req(base, "/api/v1/developer/extensions/install", {
        method: "POST",
        cookie: ownerCookie,
        headers: {
          "x-sbp-intent": "developer.extension.install",
          "idempotency-key": `m60c-dup-${dialect}`,
        },
        body: { manifest: dupManifest, trust: "trusted" },
      }),
      400,
      "EXTENSION_INCOMPATIBLE",
    );
    const dupUntrustedManifest = {
      apiMajor: 1,
      key: `untrusted-ext-${dialect}`,
      version: "1.0.0",
      displayName: "Untrusted Extension",
      scopes: ["content.read"],
      permissions: ["content.read"],
      components: ["untrusted.component"],
    };
    const untrustedPreview = await req(base, "/api/v1/developer/extensions/preview", {
      method: "POST",
      cookie: ownerCookie,
      body: { manifest: dupUntrustedManifest, trust: "untrusted" },
    });
    check(untrustedPreview.status === 200, `untrusted preview failed: ${untrustedPreview.text}`);
    const untrustedBody = extensionPreviewResponseSchema.parse(untrustedPreview.json);
    check(
      untrustedBody.compatible === false &&
        untrustedBody.issues.some(
          (issue) =>
            issue.code === "untrusted_executable_claims" && issue.field === "manifest.components",
        ),
      `untrusted declaration preview mismatch: ${JSON.stringify(untrustedBody)}`,
    );
    expectError(
      await req(base, "/api/v1/developer/extensions/install", {
        method: "POST",
        cookie: ownerCookie,
        headers: {
          "x-sbp-intent": "developer.extension.install",
          "idempotency-key": `m60c-untrusted-${dialect}`,
        },
        body: { manifest: dupUntrustedManifest, trust: "untrusted" },
      }),
      400,
      "EXTENSION_INCOMPATIBLE",
    );
    expectError(
      await req(base, "/api/v1/developer/extensions/preview", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          manifest: { ...fullManifest, key: `unknown-field-${dialect}`, rogueRegistrations: ["x"] },
          trust: "trusted",
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    const rejectedExtensionRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM extension WHERE key IN (?, ?)",
      [`dup-ext-${dialect}`, `untrusted-ext-${dialect}`],
    );
    const rejectedEvents = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'extension.installed' AND aggregate_id IN (?, ?)",
      [`dup-ext-${dialect}`, `untrusted-ext-${dialect}`],
    );
    check(
      Number(rejectedExtensionRows[0]?.count) === 0 && Number(rejectedEvents[0]?.count) === 0,
      "rejected extension declarations left registry/outbox rows",
    );
    pass(
      `M60.C-3 ${dialect}: duplicate/untrusted/unknown-field declarations failed closed with no partial registry or outbox rows`,
    );

    const moduleKey = extensionKey;
    const validProvides = {
      routes: ["/api/v1/sdk-example"],
      actions: ["sdk-example.run"],
      searchRegistrations: ["sdk-example.index"],
      jobs: ["sdk-example.sync"],
      components: ["sdk-example.hero", "sdk-example.card"],
      adminPages: ["/admin/sdk-example"],
      widgets: ["sdk-example.widget"],
      providers: ["sdk-example.provider"],
      subscribers: ["sdk-example.subscriber"],
      permissions: ["content.read", "sdk.publish"],
    };
    const undeclaredProvides = {
      ...validProvides,
      components: ["sdk-example.hero", "sdk-example.card", "undeclared.component"],
      adminPages: ["/admin/sdk-example", "/admin/undeclared"],
    };
    const undeclaredValidate = await req(base, "/api/v1/modules/third-party/validate", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        extensionKey,
        manifest: {
          key: moduleKey,
          version: "1.0.0",
          requires: [],
          provides: undeclaredProvides,
        },
      },
    });
    check(undeclaredValidate.status === 200, `module validate failed: ${undeclaredValidate.text}`);
    const validateBody = thirdPartyModuleValidationResponseSchema.parse(undeclaredValidate.json);
    check(
      validateBody.valid === false &&
        validateBody.issues.some(
          (issue) =>
            issue.code === "undeclared_capability" &&
            issue.kind === "component" &&
            issue.key === "undeclared.component",
        ) &&
        validateBody.issues.some(
          (issue) =>
            issue.code === "undeclared_capability" &&
            issue.kind === "admin_page" &&
            issue.key === "/admin/undeclared",
        ),
      `undeclared SDK registration validation mismatch: ${JSON.stringify(validateBody)}`,
    );
    expectError(
      await req(base, "/api/v1/modules/third-party", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          extensionKey,
          manifest: {
            key: moduleKey,
            version: "1.0.0",
            requires: [],
            provides: undeclaredProvides,
          },
        },
      }),
      409,
      "UNDECLARED_CAPABILITY",
    );
    const afterReject = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM manifest WHERE key = ?",
      [moduleKey],
    );
    const afterRejectAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'module.manifest_registered'",
    );
    check(
      Number(afterReject[0]?.count) === 0 && Number(afterRejectAudit[0]?.count) === 0,
      "undeclared module registration wrote manifest or audit",
    );
    const validValidate = await req(base, "/api/v1/modules/third-party/validate", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        extensionKey,
        manifest: {
          key: moduleKey,
          version: "1.0.0",
          requires: [],
          provides: validProvides,
        },
      },
    });
    const validBody = thirdPartyModuleValidationResponseSchema.parse(validValidate.json);
    check(
      validBody.valid === true &&
        validBody.issues.length === 0 &&
        validBody.capabilities.length === 12 &&
        validBody.capabilities.some(
          (capability) => capability.kind === "component" && capability.key === "sdk-example.card",
        ) &&
        validBody.capabilities.some(
          (capability) =>
            capability.kind === "admin_page" && capability.key === "/admin/sdk-example",
        ) &&
        validBody.capabilities.some(
          (capability) =>
            capability.kind === "provider" && capability.key === "sdk-example.provider",
        ) &&
        validBody.capabilities.some(
          (capability) => capability.kind === "permission" && capability.key === "sdk.publish",
        ),
      `valid module capabilities mismatch: ${JSON.stringify(validBody)}`,
    );
    const registered = await req(base, "/api/v1/modules/third-party", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        extensionKey,
        manifest: {
          key: moduleKey,
          version: "1.0.0",
          requires: [],
          provides: validProvides,
        },
      },
    });
    check(registered.status === 201, `valid module registration failed: ${registered.text}`);
    const registeredBody = thirdPartyModuleResponseSchema.parse(registered.json);
    check(
      registeredBody.module.key === moduleKey &&
        registeredBody.module.capabilities.length === 12 &&
        registeredBody.module.capabilities.some(
          (capability) =>
            capability.kind === "subscriber" && capability.key === "sdk-example.subscriber",
        ),
      `registered module capabilities mismatch: ${JSON.stringify(registeredBody)}`,
    );
    pass(
      `M60.C-4 ${dialect}: undeclared module registrations rejected atomically; declared component/admin page/widget/provider/subscriber/permission capabilities register and persist`,
    );
  } finally {
    await server.stop();
    await db.handle.close();
    await db.inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M60.C checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  const issues =
    error !== null && typeof error === "object" && "issues" in error
      ? JSON.stringify((error as { issues: unknown }).issues)
      : "";
  process.stderr.write(`FAIL: ${message} ${issues}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      /* best effort */
    }
  }
  await adminPool.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
  for (const path of cleanupPaths)
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
}
