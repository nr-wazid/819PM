#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  designDetailResponseSchema,
  designListResponseSchema,
  moduleListResponseSchema,
  presetApplyResponseSchema,
  presetListResponseSchema,
} from "@sbp/contracts";
import { createObjectStorage, type ObjectStorage, PRESET_FUNCTIONAL_PATHS } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M46B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};
const SCHEMA_LEVEL = 88;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
interface Inspector {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  write(sql: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const read = new Database(path, { readonly: true });
  const writeDb = new Database(path);
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return read.query(s).all(...p) as T[];
    },
    async write(s: string, p: unknown[] = []) {
      writeDb.query(s).run(...p);
    },
    async close() {
      read.close();
      writeDb.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  const convert = (s: string) => {
    let index = 0;
    return s.replaceAll("?", () => `$${++index}`);
  };
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return (await pool.query(convert(s), p)).rows as T[];
    },
    async write(s: string, p: unknown[] = []) {
      await pool.query(convert(s), p);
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
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => `${JSON.stringify(key)}:${canonicalJson(nested)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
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
function parseJsonColumn(value: unknown): unknown {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  return value;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m46b-"));
const cleanupPaths: string[] = [];
const storage: ObjectStorage = createObjectStorage({
  endpoint: STORAGE_ENV.S3_ENDPOINT,
  region: STORAGE_ENV.S3_REGION,
  accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
  secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
  bucket: STORAGE_ENV.S3_BUCKET,
});

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m46b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m46b_${process.pid}`;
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
  const claimToken = `m46b-claim-token-${dialect}-${process.pid}`;
  const authSecret = `m46b-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const serverEnv = {
    ...env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: authSecret,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const schemaRows = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRows[0]?.schema_level) === SCHEMA_LEVEL, "schema level mismatch");

    const presetsPage = await req(base, "/admin/presets");
    check(
      presetsPage.status === 200 &&
        presetsPage.text.includes("Industry presets") &&
        presetsPage.text.includes("Compare presets") &&
        presetsPage.text.includes("keep, replace or skip"),
      "presets admin page missing required SSR content",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/presets"),
      "home preset link missing",
    );

    const ownerEmail = `owner-m46b-${dialect}@example.test`;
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
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m46b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/presets"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/presets", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/presets/dental/apply", {
        method: "POST",
        cookie: staffCookie,
        body: { version: 1 },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/presets/dental/apply", {
        method: "POST",
        cookie: ownerCookie,
        body: { version: 0 },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/presets/missing-preset/apply", {
        method: "POST",
        cookie: ownerCookie,
        body: { version: 1 },
      }),
      404,
      "PRESET_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/presets/dental/apply", {
        method: "POST",
        cookie: ownerCookie,
        body: { version: 99 },
      }),
      404,
      "PRESET_VERSION_NOT_FOUND",
    );

    const modulesBefore = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    for (const key of ["catalog", "appointments", "forms", "documents"]) {
      const record = modulesBefore.modules.find((entry) => entry.key === key);
      check(
        record?.activation.state === "inactive" && record.activation.generation === 1,
        `feature module ${key} seed state mismatch`,
      );
    }
    check(
      modulesBefore.modules.find((entry) => entry.key === "website")?.activation.state ===
        "inactive",
      "website module should start inactive",
    );
    const baselineCounts = await inspector.query<{
      business: number | string;
      departments: number | string;
      users: number | string;
      contacts: number | string;
    }>(
      'SELECT (SELECT COUNT(*) FROM business) AS business, (SELECT COUNT(*) FROM department) AS departments, (SELECT COUNT(*) FROM "user") AS users, (SELECT COUNT(*) FROM crm_contact) AS contacts',
    );

    const initial = presetListResponseSchema.parse(
      (await req(base, "/api/v1/presets", { cookie: ownerCookie })).json,
    );
    check(
      initial.presets.length === 2 &&
        initial.presets.some((entry) => entry.key === "cafe" && entry.number === 1) &&
        initial.presets.some((entry) => entry.key === "cafe" && entry.number === 2),
      "existing cafe preset versions changed",
    );
    const cafeV2 = initial.presets.find((entry) => entry.key === "cafe" && entry.number === 2);
    check(
      cafeV2?.missingModules.join(",") === "booking" && cafeV2.advertisedPaths.length === 0,
      "cafe v2 missing-module fixture mismatch",
    );
    const configs = initial.configurations;
    check(
      configs.map((entry) => entry.key).join(",") ===
        "dental,clinic,cafe,consultancy,immigration,custom",
      `configurations mismatch: ${configs.map((entry) => entry.key).join(",")}`,
    );
    const configByKey = new Map(configs.map((entry) => [entry.key, entry]));
    check(
      configs.every(
        (entry) =>
          entry.number === 1 &&
          (entry.key === "cafe" ? entry.materialized === true : entry.materialized === false) &&
          entry.conflicts.length === 0 &&
          (entry.modules.setupQuestions?.length ?? 0) >= 2 &&
          entry.pages.length > 0,
      ),
      "configuration metadata mismatch",
    );
    check(
      configByKey.get("cafe")?.materialized === true &&
        configByKey.get("cafe")?.defaults.booking.hidden === true &&
        configByKey
          .get("cafe")
          ?.pages.map((page) => page.pageKey)
          .join(",") === "home,menu" &&
        configByKey.get("dental")?.modules.required.includes("appointments") === true &&
        configByKey.get("consultancy")?.modules.required.includes("forms") === true &&
        configByKey.get("immigration")?.modules.required.includes("documents") === true &&
        configByKey.get("custom")?.templates.length === 0 &&
        configByKey.get("custom")?.pages[0]?.templateKeys.length === 0,
      "configuration capability metadata mismatch",
    );
    const functionalRegistry = new Map(PRESET_FUNCTIONAL_PATHS.map((entry) => [entry.key, entry]));
    for (const configuration of configs) {
      for (const path of configuration.advertisedPaths) {
        const definition = functionalRegistry.get(path.key);
        check(
          definition !== undefined &&
            definition.module === path.module &&
            definition.path === path.path,
          `advertised path ${path.key} missing from functional registry`,
        );
        check(
          modulesBefore.modules.some((entry) => entry.key === path.module),
          `advertised path ${path.key} module ${path.module} is not installed`,
        );
      }
      for (const required of configuration.modules.required) {
        if (
          !modulesBefore.modules.some((entry) => entry.key === required) &&
          !configuration.missingModules.includes(required)
        ) {
          throw new Error(`missing module ${required} not reported`);
        }
      }
    }
    const allAdvertisedPaths = new Map<string, string>();
    for (const configuration of configs) {
      for (const path of configuration.advertisedPaths) {
        allAdvertisedPaths.set(path.path, path.kind);
      }
    }
    check(
      [...allAdvertisedPaths.keys()].sort().join(",") ===
        [
          "/admin/bookings",
          "/admin/catalog",
          "/admin/documents",
          "/admin/forms",
          "/admin/site",
          "/admin/studio",
          "/book",
          "/catalog",
          "/forms/:key",
          "/portal/documents",
        ].join(","),
      `advertised functional path set mismatch: ${[...allAdvertisedPaths.keys()].join(",")}`,
    );
    for (const path of allAdvertisedPaths.keys()) {
      const concrete = path.replace(":key", "enquiry");
      const page = await req(base, concrete);
      check(page.status === 200, `advertised functional path ${path} responded ${page.status}`);
    }
    pass(
      `M46.B-1 ${dialect}: six configurations compared with distinct pages/questions/copy/templates, seeded feature modules inactive, and every advertised path exists in the installed-module functional registry and responds successfully`,
    );

    // Missing-module preflight and path filtering.
    await inspector.write("DELETE FROM activation WHERE key = 'forms'");
    await inspector.write("DELETE FROM manifest WHERE key = 'forms'");
    const withoutForms = presetListResponseSchema.parse(
      (await req(base, "/api/v1/presets", { cookie: ownerCookie })).json,
    );
    const dentalWithoutForms = withoutForms.configurations.find((entry) => entry.key === "dental");
    check(
      dentalWithoutForms?.missingModules.includes("forms") === true &&
        dentalWithoutForms.advertisedPaths.every((path) => path.module !== "forms") &&
        withoutForms.configurations.every((entry) =>
          entry.advertisedPaths.every((path) => path.module !== "forms"),
        ),
      "uninstalled forms module paths were still advertised",
    );
    const missingTrace = `m46b-missing-${dialect}`;
    const missing = await req(base, "/api/v1/presets/dental/apply", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": missingTrace },
      body: { version: 1, choices: { runKey: `m46b-missing-${dialect}` } },
    });
    expectError(missing, 409, "PRESET_MISSING_MODULE");
    check(
      missing.text.includes("requires.modules[7]") &&
        missing.text.includes("(module=forms)") &&
        missing.text.includes("Configuration was not changed"),
      `missing forms error detail mismatch: ${missing.text}`,
    );
    const afterMissing = await inspector.query<{
      designs: number | string;
      templates: number | string;
      applications: number | string;
      rejected: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM design) AS designs, (SELECT COUNT(*) FROM template) AS templates, (SELECT COUNT(*) FROM preset_application) AS applications, (SELECT COUNT(*) FROM audit WHERE action = 'preset.apply.rejected' AND trace = ?) AS rejected",
      [missingTrace],
    );
    check(
      Number(afterMissing[0]?.designs) === 0 &&
        Number(afterMissing[0]?.templates) === 0 &&
        Number(afterMissing[0]?.applications) === 0 &&
        Number(afterMissing[0]?.rejected) === 1,
      "missing forms apply changed configuration or missed rejection audit",
    );
    const formsManifest = modulesBefore.modules.find((entry) => entry.key === "forms");
    check(formsManifest !== undefined, "forms manifest missing from baseline");
    await inspector.write(
      "INSERT INTO manifest (key, version, requires, provides, config_schema, source, extension_key) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [
        "forms",
        formsManifest.version,
        JSON.stringify(formsManifest.requires),
        JSON.stringify(formsManifest.provides),
        JSON.stringify(formsManifest.configSchema),
        formsManifest.source,
        formsManifest.extensionKey,
      ],
    );
    await inspector.write(
      "INSERT INTO activation (key, state, config, generation, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?)",
      ["forms", "inactive", "{}", 1, 0, 1],
    );
    const restored = presetListResponseSchema.parse(
      (await req(base, "/api/v1/presets", { cookie: ownerCookie })).json,
    );
    check(
      restored.configurations.find((entry) => entry.key === "dental")?.missingModules.length ===
        0 &&
        restored.configurations
          .find((entry) => entry.key === "dental")
          ?.advertisedPaths.some((path) => path.module === "forms"),
      "forms module restore did not restore paths",
    );

    // Apply each industry configuration and the custom blank configuration.
    const applyResults = new Map<string, { runId: string; response: unknown }>();
    const traceIds = new Map<string, string>();
    async function applyConfig(
      key: string,
      runKey: string,
      trace: string,
      expected: {
        activated: string[];
        templates: string[];
        collections: string[];
        pages: string[];
        bookingHidden: boolean;
      },
    ): Promise<void> {
      const response = await req(base, `/api/v1/presets/${key}/apply`, {
        method: "POST",
        cookie: ownerCookie,
        headers: { "x-trace-id": trace },
        body: { version: 1, choices: { runKey } },
      });
      check(response.status === 201, `${key} apply failed: ${response.status} ${response.text}`);
      const parsed = presetApplyResponseSchema.parse(response.json);
      check(
        parsed.runId === runKey &&
          parsed.diff.modules.activated.join(",") === expected.activated.join(",") &&
          parsed.diff.templates.created.join(",") === expected.templates.join(",") &&
          parsed.diff.collections.created.join(",") === expected.collections.join(",") &&
          parsed.diff.pages.map((page) => page.pageKey).join(",") === expected.pages.join(",") &&
          parsed.diff.pages.every((page) => page.status === "created") &&
          parsed.diff.conflicts.length === 0 &&
          parsed.diff.booking.hidden === expected.bookingHidden &&
          parsed.diff.brandPreserved.revisionId === null,
        `${key} diff mismatch: ${JSON.stringify(parsed)}`,
      );
      applyResults.set(key, { runId: runKey, response: parsed });
      traceIds.set(key, trace);
      if (key === "custom") {
        const customPage = parsed.diff.pages.find((page) => page.pageKey === "custom-home");
        check(
          customPage?.revisionIds.length === 1 &&
            parsed.diff.templates.created.length === 0 &&
            parsed.diff.collections.created.length === 0,
          `custom blank page mismatch: ${JSON.stringify(parsed.diff)}`,
        );
        const designs = designListResponseSchema.parse(
          (await req(base, "/api/v1/designs", { cookie: ownerCookie })).json,
        );
        const home = designs.designs.find((design) => design.pageKey === "custom-home");
        check(home !== undefined && home.headRevisionId !== null, "custom design missing");
        const detail = designDetailResponseSchema.parse(
          (await req(base, `/api/v1/designs/${home.id}`, { cookie: ownerCookie })).json,
        );
        const tree = detail.headRevision?.tree as
          | { root?: { type?: string; props?: Record<string, unknown>; children?: unknown[] } }
          | undefined;
        check(
          detail.headRevision?.status === "draft" &&
            tree?.root?.type === "page" &&
            tree.root.props?.title === "Home" &&
            Array.isArray(tree.root.children) &&
            tree.root.children.length === 0,
          `custom blank tree mismatch: ${JSON.stringify(tree)}`,
        );
      }
    }

    await applyConfig("custom", `m46b-custom-${dialect}`, `m46b-custom-trace-${dialect}`, {
      activated: ["website"],
      templates: [],
      collections: [],
      pages: ["custom-home"],
      bookingHidden: true,
    });
    await applyConfig("dental", `m46b-dental-${dialect}`, `m46b-dental-trace-${dialect}`, {
      activated: ["catalog", "appointments", "forms"],
      templates: ["dental-hero", "dental-treatments"],
      collections: ["dental-treatments"],
      pages: ["dental-home", "dental-treatments"],
      bookingHidden: false,
    });
    await applyConfig("clinic", `m46b-clinic-${dialect}`, `m46b-clinic-trace-${dialect}`, {
      activated: [],
      templates: ["clinic-hero", "clinic-services"],
      collections: ["clinic-services"],
      pages: ["clinic-home", "clinic-services"],
      bookingHidden: false,
    });
    await applyConfig(
      "consultancy",
      `m46b-consultancy-${dialect}`,
      `m46b-consultancy-trace-${dialect}`,
      {
        activated: [],
        templates: ["consultancy-hero", "consultancy-services"],
        collections: ["consultancy-services"],
        pages: ["consultancy-home", "consultancy-services"],
        bookingHidden: false,
      },
    );
    await applyConfig(
      "immigration",
      `m46b-immigration-${dialect}`,
      `m46b-immigration-trace-${dialect}`,
      {
        activated: ["documents"],
        templates: ["immigration-hero", "immigration-stages"],
        collections: ["immigration-stages"],
        pages: ["immigration-home", "immigration-process"],
        bookingHidden: true,
      },
    );
    await applyConfig("cafe", `m46b-cafe-${dialect}`, `m46b-cafe-trace-${dialect}`, {
      activated: [],
      templates: ["cafe-menu-hero", "cafe-menu-list"],
      collections: ["menu"],
      pages: ["home", "menu"],
      bookingHidden: true,
    });

    const modulesAfter = moduleListResponseSchema.parse(
      (await req(base, "/api/v1/modules", { cookie: ownerCookie })).json,
    );
    for (const key of ["website", "catalog", "appointments", "forms", "documents"]) {
      const record = modulesAfter.modules.find((entry) => entry.key === key);
      check(
        record?.activation.state === "active" && record.activation.generation === 2,
        `module ${key} activation generation mismatch`,
      );
    }
    for (const path of [
      "/book",
      "/admin/bookings",
      "/catalog",
      "/admin/catalog",
      "/forms/:key",
      "/admin/forms",
      "/portal/documents",
      "/admin/documents",
      "/admin/studio",
      "/admin/site",
    ]) {
      check(
        modulesAfter.registeredRoutes.filter((route) => route === path).length === 1,
        `route ${path} not registered exactly once`,
      );
    }

    const designsList = designListResponseSchema.parse(
      (await req(base, "/api/v1/designs", { cookie: ownerCookie })).json,
    );
    check(
      designsList.designs
        .map((design) => design.pageKey)
        .sort()
        .join(",") ===
        [
          "clinic-home",
          "clinic-services",
          "consultancy-home",
          "consultancy-services",
          "custom-home",
          "dental-home",
          "dental-treatments",
          "home",
          "immigration-home",
          "immigration-process",
          "menu",
        ].join(","),
      `designs list mismatch: ${designsList.designs.map((design) => design.pageKey).join(",")}`,
    );
    const treeTexts: string[] = [];
    for (const design of designsList.designs) {
      const detail = designDetailResponseSchema.parse(
        (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
      );
      check(detail.headRevision?.status === "draft", `${design.pageKey} is not draft`);
      treeTexts.push(JSON.stringify(detail.headRevision.tree));
    }
    const combinedTreeText = treeTexts.join("\n");
    check(
      combinedTreeText.includes("Gentle dental care for every stage") &&
        combinedTreeText.includes("Neighbourhood clinic appointments and care") &&
        combinedTreeText.includes("Practical advice for your next decision") &&
        combinedTreeText.includes("Clear steps for your immigration case") &&
        combinedTreeText.includes("Fresh coffee and seasonal menus") &&
        !combinedTreeText.includes("@") &&
        !/patient@|test@|example\.test/i.test(combinedTreeText),
      "industry draft copy missing or contains personal markers",
    );

    const templatesAfter = await inspector.query<{ key: string }>(
      "SELECT key FROM template ORDER BY key",
    );
    const collectionsAfter = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_collection",
    );
    const expectedTemplateKeys = [
      "cafe-menu-hero",
      "cafe-menu-list",
      "clinic-hero",
      "clinic-services",
      "consultancy-hero",
      "consultancy-services",
      "dental-hero",
      "dental-treatments",
      "immigration-hero",
      "immigration-stages",
    ];
    check(
      templatesAfter
        .map((row) => row.key)
        .sort()
        .join(",") === expectedTemplateKeys.join(",") && Number(collectionsAfter[0]?.count) === 5,
      "preset templates or collections mismatch",
    );

    // Idempotent replay, conflict-safe runKey reuse, and materialized preset rows.
    const replay = await req(base, "/api/v1/presets/dental/apply", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 1, choices: { runKey: `m46b-dental-${dialect}` } },
    });
    check(
      replay.status === 200 &&
        canonicalJson(presetApplyResponseSchema.parse(replay.json)) ===
          canonicalJson(applyResults.get("dental")?.response),
      "dental replay mismatch",
    );
    expectError(
      await req(base, "/api/v1/presets/clinic/apply", {
        method: "POST",
        cookie: ownerCookie,
        body: { version: 1, choices: { runKey: `m46b-dental-${dialect}` } },
      }),
      409,
      "PRESET_RUN_CONFLICT",
    );

    const dbCounts = await inspector.query<{
      presets: number | string;
      applications: number | string;
      applied_audit: number | string;
      rejected_audit: number | string;
      events: number | string;
      designs: number | string;
      revisions: number | string;
      templates: number | string;
      template_versions: number | string;
      collections: number | string;
      import_results: number | string;
      business: number | string;
      departments: number | string;
      users: number | string;
      contacts: number | string;
      setup_key: string | null;
      setup_number: number | string | null;
    }>(
      "SELECT (SELECT COUNT(*) FROM preset) AS presets, (SELECT COUNT(*) FROM preset_application) AS applications, (SELECT COUNT(*) FROM audit WHERE action = 'preset.applied') AS applied_audit, (SELECT COUNT(*) FROM audit WHERE action = 'preset.apply.rejected') AS rejected_audit, (SELECT COUNT(*) FROM outbox WHERE event_type = 'preset.applied') AS events, (SELECT COUNT(*) FROM design) AS designs, (SELECT COUNT(*) FROM design_revision) AS revisions, (SELECT COUNT(*) FROM template) AS templates, (SELECT COUNT(*) FROM template_version) AS template_versions, (SELECT COUNT(*) FROM cms_collection) AS collections, (SELECT COUNT(*) FROM template_import_result) AS import_results, (SELECT COUNT(*) FROM business) AS business, (SELECT COUNT(*) FROM department) AS departments, (SELECT COUNT(*) FROM \"user\") AS users, (SELECT COUNT(*) FROM crm_contact) AS contacts, (SELECT preset_key FROM setup LIMIT 1) AS setup_key, (SELECT preset_number FROM setup LIMIT 1) AS setup_number",
    );
    check(
      Number(dbCounts[0]?.presets) === 7 &&
        Number(dbCounts[0]?.applications) === 6 &&
        Number(dbCounts[0]?.applied_audit) === 6 &&
        Number(dbCounts[0]?.rejected_audit) === 1 &&
        Number(dbCounts[0]?.events) === 6 &&
        Number(dbCounts[0]?.designs) === 11 &&
        Number(dbCounts[0]?.revisions) === 16 &&
        Number(dbCounts[0]?.templates) === 10 &&
        Number(dbCounts[0]?.template_versions) === 10 &&
        Number(dbCounts[0]?.collections) === 5 &&
        Number(dbCounts[0]?.import_results) === 15 &&
        dbCounts[0]?.setup_key === "cafe" &&
        Number(dbCounts[0]?.setup_number) === 1,
      `final DB counts mismatch: ${JSON.stringify(dbCounts[0])}`,
    );
    check(
      JSON.stringify(
        baselineCounts.map((row) => ({
          business: Number(row.business),
          departments: Number(row.departments),
          users: Number(row.users),
          contacts: Number(row.contacts),
        })),
      ) ===
        JSON.stringify(
          dbCounts.map((row) => ({
            business: Number(row.business),
            departments: Number(row.departments),
            users: Number(row.users),
            contacts: Number(row.contacts),
          })),
        ),
      "fictional business, department, user or contact was seeded",
    );

    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action IN ('preset.applied', 'preset.apply.rejected') ORDER BY at ASC",
    );
    const appliedAudit = auditRows.filter((row) => row.action === "preset.applied");
    const rejectedAudit = auditRows.filter((row) => row.action === "preset.apply.rejected");
    check(
      appliedAudit.length === 6 &&
        appliedAudit.every((row) => {
          const change = JSON.stringify(parseJsonColumn(row.change));
          return (
            !change.includes("Gentle dental care") &&
            !change.includes("Fresh coffee") &&
            !change.includes("Today's menu") &&
            !change.includes("Check-ups") &&
            change.includes('"modulesActivated"') &&
            change.includes('"bookingHidden"')
          );
        }) &&
        rejectedAudit.length === 1 &&
        rejectedAudit[0]?.trace === missingTrace &&
        String(JSON.stringify(rejectedAudit[0]?.change)).includes("requires.modules[7]"),
      "audit rows missing redaction or trace correlation",
    );
    const outboxRows = await inspector.query<{
      aggregate_id: string;
      stream_sequence: number | string;
      payload: unknown;
      trace: string;
    }>(
      "SELECT aggregate_id, stream_sequence, payload, trace FROM outbox WHERE event_type = 'preset.applied' ORDER BY occurred_at ASC",
    );
    check(
      outboxRows.length === 6 &&
        outboxRows.every((row) => {
          const payload = parseJsonColumn(row.payload) as Record<string, unknown>;
          return (
            Object.keys(payload).sort().join(",") === "presetKey,runId" &&
            Number(row.stream_sequence) === 1 &&
            row.trace.length > 0
          );
        }) &&
        new Set(outboxRows.map((row) => row.trace)).size === 6 &&
        outboxRows.some((row) => row.trace === traceIds.get("dental")),
      "preset.applied outbox payload/stream/trace mismatch",
    );

    const afterApply = presetListResponseSchema.parse(
      (await req(base, "/api/v1/presets", { cookie: ownerCookie })).json,
    );
    check(
      afterApply.presets.length === 7 &&
        afterApply.configurations.every((entry) => entry.materialized === true) &&
        afterApply.configurations.every(
          (entry) => entry.conflicts.length > 0 && entry.missingModules.length === 0,
        ),
      "post-apply configuration listing mismatch",
    );
    const materializedDental = afterApply.presets.find((entry) => entry.key === "dental");
    check(
      materializedDental?.number === 1 &&
        materializedDental.defaults.paths?.includes("appointments.book") === true &&
        materializedDental.advertisedPaths.some((path) => path.path === "/book"),
      "materialized dental preset mismatch",
    );

    pass(
      `M46.B-2 ${dialect}: missing forms module filtered paths and rejected dental apply with no writes; after restore dental/clinic/consultancy/immigration/custom/cafe applied with M54 activation, M45 drafts, custom blank editable design, idempotent replay and materialized preset rows`,
    );
    pass(
      `M46.B-3 ${dialect}: 6 apps/events/audit rows, 7 presets, 11 designs, 16 revisions, 10 templates/versions, 5 collections, 15 imports, rejection audit, outbox/audit redaction and no fictional people contacts/business/departments verified`,
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloaded = presetListResponseSchema.parse(
      (await req(base, "/api/v1/presets", { cookie: ownerCookie })).json,
    );
    const replayAfterRestart = await req(base, "/api/v1/presets/dental/apply", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 1, choices: { runKey: `m46b-dental-${dialect}` } },
    });
    const finalCounts = await inspector.query<{
      applications: number | string;
      events: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM preset_application) AS applications, (SELECT COUNT(*) FROM outbox WHERE event_type = 'preset.applied') AS events",
    );
    check(
      reloaded.configurations.length === 6 &&
        reloaded.configurations.every((entry) => entry.materialized === true) &&
        replayAfterRestart.status === 200 &&
        canonicalJson(presetApplyResponseSchema.parse(replayAfterRestart.json)) ===
          canonicalJson(applyResults.get("dental")?.response) &&
        Number(finalCounts[0]?.applications) === 6 &&
        Number(finalCounts[0]?.events) === 6,
      "configuration state or replay did not persist after restart",
    );
    pass(
      `M46.B ${dialect}: six materialized configurations, advertised paths and idempotent apply replay persisted after restart with schema level ${SCHEMA_LEVEL}`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

await storage.ensureBucket();
try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M46.B checks passed\n");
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
