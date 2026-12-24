#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  bookingConfirmResponseSchema,
  bookingHoldCreateResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  cmsEntryCreateResponseSchema,
  collectionResponseSchema,
  crmIntakeResponseSchema,
  crmNoteResponseSchema,
  designDetailResponseSchema,
  designListResponseSchema,
  designRevisionCreateResponseSchema,
  locationResponseSchema,
  presetApplyResponseSchema,
  presetListResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  templateListResponseSchema,
  templateVersionResponseSchema,
} from "@sbp/contracts";
import { createObjectStorage, getBuiltInPresetConfiguration, type ObjectStorage } from "@sbp/core";
import {
  bootstrapInstallation,
  type DatabaseHandle,
  listMigrations,
  openPostgresDatabase,
} from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M46C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};
const SCHEMA_LEVEL = 91;
const NEW_MIGRATION_ID = "0088_preset_cafe_paths";
const ORIGINAL_0027_CHECKSUMS = {
  sqlite: "8021b157cf423e9ceb173661d315c0f6ea6c542efe6986bcaf391bee40898b84",
  postgres: "1a1291a18eb35509960f33b90aca54e7d9c188f6833c1c4a4664bfb0543f03a4",
} as const;
const BULK_APPOINTMENT_COUNT = 520;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
function parseJsonColumn(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m46c-"));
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
    const path = join(workDir, "m46c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m46c_${process.pid}`;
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
  const claimToken = `m46c-claim-token-${dialect}-${process.pid}`;
  const authSecret = `m46c-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const serverEnv = {
    ...env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: authSecret,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  const allMigrations = listMigrations(dialect);
  const newMigrationIndex = allMigrations.findIndex(
    (migration) => migration.id === NEW_MIGRATION_ID,
  );
  const previousMigrations =
    newMigrationIndex >= 0 ? allMigrations.slice(0, newMigrationIndex) : allMigrations;
  const expectedUpgradeMigrations =
    newMigrationIndex >= 0 ? allMigrations.slice(newMigrationIndex) : [];
  const migration0027 = allMigrations.find((migration) => migration.id === "0027_presets");
  const migration0088 = allMigrations.find((migration) => migration.id === NEW_MIGRATION_ID);
  check(
    allMigrations.length === SCHEMA_LEVEL &&
      newMigrationIndex >= 0 &&
      previousMigrations.length === newMigrationIndex &&
      migration0027 !== undefined &&
      migration0027.checksum === ORIGINAL_0027_CHECKSUMS[dialect] &&
      migration0088 !== undefined,
    "migration catalog does not match expected previous/new levels or original 0027 checksum",
  );
  const expectedCafePaths = getBuiltInPresetConfiguration("cafe", 1)?.defaults.paths ?? [];
  async function presetPaths(handle: DatabaseHandle): Promise<readonly string[]> {
    const preset = await handle.transaction((tx) => tx.presets.getPreset("cafe", 1));
    const defaults = (preset?.defaults ?? {}) as { paths?: unknown };
    return Array.isArray(defaults.paths)
      ? defaults.paths.filter((entry): entry is string => typeof entry === "string")
      : [];
  }
  async function runUpgradeProbe(): Promise<void> {
    let upgradeInspector: Inspector;
    let upgradeHandle: DatabaseHandle;
    let upgradePathForSqlite: string | null = null;
    let upgradeDbName: string | null = null;
    if (dialect === "sqlite") {
      upgradePathForSqlite = join(workDir, "m46c-upgrade.sqlite");
      cleanupPaths.push(upgradePathForSqlite);
      upgradeHandle = openSqliteDatabase(upgradePathForSqlite);
      upgradeInspector = sqliteInspector(upgradePathForSqlite);
    } else {
      upgradeDbName = `svc_m46c_upgrade_${process.pid}`;
      await adminPool.query(`DROP DATABASE IF EXISTS "${upgradeDbName}" WITH (FORCE)`);
      await adminPool.query(`CREATE DATABASE "${upgradeDbName}"`);
      createdDatabases.push(upgradeDbName);
      const url = new URL(PG_ADMIN_URL);
      url.pathname = `/${upgradeDbName}`;
      const upgradeUrl = url.toString();
      upgradeHandle = openPostgresDatabase(upgradeUrl);
      upgradeInspector = pgInspector(upgradeUrl);
    }
    try {
      const first = await upgradeHandle.migrate({ migrations: previousMigrations });
      check(
        first.applied.length === previousMigrations.length &&
          first.schemaLevel === previousMigrations.length,
        `upgrade baseline migration mismatch: ${JSON.stringify(first)}`,
      );
      const preBootstrap = await upgradeHandle.transaction((tx) => tx.installations.getSingleton());
      if (!preBootstrap) {
        await bootstrapInstallation(upgradeHandle, { schemaLevel: previousMigrations.length });
      }
      const preUpgradePaths = await presetPaths(upgradeHandle);
      check(
        preUpgradePaths.length === 0,
        `pre-upgrade cafe defaults unexpectedly carried paths: ${preUpgradePaths.join(",")}`,
      );
      const beforeJournal = await upgradeInspector.query<{
        migration_id: string;
        checksum: string;
      }>(`SELECT migration_id, checksum FROM schema_journal WHERE migration_id = ?`, [
        "0027_presets",
      ]);
      check(
        beforeJournal.length === 1 &&
          beforeJournal[0]?.checksum === ORIGINAL_0027_CHECKSUMS[dialect],
        "pre-upgrade journal checksum for 0027_presets does not match restored migration",
      );
      const upgraded = await upgradeHandle.migrate();
      check(
        upgraded.applied.join(",") ===
          expectedUpgradeMigrations.map((migration) => migration.id).join(",") &&
          upgraded.checksumVerified === previousMigrations.length &&
          upgraded.schemaLevel === SCHEMA_LEVEL,
        `upgrade apply mismatch: ${JSON.stringify(upgraded)}`,
      );
      const installation = await upgradeHandle.transaction((tx) => tx.installations.getSingleton());
      const upgradedPaths = await presetPaths(upgradeHandle);
      check(
        installation?.schemaLevel === SCHEMA_LEVEL &&
          canonicalJson(upgradedPaths) === canonicalJson(expectedCafePaths) &&
          upgradedPaths.length === 4,
        `upgrade installation/paths mismatch: schema=${installation?.schemaLevel ?? "none"} paths=${upgradedPaths.join(",")}`,
      );
      const rerun = await upgradeHandle.migrate();
      check(
        rerun.applied.length === 0 && rerun.checksumVerified === SCHEMA_LEVEL,
        "upgrade migration rerun was not idempotent",
      );
      const journal = await upgradeInspector.query<{
        migration_id: string;
        checksum: string;
      }>("SELECT migration_id, checksum FROM schema_journal ORDER BY ordinal");
      check(
        journal.length === SCHEMA_LEVEL &&
          journal.find((row) => row.migration_id === "0027_presets")?.checksum ===
            ORIGINAL_0027_CHECKSUMS[dialect] &&
          journal.find((row) => row.migration_id === NEW_MIGRATION_ID)?.checksum ===
            migration0088?.checksum &&
          journal[journal.length - 1]?.migration_id === allMigrations[allMigrations.length - 1]?.id,
        "upgrade journal/checksum mismatch",
      );
    } finally {
      await upgradeHandle.close();
      await upgradeInspector.close();
      if (upgradeDbName) {
        await adminPool.query(`DROP DATABASE IF EXISTS "${upgradeDbName}" WITH (FORCE)`);
        const index = createdDatabases.indexOf(upgradeDbName);
        if (index >= 0) createdDatabases.splice(index, 1);
      }
      if (upgradePathForSqlite && !cleanupPaths.includes(upgradePathForSqlite)) {
        cleanupPaths.push(upgradePathForSqlite);
      }
    }
  }
  await runUpgradeProbe();
  pass(
    `M46.C-upgrade ${dialect}: database seeded at previous level with original 0027 checksum applied ${NEW_MIGRATION_ID} without checksum mismatch, updating cafe v1 defaults.paths consistently and journal sequentially`,
  );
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
        presetsPage.text.includes("keep, replace or skip") &&
        presetsPage.text.includes("Revised presets apply only missing or") &&
        presetsPage.text.includes("preserve appointments, contacts and edited"),
      "presets admin page missing required revised-preset SSR content",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/presets"),
      "home preset link missing",
    );

    const ownerEmail = `owner-m46c-${dialect}@example.test`;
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
      body: { email: `staff-m46c-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/presets"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/presets", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/presets/dental/apply", {
        method: "POST",
        cookie: staffCookie,
        body: { version: 2 },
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
      await req(base, "/api/v1/presets/dental/apply", {
        method: "POST",
        cookie: ownerCookie,
        body: { version: 99 },
      }),
      404,
      "PRESET_VERSION_NOT_FOUND",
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
    const cafeV1 = initial.presets.find((entry) => entry.key === "cafe" && entry.number === 1);
    const cafeV2 = initial.presets.find((entry) => entry.key === "cafe" && entry.number === 2);
    const cafeConfig = initial.configurations.find((entry) => entry.key === "cafe");
    check(
      cafeV1?.advertisedPaths.map((entry) => entry.key).join(",") ===
        cafeConfig?.advertisedPaths.map((entry) => entry.key).join(",") &&
        cafeV1?.defaults.paths?.join(",") === cafeConfig?.defaults.paths?.join(",") &&
        cafeV1?.advertisedPaths.length === 4,
      "cafe seeded preset paths inconsistent with configuration",
    );
    check(
      cafeV2?.missingModules.join(",") === "booking" && cafeV2.advertisedPaths.length === 0,
      "cafe v2 missing-module fixture mismatch",
    );
    check(
      initial.configurations.map((entry) => entry.key).join(",") ===
        "dental,clinic,cafe,consultancy,immigration,custom" &&
        initial.configurations.every((entry) => entry.number === 1),
      "v1 configuration catalog changed",
    );
    const dentalRevision = initial.revisions.find(
      (entry) => entry.key === "dental" && entry.number === 2,
    );
    const cafeRevision = initial.revisions.find(
      (entry) => entry.key === "cafe" && entry.number === 3,
    );
    check(
      initial.revisions.length === 2 &&
        dentalRevision?.materialized === false &&
        dentalRevision.modules.required.includes("appointments") &&
        dentalRevision.advertisedPaths.some((entry) => entry.path === "/book") &&
        dentalRevision.conflicts.length === 0 &&
        dentalRevision.pages.some((page) => page.pageKey === "dental-aftercare") &&
        dentalRevision.defaults.collections?.[0]?.fields.some(
          (field) => field.key === "aftercare",
        ) === true &&
        cafeRevision?.materialized === false &&
        cafeRevision.modules.required.includes("catalog") &&
        cafeRevision.advertisedPaths.some((entry) => entry.path === "/catalog") &&
        cafeRevision.defaults.booking.hidden === true &&
        cafeRevision.pages.some((page) => page.pageKey === "specials"),
      "revised preset catalog mismatch",
    );
    pass(
      `M46.C-1 ${dialect}: auth/validation preserved; catalog lists unchanged cafe v1/v2, six v1 configurations and revised dental v2/cafe v3 with consistent advertised paths and previewable definitions`,
    );

    // Working business baseline from dental v1.
    const v1Trace = `m46c-v1-trace-${dialect}`;
    const v1Apply = await req(base, "/api/v1/presets/dental/apply", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": v1Trace },
      body: { version: 1, choices: { runKey: `m46c-dental-v1-${dialect}` } },
    });
    check(v1Apply.status === 201, `dental v1 apply failed: ${v1Apply.text}`);
    const v1 = presetApplyResponseSchema.parse(v1Apply.json);
    check(
      v1.diff.version === 1 &&
        v1.diff.modules.activated.sort().join(",") === "appointments,catalog,forms,website" &&
        v1.diff.collections.created.join(",") === "dental-treatments" &&
        v1.diff.templates.created.sort().join(",") === "dental-hero,dental-treatments" &&
        v1.diff.pages
          .filter((page) => page.status === "created")
          .map((page) => page.pageKey)
          .sort()
          .join(",") === "dental-home,dental-treatments" &&
        v1.diff.conflicts.length === 0 &&
        v1.diff.preserved?.appointments.count === 0 &&
        v1.diff.preserved?.contacts.count === 0,
      `dental v1 setup mismatch: ${JSON.stringify(v1.diff)}`,
    );
    const designsAfterV1 = designListResponseSchema.parse(
      (await req(base, "/api/v1/designs", { cookie: ownerCookie })).json,
    );
    const dentalHome = designsAfterV1.designs.find((design) => design.pageKey === "dental-home");
    const dentalTreatmentsDesign = designsAfterV1.designs.find(
      (design) => design.pageKey === "dental-treatments",
    );
    check(
      dentalHome !== undefined && dentalTreatmentsDesign !== undefined,
      "dental v1 designs missing",
    );
    const collectionBefore = collectionResponseSchema.parse(
      (await req(base, "/api/v1/collections/dental-treatments", { cookie: ownerCookie })).json,
    ).collection;
    const fieldsBefore = collectionBefore.activeSchema?.fields ?? [];
    const fieldIdsByKey = new Map(fieldsBefore.map((field) => [field.key, field.id]));
    check(
      collectionBefore.activeSchema?.number === 1 &&
        fieldsBefore.map((field) => field.key).join(",") === "treatment,description,price",
      "dental v1 collection schema mismatch",
    );

    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: `M46C Dental Studio ${dialect}`,
        locale: "en",
        currency: "USD",
        contact: { email: `clinic-${dialect}@example.test`, phone: "+1 555 0100" },
      },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const locationResponse = await req(base, "/api/v1/locations", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "M46C Main Studio",
        zone: "UTC",
        address: { line1: "10 Preset Road", city: "Metro" },
      },
    });
    check(locationResponse.status === 201, `location create failed: ${locationResponse.text}`);
    const location = locationResponseSchema.parse(locationResponse.json).location;
    const week = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "09:00", end: "17:00" }],
    }));
    const hoursSave = await req(base, `/api/v1/locations/${location.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week, exceptions: [], zone: "UTC" },
    });
    check(hoursSave.status === 200, `hours save failed: ${hoursSave.text}`);

    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Dental treatments", position: 1 },
        })
      ).json,
    ).category;
    const createdService = catalogServiceResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/services", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            categoryId: category.id,
            title: "Dental check-up",
            kind: "service",
            pricing: "fixed",
            durationMin: 60,
            beforeMin: 10,
            afterMin: 5,
            bookable: true,
          },
        })
      ).json,
    ).service;
    const serviceUpdate = await req(base, `/api/v1/catalog/services/${createdService.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { title: "Owner edited dental check-up" },
    });
    check(serviceUpdate.status === 200, `service update failed: ${serviceUpdate.text}`);
    const service = catalogServiceResponseSchema.parse(serviceUpdate.json).service;
    check(
      service.title === "Owner edited dental check-up" && service.revision === 2,
      "edited service title not saved",
    );
    const offeringResponse = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${location.id}`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { amount: 9000, currency: "USD", visible: true },
      },
    );
    check(offeringResponse.status === 200, `offering failed: ${offeringResponse.text}`);
    async function createResource(kind: "staff" | "room", name: string) {
      const response = await req(base, "/api/v1/resources", {
        method: "POST",
        cookie: ownerCookie,
        body: { kind, name, locationId: location.id, capacity: 1 },
      });
      check(response.status === 201, `resource ${name} failed: ${response.text}`);
      return resourceResponseSchema.parse(response.json).resource;
    }
    const staffResource = await createResource("staff", "M46C Practitioner");
    const roomResource = await createResource("room", "M46C Room");
    const qualification = await req(base, `/api/v1/resources/${staffResource.id}/qualifications`, {
      method: "POST",
      cookie: ownerCookie,
      body: { serviceId: service.id },
    });
    check(qualification.status === 201, `qualification failed: ${qualification.text}`);
    resourceQualificationResponseSchema.parse(qualification.json);
    const requirements = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${location.id}/requirements`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: {
          requirements: [
            { kind: "staff", units: 1 },
            { kind: "room", units: 1 },
          ],
        },
      },
    );
    check(requirements.status === 200, `requirements failed: ${requirements.text}`);
    const baseRule = {
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      start: "09:00",
      end: "17:00",
      effectiveFrom: "2027-01-01",
      effectiveTo: "2027-12-31",
    };
    for (const resource of [staffResource, roomResource]) {
      const roster = await req(base, `/api/v1/resources/${resource.id}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { zone: "UTC", rules: [baseRule] },
      });
      check(roster.status === 200, `roster save failed: ${roster.text}`);
    }

    const contactIntake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Preserved Patient",
        verifiedSubject: `patient-${dialect}@example.test`,
        channels: [{ kind: "email", value: `patient-${dialect}@example.test` }],
        source: "reception",
        activity: {
          sourceKey: `m46c-contact-${dialect}`,
          kind: "phone_enquiry",
          summary: { topic: "checkup" },
        },
      },
    });
    check(contactIntake.status === 201, `contact intake failed: ${contactIntake.text}`);
    const contact = crmIntakeResponseSchema.parse(contactIntake.json).contact;
    const contactNote = await req(base, `/api/v1/contacts/${contact.id}/notes`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        body: "Owner edited contact note preserved across preset revision.",
        visibility: "team",
      },
    });
    check(contactNote.status === 201, `contact note failed: ${contactNote.text}`);
    crmNoteResponseSchema.parse(contactNote.json);

    const holdResponse = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `m46c-hold-${dialect}` },
      body: {
        locationId: location.id,
        serviceId: service.id,
        start: Date.UTC(2027, 2, 1, 10, 10, 0),
        contact: {
          display: "Booking Patient",
          email: `booking-${dialect}@example.test`,
        },
      },
    });
    check(holdResponse.status === 201, `booking hold failed: ${holdResponse.text}`);
    const hold = bookingHoldCreateResponseSchema.parse(holdResponse.json);
    const confirmResponse = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: hold.ownerKey, termsVersion: 1 },
    });
    check(confirmResponse.status === 201, `booking confirm failed: ${confirmResponse.text}`);
    const confirmedBooking = bookingConfirmResponseSchema.parse(confirmResponse.json);
    check(confirmedBooking.status === "confirmed", "booking not confirmed");

    const entryResponse = await req(base, "/api/v1/collections/dental-treatments/entries", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        values: {
          treatment: "Owner edited cleaning",
          description: "Edited CMS entry content preserved across revision",
          price: "120",
        },
      },
    });
    check(entryResponse.status === 201, `cms entry create failed: ${entryResponse.text}`);
    const entry = cmsEntryCreateResponseSchema.parse(entryResponse.json);

    const homeDetailBefore = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${dentalHome.id}`, { cookie: ownerCookie })).json,
    );
    check(homeDetailBefore.headRevision !== null, "dental home head missing");
    const modifiedHomeTree = JSON.parse(
      JSON.stringify(homeDetailBefore.headRevision?.tree ?? {}),
    ) as Record<string, unknown>;
    function editFirstTextNode(node: unknown, suffix: string): boolean {
      if (node === null || typeof node !== "object" || Array.isArray(node)) return false;
      const record = node as Record<string, unknown>;
      if (
        record.type === "text" &&
        record.props !== null &&
        typeof record.props === "object" &&
        typeof (record.props as Record<string, unknown>).text === "string"
      ) {
        const props = record.props as Record<string, unknown>;
        props.text = `${String(props.text)} ${suffix}`;
        return true;
      }
      if (Array.isArray(record.children)) {
        for (const child of record.children) {
          if (editFirstTextNode(child, suffix)) return true;
        }
      }
      return false;
    }
    check(
      editFirstTextNode(modifiedHomeTree.root, "Owner-edited home copy."),
      "home text node missing",
    );
    const homeEdit = await req(base, `/api/v1/designs/${dentalHome.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: homeDetailBefore.headRevision.id, tree: modifiedHomeTree },
    });
    check(homeEdit.status === 201, `home edit failed: ${homeEdit.text}`);
    const homeEditParsed = designRevisionCreateResponseSchema.parse(homeEdit.json);
    check(
      homeEditParsed.revisionId !== homeDetailBefore.headRevision.id,
      "home edit revision not advanced",
    );

    const templatesBefore = templateListResponseSchema.parse(
      (await req(base, "/api/v1/templates", { cookie: ownerCookie })).json,
    );
    const dentalHeroTemplate = templatesBefore.templates.find(
      (template) => template.key === "dental-hero",
    );
    check(
      dentalHeroTemplate?.latestVersion !== null && dentalHeroTemplate?.latestVersion !== undefined,
      "dental hero template missing",
    );
    const heroContent = JSON.parse(
      JSON.stringify(dentalHeroTemplate.latestVersion.content),
    ) as Record<string, unknown>;
    check(
      editFirstTextNode(heroContent.node, "Owner-edited dental hero copy."),
      "hero text missing",
    );
    const heroEdit = await req(base, `/api/v1/templates/${dentalHeroTemplate.id}/versions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        rights: dentalHeroTemplate.latestVersion.rights,
        content: heroContent,
        requires: dentalHeroTemplate.latestVersion.requires,
      },
    });
    check(heroEdit.status === 201, `hero edit failed: ${heroEdit.text}`);
    const heroEditVersion = templateVersionResponseSchema.parse(heroEdit.json).version;
    check(
      heroEditVersion.number === 2 &&
        dentalHeroTemplate.latestVersion !== undefined &&
        heroEditVersion.id !== dentalHeroTemplate.latestVersion.id,
      "hero template version not created",
    );

    async function captureWorkingState() {
      const businessRows = await inspector.query<Record<string, unknown>>(
        "SELECT name, locale, currency, contact, revision, updated_at FROM business ORDER BY singleton",
      );
      const bookingRows = await inspector.query<Record<string, unknown>>(
        "SELECT id, hold_id, contact_id, service_id, location_id, start_at, end_at, status, revision, updated_at FROM booking ORDER BY id",
      );
      const contactRows = await inspector.query<Record<string, unknown>>(
        "SELECT id, display, state, merged_into_id, fields, revision, updated_at FROM crm_contact ORDER BY id",
      );
      const noteRows = await inspector.query<Record<string, unknown>>(
        "SELECT id, contact_id, visibility, body, revision, updated_at FROM crm_note ORDER BY id",
      );
      const serviceRows = await inspector.query<Record<string, unknown>>(
        "SELECT id, title, kind, pricing, duration_min, active, revision, updated_at FROM catalog_service ORDER BY id",
      );
      const entryRevisionRows = await inspector.query<Record<string, unknown>>(
        "SELECT id, entry_id, schema_id, locale, data, status, revision FROM cms_entry_revision WHERE entry_id = ? ORDER BY id",
        [entry.entryId],
      );
      const locationRows = await inspector.query<Record<string, unknown>>(
        "SELECT id, name, zone, address, contact, active, hours_version, revision, updated_at FROM location ORDER BY id",
      );
      return {
        business: businessRows.map((row) => ({
          ...row,
          contact: parseJsonColumn(row.contact),
        })),
        bookings: bookingRows,
        contacts: contactRows.map((row) => ({
          ...row,
          fields: parseJsonColumn(row.fields),
        })),
        notes: noteRows,
        services: serviceRows.map((row) => ({
          ...row,
          pricing: parseJsonColumn(row.pricing),
        })),
        cmsEntryRevisions: entryRevisionRows.map((row) => ({
          ...row,
          data: parseJsonColumn(row.data),
        })),
        locations: locationRows.map((row) => ({
          ...row,
          address: parseJsonColumn(row.address),
          contact: parseJsonColumn(row.contact),
        })),
      };
    }
    async function captureResourceCounts() {
      const rows = await inspector.query<Record<string, unknown>>(
        "SELECT (SELECT COUNT(*) FROM design) AS designs, (SELECT COUNT(*) FROM design_revision) AS design_revisions, (SELECT COUNT(*) FROM template) AS templates, (SELECT COUNT(*) FROM template_version) AS template_versions, (SELECT COUNT(*) FROM cms_collection) AS collections, (SELECT COUNT(*) FROM cms_schema) AS cms_schemas, (SELECT COUNT(*) FROM cms_entry_revision) AS cms_entry_revisions, (SELECT COUNT(*) FROM template_import_result) AS import_results, (SELECT COUNT(*) FROM preset_application) AS applications, (SELECT COUNT(*) FROM outbox WHERE event_type = 'preset.applied') AS events, (SELECT COUNT(*) FROM audit WHERE action = 'preset.applied') AS applied_audits",
      );
      const row = rows[0] ?? {};
      return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
    }
    const baseBookingRows = await inspector.query<Record<string, unknown>>(
      "SELECT * FROM booking WHERE id = ?",
      [confirmedBooking.bookingId],
    );
    const baseHoldRows = await inspector.query<Record<string, unknown>>(
      "SELECT * FROM booking_hold WHERE id = ?",
      [hold.hold.id],
    );
    const baseBooking = baseBookingRows[0];
    const baseHold = baseHoldRows[0];
    check(baseBooking !== undefined && baseHold !== undefined, "base appointment fixture missing");
    const jsonText = (value: unknown): string =>
      typeof value === "string" ? value : JSON.stringify(value);
    for (let index = 1; index <= BULK_APPOINTMENT_COUNT; index += 1) {
      const suffix = String(index).padStart(3, "0");
      const bulkHoldId = `m46c-bulk-hold-${dialect}-${suffix}`;
      const bulkBookingId = `m46c-bulk-booking-${dialect}-${suffix}`;
      const offset = index * 60_000;
      const startAt = Number(baseBooking.start_at) + offset;
      const endAt = Number(baseBooking.end_at) + offset;
      const occupiedFrom = Number(baseBooking.occupied_from) + offset;
      const occupiedTo = Number(baseBooking.occupied_to) + offset;
      await inspector.write(
        "INSERT INTO booking_hold (id, service_id, location_id, owner_key, idempotency_key, request_hash, contact, start_at, end_at, occupied_from, occupied_to, zone, expires_at, state, terms, created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          bulkHoldId,
          baseHold.service_id,
          baseHold.location_id,
          `m46c-bulk-owner-${dialect}-${suffix}`,
          `m46c-bulk-key-${dialect}-${suffix}`,
          `m46c-bulk-hash-${dialect}-${suffix}`,
          jsonText(baseHold.contact),
          startAt,
          endAt,
          occupiedFrom,
          occupiedTo,
          baseHold.zone,
          baseHold.expires_at,
          "converted",
          jsonText(baseHold.terms),
          baseHold.created_at,
          baseHold.updated_at,
          1,
        ],
      );
      await inspector.write(
        "INSERT INTO booking (id, hold_id, contact_id, service_id, location_id, start_at, end_at, occupied_from, occupied_to, zone, status, series_id, policy, identity_status, review_id, activity_id, created_at, updated_at, cancelled_at, completed_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          bulkBookingId,
          bulkHoldId,
          baseBooking.contact_id,
          baseBooking.service_id,
          baseBooking.location_id,
          startAt,
          endAt,
          occupiedFrom,
          occupiedTo,
          baseBooking.zone,
          "confirmed",
          baseBooking.series_id,
          jsonText(baseBooking.policy),
          baseBooking.identity_status,
          baseBooking.review_id,
          baseBooking.activity_id,
          baseBooking.created_at,
          baseBooking.updated_at,
          baseBooking.cancelled_at,
          baseBooking.completed_at,
          1,
        ],
      );
    }
    const expectedAppointments = BULK_APPOINTMENT_COUNT + 1;
    const appointmentCountRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking",
    );
    check(
      Number(appointmentCountRows[0]?.count) === expectedAppointments,
      `bulk appointment fixture did not seed ${expectedAppointments} rows`,
    );
    const workingStateBefore = await captureWorkingState();
    check(
      workingStateBefore.business.length === 1 &&
        workingStateBefore.bookings.length === expectedAppointments &&
        workingStateBefore.contacts.length === 2 &&
        workingStateBefore.notes.length === 1 &&
        workingStateBefore.services.length === 1 &&
        workingStateBefore.cmsEntryRevisions.length === 1 &&
        workingStateBefore.locations.length === 1 &&
        JSON.stringify(workingStateBefore.services).includes("Owner edited dental check-up") &&
        JSON.stringify(workingStateBefore.notes).includes(
          "Owner edited contact note preserved across preset revision.",
        ) &&
        JSON.stringify(workingStateBefore.bookings).includes("confirmed") &&
        JSON.stringify(workingStateBefore.cmsEntryRevisions).includes("Owner edited cleaning") &&
        JSON.stringify(workingStateBefore.business).includes(`M46C Dental Studio ${dialect}`),
      "working business setup state mismatch",
    );
    const contactsCount = workingStateBefore.contacts.length;
    pass(
      `M46.C-2 ${dialect}: working dental business created with edited service, CRM contact note, confirmed M17 appointment plus ${BULK_APPOINTMENT_COUNT} SQL fixture appointments (${expectedAppointments} total), CMS entry, edited dental-home revision and edited dental-hero template version`,
    );

    // Preview conflicts before applying the revision.
    const preview = presetListResponseSchema.parse(
      (await req(base, "/api/v1/presets", { cookie: ownerCookie })).json,
    );
    const revisionPreview = preview.revisions.find(
      (entry) => entry.key === "dental" && entry.number === 2,
    );
    const previewByKey = new Map(
      (revisionPreview?.conflicts ?? []).map((conflict) => [conflict.key, conflict]),
    );
    check(
      previewByKey.get("page:dental-home")?.modified === true &&
        previewByKey.get("page:dental-home")?.stale === true &&
        previewByKey.get("page:dental-treatments")?.modified === false &&
        previewByKey.get("page:dental-treatments")?.stale === true &&
        previewByKey.get("template:dental-hero")?.modified === true &&
        previewByKey.get("template:dental-hero")?.stale === true &&
        previewByKey.get("template:dental-treatments")?.modified === false &&
        previewByKey.get("template:dental-treatments")?.stale === true &&
        previewByKey.get("collection:dental-treatments")?.modified === false &&
        previewByKey.get("collection:dental-treatments")?.stale === true &&
        revisionPreview?.conflicts.length === 5,
      `revision preview conflicts mismatch: ${JSON.stringify(revisionPreview?.conflicts)}`,
    );

    const v2Trace = `m46c-v2-trace-${dialect}`;
    const v2DefaultApply = await req(base, "/api/v1/presets/dental/apply", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": v2Trace },
      body: { version: 2, choices: { runKey: `m46c-v2-default-${dialect}` } },
    });
    check(v2DefaultApply.status === 201, `dental v2 default apply failed: ${v2DefaultApply.text}`);
    const v2Default = presetApplyResponseSchema.parse(v2DefaultApply.json);
    const conflictsByKey = new Map(
      v2Default.diff.conflicts.map((conflict) => [conflict.key, conflict]),
    );
    check(
      v2Default.diff.version === 2 &&
        v2Default.diff.modules.activated.length === 0 &&
        v2Default.diff.collections.created.length === 0 &&
        v2Default.diff.collections.preserved.join(",") === "dental-treatments" &&
        v2Default.diff.collections.updated?.join(",") === "dental-treatments" &&
        v2Default.diff.templates.created.join(",") === "dental-aftercare" &&
        v2Default.diff.templates.replaced.join(",") === "dental-treatments" &&
        v2Default.diff.templates.preserved.join(",") === "dental-hero" &&
        v2Default.diff.pages.find((page) => page.pageKey === "dental-home")?.status ===
          "preserved" &&
        v2Default.diff.pages.find((page) => page.pageKey === "dental-home")?.revisionIds.length ===
          0 &&
        v2Default.diff.pages.find((page) => page.pageKey === "dental-treatments")?.status ===
          "replaced" &&
        v2Default.diff.pages.find((page) => page.pageKey === "dental-treatments")?.revisionIds
          .length === 1 &&
        v2Default.diff.pages.find((page) => page.pageKey === "dental-aftercare")?.status ===
          "created" &&
        conflictsByKey.get("page:dental-home")?.resolution === "keep" &&
        conflictsByKey.get("page:dental-home")?.outcome === "preserved" &&
        conflictsByKey.get("page:dental-home")?.modified === true &&
        conflictsByKey.get("page:dental-treatments")?.resolution === "replace" &&
        conflictsByKey.get("page:dental-treatments")?.outcome === "updated" &&
        conflictsByKey.get("page:dental-treatments")?.modified === false &&
        conflictsByKey.get("template:dental-hero")?.resolution === "keep" &&
        conflictsByKey.get("template:dental-hero")?.outcome === "preserved" &&
        conflictsByKey.get("template:dental-hero")?.modified === true &&
        conflictsByKey.get("template:dental-treatments")?.resolution === "replace" &&
        conflictsByKey.get("template:dental-treatments")?.outcome === "updated" &&
        conflictsByKey.get("collection:dental-treatments")?.resolution === "replace" &&
        conflictsByKey.get("collection:dental-treatments")?.outcome === "updated" &&
        conflictsByKey.get("collection:dental-treatments")?.modified === false &&
        v2Default.diff.preserved?.appointments.count === expectedAppointments &&
        v2Default.diff.preserved?.appointments.unchanged === true &&
        v2Default.diff.preserved?.contacts.count === contactsCount &&
        v2Default.diff.preserved?.contacts.unchanged === true &&
        v2Default.diff.preserved?.services.count === 1 &&
        v2Default.diff.preserved?.services.unchanged === true &&
        v2Default.diff.preserved?.cmsEntries.count === 1 &&
        v2Default.diff.preserved?.cmsEntries.unchanged === true &&
        v2Default.diff.preserved?.business.present === true &&
        v2Default.diff.preserved?.business.unchanged === true,
      `dental v2 default diff mismatch: ${JSON.stringify(v2Default.diff)}`,
    );

    const workingStateAfterV2 = await captureWorkingState();
    check(
      canonicalJson(workingStateBefore) === canonicalJson(workingStateAfterV2),
      "preset revision changed appointments, contacts, services, business or CMS entry content",
    );
    const homeAfterV2 = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${dentalHome.id}`, { cookie: ownerCookie })).json,
    );
    check(
      homeAfterV2.headRevision?.id === homeEditParsed.revisionId &&
        JSON.stringify(homeAfterV2.headRevision?.tree).includes("Owner-edited home copy."),
      "edited dental-home page was not preserved",
    );
    const treatmentsAfterV2 = designDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/designs/${dentalTreatmentsDesign.id}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const treatmentsRoot = treatmentsAfterV2.headRevision?.tree.root as
      | { children?: unknown[] }
      | undefined;
    const treatmentsTreeText = JSON.stringify(treatmentsAfterV2.headRevision?.tree);
    check(
      treatmentsAfterV2.headRevision?.status === "draft" &&
        treatmentsAfterV2.headRevision.id !==
          v1.diff.pages.find((page) => page.pageKey === "dental-treatments")?.revisionIds[0] &&
        Array.isArray(treatmentsRoot?.children) &&
        treatmentsRoot.children.length === 1 &&
        treatmentsTreeText.includes("Routine, restorative and aftercare") &&
        !treatmentsTreeText.includes("Owner-edited home copy."),
      `updated dental-treatments page mismatch: ${treatmentsTreeText.slice(0, 300)}`,
    );
    const designsAfterV2 = designListResponseSchema.parse(
      (await req(base, "/api/v1/designs", { cookie: ownerCookie })).json,
    );
    const aftercareDesign = designsAfterV2.designs.find(
      (design) => design.pageKey === "dental-aftercare",
    );
    check(aftercareDesign !== undefined, "dental-aftercare page missing");
    const aftercareDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${aftercareDesign.id}`, { cookie: ownerCookie })).json,
    );
    check(
      JSON.stringify(aftercareDetail.headRevision?.tree).includes("Plan your follow-up"),
      "dental-aftercare draft copy missing",
    );
    const templatesAfterV2 = templateListResponseSchema.parse(
      (await req(base, "/api/v1/templates", { cookie: ownerCookie })).json,
    );
    const heroAfterV2 = templatesAfterV2.templates.find(
      (template) => template.key === "dental-hero",
    );
    const treatmentsTemplateAfterV2 = templatesAfterV2.templates.find(
      (template) => template.key === "dental-treatments",
    );
    const aftercareTemplateAfterV2 = templatesAfterV2.templates.find(
      (template) => template.key === "dental-aftercare",
    );
    check(
      heroAfterV2?.versionCount === 2 &&
        heroAfterV2.latestVersion?.id === heroEditVersion.id &&
        JSON.stringify(heroAfterV2.latestVersion?.content).includes(
          "Owner-edited dental hero copy.",
        ) &&
        treatmentsTemplateAfterV2?.versionCount === 2 &&
        JSON.stringify(treatmentsTemplateAfterV2.latestVersion?.content).includes(
          "Routine, restorative and aftercare",
        ) &&
        aftercareTemplateAfterV2?.versionCount === 1 &&
        JSON.stringify(aftercareTemplateAfterV2.latestVersion?.content).includes(
          "Plan your follow-up",
        ),
      "template version preservation/revision mismatch",
    );
    const collectionAfterV2 = collectionResponseSchema.parse(
      (await req(base, "/api/v1/collections/dental-treatments", { cookie: ownerCookie })).json,
    ).collection;
    const fieldsAfterV2 = collectionAfterV2.activeSchema?.fields ?? [];
    check(
      collectionAfterV2.activeSchema?.number === 2 &&
        fieldsAfterV2.map((field) => field.key).join(",") ===
          "treatment,description,price,aftercare" &&
        fieldsAfterV2.slice(0, 3).every((field) => field.id === fieldIdsByKey.get(field.key)),
      "collection schema update did not preserve existing field ids",
    );
    const entryDetailAfterV2 = await req(
      base,
      `/api/v1/collections/dental-treatments/entries/${entry.entryId}`,
      { cookie: ownerCookie },
    );
    check(
      entryDetailAfterV2.status === 200 &&
        entryDetailAfterV2.text.includes("Owner edited cleaning"),
      "edited CMS entry not preserved after schema update",
    );
    const applicationRow = await inspector.query<{ baseline: unknown; report: unknown }>(
      "SELECT baseline, report FROM preset_application WHERE run_key = ?",
      [`m46c-v2-default-${dialect}`],
    );
    const storedReport = parseJsonColumn(applicationRow[0]?.report);
    const storedBaseline = parseJsonColumn(applicationRow[0]?.baseline);
    const storedConflicts = Array.isArray(storedReport.conflicts)
      ? (storedReport.conflicts as Array<Record<string, unknown>>)
      : [];
    const storedPreserved = parseJsonColumn(storedReport.preserved);
    const baselinePreserved = parseJsonColumn(storedBaseline.preserved);
    check(
      storedConflicts.length === 5 &&
        storedConflicts.some(
          (conflict) =>
            conflict.key === "template:dental-hero" &&
            conflict.resolution === "keep" &&
            conflict.modified === true &&
            conflict.stale === true &&
            conflict.outcome === "preserved",
        ) &&
        storedConflicts.some(
          (conflict) =>
            conflict.key === "collection:dental-treatments" &&
            conflict.resolution === "replace" &&
            conflict.modified === false &&
            conflict.outcome === "updated",
        ) &&
        parseJsonColumn(storedPreserved.appointments).count === expectedAppointments &&
        parseJsonColumn(storedPreserved.contacts).count === contactsCount &&
        parseJsonColumn(baselinePreserved.appointments).count === expectedAppointments &&
        parseJsonColumn(baselinePreserved.contacts).count === contactsCount,
      "application report/baseline did not record conflicts and preserved state",
    );
    const presetV2Row = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM preset WHERE key = 'dental' AND number = 2",
    );
    check(Number(presetV2Row[0]?.count) === 1, "revised built-in preset row not materialized");
    pass(
      `M46.C-3 ${dialect}: dental v2 applied missing defaults, updated still-unmodified template/page/collection preserving entry and field ids, preserved edited page/template and all ${expectedAppointments} appointments (above 500-row API cap), contacts/services/business/CMS content with conflicts recorded`,
    );

    // Reapply the same revision with a new runKey: no duplicate defaults.
    const countsBeforeReapply = await captureResourceCounts();
    const reapplyRunKey = `m46c-v2-reapply-${dialect}`;
    const reapply = await req(base, "/api/v1/presets/dental/apply", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 2, choices: { runKey: reapplyRunKey } },
    });
    check(reapply.status === 201, `dental v2 reapply failed: ${reapply.text}`);
    const reapplyParsed = presetApplyResponseSchema.parse(reapply.json);
    check(
      reapplyParsed.diff.collections.updated?.length === 0 &&
        reapplyParsed.diff.collections.preserved.join(",") === "dental-treatments" &&
        reapplyParsed.diff.templates.created.length === 0 &&
        reapplyParsed.diff.templates.replaced.length === 0 &&
        [...reapplyParsed.diff.templates.preserved].sort().join(",") ===
          "dental-aftercare,dental-hero,dental-treatments" &&
        reapplyParsed.diff.pages.every(
          (page) => page.status === "preserved" && page.revisionIds.length === 0,
        ) &&
        reapplyParsed.diff.conflicts.length === 7 &&
        reapplyParsed.diff.conflicts.every(
          (conflict) => conflict.resolution === "keep" && conflict.outcome === "preserved",
        ) &&
        reapplyParsed.diff.preserved?.appointments.count === expectedAppointments &&
        reapplyParsed.diff.preserved?.contacts.count === contactsCount,
      `dental v2 reapply diff mismatch: ${JSON.stringify(reapplyParsed.diff)}`,
    );
    const countsAfterReapply = await captureResourceCounts();
    check(
      canonicalJson({
        designs: countsBeforeReapply.designs,
        design_revisions: countsBeforeReapply.design_revisions,
        templates: countsBeforeReapply.templates,
        template_versions: countsBeforeReapply.template_versions,
        collections: countsBeforeReapply.collections,
        cms_schemas: countsBeforeReapply.cms_schemas,
        cms_entry_revisions: countsBeforeReapply.cms_entry_revisions,
        import_results: countsBeforeReapply.import_results,
      }) ===
        canonicalJson({
          designs: countsAfterReapply.designs,
          design_revisions: countsAfterReapply.design_revisions,
          templates: countsAfterReapply.templates,
          template_versions: countsAfterReapply.template_versions,
          collections: countsAfterReapply.collections,
          cms_schemas: countsAfterReapply.cms_schemas,
          cms_entry_revisions: countsAfterReapply.cms_entry_revisions,
          import_results: countsAfterReapply.import_results,
        }),
      "reapply created duplicate pages/templates/collections/imports",
    );
    const reapplyReplay = await req(base, "/api/v1/presets/dental/apply", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 2, choices: { runKey: reapplyRunKey } },
    });
    const reapplyReplayParsed =
      reapplyReplay.status === 200 ? presetApplyResponseSchema.parse(reapplyReplay.json) : null;
    const reapplyFirstJson = canonicalJson(reapplyParsed);
    const reapplyReplayJson = canonicalJson(reapplyReplayParsed ?? reapplyReplay.json);
    let replayDiffAt = 0;
    while (
      replayDiffAt < reapplyFirstJson.length &&
      replayDiffAt < reapplyReplayJson.length &&
      reapplyFirstJson[replayDiffAt] === reapplyReplayJson[replayDiffAt]
    ) {
      replayDiffAt += 1;
    }
    check(
      reapplyReplayParsed !== null && reapplyFirstJson === reapplyReplayJson,
      `revision runKey replay mismatch at ${replayDiffAt}: first=${reapplyFirstJson.slice(Math.max(0, replayDiffAt - 120), replayDiffAt + 220)} replay=${reapplyReplayJson.slice(Math.max(0, replayDiffAt - 120), replayDiffAt + 220)}`,
    );
    expectError(
      await req(base, "/api/v1/presets/dental/apply", {
        method: "POST",
        cookie: ownerCookie,
        body: { version: 1, choices: { runKey: reapplyRunKey } },
      }),
      409,
      "PRESET_RUN_CONFLICT",
    );

    const choiceTrace = `m46c-v2-choices-trace-${dialect}`;
    const choicesApply = await req(base, "/api/v1/presets/dental/apply", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": choiceTrace },
      body: {
        version: 2,
        choices: {
          runKey: `m46c-v2-choices-${dialect}`,
          conflicts: { "template:dental-hero": "replace", "page:dental-home": "skip" },
        },
      },
    });
    check(choicesApply.status === 201, `dental v2 choices apply failed: ${choicesApply.text}`);
    const choices = presetApplyResponseSchema.parse(choicesApply.json);
    const choiceConflicts = new Map(
      choices.diff.conflicts.map((conflict) => [conflict.key, conflict]),
    );
    check(
      choices.diff.templates.replaced.join(",") === "dental-hero" &&
        [...choices.diff.templates.preserved].sort().join(",") ===
          "dental-aftercare,dental-treatments" &&
        choices.diff.pages.find((page) => page.pageKey === "dental-home")?.status === "skipped" &&
        choices.diff.pages.find((page) => page.pageKey === "dental-home")?.revisionIds.length ===
          0 &&
        choiceConflicts.get("template:dental-hero")?.resolution === "replace" &&
        choiceConflicts.get("template:dental-hero")?.outcome === "updated" &&
        choiceConflicts.get("page:dental-home")?.resolution === "skip" &&
        choiceConflicts.get("page:dental-home")?.outcome === "skipped" &&
        choices.diff.preserved?.appointments.count === expectedAppointments &&
        choices.diff.preserved?.contacts.count === contactsCount,
      `explicit replace/skip conflicts mismatch: ${JSON.stringify(choices.diff)}`,
    );
    const templatesAfterChoices = templateListResponseSchema.parse(
      (await req(base, "/api/v1/templates", { cookie: ownerCookie })).json,
    );
    const heroAfterChoices = templatesAfterChoices.templates.find(
      (template) => template.key === "dental-hero",
    );
    const homeAfterChoices = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${dentalHome.id}`, { cookie: ownerCookie })).json,
    );
    check(
      heroAfterChoices?.versionCount === 3 &&
        heroAfterChoices.latestVersion?.number === 3 &&
        JSON.stringify(heroAfterChoices.latestVersion?.content).includes(
          "Preventive check-ups, hygiene visits, restorative treatment and aftercare planning.",
        ) &&
        homeAfterChoices.headRevision?.id === homeEditParsed.revisionId &&
        JSON.stringify(homeAfterChoices.headRevision?.tree).includes("Owner-edited home copy."),
      "owner replace/skip did not preserve edited page or create replacement template version",
    );
    const choicesReportRows = await inspector.query<{ report: unknown }>(
      "SELECT report FROM preset_application WHERE run_key = ?",
      [`m46c-v2-choices-${dialect}`],
    );
    const choicesReport = parseJsonColumn(choicesReportRows[0]?.report);
    const choicesStoredConflicts = Array.isArray(choicesReport.conflicts)
      ? (choicesReport.conflicts as Array<Record<string, unknown>>)
      : [];
    check(
      choicesStoredConflicts.length === 7 &&
        choicesStoredConflicts.some(
          (conflict) =>
            conflict.key === "template:dental-hero" &&
            conflict.resolution === "replace" &&
            conflict.outcome === "updated",
        ) &&
        choicesStoredConflicts.some(
          (conflict) =>
            conflict.key === "page:dental-home" &&
            conflict.resolution === "skip" &&
            conflict.outcome === "skipped",
        ),
      "explicit conflict choices not recorded in application report",
    );
    const workingStateAfterChoices = await captureWorkingState();
    check(
      canonicalJson(workingStateBefore) === canonicalJson(workingStateAfterChoices),
      "revision choices changed preserved business records",
    );

    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action IN ('preset.applied', 'preset.apply.rejected') ORDER BY at ASC",
    );
    const v2AuditChange = parseJsonColumn(
      auditRows.find((row) => row.action === "preset.applied" && row.trace === v2Trace)?.change,
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJsonColumn(row.change))).join(" ");
    check(
      auditRows.length === 4 &&
        auditRows.every((row) => row.action === "preset.applied") &&
        auditRows.some((row) => row.trace === v1Trace) &&
        auditRows.some((row) => row.trace === v2Trace) &&
        auditRows.some((row) => row.trace === choiceTrace) &&
        !auditText.includes("Owner edited") &&
        !auditText.includes("Preserved Patient") &&
        !auditText.includes("Dental check-up") &&
        !auditText.includes("Routine, restorative") &&
        !auditText.includes("aftercare planning") &&
        auditText.includes('"conflictCount"') &&
        auditText.includes('"editedConflictCount"') &&
        auditText.includes('"appointmentsPreserved"') &&
        auditText.includes('"contactsPreserved"') &&
        auditText.includes('"cmsEntriesPreserved"') &&
        v2AuditChange.appointmentsPreserved === expectedAppointments &&
        v2AuditChange.contactsPreserved === contactsCount &&
        v2AuditChange.servicesPreserved === 1 &&
        v2AuditChange.cmsEntriesPreserved === 1,
      "audit rows missing redaction or conflict/preservation counts",
    );
    const outboxRows = await inspector.query<{
      aggregate_id: string;
      stream_sequence: number | string;
      event_version: number | string;
      payload: unknown;
      trace: string;
    }>(
      "SELECT aggregate_id, stream_sequence, event_version, payload, trace FROM outbox WHERE event_type = 'preset.applied' AND aggregate_type = 'preset' ORDER BY aggregate_id ASC, stream_sequence ASC",
    );
    const outboxKeyCounts = new Map<string, number>();
    for (const row of outboxRows) {
      outboxKeyCounts.set(row.aggregate_id, (outboxKeyCounts.get(row.aggregate_id) ?? 0) + 1);
      const payload = parseJsonColumn(row.payload);
      if (
        Object.keys(payload).sort().join(",") !== "presetKey,runId" ||
        Number(row.event_version) !== 1 ||
        Number(row.stream_sequence) !== outboxKeyCounts.get(row.aggregate_id)
      ) {
        throw new Error(
          `preset.applied outbox sequential/payload mismatch: ${JSON.stringify(row)}`,
        );
      }
    }
    check(
      outboxRows.length === 4 &&
        outboxKeyCounts.get("dental:1") === 1 &&
        outboxKeyCounts.get("dental:2") === 3 &&
        outboxRows.some((row) => row.trace === v1Trace) &&
        outboxRows.some((row) => row.trace === v2Trace) &&
        outboxRows.some((row) => row.trace === choiceTrace),
      "preset.applied outbox aggregate/stream/trace mismatch",
    );
    pass(
      `M46.C-4 ${dialect}: revised preset reapply created no duplicate defaults, runKey replay/conflict idempotent, explicit replace/skip recorded in application report, audit/outbox redacted with counts and sequenced streams`,
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(reSignIn.status === 200, "owner sign-in after restart failed");
    const ownerCookieAfter = cookieHeader(reSignIn.response);
    const reloaded = presetListResponseSchema.parse(
      (await req(base, "/api/v1/presets", { cookie: ownerCookieAfter })).json,
    );
    const replayAfterRestart = await req(base, "/api/v1/presets/dental/apply", {
      method: "POST",
      cookie: ownerCookieAfter,
      body: { version: 2, choices: { runKey: `m46c-v2-default-${dialect}` } },
    });
    const workingStateAfterRestart = await captureWorkingState();
    const countsAfterRestart = await captureResourceCounts();
    const schemaAfterRestart = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(
      reloaded.revisions.find((entry) => entry.key === "dental" && entry.number === 2)
        ?.materialized === true &&
        reloaded.presets.some((entry) => entry.key === "dental" && entry.number === 1) &&
        reloaded.presets.some((entry) => entry.key === "dental" && entry.number === 2) &&
        replayAfterRestart.status === 200 &&
        canonicalJson(presetApplyResponseSchema.parse(replayAfterRestart.json)) ===
          canonicalJson(v2Default) &&
        countsAfterRestart.applications === 4 &&
        countsAfterRestart.events === 4 &&
        countsAfterRestart.applied_audits === 4 &&
        canonicalJson(workingStateBefore) === canonicalJson(workingStateAfterRestart) &&
        Number(schemaAfterRestart[0]?.schema_level) === SCHEMA_LEVEL,
      "revision state, conflict records, preserved content or replay did not persist after restart",
    );
    pass(
      `M46.C ${dialect}: revised preset materialization, conflict records, preserved working business state and idempotent replay persisted after restart with schema level ${SCHEMA_LEVEL}`,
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
  process.stdout.write("M46.C checks passed\n");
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
