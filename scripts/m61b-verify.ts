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
  helpProgressResponseSchema,
  helpResponseSchema,
  locationResponseSchema,
  moduleTransitionResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M61B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson<T = Record<string, unknown>>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}
interface Inspector {
  query<T>(sqlText: string, params?: unknown[]): Promise<T[]>;
  run(sqlText: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path);
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return db.query(sqlText).all(...params) as T[];
    },
    async run(sqlText: string, params: unknown[] = []) {
      db.query(sqlText).run(...params);
    },
    async close() {
      db.close();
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
    async run(sqlText: string, params: unknown[] = []) {
      await pool.query(convert(sqlText), params);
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
const workDir = mkdtempSync(join(WORK_DIR, "m61b-"));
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
    const path = join(workDir, `m61b-${databaseCounter}.sqlite`);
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
  const name = `svc_m61b_${process.pid}_${databaseCounter}`;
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
  const env = {
    ...db.env,
    BETTER_AUTH_SECRET: `m61b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m61b-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m61b-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: env.INSTALL_CLAIM_TOKEN },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const noRoleSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `norole-m61b-${dialect}@example.test`, password: PASSWORD, name: "No Help" },
    });
    check(noRoleSignUp.status === 200, `no-role signup failed: ${noRoleSignUp.text}`);
    const noRoleCookie = cookieHeader(noRoleSignUp.response);
    expectError(
      await req(base, "/api/v1/help?context=general&locale=en", { cookie: noRoleCookie }),
      403,
      "FORBIDDEN",
    );
    const activateWebsite = await req(base, "/api/v1/modules/website/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 1 },
    });
    check(activateWebsite.status === 200, `website activation failed: ${activateWebsite.text}`);
    moduleTransitionResponseSchema.parse(activateWebsite.json);
    const getHelp = async () =>
      helpResponseSchema.parse(
        (await req(base, "/api/v1/help?context=general&locale=en", { cookie: ownerCookie })).json,
      );
    const advance = async (guideKey: string, step: string, action: "advance" | "skip" | "reset") =>
      req(base, "/api/v1/help/progress", {
        method: "POST",
        cookie: ownerCookie,
        body: { guideKey, step, action },
      });

    const initial = await getHelp();
    const publishGuide = initial.guides.find((guide) => guide.key === "publish-release");
    const bookingGuide = initial.guides.find((guide) => guide.key === "receive-booking");
    const restoreGuide = initial.guides.find((guide) => guide.key === "restore-backups");
    const auditByHref = new Map(initial.routeAudit.map((entry) => [entry.href, entry]));
    check(
      publishGuide?.version === 1 &&
        publishGuide.releaseRange === "*" &&
        publishGuide.title === "Publish a website release" &&
        publishGuide.steps.some(
          (step) => step.id === "prepare-draft" && step.action?.href === "/admin/studio",
        ) &&
        !initial.guides.some((guide) => guide.key === "publish-release" && guide.version === 2) &&
        bookingGuide?.version === 1 &&
        bookingGuide.releaseRange === "*" &&
        bookingGuide.steps.some(
          (step) => step.id === "confirm-booking" && step.verify === "booking_confirmed",
        ) &&
        restoreGuide?.version === 1 &&
        restoreGuide.releaseRange === "*" &&
        restoreGuide.steps.some(
          (step) => step.id === "verify-restore" && step.verify === "backup_verified_restore",
        ) &&
        auditByHref.get("/admin/business")?.status === "ok" &&
        auditByHref.get("/admin/catalog")?.status === "ok" &&
        auditByHref.get("/admin/bookings")?.status === "ok" &&
        auditByHref
          .get("/admin/bookings")
          ?.sources.some(
            (source) => source.source === "guide" && source.key === "receive-booking",
          ) === true &&
        auditByHref.get("/admin/backups")?.status === "ok" &&
        auditByHref
          .get("/admin/backups")
          ?.sources.some(
            (source) => source.source === "guide" && source.key === "restore-backups",
          ) === true &&
        auditByHref.get("/admin/health")?.status === "ok",
      `initial versioned guides mismatch: ${JSON.stringify(initial)}`,
    );
    pass(
      `M61.B-1 ${dialect}: versioned guides resolved release-matched publish-release v1 (excluding future v2), receive-booking and restore-backups with valid routes and help.read authorization`,
    );

    // Publishing walkthrough verification and skip/advance semantics.
    const pubAdvance1 = await advance("publish-release", "prepare-draft", "advance");
    check(pubAdvance1.status === 200, `publish advance1 failed: ${pubAdvance1.text}`);
    check(
      helpProgressResponseSchema.parse(pubAdvance1.json).step === "run-preview",
      "publish step1 mismatch",
    );
    expectError(
      await advance("publish-release", "run-preview", "advance"),
      409,
      "GUIDE_STEP_UNVERIFIED",
    );
    const pubSkip = await advance("publish-release", "run-preview", "skip");
    check(pubSkip.status === 200, `publish skip failed: ${pubSkip.text}`);
    check(
      helpProgressResponseSchema.parse(pubSkip.json).step === "publish-live",
      "publish skip mismatch",
    );
    expectError(
      await advance("publish-release", "publish-live", "advance"),
      409,
      "GUIDE_STEP_UNVERIFIED",
    );
    const pubComplete = await advance("publish-release", "publish-live", "skip");
    check(pubComplete.status === 200, `publish complete failed: ${pubComplete.text}`);
    check(
      helpProgressResponseSchema.parse(pubComplete.json).completed === true,
      "publish not complete",
    );
    const wrongStep = await advance("publish-release", "prepare-draft", "advance");
    check(wrongStep.status === 200, "completed publish guide should remain complete");

    // Booking guide requires a verified confirmed booking.
    const bookAdvance1 = await advance("receive-booking", "configure-hours", "advance");
    check(bookAdvance1.status === 200, `booking advance1 failed: ${bookAdvance1.text}`);
    const bookAdvance2 = await advance("receive-booking", "publish-service", "advance");
    check(bookAdvance2.status === 200, `booking advance2 failed: ${bookAdvance2.text}`);
    expectError(
      await advance("receive-booking", "confirm-booking", "advance"),
      409,
      "GUIDE_STEP_UNVERIFIED",
    );

    // Real booking fixture to satisfy booking_confirmed.
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Guided Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Guided Studio", zone: "UTC", address: { line1: "1 Main", city: "Metro" } },
        })
      ).json,
    ).location;
    const week = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "09:00", end: "17:00" }],
    }));
    const hours = await req(base, `/api/v1/locations/${location.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week, exceptions: [], zone: "UTC" },
    });
    check(hours.status === 200, `hours failed: ${hours.text}`);
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Guides", position: 1 },
        })
      ).json,
    ).category;
    const service = catalogServiceResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/services", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            categoryId: category.id,
            title: "Guided Consultation",
            kind: "service",
            pricing: "fixed",
            durationMin: 60,
            beforeMin: 0,
            afterMin: 0,
            bookable: true,
          },
        })
      ).json,
    ).service;
    const offering = await req(
      base,
      `/api/v1/catalog/services/${service.id}/offerings/${location.id}`,
      {
        method: "PUT",
        cookie: ownerCookie,
        body: { amount: 5000, currency: "USD", visible: true },
      },
    );
    check(offering.status === 200, `offering failed: ${offering.text}`);
    async function createResource(kind: "staff" | "room", name: string) {
      const response = await req(base, "/api/v1/resources", {
        method: "POST",
        cookie: ownerCookie,
        body: { kind, name, locationId: location.id, capacity: 1 },
      });
      check(response.status === 201, `resource failed: ${response.text}`);
      return resourceResponseSchema.parse(response.json).resource;
    }
    const staff = await createResource("staff", "Guided Practitioner");
    const room = await createResource("room", "Guided Room");
    const qualification = await req(base, `/api/v1/resources/${staff.id}/qualifications`, {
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
    for (const resourceId of [staff.id, room.id]) {
      const roster = await req(base, `/api/v1/resources/${resourceId}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { zone: "UTC", rules: [baseRule] },
      });
      check(roster.status === 200, `roster failed: ${roster.text}`);
      resourceRosterResponseSchema.parse(roster.json);
    }
    const holdResponse = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `m61b-hold-${dialect}` },
      body: {
        locationId: location.id,
        serviceId: service.id,
        start: Date.UTC(2027, 2, 5, 10, 0, 0),
        contact: { display: "Guided Guest", email: `guided-m61b-${dialect}@example.test` },
      },
    });
    check(holdResponse.status === 201, `hold failed: ${holdResponse.text}`);
    const hold = bookingHoldCreateResponseSchema.parse(holdResponse.json);
    const confirmBooking = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: hold.ownerKey, termsVersion: 1 },
    });
    check(confirmBooking.status === 201, `confirm failed: ${confirmBooking.text}`);
    bookingConfirmResponseSchema.parse(confirmBooking.json);
    const bookComplete = await advance("receive-booking", "confirm-booking", "advance");
    check(bookComplete.status === 200, `booking complete failed: ${bookComplete.text}`);
    check(
      helpProgressResponseSchema.parse(bookComplete.json).completed === true,
      "booking guide not complete",
    );

    // Backup guide requires a verified restore; seed verified restore record for fixture.
    const restoreAdvance1 = await advance("restore-backups", "capture-backup", "advance");
    check(restoreAdvance1.status === 200, `restore advance1 failed: ${restoreAdvance1.text}`);
    expectError(
      await advance("restore-backups", "verify-restore", "advance"),
      409,
      "GUIDE_STEP_UNVERIFIED",
    );
    const now = Date.now();
    const backupId = `m61b-backup-${dialect}`;
    const restoreId = `m61b-restore-${dialect}`;
    await db.inspector.run(
      "INSERT INTO backup (id, snapshot_key, kind, destination_ref, schema_version, cutoff_at, state, manifest_ref, recovery_key_ref, database_digest, database_bytes, verified_at, created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        backupId,
        `m61b-snap-${dialect}`,
        "disaster",
        "m61b-dest",
        "69",
        now,
        "verified",
        "m61b-manifest",
        "env:M61B_KEY",
        null,
        null,
        now,
        now,
        now,
        1,
      ],
    );
    const restoreReportSql =
      dialect === "postgres"
        ? "INSERT INTO restore (id, backup_id, target_ref, target_storage_bucket, state, report, created_at, updated_at, verified_at, cutover_at, revision) VALUES (?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?, ?, ?)"
        : "INSERT INTO restore (id, backup_id, target_ref, target_storage_bucket, state, report, created_at, updated_at, verified_at, cutover_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
    await db.inspector.run(restoreReportSql, [
      restoreId,
      backupId,
      "m61b-target",
      "service-platform",
      "verified",
      "{}",
      now,
      now,
      now,
      null,
      1,
    ]);
    const restoreAdvance2 = await advance("restore-backups", "verify-restore", "advance");
    check(restoreAdvance2.status === 200, `restore verify failed: ${restoreAdvance2.text}`);
    check(
      helpProgressResponseSchema.parse(restoreAdvance2.json).step === "confirm-health",
      "restore next mismatch",
    );
    const restoreComplete = await advance("restore-backups", "confirm-health", "advance");
    check(restoreComplete.status === 200, `restore complete failed: ${restoreComplete.text}`);
    check(
      helpProgressResponseSchema.parse(restoreComplete.json).completed === true,
      "restore guide not complete",
    );
    const guideOutbox = await db.inspector.query<{ aggregate_id: string; payload: unknown }>(
      "SELECT aggregate_id, payload FROM outbox WHERE event_type = 'guide.completed' ORDER BY aggregate_id",
    );
    check(
      guideOutbox.length === 3 &&
        guideOutbox.some(
          (row) =>
            row.aggregate_id === `${ownerId}:publish-release` &&
            parseJson<{ guideId?: string }>(row.payload).guideId === "publish-release",
        ) &&
        guideOutbox.some(
          (row) =>
            row.aggregate_id === `${ownerId}:receive-booking` &&
            parseJson<{ guideId?: string }>(row.payload).guideId === "receive-booking",
        ) &&
        guideOutbox.some(
          (row) =>
            row.aggregate_id === `${ownerId}:restore-backups` &&
            parseJson<{ guideId?: string }>(row.payload).guideId === "restore-backups",
        ),
      `guide completion outbox mismatch: ${JSON.stringify(guideOutbox)}`,
    );
    const guideAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'guide.completed'",
    );
    check(Number(guideAudit[0]?.count) === 3, "guide completion audit count mismatch");
    pass(
      `M61.B-2 ${dialect}: publish, booking and restore walkthroughs blocked unverified steps, advanced after verified domain records, completed with guide.completed outbox and audit`,
    );

    // Renamed control: stale action becomes null and route audit shows route_not_found, but steps stay usable.
    const renamedSteps = [
      {
        id: "capture-backup",
        title: "Capture a recovery point",
        instruction: "Renamed control simulation",
        verify: "acknowledge",
        action: {
          label: "Open renamed backups",
          href: "/admin/renamed-backups",
          ability: "backup.operate",
          moduleKey: null,
        },
      },
      {
        id: "verify-restore",
        title: "Verify a restore",
        instruction: "Restore into isolation and verify.",
        verify: "backup_verified_restore",
        action: {
          label: "Open backup restores",
          href: "/admin/backups",
          ability: "backup.operate",
          moduleKey: null,
        },
      },
      {
        id: "confirm-health",
        title: "Confirm cutover readiness",
        instruction: "Confirm cutover readiness.",
        verify: "acknowledge",
        action: null,
      },
    ];
    const updateStepsSql =
      dialect === "postgres"
        ? "UPDATE help_walkthrough SET steps = CAST(? AS jsonb) WHERE key = ? AND version = 1"
        : "UPDATE help_walkthrough SET steps = ? WHERE key = ? AND version = 1";
    await db.inspector.run(updateStepsSql, [JSON.stringify(renamedSteps), "restore-backups"]);
    const renamedHelp = await getHelp();
    const renamedGuide = renamedHelp.guides.find((guide) => guide.key === "restore-backups");
    const renamedAudit = new Map(renamedHelp.routeAudit.map((entry) => [entry.href, entry]));
    check(
      renamedGuide?.steps.find((step) => step.id === "capture-backup")?.action === null &&
        renamedAudit.get("/admin/renamed-backups")?.kind === "admin" &&
        renamedAudit.get("/admin/renamed-backups")?.status === "route_not_found" &&
        renamedAudit
          .get("/admin/renamed-backups")
          ?.sources.some(
            (source) =>
              source.source === "guide" &&
              source.key === "restore-backups" &&
              source.stepId === "capture-backup",
          ) === true,
      `renamed control route audit mismatch: ${JSON.stringify(renamedHelp.routeAudit)}`,
    );
    const reset = await advance("restore-backups", "capture-backup", "reset");
    check(reset.status === 200, `reset failed: ${reset.text}`);
    const renamedAdvance = await advance("restore-backups", "capture-backup", "advance");
    check(renamedAdvance.status === 200, `renamed control trapped advance: ${renamedAdvance.text}`);
    check(
      helpProgressResponseSchema.parse(renamedAdvance.json).step === "verify-restore",
      "renamed step advance mismatch",
    );
    const guideRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM help_walkthrough",
    );
    const futureV2 = await db.inspector.query<{ count: number | string; release_range: string }>(
      "SELECT COUNT(*) AS count, MIN(release_range) AS release_range FROM help_walkthrough WHERE key = 'publish-release' AND version = 2",
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(
      Number(guideRows[0]?.count) === 6 &&
        Number(futureV2[0]?.count) === 1 &&
        futureV2[0]?.release_range === ">=2.0.0" &&
        Number(schemaRow[0]?.schema_level) === 70,
      `versioned guide schema rows mismatch: ${JSON.stringify({ guideRows, futureV2, schemaRow })}`,
    );
    pass(
      `M61.B-3 ${dialect}: renamed control action resolved null with route_not_found audit while guide steps remained advanceable, release-gated v2 row persisted and schema 70 verified`,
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
  process.stdout.write("M61.B checks passed\n");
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
