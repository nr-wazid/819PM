#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  crmBulkApplyResponseSchema,
  crmBulkPreviewResponseSchema,
  crmContactDetailResponseSchema,
  crmContactFieldsUpdateResponseSchema,
  crmContactListResponseSchema,
  crmExportResponseSchema,
  crmImportResponseSchema,
  crmImportRunResponseSchema,
  crmIntakeResponseSchema,
  crmMergeResponseSchema,
  crmMergeReverseResponseSchema,
  crmScoreRuleResponseSchema,
  crmTagCreateResponseSchema,
  crmTagDeleteResponseSchema,
  crmTagListResponseSchema,
  crmTagSummaryListResponseSchema,
  fieldMaskResponseSchema,
  grantChangeResponseSchema,
  preferenceUpdateResponseSchema,
  privacyExportDocumentSchema,
  privacyRequestProcessResponseSchema,
  privacyRequestResponseSchema,
  roleUpsertResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, listMigrations, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M16C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
) {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status}: ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
  return parsed.data;
}
async function signUpUser(
  baseUrl: string,
  email: string,
  name: string,
): Promise<{ id: string; cookie: string }> {
  const signUp = await req(baseUrl, "/api/auth/sign-up/email", {
    method: "POST",
    body: { email, password: PASSWORD, name },
  });
  check(signUp.status === 200, `sign-up failed: ${signUp.text}`);
  const user = (signUp.json as { user?: { id?: string } }).user;
  check(typeof user?.id === "string", "sign-up user id missing");
  return { id: user.id, cookie: cookieHeader(signUp.response) };
}
async function signIn(baseUrl: string, email: string): Promise<{ cookie: string; id: string }> {
  const response = await req(baseUrl, "/api/auth/sign-in/email", {
    method: "POST",
    body: { email, password: PASSWORD },
  });
  check(response.status === 200, `sign-in failed for ${email}: ${response.text}`);
  const user = (response.json as { user?: { id?: string } }).user;
  check(typeof user?.id === "string", "sign-in user id missing");
  return { cookie: cookieHeader(response.response), id: user.id };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m16c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  const allMigrations = listMigrations(dialect);
  const priorMigrations = allMigrations.slice(0, -1);
  const latestMigration = allMigrations[allMigrations.length - 1];
  check(allMigrations.length === 91, `expected schema level 91, got ${allMigrations.length}`);
  check(
    latestMigration?.id === "0090_crm_actor_idempotency",
    `latest migration mismatch: ${latestMigration?.id ?? "none"}`,
  );
  let installedId = "";
  if (dialect === "sqlite") {
    const path = join(workDir, "m16c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    const priorResult = await setup.migrate({ migrations: priorMigrations });
    check(
      priorResult.applied.length === priorMigrations.length &&
        priorResult.schemaLevel === priorMigrations.length &&
        !priorResult.applied.includes("0090_crm_actor_idempotency"),
      `sqlite prior migration setup mismatch: ${JSON.stringify(priorResult)}`,
    );
    const priorInstallation = await bootstrapInstallation(setup, {
      schemaLevel: priorMigrations.length,
    });
    installedId = priorInstallation.id;
    await setup.close();
    const seed = new Database(path);
    seed.exec(
      `INSERT INTO crm_import_run (id, idempotency_key, request_hash, total_rows, created_count, updated_count, candidate_count, skipped_count, error_count, outcomes, created_at, revision) VALUES ('legacy-import-run', 'legacy-import-key', 'legacy-hash', 0, 0, 0, 0, 0, 0, '[]', 1, 1)`,
    );
    seed.exec(
      `INSERT INTO crm_bulk_run (id, idempotency_key, request_hash, target_count, updated_count, skipped_count, tags_added, tags_removed, fields_changed, outcomes, created_at, revision) VALUES ('legacy-bulk-run', 'legacy-bulk-key', 'legacy-hash', 0, 0, 0, 0, 0, 0, '[]', 1, 1)`,
    );
    seed.close();
    const upgrade = openSqliteDatabase(path);
    const upgradeResult = await upgrade.migrate();
    check(
      upgradeResult.applied.length === 1 &&
        upgradeResult.applied[0] === "0090_crm_actor_idempotency" &&
        upgradeResult.alreadyApplied.length === priorMigrations.length &&
        upgradeResult.schemaLevel === allMigrations.length,
      `sqlite upgrade mismatch: ${JSON.stringify(upgradeResult)}`,
    );
    const rerun = await upgrade.migrate();
    check(
      rerun.applied.length === 0 && rerun.checksumVerified === allMigrations.length,
      "sqlite migration rerun checksum mismatch",
    );
    const install = await upgrade.transaction(async (tx) => tx.installations.getSingleton());
    check(
      install?.schemaLevel === allMigrations.length,
      `sqlite upgraded installation schema level mismatch: ${install?.schemaLevel}`,
    );
    await upgrade.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m16c_${process.pid}`;
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE "${name}"`);
    createdDatabases.push(name);
    const url = new URL(PG_ADMIN_URL);
    url.pathname = `/${name}`;
    const target = url.toString();
    const setup = openPostgresDatabase(target);
    const priorResult = await setup.migrate({ migrations: priorMigrations });
    check(
      priorResult.applied.length === priorMigrations.length &&
        priorResult.schemaLevel === priorMigrations.length &&
        !priorResult.applied.includes("0090_crm_actor_idempotency"),
      `postgres prior migration setup mismatch: ${JSON.stringify(priorResult)}`,
    );
    const priorInstallation = await bootstrapInstallation(setup, {
      schemaLevel: priorMigrations.length,
    });
    installedId = priorInstallation.id;
    await setup.close();
    const seedPool = new Pool({ connectionString: target, max: 1 });
    await seedPool.query(
      `INSERT INTO "crm_import_run" ("id", "idempotency_key", "request_hash", "total_rows", "created_count", "updated_count", "candidate_count", "skipped_count", "error_count", "outcomes", "created_at", "revision") VALUES ('legacy-import-run', 'legacy-import-key', 'legacy-hash', 0, 0, 0, 0, 0, 0, '[]'::jsonb, 1, 1)`,
    );
    await seedPool.query(
      `INSERT INTO "crm_bulk_run" ("id", "idempotency_key", "request_hash", "target_count", "updated_count", "skipped_count", "tags_added", "tags_removed", "fields_changed", "outcomes", "created_at", "revision") VALUES ('legacy-bulk-run', 'legacy-bulk-key', 'legacy-hash', 0, 0, 0, 0, 0, 0, '[]'::jsonb, 1, 1)`,
    );
    await seedPool.end();
    const upgrade = openPostgresDatabase(target);
    const upgradeResult = await upgrade.migrate();
    check(
      upgradeResult.applied.length === 1 &&
        upgradeResult.applied[0] === "0090_crm_actor_idempotency" &&
        upgradeResult.alreadyApplied.length === priorMigrations.length &&
        upgradeResult.schemaLevel === allMigrations.length,
      `postgres upgrade mismatch: ${JSON.stringify(upgradeResult)}`,
    );
    const rerun = await upgrade.migrate();
    check(
      rerun.applied.length === 0 && rerun.checksumVerified === allMigrations.length,
      "postgres migration rerun checksum mismatch",
    );
    const install = await upgrade.transaction(async (tx) => tx.installations.getSingleton());
    check(
      install?.schemaLevel === allMigrations.length,
      `postgres upgraded installation schema level mismatch: ${install?.schemaLevel}`,
    );
    await upgrade.close();
    env = { DB_DIALECT: "postgres", DATABASE_URL: target };
    inspector = pgInspector(target);
  }
  const legacyImportRows = await inspector.query<{
    installation_id: string;
    actor_key: string;
    idempotency_key: string;
    total_rows: number | string;
    outcomes: unknown;
  }>(
    "SELECT installation_id, actor_key, idempotency_key, total_rows, outcomes FROM crm_import_run WHERE id = ?",
    ["legacy-import-run"],
  );
  const legacyBulkRows = await inspector.query<{
    installation_id: string;
    actor_key: string;
    idempotency_key: string;
    target_count: number | string;
    outcomes: unknown;
  }>(
    "SELECT installation_id, actor_key, idempotency_key, target_count, outcomes FROM crm_bulk_run WHERE id = ?",
    ["legacy-bulk-run"],
  );
  check(
    legacyImportRows.length === 1 &&
      legacyImportRows[0]?.installation_id === installedId &&
      legacyImportRows[0]?.actor_key === "legacy" &&
      legacyImportRows[0]?.idempotency_key === "legacy-import-key" &&
      Number(legacyImportRows[0]?.total_rows) === 0 &&
      Array.isArray(parseJson(legacyImportRows[0]?.outcomes)) &&
      legacyBulkRows.length === 1 &&
      legacyBulkRows[0]?.installation_id === installedId &&
      legacyBulkRows[0]?.actor_key === "legacy" &&
      legacyBulkRows[0]?.idempotency_key === "legacy-bulk-key" &&
      Number(legacyBulkRows[0]?.target_count) === 0,
    `legacy idempotency backfill mismatch: ${JSON.stringify({ legacyImportRows, legacyBulkRows })}`,
  );
  pass(
    `M16.C ${dialect}: upgraded prior 90-migration schema to schema 91 with migration 0090_crm_actor_idempotency and preserved legacy rows`,
  );

  const port = await freePort();
  const claimToken = `m16c-claim-token-${dialect}-${process.pid}`;
  const ledgerPath = join(workDir, `ledger-${dialect}.jsonl`);
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m16c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
    ERASURE_LEDGER_PATH: ledgerPath,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const page = await req(base, "/admin/crm");
    check(
      page.status === 200 && page.text.includes("CRM contacts and enquiries"),
      "CRM admin page missing",
    );
    const ownerEmail = `owner-m16c-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const ownerOwner = await signIn(base, ownerEmail);
    const ownerCookie = ownerOwner.cookie;
    const staffA = await signUpUser(base, `staff-a-m16c-${dialect}@example.test`, "Staff A");
    const staffB = await signUpUser(base, `staff-b-m16c-${dialect}@example.test`, "Staff B");
    const staffBEmail = `staff-b-m16c-${dialect}@example.test`;
    const receptionist = await signUpUser(
      base,
      `reception-m16c-${dialect}@example.test`,
      "Reception",
    );
    const role = roleUpsertResponseSchema.parse(
      (
        await req(base, "/api/v1/roles", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "crm_assigned", rules: [{ ability: "crm.manage", scope: "assigned" }] },
        })
      ).json,
    );
    check(
      role.changed && role.role.rules.some((rule) => rule.scope === "assigned"),
      "restricted CRM role mismatch",
    );
    for (const userId of [staffA.id, staffB.id]) {
      const grant = await req(base, "/api/v1/roles/crm_assigned/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId, scopeKey: "assigned", enabled: true },
      });
      check(grant.status === 200, `restricted CRM grant failed: ${grant.text}`);
      grantChangeResponseSchema.parse(grant.json);
    }
    const pref = await req(base, "/api/v1/preferences/marketing_email", {
      method: "PUT",
      cookie: ownerCookie,
      body: { channel: "email", choice: "denied", policyVersion: 1 },
    });
    check(pref.status === 200, `owner preference setup failed: ${pref.text}`);
    preferenceUpdateResponseSchema.parse(pref.json);
    const baselineConsentRows = await inspector.query<{ id: string }>(
      "SELECT id, purpose, channel, choice FROM consent WHERE subject = ? ORDER BY id",
      [`user:${ownerId}`],
    );
    const baselinePreferenceRows = await inspector.query<{ decision_id: string }>(
      "SELECT subject, purpose, channel, decision_id FROM preference WHERE subject = ? ORDER BY purpose, channel",
      [`user:${ownerId}`],
    );
    const baselineConsentAudit = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM audit WHERE action = 'consent.changed'",
        )
      )[0]?.count ?? 0,
    );
    const baselineConsentOutbox = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'consent.changed'",
        )
      )[0]?.count ?? 0,
    );

    expectError(await req(base, "/api/v1/crm/contacts/export"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/crm/tags"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/crm/contacts/import", {
        method: "POST",
        cookie: receptionist.cookie,
        body: { idempotencyKey: "blocked-import", rows: [{ display: "Blocked" }] },
      }),
      403,
      "FORBIDDEN",
    );

    // Import with per-row outcomes, shared-phone quarantine, replay, conflict and restricted targets.
    const importRows = [
      {
        rowKey: "create-clara",
        display: "Clara Import",
        channels: [
          { kind: "email", value: "clara.import@example.test" },
          { kind: "phone", value: "+1 555 010 7001" },
          { kind: "subject", value: "import-subject-clara", verified: true },
        ],
        tags: ["VIP", "Imported"],
        fields: { tier: "gold", visits: 2 },
      },
      {
        rowKey: "update-clara",
        channels: [
          { kind: "subject", value: "import-subject-clara", verified: true },
          { kind: "email", value: "clara.alt@example.test" },
        ],
        tags: ["Follow Up"],
        fields: { tier: "platinum" },
      },
      {
        rowKey: "candidate-ben",
        display: "Ben Import",
        channels: [{ kind: "phone", value: "+1 555 010 7001" }],
        tags: ["Family"],
        fields: { tier: "shared-marker" },
      },
      {
        rowKey: "bad-channel",
        display: "Broken Row",
        channels: [{ kind: "email", value: "not-an-email" }],
        tags: ["Broken"],
      },
      { rowKey: "create-clara", display: "Duplicate Key Row" },
      { rowKey: "missing-target", contactId: "missing-contact-id", tags: ["Ghost"] },
      {
        rowKey: "update-display",
        display: "Clara Import Updated",
        channels: [{ kind: "subject", value: "import-subject-clara", verified: true }],
        tags: ["VIP"],
      },
    ];
    const batch1Request = { idempotencyKey: "import-batch-1", rows: importRows };
    const batch1Response = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: batch1Request,
    });
    check(batch1Response.status === 201, `import batch1 failed: ${batch1Response.text}`);
    const batch1 = crmImportResponseSchema.parse(batch1Response.json);
    const outcomeAt = (rowNumber: number) =>
      batch1.rows.find((entry) => entry.rowNumber === rowNumber);
    const claraId = outcomeAt(1)?.contactId ?? "";
    const benId = outcomeAt(3)?.contactId ?? "";
    const reviewId = outcomeAt(3)?.reviewId ?? "";
    check(
      batch1.replayed === false &&
        batch1.totalRows === 7 &&
        batch1.created === 1 &&
        batch1.updated === 2 &&
        batch1.candidates === 1 &&
        batch1.skipped === 1 &&
        batch1.errors === 2 &&
        outcomeAt(1)?.outcome === "created" &&
        outcomeAt(1)?.channelsAdded === 3 &&
        outcomeAt(1)?.tagsAdded === 2 &&
        outcomeAt(1)?.fieldsChanged === 2 &&
        outcomeAt(2)?.outcome === "updated" &&
        outcomeAt(2)?.contactId === claraId &&
        outcomeAt(2)?.channelsAdded === 1 &&
        outcomeAt(2)?.tagsAdded === 1 &&
        outcomeAt(2)?.fieldsChanged === 1 &&
        outcomeAt(3)?.outcome === "candidate" &&
        outcomeAt(3)?.contactId !== claraId &&
        typeof outcomeAt(3)?.reviewId === "string" &&
        outcomeAt(4)?.outcome === "error" &&
        outcomeAt(4)?.reason === "invalid_channel" &&
        outcomeAt(5)?.outcome === "error" &&
        outcomeAt(5)?.reason === "duplicate_row_key" &&
        outcomeAt(6)?.outcome === "skipped" &&
        outcomeAt(6)?.reason === "contact_unavailable" &&
        outcomeAt(7)?.outcome === "updated" &&
        outcomeAt(7)?.contactId === claraId &&
        outcomeAt(7)?.fieldsChanged === 0,
      `import batch1 outcomes mismatch: ${JSON.stringify(batch1)}`,
    );
    check(typeof reviewId === "string" && reviewId.length > 0, "candidate review id missing");
    const candidateContactRow = await inspector.query<{ state: string }>(
      "SELECT state FROM crm_contact WHERE id = ?",
      [benId],
    );
    check(candidateContactRow[0]?.state === "candidate", "shared-phone import did not quarantine");
    const reviewRows = await inspector.query<{
      kind: string;
      status: string;
      candidate_contact_ids: unknown;
      new_contact_id: string;
    }>("SELECT kind, status, candidate_contact_ids, new_contact_id FROM crm_review WHERE id = ?", [
      reviewId,
    ]);
    check(
      reviewRows.length === 1 &&
        reviewRows[0]?.kind === "duplicate_candidate" &&
        reviewRows[0]?.status === "open" &&
        reviewRows[0]?.new_contact_id === benId &&
        Array.isArray(parseJson(reviewRows[0]?.candidate_contact_ids)) &&
        (parseJson(reviewRows[0]?.candidate_contact_ids) as unknown[]).includes(claraId),
      `shared-phone review mismatch: ${JSON.stringify(reviewRows)}`,
    );
    const runBeforeReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_import_run",
    );
    const contactsBeforeReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_contact",
    );
    const tagsBeforeReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_tag",
    );
    const auditBeforeReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit",
    );
    const outboxBeforeReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox",
    );
    const replayResponse = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: batch1Request,
    });
    check(replayResponse.status === 200, `import replay failed: ${replayResponse.text}`);
    const replay = crmImportResponseSchema.parse(replayResponse.json);
    check(
      replay.replayed === true &&
        replay.runId === batch1.runId &&
        replay.totalRows === batch1.totalRows &&
        replay.created === batch1.created &&
        replay.updated === batch1.updated &&
        replay.candidates === batch1.candidates &&
        replay.skipped === batch1.skipped &&
        replay.errors === batch1.errors &&
        JSON.stringify(replay.rows) === JSON.stringify(batch1.rows),
      `import replay mismatch: ${JSON.stringify(replay)}`,
    );
    const afterReplayCounts = await Promise.all([
      inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM crm_import_run"),
      inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM crm_contact"),
      inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM crm_tag"),
      inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM audit"),
      inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM outbox"),
    ]);
    check(
      Number(afterReplayCounts[0]?.[0]?.count) === Number(runBeforeReplay[0]?.count) &&
        Number(afterReplayCounts[1]?.[0]?.count) === Number(contactsBeforeReplay[0]?.count) &&
        Number(afterReplayCounts[2]?.[0]?.count) === Number(tagsBeforeReplay[0]?.count) &&
        Number(afterReplayCounts[3]?.[0]?.count) === Number(auditBeforeReplay[0]?.count) &&
        Number(afterReplayCounts[4]?.[0]?.count) === Number(outboxBeforeReplay[0]?.count),
      "import replay created extra rows, audits or events",
    );
    expectError(
      await req(base, "/api/v1/crm/contacts/import", {
        method: "POST",
        cookie: ownerCookie,
        body: { idempotencyKey: "import-batch-1", rows: [{ display: "Other" }] },
      }),
      409,
      "CRM_IMPORT_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/crm/contacts/import", {
        method: "POST",
        cookie: ownerCookie,
        body: { idempotencyKey: "import-batch-empty", rows: [] },
      }),
      400,
      "INVALID_REQUEST",
    );
    const runDetail = await req(base, `/api/v1/crm/contacts/import-runs/${batch1.runId}`, {
      cookie: ownerCookie,
    });
    check(runDetail.status === 200, `import run detail failed: ${runDetail.text}`);
    const runDetailBody = crmImportRunResponseSchema.parse(runDetail.json);
    check(
      runDetailBody.run.runId === batch1.runId &&
        runDetailBody.run.totalRows === 7 &&
        runDetailBody.run.rows.length === 7,
      "import run detail mismatch",
    );
    expectError(
      await req(base, "/api/v1/crm/contacts/import-runs/missing-import-run", {
        cookie: ownerCookie,
      }),
      404,
      "CRM_IMPORT_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/crm/contacts/import-runs/${batch1.runId}`, {
        cookie: staffA.cookie,
      }),
      403,
      "FORBIDDEN",
    );
    const restrictedImport = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: staffA.cookie,
      body: {
        idempotencyKey: "import-restricted-1",
        rows: [
          {
            rowKey: "staff-own",
            display: "Restricted Owned",
            channels: [{ kind: "email", value: "restricted.owned@example.test" }],
            tags: ["Owned"],
            fields: { tier: "staff" },
          },
          {
            rowKey: "inaccessible-target",
            contactId: claraId,
            tags: ["ShouldSkip"],
          },
        ],
      },
    });
    check(restrictedImport.status === 201, `restricted import failed: ${restrictedImport.text}`);
    const restrictedImportBody = crmImportResponseSchema.parse(restrictedImport.json);
    const restrictedOwnId = restrictedImportBody.rows[0]?.contactId ?? "";
    check(
      restrictedImportBody.created === 1 &&
        restrictedImportBody.skipped === 1 &&
        restrictedImportBody.rows[0]?.outcome === "created" &&
        restrictedImportBody.rows[1]?.outcome === "skipped" &&
        restrictedImportBody.rows[1]?.reason === "contact_unavailable" &&
        restrictedOwnId.length > 0,
      `restricted import outcomes mismatch: ${JSON.stringify(restrictedImportBody)}`,
    );
    const ownOwnerRow = await inspector.query<{ owner_user_id: string | null }>(
      "SELECT owner_user_id FROM crm_contact WHERE id = ?",
      [restrictedOwnId],
    );
    check(
      ownOwnerRow[0]?.owner_user_id === staffA.id,
      "restricted import contact was not assigned to the importer",
    );
    const staffAListAfterImport = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts", { cookie: staffA.cookie })).json,
    );
    check(
      staffAListAfterImport.contacts.length === 1 &&
        staffAListAfterImport.contacts[0]?.contact.id === restrictedOwnId &&
        staffAListAfterImport.contacts[0]?.tags.some((tag) => tag.normalized === "owned"),
      "restricted imported contact visibility mismatch",
    );
    expectError(
      await req(base, `/api/v1/contacts/${claraId}`, { cookie: staffA.cookie }),
      403,
      "FORBIDDEN",
    );
    const claraTagsAfterRestrictedImport = await inspector.query<{ normalized: string }>(
      "SELECT normalized FROM crm_tag WHERE contact_id = ? ORDER BY normalized",
      [claraId],
    );
    check(
      !claraTagsAfterRestrictedImport.some((row) => row.normalized === "shouldskip"),
      "restricted import wrote to an inaccessible target",
    );
    pass(
      `M16.C ${dialect}: import created multi-channel/tag/field contacts with per-row outcomes, quarantined shared phone, replayed idempotently and skipped inaccessible targets`,
    );

    // Single-contact tags, custom fields, contact list tag filter and scoped tag summary.
    const tagCreate = await req(base, `/api/v1/contacts/${claraId}/tags`, {
      method: "POST",
      cookie: ownerCookie,
      body: { label: "  Careful   Plan " },
    });
    check(tagCreate.status === 201, `tag create failed: ${tagCreate.text}`);
    const createdTag = crmTagCreateResponseSchema.parse(tagCreate.json);
    check(
      createdTag.created === true &&
        createdTag.tag.label === "Careful Plan" &&
        createdTag.tag.normalized === "careful plan",
      "tag create response mismatch",
    );
    const tagRepeat = await req(base, `/api/v1/contacts/${claraId}/tags`, {
      method: "POST",
      cookie: ownerCookie,
      body: { label: "careful plan" },
    });
    check(tagRepeat.status === 200, `tag repeat failed: ${tagRepeat.text}`);
    const repeatedTag = crmTagCreateResponseSchema.parse(tagRepeat.json);
    check(
      repeatedTag.created === false && repeatedTag.tag.id === createdTag.tag.id,
      "tag create was not idempotent",
    );
    expectError(
      await req(base, `/api/v1/contacts/${claraId}/tags`, {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "x".repeat(41) },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/contacts/${claraId}/tags`, {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "bad\u0007tag" },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/contacts/missing-contact/tags", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "Valid" },
      }),
      404,
      "CRM_CONTACT_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/contacts/${claraId}/tags`, {
        method: "POST",
        cookie: staffA.cookie,
        body: { label: "Denied" },
      }),
      403,
      "FORBIDDEN",
    );
    const staffTag = await req(base, `/api/v1/contacts/${restrictedOwnId}/tags`, {
      method: "POST",
      cookie: staffA.cookie,
      body: { label: "Team" },
    });
    check(staffTag.status === 201, `restricted own tag failed: ${staffTag.text}`);
    crmTagCreateResponseSchema.parse(staffTag.json);
    const claraTags = crmTagListResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${claraId}/tags`, { cookie: ownerCookie })).json,
    );
    check(
      claraTags.tags.length === 4 &&
        claraTags.tags.some((tag) => tag.normalized === "vip") &&
        claraTags.tags.some((tag) => tag.normalized === "imported") &&
        claraTags.tags.some((tag) => tag.normalized === "follow up") &&
        claraTags.tags.some((tag) => tag.normalized === "careful plan"),
      `clara tags mismatch: ${JSON.stringify(claraTags)}`,
    );
    expectError(
      await req(base, `/api/v1/contacts/${claraId}/tags`, { cookie: staffA.cookie }),
      403,
      "FORBIDDEN",
    );
    const ownerTagSummary = crmTagSummaryListResponseSchema.parse(
      (await req(base, "/api/v1/crm/tags", { cookie: ownerCookie })).json,
    );
    const summaryByNormalized = new Map(
      ownerTagSummary.tags.map((tag) => [tag.normalized, tag.contactCount]),
    );
    check(
      ownerTagSummary.tags.length === 7 &&
        summaryByNormalized.get("vip") === 1 &&
        summaryByNormalized.get("careful plan") === 1 &&
        summaryByNormalized.get("family") === 1 &&
        summaryByNormalized.get("owned") === 1 &&
        summaryByNormalized.get("team") === 1,
      `owner tag summary mismatch: ${JSON.stringify(ownerTagSummary)}`,
    );
    const staffTagSummary = crmTagSummaryListResponseSchema.parse(
      (await req(base, "/api/v1/crm/tags", { cookie: staffA.cookie })).json,
    );
    check(
      staffTagSummary.tags.length === 2 &&
        staffTagSummary.tags.every((tag) => tag.contactCount === 1) &&
        staffTagSummary.tags.some((tag) => tag.normalized === "owned") &&
        staffTagSummary.tags.some((tag) => tag.normalized === "team") &&
        !staffTagSummary.tags.some((tag) => tag.normalized === "vip"),
      `restricted tag summary mismatch: ${JSON.stringify(staffTagSummary)}`,
    );
    const removeTag = await req(
      base,
      `/api/v1/contacts/${claraId}/tags/${encodeURIComponent("Careful Plan")}`,
      { method: "DELETE", cookie: ownerCookie },
    );
    check(removeTag.status === 200, `tag remove failed: ${removeTag.text}`);
    check(
      crmTagDeleteResponseSchema.parse(removeTag.json).removed === true,
      "tag remove response mismatch",
    );
    const removeRepeat = await req(
      base,
      `/api/v1/contacts/${claraId}/tags/${encodeURIComponent("Careful Plan")}`,
      { method: "DELETE", cookie: ownerCookie },
    );
    check(
      removeRepeat.status === 200 &&
        crmTagDeleteResponseSchema.parse(removeRepeat.json).removed === false,
      "tag remove repeat mismatch",
    );
    const claraDetailBeforeFields = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${claraId}`, { cookie: ownerCookie })).json,
    );
    check(
      claraDetailBeforeFields.tags.length === 3 &&
        claraDetailBeforeFields.contact.fields.tier === "platinum" &&
        claraDetailBeforeFields.contact.fields.visits === 2 &&
        claraDetailBeforeFields.contact.revision === 3,
      `clara detail before fields mismatch: ${JSON.stringify(claraDetailBeforeFields)}`,
    );
    const filedFilterVip = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts?tag=vip", { cookie: ownerCookie })).json,
    );
    check(
      filedFilterVip.contacts.length === 1 &&
        filedFilterVip.contacts[0]?.contact.id === claraId &&
        filedFilterVip.contacts[0]?.tags.length === 3,
      "tag filter vip mismatch",
    );
    const filedFilterFamily = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts?tag=family", { cookie: ownerCookie })).json,
    );
    check(
      filedFilterFamily.contacts.length === 1 &&
        filedFilterFamily.contacts[0]?.contact.id === benId,
      "tag filter family mismatch",
    );
    const filedFilterNone = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts?tag=no-such-tag", { cookie: ownerCookie })).json,
    );
    check(filedFilterNone.contacts.length === 0, "tag filter no-match mismatch");
    expectError(
      await req(base, "/api/v1/contacts?tag=", { cookie: ownerCookie }),
      400,
      "INVALID_REQUEST",
    );
    const fieldPatch = await req(base, `/api/v1/contacts/${claraId}/fields`, {
      method: "PATCH",
      cookie: ownerCookie,
      body: { fields: { tier: "silver", visits: 4, active: true, legacy: null } },
    });
    check(fieldPatch.status === 200, `fields patch failed: ${fieldPatch.text}`);
    const fieldPatchBody = crmContactFieldsUpdateResponseSchema.parse(fieldPatch.json);
    check(
      fieldPatchBody.changedFieldCount === 3 && fieldPatchBody.revision === 4,
      `fields patch response mismatch: ${JSON.stringify(fieldPatchBody)}`,
    );
    const fieldPatchNoop = await req(base, `/api/v1/contacts/${claraId}/fields`, {
      method: "PATCH",
      cookie: ownerCookie,
      body: { fields: { tier: "silver" } },
    });
    check(fieldPatchNoop.status === 200, `fields noop failed: ${fieldPatchNoop.text}`);
    check(
      crmContactFieldsUpdateResponseSchema.parse(fieldPatchNoop.json).changedFieldCount === 0,
      "fields noop changed count mismatch",
    );
    for (const invalidFields of [
      { tier: { nested: true } },
      { BadKey: "x" },
      {},
      { tier: "x".repeat(501) },
    ]) {
      expectError(
        await req(base, `/api/v1/contacts/${claraId}/fields`, {
          method: "PATCH",
          cookie: ownerCookie,
          body: { fields: invalidFields },
        }),
        400,
        "INVALID_REQUEST",
      );
    }
    expectError(
      await req(base, `/api/v1/contacts/${claraId}/fields`, {
        method: "PATCH",
        cookie: staffA.cookie,
        body: { fields: { tier: "denied" } },
      }),
      403,
      "FORBIDDEN",
    );
    const ownFieldPatch = await req(base, `/api/v1/contacts/${restrictedOwnId}/fields`, {
      method: "PATCH",
      cookie: staffA.cookie,
      body: { fields: { tier: "staff-updated", team: "a" } },
    });
    check(ownFieldPatch.status === 200, `own fields patch failed: ${ownFieldPatch.text}`);
    check(
      crmContactFieldsUpdateResponseSchema.parse(ownFieldPatch.json).changedFieldCount === 2,
      "own fields patch count mismatch",
    );
    const claraDetailAfterFields = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${claraId}`, { cookie: ownerCookie })).json,
    );
    check(
      claraDetailAfterFields.contact.fields.tier === "silver" &&
        claraDetailAfterFields.contact.fields.visits === 4 &&
        claraDetailAfterFields.contact.fields.active === true &&
        !Object.hasOwn(claraDetailAfterFields.contact.fields, "legacy") &&
        claraDetailAfterFields.contact.revision === 4,
      `clara fields after patch mismatch: ${JSON.stringify(claraDetailAfterFields.contact)}`,
    );
    pass(
      `M16.C ${dialect}: tags and custom fields added/idempotent/removed with contact tag filter, scoped summaries and validated field updates`,
    );

    // Bulk preview/apply with rechecks, skips, audit, replay and conflict.
    const restrictedBulkChanges = { addTags: ["VIP", "Owned"], fields: { tier: "bulk" } };
    const restrictedBulkTargets = [restrictedOwnId, claraId, "missing-bulk-id"];
    const restrictedPreview = await req(base, "/api/v1/crm/contacts/bulk/preview", {
      method: "POST",
      cookie: staffA.cookie,
      body: { targetIds: restrictedBulkTargets, changes: restrictedBulkChanges },
    });
    check(restrictedPreview.status === 200, `bulk preview failed: ${restrictedPreview.text}`);
    const restrictedPreviewBody = crmBulkPreviewResponseSchema.parse(restrictedPreview.json);
    check(
      restrictedPreviewBody.wouldUpdate === 1 &&
        restrictedPreviewBody.skipped === 2 &&
        restrictedPreviewBody.outcomes[0]?.outcome === "would_update" &&
        restrictedPreviewBody.outcomes[0]?.tagsAdded === 1 &&
        restrictedPreviewBody.outcomes[0]?.fieldsChanged === 1 &&
        restrictedPreviewBody.outcomes[1]?.outcome === "would_skip" &&
        restrictedPreviewBody.outcomes[1]?.reason === "contact_unavailable" &&
        restrictedPreviewBody.outcomes[2]?.outcome === "would_skip",
      `restricted bulk preview mismatch: ${JSON.stringify(restrictedPreviewBody)}`,
    );
    const ownSnapshotBeforeBulk = await inspector.query<{
      fields: unknown;
      count: number | string;
    }>(
      "SELECT fields, (SELECT COUNT(*) FROM crm_tag WHERE contact_id = ?) AS count FROM crm_contact WHERE id = ?",
      [restrictedOwnId, restrictedOwnId],
    );
    const bulkRunCountBefore = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM crm_bulk_run WHERE id <> 'legacy-bulk-run'",
        )
      )[0]?.count ?? 0,
    );
    const bulkAuditBefore = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM audit WHERE action IN ('crm.bulk_updated','crm.bulk_target_skipped')",
        )
      )[0]?.count ?? 0,
    );
    check(
      Number(ownSnapshotBeforeBulk[0]?.count) === 2 &&
        bulkRunCountBefore === 0 &&
        bulkAuditBefore === 0,
      "bulk preview mutated state or audited",
    );
    const restrictedBulkRequest = {
      idempotencyKey: "bulk-restricted-1",
      targetIds: restrictedBulkTargets,
      changes: restrictedBulkChanges,
    };
    const restrictedBulk = await req(base, "/api/v1/crm/contacts/bulk", {
      method: "POST",
      cookie: staffA.cookie,
      body: restrictedBulkRequest,
    });
    check(restrictedBulk.status === 200, `restricted bulk apply failed: ${restrictedBulk.text}`);
    const restrictedBulkBody = crmBulkApplyResponseSchema.parse(restrictedBulk.json);
    check(
      restrictedBulkBody.replayed === false &&
        restrictedBulkBody.updated === 1 &&
        restrictedBulkBody.skipped === 2 &&
        restrictedBulkBody.tagsAdded === 1 &&
        restrictedBulkBody.tagsRemoved === 0 &&
        restrictedBulkBody.fieldsChanged === 1 &&
        restrictedBulkBody.outcomes[0]?.outcome === "updated" &&
        restrictedBulkBody.outcomes[0]?.contactId === restrictedOwnId &&
        restrictedBulkBody.outcomes[0]?.revision === 3 &&
        restrictedBulkBody.outcomes[1]?.outcome === "skipped" &&
        restrictedBulkBody.outcomes[1]?.reason === "contact_unavailable" &&
        restrictedBulkBody.outcomes[2]?.outcome === "skipped",
      `restricted bulk result mismatch: ${JSON.stringify(restrictedBulkBody)}`,
    );
    const ownTagsAfterBulk = await inspector.query<{ normalized: string }>(
      "SELECT normalized FROM crm_tag WHERE contact_id = ? ORDER BY normalized",
      [restrictedOwnId],
    );
    const ownFieldsAfterBulk = await inspector.query<{ fields: unknown }>(
      "SELECT fields FROM crm_contact WHERE id = ?",
      [restrictedOwnId],
    );
    check(
      ownTagsAfterBulk.map((row) => row.normalized).join(",") === "owned,team,vip" &&
        (parseJson(ownFieldsAfterBulk[0]?.fields) as Record<string, unknown>).tier === "bulk" &&
        (parseJson(ownFieldsAfterBulk[0]?.fields) as Record<string, unknown>).team === "a",
      "restricted bulk target state mismatch",
    );
    const skipAuditRows = await inspector.query<{ change: unknown; target_key: string }>(
      "SELECT change, target_key FROM audit WHERE action = 'crm.bulk_target_skipped'",
    );
    const restrictedSkipAudits = skipAuditRows.filter((row) => {
      const change = parseJson(row.change) as { runId?: string };
      return change.runId === restrictedBulkBody.runId;
    });
    check(
      restrictedSkipAudits.length === 2 &&
        restrictedSkipAudits.every((row) => {
          const change = parseJson(row.change) as { reason?: string };
          return change.reason === "contact_unavailable";
        }),
      `bulk skip audits mismatch: ${JSON.stringify(restrictedSkipAudits)}`,
    );
    const restrictedBulkReplay = await req(base, "/api/v1/crm/contacts/bulk", {
      method: "POST",
      cookie: staffA.cookie,
      body: restrictedBulkRequest,
    });
    check(
      restrictedBulkReplay.status === 200 &&
        crmBulkApplyResponseSchema.parse(restrictedBulkReplay.json).replayed === true,
      "restricted bulk replay mismatch",
    );
    const restrictedBulkReplayBody = crmBulkApplyResponseSchema.parse(restrictedBulkReplay.json);
    check(
      restrictedBulkReplayBody.runId === restrictedBulkBody.runId &&
        JSON.stringify(restrictedBulkReplayBody.outcomes) ===
          JSON.stringify(restrictedBulkBody.outcomes),
      "restricted bulk replay outcomes mismatch",
    );
    expectError(
      await req(base, "/api/v1/crm/contacts/bulk", {
        method: "POST",
        cookie: staffA.cookie,
        body: {
          idempotencyKey: "bulk-restricted-1",
          targetIds: restrictedBulkTargets,
          changes: { addTags: ["Other"] },
        },
      }),
      409,
      "CRM_BULK_CONFLICT",
    );
    const ownerBulkChanges = {
      addTags: ["Campaign"],
      removeTags: ["Follow Up", "NotPresent"],
      fields: { tier: "gold", visits: null, segment: "a" },
    };
    const ownerBulkTargets = [claraId, benId, "missing-bulk-id"];
    const ownerPreview = await req(base, "/api/v1/crm/contacts/bulk/preview", {
      method: "POST",
      cookie: ownerCookie,
      body: { targetIds: ownerBulkTargets, changes: ownerBulkChanges },
    });
    check(ownerPreview.status === 200, `owner bulk preview failed: ${ownerPreview.text}`);
    const ownerPreviewBody = crmBulkPreviewResponseSchema.parse(ownerPreview.json);
    check(
      ownerPreviewBody.wouldUpdate === 2 &&
        ownerPreviewBody.skipped === 1 &&
        ownerPreviewBody.outcomes[0]?.tagsAdded === 1 &&
        ownerPreviewBody.outcomes[0]?.tagsRemoved === 1 &&
        ownerPreviewBody.outcomes[0]?.fieldsChanged === 3 &&
        ownerPreviewBody.outcomes[1]?.tagsAdded === 1 &&
        ownerPreviewBody.outcomes[1]?.fieldsChanged === 2 &&
        ownerPreviewBody.outcomes[2]?.reason === "contact_unavailable",
      `owner bulk preview mismatch: ${JSON.stringify(ownerPreviewBody)}`,
    );
    const ownerBulkRequest = {
      idempotencyKey: "bulk-owner-1",
      targetIds: ownerBulkTargets,
      changes: ownerBulkChanges,
    };
    const ownerBulk = await req(base, "/api/v1/crm/contacts/bulk", {
      method: "POST",
      cookie: ownerCookie,
      body: ownerBulkRequest,
    });
    check(ownerBulk.status === 200, `owner bulk apply failed: ${ownerBulk.text}`);
    const ownerBulkBody = crmBulkApplyResponseSchema.parse(ownerBulk.json);
    check(
      ownerBulkBody.replayed === false &&
        ownerBulkBody.updated === 2 &&
        ownerBulkBody.skipped === 1 &&
        ownerBulkBody.tagsAdded === 2 &&
        ownerBulkBody.tagsRemoved === 1 &&
        ownerBulkBody.fieldsChanged === 5 &&
        ownerBulkBody.outcomes[0]?.revision === 5 &&
        ownerBulkBody.outcomes[1]?.revision === 2,
      `owner bulk result mismatch: ${JSON.stringify(ownerBulkBody)}`,
    );
    const claraAfterBulk = await inspector.query<{ fields: unknown }>(
      "SELECT fields FROM crm_contact WHERE id = ?",
      [claraId],
    );
    const benAfterBulk = await inspector.query<{ fields: unknown }>(
      "SELECT fields FROM crm_contact WHERE id = ?",
      [benId],
    );
    const claraFieldsAfterBulk = parseJson(claraAfterBulk[0]?.fields) as Record<string, unknown>;
    const benFieldsAfterBulk = parseJson(benAfterBulk[0]?.fields) as Record<string, unknown>;
    check(
      Object.keys(claraFieldsAfterBulk).length === 3 &&
        claraFieldsAfterBulk.active === true &&
        claraFieldsAfterBulk.tier === "gold" &&
        claraFieldsAfterBulk.segment === "a" &&
        Object.keys(benFieldsAfterBulk).length === 2 &&
        benFieldsAfterBulk.tier === "gold" &&
        benFieldsAfterBulk.segment === "a",
      `owner bulk field results mismatch: ${JSON.stringify([claraAfterBulk, benAfterBulk])}`,
    );
    const claraTagsAfterBulk = await inspector.query<{ normalized: string }>(
      "SELECT normalized FROM crm_tag WHERE contact_id = ? ORDER BY normalized",
      [claraId],
    );
    const benTagsAfterBulk = await inspector.query<{ normalized: string }>(
      "SELECT normalized FROM crm_tag WHERE contact_id = ? ORDER BY normalized",
      [benId],
    );
    check(
      claraTagsAfterBulk.map((row) => row.normalized).join(",") === "campaign,imported,vip" &&
        benTagsAfterBulk.map((row) => row.normalized).join(",") === "campaign,family",
      `owner bulk tag results mismatch: ${JSON.stringify([claraTagsAfterBulk, benTagsAfterBulk])}`,
    );
    const noopPreview = await req(base, "/api/v1/crm/contacts/bulk/preview", {
      method: "POST",
      cookie: ownerCookie,
      body: { targetIds: ownerBulkTargets, changes: ownerBulkChanges },
    });
    check(noopPreview.status === 200, `noop bulk preview failed: ${noopPreview.text}`);
    const noopPreviewBody = crmBulkPreviewResponseSchema.parse(noopPreview.json);
    check(
      noopPreviewBody.wouldUpdate === 0 &&
        noopPreviewBody.skipped === 3 &&
        noopPreviewBody.outcomes[0]?.reason === "no_change" &&
        noopPreviewBody.outcomes[1]?.reason === "no_change" &&
        noopPreviewBody.outcomes[2]?.reason === "contact_unavailable",
      `noop bulk preview mismatch: ${JSON.stringify(noopPreviewBody)}`,
    );
    const noopBulk = await req(base, "/api/v1/crm/contacts/bulk", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: "bulk-owner-noop",
        targetIds: ownerBulkTargets,
        changes: ownerBulkChanges,
      },
    });
    check(noopBulk.status === 200, `noop bulk apply failed: ${noopBulk.text}`);
    const noopBulkBody = crmBulkApplyResponseSchema.parse(noopBulk.json);
    check(
      noopBulkBody.updated === 0 &&
        noopBulkBody.skipped === 3 &&
        noopBulkBody.outcomes.every((entry) => entry.outcome === "skipped") &&
        noopBulkBody.outcomes[0]?.reason === "no_change" &&
        noopBulkBody.outcomes[2]?.reason === "contact_unavailable",
      `noop bulk result mismatch: ${JSON.stringify(noopBulkBody)}`,
    );
    for (const invalidBulk of [
      { targetIds: [claraId], changes: { addTags: ["X"], removeTags: ["x"] } },
      { targetIds: [claraId], changes: { fields: { tier: { nested: true } } } },
      { targetIds: [claraId], changes: { addTags: [] } },
      { targetIds: [claraId, claraId], changes: { addTags: ["Valid"] } },
    ]) {
      expectError(
        await req(base, "/api/v1/crm/contacts/bulk", {
          method: "POST",
          cookie: ownerCookie,
          body: { idempotencyKey: "bulk-invalid", ...invalidBulk },
        }),
        400,
        "INVALID_REQUEST",
      );
    }
    expectError(
      await req(base, "/api/v1/crm/contacts/bulk", {
        method: "POST",
        cookie: receptionist.cookie,
        body: {
          idempotencyKey: "bulk-denied",
          targetIds: [claraId],
          changes: { addTags: ["Denied"] },
        },
      }),
      403,
      "FORBIDDEN",
    );
    const skipAuditCount = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM audit WHERE action = 'crm.bulk_target_skipped'",
        )
      )[0]?.count ?? 0,
    );
    check(skipAuditCount === 6, `total bulk skip audit count mismatch: ${skipAuditCount}`);
    pass(
      `M16.C ${dialect}: bulk preview/apply rechecked targets, skipped and audited unavailable/no-change rows, replayed idempotently and rejected conflicts`,
    );

    // Export with channels/tags/fields, field masks and scoped access.
    const ownerExportRaw = await req(base, "/api/v1/crm/contacts/export", {
      cookie: ownerCookie,
    });
    check(ownerExportRaw.status === 200, `owner export failed: ${ownerExportRaw.text}`);
    check(
      (ownerExportRaw.response.headers.get("content-disposition") ?? "").includes(
        "crm-contacts-export.json",
      ),
      "export attachment header mismatch",
    );
    const ownerExport = crmExportResponseSchema.parse(ownerExportRaw.json);
    const exportById = new Map(ownerExport.rows.map((row) => [row.contactId, row]));
    const claraExport = exportById.get(claraId);
    const benExport = exportById.get(benId);
    const ownExport = exportById.get(restrictedOwnId);
    check(
      ownerExport.scope === "installation" &&
        ownerExport.rowCount === 3 &&
        claraExport?.tags.includes("Campaign") &&
        claraExport?.tags.includes("VIP") &&
        claraExport?.tags.includes("Imported") &&
        claraExport?.channels.length === 4 &&
        claraExport?.channels.some(
          (channel) => channel.kind === "email" && channel.value === "clara.import@example.test",
        ) &&
        claraExport?.channels.some(
          (channel) => channel.kind === "subject" && channel.value === "import-subject-clara",
        ) &&
        claraExport?.channels.some(
          (channel) => channel.kind === "phone" && channel.value === "+15550107001",
        ) &&
        claraExport?.fields.tier === "gold" &&
        claraExport?.fields.segment === "a" &&
        benExport?.channels.some(
          (channel) => channel.kind === "phone" && channel.value === "+15550107001",
        ) &&
        ownExport?.tags.includes("Owned") &&
        ownExport?.tags.includes("Team") &&
        ownExport?.tags.includes("VIP"),
      `owner export content mismatch: ${JSON.stringify(ownerExport)}`,
    );
    const maskTier = await req(base, "/api/v1/field-masks/contact/fields.tier", {
      method: "PUT",
      cookie: ownerCookie,
      body: { masked: true, requiredAbility: "crm.private.read", mode: "omit" },
    });
    check(maskTier.status === 200, `tier mask failed: ${maskTier.text}`);
    fieldMaskResponseSchema.parse(maskTier.json);
    const maskEmail = await req(base, "/api/v1/field-masks/contact/channel.email", {
      method: "PUT",
      cookie: ownerCookie,
      body: { masked: true, requiredAbility: "crm.private.read", mode: "omit" },
    });
    check(maskEmail.status === 200, `email mask failed: ${maskEmail.text}`);
    fieldMaskResponseSchema.parse(maskEmail.json);
    const maskedExportResponse = await req(base, "/api/v1/crm/contacts/export", {
      cookie: ownerCookie,
    });
    check(
      maskedExportResponse.status === 200,
      `masked export failed: ${maskedExportResponse.text}`,
    );
    const maskedExport = crmExportResponseSchema.parse(maskedExportResponse.json);
    check(
      maskedExport.maskedFields.includes("contact:fields.tier") &&
        maskedExport.maskedFields.includes("contact:channel.email") &&
        !maskedExportResponse.text.includes("clara.import@example.test") &&
        !maskedExportResponse.text.includes("clara.alt@example.test") &&
        !maskedExportResponse.text.includes("restricted.owned@example.test") &&
        maskedExport.rows.every((row) =>
          row.channels.every((channel) => channel.kind !== "email"),
        ) &&
        maskedExport.rows.every((row) => !Object.hasOwn(row.fields, "tier")),
      `masked export mismatch: ${JSON.stringify(maskedExport)}`,
    );
    const tagExportResponse = await req(base, "/api/v1/crm/contacts/export?tag=campaign", {
      cookie: ownerCookie,
    });
    check(tagExportResponse.status === 200, `tag export failed: ${tagExportResponse.text}`);
    const tagExport = crmExportResponseSchema.parse(tagExportResponse.json);
    check(
      tagExport.rowCount === 2 &&
        tagExport.rows.every((row) => row.tags.includes("Campaign")) &&
        tagExport.rows.some((row) => row.contactId === claraId) &&
        tagExport.rows.some((row) => row.contactId === benId),
      "tag filtered export mismatch",
    );
    const noneExportResponse = await req(base, "/api/v1/crm/contacts/export?tag=no-such-tag", {
      cookie: ownerCookie,
    });
    check(
      noneExportResponse.status === 200 &&
        crmExportResponseSchema.parse(noneExportResponse.json).rowCount === 0,
      "no-match tag export mismatch",
    );
    const staffExportResponse = await req(base, "/api/v1/crm/contacts/export", {
      cookie: staffA.cookie,
    });
    check(staffExportResponse.status === 200, `staff export failed: ${staffExportResponse.text}`);
    const staffExport = crmExportResponseSchema.parse(staffExportResponse.json);
    check(
      staffExport.scope === "assigned" &&
        staffExport.rowCount === 1 &&
        staffExport.rows[0]?.contactId === restrictedOwnId &&
        staffExport.rows[0]?.tags.includes("Owned") &&
        staffExport.maskedFields.includes("contact:fields.tier") &&
        staffExport.maskedFields.includes("contact:channel.email") &&
        !staffExportResponse.text.includes("clara.import@example.test") &&
        !staffExportResponse.text.includes("Clara"),
      "restricted export scope mismatch",
    );
    const staffCampaignExport = await req(base, "/api/v1/crm/contacts/export?tag=campaign", {
      cookie: staffA.cookie,
    });
    check(
      staffCampaignExport.status === 200 &&
        crmExportResponseSchema.parse(staffCampaignExport.json).rowCount === 0,
      "restricted tag export leaked other contacts",
    );
    expectError(
      await req(base, "/api/v1/crm/contacts/export?tag=", { cookie: ownerCookie }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/crm/contacts/export?format=csv", { cookie: ownerCookie }),
      400,
      "INVALID_REQUEST",
    );
    pass(
      `M16.C ${dialect}: export included channels, tags and custom fields, applied tag filters, omitted masked fields and stayed scoped`,
    );

    // M52 integration: privacy export includes tags, erasure clears tags and consent stays unchanged.
    const erasableImport = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: "import-erasable-1",
        rows: [
          {
            rowKey: "erasable",
            display: "Erasable Subject",
            channels: [
              { kind: "subject", value: `user:${staffB.id}`, verified: true },
              { kind: "email", value: "erasable@example.test" },
            ],
            tags: ["Erase Me"],
            fields: { secret: "erase-marker", tier: "erase" },
          },
        ],
      },
    });
    check(erasableImport.status === 201, `erasable import failed: ${erasableImport.text}`);
    const erasableBody = crmImportResponseSchema.parse(erasableImport.json);
    const erasableId = erasableBody.rows[0]?.contactId ?? "";
    check(erasableBody.created === 1 && erasableId.length > 0, "erasable contact not created");
    const staffBSignIn = await signIn(base, staffBEmail);
    const privacyExportRequest = await req(base, "/api/v1/privacy/requests", {
      method: "POST",
      cookie: staffBSignIn.cookie,
      body: { kind: "export", scopeKey: "installation", expiresInMs: 60_000 },
    });
    check(
      privacyExportRequest.status === 201,
      `privacy export request failed: ${privacyExportRequest.text}`,
    );
    const privacyExportBody = privacyRequestResponseSchema.parse(privacyExportRequest.json);
    check(
      privacyExportBody.request.subject === `user:${staffB.id}` &&
        privacyExportBody.export !== undefined &&
        privacyExportBody.export.url.startsWith("/api/v1/privacy/exports/pexp_"),
      "privacy export link missing",
    );
    const privacyExportFetch = await req(base, privacyExportBody.export?.url ?? "");
    check(
      privacyExportFetch.status === 200,
      `privacy export fetch failed: ${privacyExportFetch.text}`,
    );
    const privacyDocument = privacyExportDocumentSchema.parse(privacyExportFetch.json);
    const privacyContacts = (privacyDocument.data as { contacts?: Array<Record<string, unknown>> })
      .contacts;
    const privacyErasable = privacyContacts?.find((entry) => entry.id === erasableId);
    const privacyTags = privacyErasable?.tags as Array<{ normalized?: string }> | undefined;
    const privacyFields = privacyErasable?.fields as Record<string, unknown> | undefined;
    check(
      privacyDocument.contributors.map((entry) => entry.key).join(",") ===
        "business,contacts,preferences,scope_records" &&
        privacyDocument.maskedFields.includes("contact:fields.tier") &&
        privacyDocument.maskedFields.includes("contact:channel.email") &&
        Array.isArray(privacyTags) &&
        privacyTags.some((tag) => tag.normalized === "erase me") &&
        privacyFields?.secret === "erase-marker" &&
        !Object.hasOwn(privacyFields ?? {}, "tier") &&
        !JSON.stringify(privacyDocument.data).includes("erasable@example.test"),
      `privacy export contact tags mismatch: ${JSON.stringify(privacyErasable)}`,
    );
    const eraseRequest = await req(base, "/api/v1/privacy/requests", {
      method: "POST",
      cookie: staffBSignIn.cookie,
      body: { kind: "erasure" },
    });
    check(eraseRequest.status === 201, `erasure request failed: ${eraseRequest.text}`);
    const eraseRequestBody = privacyRequestResponseSchema.parse(eraseRequest.json);
    check(
      eraseRequestBody.request.kind === "erasure" &&
        eraseRequestBody.request.subject === `user:${staffB.id}`,
      "erasure request subject mismatch",
    );
    const processErasure = await req(
      base,
      `/api/v1/privacy/requests/${eraseRequestBody.request.id}/process`,
      { method: "POST", cookie: ownerCookie },
    );
    check(processErasure.status === 200, `erasure process failed: ${processErasure.text}`);
    const processErasureBody = privacyRequestProcessResponseSchema.parse(processErasure.json);
    check(
      processErasureBody.results.some(
        (entry) => entry.dataClass === "crm_contact" && entry.action === "anonymized",
      ),
      "erasure did not anonymize crm contact",
    );
    const erasedContact = await inspector.query<{ display: string; fields: unknown }>(
      "SELECT display, fields FROM crm_contact WHERE id = ?",
      [erasableId],
    );
    const erasedChannels = await inspector.query<{ kind: string }>(
      "SELECT kind FROM crm_channel WHERE contact_id = ? ORDER BY kind",
      [erasableId],
    );
    const erasedTags = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_tag WHERE contact_id = ?",
      [erasableId],
    );
    check(
      erasedContact[0]?.display === "Erased contact" &&
        JSON.stringify(parseJson(erasedContact[0]?.fields)) === "{}" &&
        erasedChannels.length === 1 &&
        erasedChannels[0]?.kind === "subject" &&
        Number(erasedTags[0]?.count) === 0,
      "erasure did not clear contact fields/channels/tags",
    );
    const consentRowsAfter = await inspector.query<{ id: string }>(
      "SELECT id, purpose, channel, choice FROM consent WHERE subject = ? ORDER BY id",
      [`user:${ownerId}`],
    );
    const preferenceRowsAfter = await inspector.query<{ decision_id: string }>(
      "SELECT subject, purpose, channel, decision_id FROM preference WHERE subject = ? ORDER BY purpose, channel",
      [`user:${ownerId}`],
    );
    const consentAuditAfter = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM audit WHERE action = 'consent.changed'",
        )
      )[0]?.count ?? 0,
    );
    const consentOutboxAfter = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'consent.changed'",
        )
      )[0]?.count ?? 0,
    );
    check(
      JSON.stringify(consentRowsAfter) === JSON.stringify(baselineConsentRows) &&
        JSON.stringify(preferenceRowsAfter) === JSON.stringify(baselinePreferenceRows) &&
        consentAuditAfter === baselineConsentAudit &&
        consentOutboxAfter === baselineConsentOutbox,
      "import/bulk/export/erasure altered existing consent decisions",
    );
    pass(
      `M16.C ${dialect}: privacy export carried contact tags, erasure removed tags/fields and consent decisions stayed unchanged`,
    );

    // Final DB invariants, audit counts/redaction, schema level and persisted restart.
    const finalContacts = await inspector.query<{
      id: string;
      display: string;
      state: string;
      owner_user_id: string | null;
      fields: unknown;
      revision: number | string;
    }>("SELECT id, display, state, owner_user_id, fields, revision FROM crm_contact ORDER BY id");
    const contactById = new Map(finalContacts.map((row) => [row.id, row]));
    check(
      finalContacts.length === 4 &&
        contactById.get(claraId)?.display === "Clara Import Updated" &&
        contactById.get(claraId)?.state === "active" &&
        Number(contactById.get(claraId)?.revision) === 5 &&
        contactById.get(benId)?.state === "candidate" &&
        Number(contactById.get(benId)?.revision) === 2 &&
        contactById.get(restrictedOwnId)?.owner_user_id === staffA.id &&
        Number(contactById.get(restrictedOwnId)?.revision) === 3 &&
        contactById.get(erasableId)?.display === "Erased contact",
      `final contacts mismatch: ${JSON.stringify(finalContacts)}`,
    );
    const channelRows = await inspector.query<{ kind: string; count: number | string }>(
      "SELECT kind, COUNT(*) AS count FROM crm_channel GROUP BY kind ORDER BY kind",
    );
    const channelMap = new Map(channelRows.map((row) => [row.kind, Number(row.count)]));
    check(
      channelRows.reduce((sum, row) => sum + Number(row.count), 0) === 7 &&
        channelMap.get("email") === 3 &&
        channelMap.get("phone") === 2 &&
        channelMap.get("subject") === 2,
      `final channel rows mismatch: ${JSON.stringify(channelRows)}`,
    );
    const tagRowsFinal = await inspector.query<{ contact_id: string; normalized: string }>(
      "SELECT contact_id, normalized FROM crm_tag ORDER BY contact_id, normalized",
    );
    const tagsFor = (contactId: string) =>
      tagRowsFinal
        .filter((row) => row.contact_id === contactId)
        .map((row) => row.normalized)
        .join(",");
    check(
      tagRowsFinal.length === 8 &&
        tagsFor(claraId) === "campaign,imported,vip" &&
        tagsFor(benId) === "campaign,family" &&
        tagsFor(restrictedOwnId) === "owned,team,vip" &&
        tagsFor(erasableId) === "",
      `final tag rows mismatch: ${JSON.stringify(tagRowsFinal)}`,
    );
    const importRunRows = await inspector.query<{
      id: string;
      installation_id: string;
      actor_key: string;
      idempotency_key: string;
      total_rows: number | string;
      created_count: number | string;
      updated_count: number | string;
      candidate_count: number | string;
      skipped_count: number | string;
      error_count: number | string;
      outcomes: unknown;
    }>(
      "SELECT id, installation_id, actor_key, idempotency_key, total_rows, created_count, updated_count, candidate_count, skipped_count, error_count, outcomes FROM crm_import_run ORDER BY created_at, id",
    );
    check(
      importRunRows.length === 4 &&
        importRunRows.every((row) => row.installation_id === installedId) &&
        importRunRows.some(
          (row) =>
            row.id === "legacy-import-run" &&
            row.actor_key === "legacy" &&
            row.idempotency_key === "legacy-import-key" &&
            Number(row.total_rows) === 0,
        ) &&
        importRunRows.some(
          (row) =>
            row.idempotency_key === "import-batch-1" &&
            row.actor_key === `user:${ownerId}` &&
            Number(row.total_rows) === 7 &&
            Number(row.created_count) === 1 &&
            Number(row.updated_count) === 2 &&
            Number(row.candidate_count) === 1 &&
            Number(row.skipped_count) === 1 &&
            Number(row.error_count) === 2 &&
            Array.isArray(parseJson(row.outcomes)) &&
            (parseJson(row.outcomes) as unknown[]).length === 7,
        ) &&
        importRunRows.some(
          (row) =>
            row.idempotency_key === "import-restricted-1" &&
            row.actor_key === `user:${staffA.id}` &&
            Number(row.created_count) === 1 &&
            Number(row.skipped_count) === 1,
        ) &&
        importRunRows.some(
          (row) =>
            row.idempotency_key === "import-erasable-1" &&
            row.actor_key === `user:${ownerId}` &&
            Number(row.created_count) === 1,
        ),
      `final import runs mismatch: ${JSON.stringify(importRunRows)}`,
    );
    const bulkRunRows = await inspector.query<{
      id: string;
      installation_id: string;
      actor_key: string;
      idempotency_key: string;
      target_count: number | string;
      updated_count: number | string;
      skipped_count: number | string;
      tags_added: number | string;
      tags_removed: number | string;
      fields_changed: number | string;
      outcomes: unknown;
    }>(
      "SELECT id, installation_id, actor_key, idempotency_key, target_count, updated_count, skipped_count, tags_added, tags_removed, fields_changed, outcomes FROM crm_bulk_run ORDER BY created_at, id",
    );
    check(
      bulkRunRows.length === 4 &&
        bulkRunRows.every((row) => row.installation_id === installedId) &&
        bulkRunRows.some(
          (row) =>
            row.id === "legacy-bulk-run" &&
            row.actor_key === "legacy" &&
            row.idempotency_key === "legacy-bulk-key" &&
            Number(row.target_count) === 0,
        ) &&
        bulkRunRows.some(
          (row) =>
            row.idempotency_key === "bulk-restricted-1" &&
            row.actor_key === `user:${staffA.id}` &&
            Number(row.updated_count) === 1 &&
            Number(row.skipped_count) === 2 &&
            Array.isArray(parseJson(row.outcomes)) &&
            (parseJson(row.outcomes) as unknown[]).length === 3,
        ) &&
        bulkRunRows.some(
          (row) =>
            row.idempotency_key === "bulk-owner-1" &&
            row.actor_key === `user:${ownerId}` &&
            Number(row.updated_count) === 2 &&
            Number(row.skipped_count) === 1 &&
            Number(row.tags_added) === 2 &&
            Number(row.tags_removed) === 1 &&
            Number(row.fields_changed) === 5,
        ) &&
        bulkRunRows.some(
          (row) =>
            row.idempotency_key === "bulk-owner-noop" &&
            row.actor_key === `user:${ownerId}` &&
            Number(row.updated_count) === 0 &&
            Number(row.skipped_count) === 3,
        ),
      `final bulk runs mismatch: ${JSON.stringify(bulkRunRows)}`,
    );
    const reviewCount = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM crm_review",
        )
      )[0]?.count ?? 0,
    );
    const leadCount = Number(
      (
        await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM crm_lead")
      )[0]?.count ?? 0,
    );
    const activityCount = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM crm_activity",
        )
      )[0]?.count ?? 0,
    );
    check(
      reviewCount === 1 && leadCount === 0 && activityCount === 0,
      "final CRM review/lead/activity counts mismatch",
    );
    const auditRows = await inspector.query<{
      action: string;
      change: unknown;
      target_key: string;
    }>("SELECT action, change, target_key FROM audit WHERE action LIKE 'crm.%'");
    const auditCounts = new Map<string, number>();
    for (const row of auditRows) {
      auditCounts.set(row.action, (auditCounts.get(row.action) ?? 0) + 1);
    }
    const expectedAudit: Record<string, number> = {
      "crm.contact_imported": 4,
      "crm.review_opened": 1,
      "crm.contact_import_updated": 2,
      "crm.import_row_skipped": 4,
      "crm.import_completed": 3,
      "crm.tag_added": 2,
      "crm.tag_removed": 1,
      "crm.contact_fields_updated": 2,
      "crm.contacts_exported": 6,
      "crm.bulk_updated": 3,
      "crm.bulk_target_skipped": 6,
    };
    check(
      Object.keys(expectedAudit).every(
        (action) => auditCounts.get(action) === expectedAudit[action],
      ) && [...auditCounts.keys()].every((action) => action in expectedAudit),
      `final CRM audit counts mismatch: ${JSON.stringify([...auditCounts.entries()])}`,
    );
    const outboxRows = await inspector.query<{ event_type: string; payload: unknown }>(
      "SELECT event_type, payload FROM outbox",
    );
    const outboxCounts = new Map<string, number>();
    for (const row of outboxRows) {
      outboxCounts.set(row.event_type, (outboxCounts.get(row.event_type) ?? 0) + 1);
    }
    check(
      outboxCounts.get("crm.contact.created") === 4 &&
        outboxCounts.get("crm.import.completed") === 3 &&
        outboxCounts.get("crm.bulk.completed") === 3 &&
        outboxCounts.get("consent.changed") === baselineConsentOutbox,
      `final CRM outbox counts mismatch: ${JSON.stringify([...outboxCounts.entries()])}`,
    );
    const auditText = auditRows
      .map((row) => `${row.action}:${row.target_key}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    const outboxText = outboxRows
      .map((row) => `${row.event_type}:${JSON.stringify(parseJson(row.payload))}`)
      .join(" ");
    const redactionMarkers = [
      "Clara Import",
      "Ben Import",
      "Restricted Owned",
      "Erasable Subject",
      "clara.import@example.test",
      "clara.alt@example.test",
      "restricted.owned@example.test",
      "erasable@example.test",
      "import-subject-clara",
      "5550107001",
      "shared-marker",
      "erase-marker",
      "staff-updated",
      "Follow Up",
      "Careful Plan",
      "Erase Me",
    ];
    check(
      redactionMarkers.every(
        (marker) => !auditText.includes(marker) && !outboxText.includes(marker),
      ),
      `audit/outbox leaked content or PII: ${auditText} ${outboxText}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    const migrationRows = await inspector.query<{ migration_id: string }>(
      "SELECT migration_id FROM schema_journal WHERE migration_id IN (?, ?)",
      ["0089_crm_tags_imports", "0090_crm_actor_idempotency"],
    );
    check(
      Number(schemaRow[0]?.schema_level) === 91 && migrationRows.length === 2,
      `schema level 91 or migration journal missing: ${JSON.stringify({ schemaRow, migrationRows })}`,
    );
    pass(
      `M16.C ${dialect}: DB row counts, per-row outcomes, audit counts/redaction, outbox and schema level verified`,
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const ownerRestart = await signIn(base, ownerEmail);
    const auditCountBeforeRestartReplay = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM audit"))[0]
        ?.count ?? 0,
    );
    const outboxCountBeforeRestartReplay = Number(
      (await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM outbox"))[0]
        ?.count ?? 0,
    );
    const reloadedRun = await req(base, `/api/v1/crm/contacts/import-runs/${batch1.runId}`, {
      cookie: ownerRestart.cookie,
    });
    check(reloadedRun.status === 200, `reloaded import run failed: ${reloadedRun.text}`);
    check(
      crmImportRunResponseSchema.parse(reloadedRun.json).run.rows.length === 7,
      "reloaded import run rows mismatch",
    );
    const reloadedDetail = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${claraId}`, { cookie: ownerRestart.cookie })).json,
    );
    check(
      reloadedDetail.tags
        .map((tag) => tag.normalized)
        .sort()
        .join(",") === "campaign,imported,vip" &&
        !Object.hasOwn(reloadedDetail.contact.fields, "tier") &&
        reloadedDetail.contact.fields.active === true &&
        reloadedDetail.contact.fields.segment === "a",
      `restarted contact detail mismatch: ${JSON.stringify(reloadedDetail)}`,
    );
    const reloadedTags = crmTagSummaryListResponseSchema.parse(
      (await req(base, "/api/v1/crm/tags", { cookie: ownerRestart.cookie })).json,
    );
    const reloadedTagMap = new Map(
      reloadedTags.tags.map((tag) => [tag.normalized, tag.contactCount]),
    );
    check(
      reloadedTagMap.get("campaign") === 2 && reloadedTagMap.get("vip") === 2,
      `restarted tag summary mismatch: ${JSON.stringify(reloadedTags)}`,
    );
    const replayAfterRestart = await req(base, "/api/v1/crm/contacts/bulk", {
      method: "POST",
      cookie: ownerRestart.cookie,
      body: ownerBulkRequest,
    });
    check(
      replayAfterRestart.status === 200,
      `restart bulk replay failed: ${replayAfterRestart.text}`,
    );
    const replayAfterRestartBody = crmBulkApplyResponseSchema.parse(replayAfterRestart.json);
    check(
      replayAfterRestartBody.replayed === true &&
        replayAfterRestartBody.runId === ownerBulkBody.runId &&
        Number(
          (
            await inspector.query<{ count: number | string }>("SELECT COUNT(*) AS count FROM audit")
          )[0]?.count ?? 0,
        ) === auditCountBeforeRestartReplay &&
        Number(
          (
            await inspector.query<{ count: number | string }>(
              "SELECT COUNT(*) AS count FROM outbox",
            )
          )[0]?.count ?? 0,
        ) === outboxCountBeforeRestartReplay,
      "restart replay did not return stored result or emitted new effects",
    );
    pass(
      `M16.C ${dialect}: tags, custom fields, import/bulk runs and idempotent replay persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

async function runRegressionScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m16c-regression.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m16c_reg_${process.pid}`;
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
  const claimToken = `m16c-reg-claim-${dialect}-${process.pid}`;
  const ledgerPath = join(workDir, `regression-ledger-${dialect}.jsonl`);
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m16c-reg-auth-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
    ERASURE_LEDGER_PATH: ledgerPath,
  };
  const server = await startServer(serverEnv, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m16c-reg-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `regression claim failed: ${claim.text}`);
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const ownerCookie = (await signIn(base, ownerEmail)).cookie;
    const eraseEmail = `erase-m16c-reg-${dialect}@example.test`;
    const eraseUser = await signUpUser(base, eraseEmail, "Erase Subject");
    const staffA = await signUpUser(
      base,
      `staff-a-m16c-reg-${dialect}@example.test`,
      "Regression Staff",
    );
    const regressionRole = roleUpsertResponseSchema.parse(
      (
        await req(base, "/api/v1/roles", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "crm_regression_assigned",
            rules: [{ ability: "crm.manage", scope: "assigned" }],
          },
        })
      ).json,
    );
    check(
      regressionRole.changed && regressionRole.role.rules.some((rule) => rule.scope === "assigned"),
      "regression restricted role mismatch",
    );
    const regressionGrant = await req(base, "/api/v1/roles/crm_regression_assigned/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffA.id, scopeKey: "assigned", enabled: true },
    });
    check(
      regressionGrant.status === 200,
      `regression restricted grant failed: ${regressionGrant.text}`,
    );
    grantChangeResponseSchema.parse(regressionGrant.json);

    const mergeImport = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: "reg-merge-import-1",
        rows: [
          {
            rowKey: "canonical",
            display: "Alias Canonical",
            channels: [
              { kind: "subject", value: `user:${eraseUser.id}`, verified: true },
              { kind: "phone", value: "+1 555 010 8001" },
            ],
            tags: ["Canonical Tag", "Shared Tag"],
            fields: { tier: "canonical" },
          },
          {
            rowKey: "source",
            display: "Alias Source",
            channels: [
              { kind: "subject", value: "alias-source-subject", verified: true },
              { kind: "email", value: "alias.source@example.test" },
            ],
            tags: ["Source Tag", "Source Only", "Shared Tag"],
            fields: { tier: "source" },
          },
        ],
      },
    });
    check(mergeImport.status === 201, `regression merge import failed: ${mergeImport.text}`);
    const mergeImportBody = crmImportResponseSchema.parse(mergeImport.json);
    const canonicalId = mergeImportBody.rows[0]?.contactId ?? "";
    const sourceId = mergeImportBody.rows[1]?.contactId ?? "";
    check(
      mergeImportBody.created === 2 && canonicalId.length > 0 && sourceId.length > 0,
      "regression merge fixtures missing",
    );
    const sourceBefore = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${sourceId}`, { cookie: ownerCookie })).json,
    );
    const merged = await req(base, `/api/v1/contacts/${canonicalId}/merge`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceId,
        sourceVersion: sourceBefore.contact.revision,
        choices: { display: "canonical" },
      },
    });
    check(merged.status === 200, `regression merge failed: ${merged.text}`);
    const mergeBody = crmMergeResponseSchema.parse(merged.json);
    const mappingTagIds = Array.isArray(mergeBody.mapping.tagIds)
      ? mergeBody.mapping.tagIds.filter((entry): entry is string => typeof entry === "string")
      : [];
    const dedupedTags = Array.isArray(mergeBody.mapping.dedupedSourceTags)
      ? mergeBody.mapping.dedupedSourceTags
      : [];
    check(
      mappingTagIds.length === 2 &&
        dedupedTags.length === 1 &&
        mappingTagIds.every((id) => id.length > 0),
      `merge tag mapping mismatch: ${JSON.stringify(mergeBody.mapping)}`,
    );
    const canonicalTagsAfterMerge = await inspector.query<{ normalized: string }>(
      "SELECT normalized FROM crm_tag WHERE contact_id = ? ORDER BY normalized",
      [canonicalId],
    );
    const sourceTagsAfterMerge = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_tag WHERE contact_id = ?",
      [sourceId],
    );
    const movedTagOwners = await inspector.query<{ contact_id: string }>(
      "SELECT contact_id FROM crm_tag WHERE id IN (?, ?)",
      mappingTagIds,
    );
    check(
      canonicalTagsAfterMerge.map((row) => row.normalized).join(",") ===
        "canonical tag,shared tag,source only,source tag" &&
        Number(sourceTagsAfterMerge[0]?.count) === 0 &&
        movedTagOwners.length === 2 &&
        movedTagOwners.every((row) => row.contact_id === canonicalId),
      `merge did not move/dedupe tags: ${JSON.stringify({
        canonicalTagsAfterMerge,
        sourceTagsAfterMerge,
        movedTagOwners,
      })}`,
    );
    const filteredBySourceTag = crmContactListResponseSchema.parse(
      (
        await req(base, "/api/v1/contacts?tag=source%20tag", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      filteredBySourceTag.contacts.length === 1 &&
        filteredBySourceTag.contacts[0]?.contact.id === canonicalId &&
        filteredBySourceTag.contacts[0]?.tags.some((tag) => tag.normalized === "source tag"),
      `source tag filter did not resolve canonical alias: ${JSON.stringify(filteredBySourceTag)}`,
    );
    const sharedTagFiltered = crmContactListResponseSchema.parse(
      (
        await req(base, "/api/v1/contacts?tag=shared%20tag", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      sharedTagFiltered.contacts.length === 1 &&
        sharedTagFiltered.contacts[0]?.contact.id === canonicalId,
      "deduped shared tag filter mismatch",
    );
    const mergedTagExport = crmExportResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/contacts/export?tag=source%20tag", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      mergedTagExport.rowCount === 1 &&
        mergedTagExport.rows[0]?.contactId === canonicalId &&
        mergedTagExport.rows[0]?.tags.includes("Source Tag") &&
        mergedTagExport.rows[0]?.tags.includes("Source Only") &&
        mergedTagExport.rows[0]?.tags.includes("Canonical Tag") &&
        mergedTagExport.rows[0]?.tags.includes("Shared Tag"),
      `merged tag export mismatch: ${JSON.stringify(mergedTagExport)}`,
    );
    const mergedTagSummary = crmTagSummaryListResponseSchema.parse(
      (await req(base, "/api/v1/crm/tags", { cookie: ownerCookie })).json,
    );
    const mergedSummaryMap = new Map(
      mergedTagSummary.tags.map((tag) => [tag.normalized, tag.contactCount]),
    );
    check(
      mergedSummaryMap.get("source tag") === 1 &&
        mergedSummaryMap.get("shared tag") === 1 &&
        mergedSummaryMap.get("canonical tag") === 1,
      `merged tag summary mismatch: ${JSON.stringify(mergedTagSummary)}`,
    );
    const canonicalDetailAfterMerge = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${canonicalId}`, { cookie: ownerCookie })).json,
    );
    check(
      canonicalDetailAfterMerge.tags
        .map((tag) => tag.normalized)
        .sort()
        .join(",") === "canonical tag,shared tag,source only,source tag",
      "canonical detail tags missing after merge",
    );
    const mergedUnfilteredExport = crmExportResponseSchema.parse(
      (await req(base, "/api/v1/crm/contacts/export", { cookie: ownerCookie })).json,
    );
    check(
      mergedUnfilteredExport.rowCount === 1 &&
        mergedUnfilteredExport.rows.length === 1 &&
        mergedUnfilteredExport.rows[0]?.contactId === canonicalId &&
        mergedUnfilteredExport.rows[0]?.tags.includes("Source Tag") &&
        mergedUnfilteredExport.rows[0]?.tags.includes("Source Only") &&
        mergedUnfilteredExport.rows.every((row) => row.contactId !== sourceId),
      `unfiltered merged export mismatch: ${JSON.stringify(mergedUnfilteredExport)}`,
    );

    const reversed = await req(base, `/api/v1/contacts/merges/${mergeBody.mergeId}/reverse`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(reversed.status === 200, `regression merge reverse failed: ${reversed.text}`);
    crmMergeReverseResponseSchema.parse(reversed.json);
    const reverseAuditRows = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'crm.contact_merge_reversed' ORDER BY at ASC, id ASC",
    );
    check(
      reverseAuditRows.length === 1 &&
        (parseJson(reverseAuditRows[0]?.change) as { tagCount?: number }).tagCount === 3,
      `reverse audit tag count mismatch: ${JSON.stringify(reverseAuditRows)}`,
    );
    const canonicalTagsAfterReverse = await inspector.query<{ normalized: string }>(
      "SELECT normalized FROM crm_tag WHERE contact_id = ? ORDER BY normalized",
      [canonicalId],
    );
    const sourceTagsAfterReverse = await inspector.query<{ normalized: string }>(
      "SELECT normalized FROM crm_tag WHERE contact_id = ? ORDER BY normalized",
      [sourceId],
    );
    check(
      canonicalTagsAfterReverse.map((row) => row.normalized).join(",") ===
        "canonical tag,shared tag" &&
        sourceTagsAfterReverse.map((row) => row.normalized).join(",") ===
          "shared tag,source only,source tag",
      `merge reverse did not restore tags: ${JSON.stringify({
        canonicalTagsAfterReverse,
        sourceTagsAfterReverse,
      })}`,
    );
    const reverseExport = crmExportResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/contacts/export?tag=source%20tag", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      reverseExport.rowCount === 1 && reverseExport.rows[0]?.contactId === sourceId,
      "reverse did not restore source tag ownership",
    );
    const sharedAfterReverse = crmContactListResponseSchema.parse(
      (
        await req(base, "/api/v1/contacts?tag=shared%20tag", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      sharedAfterReverse.contacts.length === 2,
      "reverse shared tag should exist on both contacts",
    );

    const sourceForRermerge = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${sourceId}`, { cookie: ownerCookie })).json,
    );
    const remerged = await req(base, `/api/v1/contacts/${canonicalId}/merge`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceId,
        sourceVersion: sourceForRermerge.contact.revision,
        choices: { display: "canonical" },
      },
    });
    check(remerged.status === 200, `regression re-merge failed: ${remerged.text}`);
    const remergeBody = crmMergeResponseSchema.parse(remerged.json);
    const deleteMovedTag = await req(
      base,
      `/api/v1/contacts/${canonicalId}/tags/${encodeURIComponent("Source Tag")}`,
      { method: "DELETE", cookie: ownerCookie },
    );
    check(
      deleteMovedTag.status === 200 &&
        crmTagDeleteResponseSchema.parse(deleteMovedTag.json).removed === true,
      `post-merge tag delete failed: ${deleteMovedTag.text}`,
    );
    expectError(
      await req(base, `/api/v1/contacts/merges/${remergeBody.mergeId}/reverse`, {
        method: "POST",
        cookie: ownerCookie,
      }),
      409,
      "CRM_MERGE_CONFLICT",
    );
    const sourceAfterConflict = await inspector.query<{
      state: string;
      merged_into_id: string | null;
    }>("SELECT state, merged_into_id FROM crm_contact WHERE id = ?", [sourceId]);
    const tagsAfterConflict = await inspector.query<{
      contact_id: string;
      normalized: string;
    }>(
      "SELECT contact_id, normalized FROM crm_tag WHERE contact_id IN (?, ?) ORDER BY contact_id, normalized",
      [canonicalId, sourceId],
    );
    const reverseAuditAfterConflict = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'crm.contact_merge_reversed'",
    );
    check(
      sourceAfterConflict[0]?.state === "merged" &&
        sourceAfterConflict[0]?.merged_into_id === canonicalId &&
        tagsAfterConflict.every((row) => row.normalized !== "source tag") &&
        tagsAfterConflict.filter((row) => row.contact_id === sourceId).length === 0 &&
        Number(reverseAuditAfterConflict[0]?.count) === 1,
      `post-merge tag conflict did not block reversal: ${JSON.stringify({
        sourceAfterConflict,
        tagsAfterConflict,
        reverseAuditAfterConflict,
      })}`,
    );
    const eraseRequest = await req(base, "/api/v1/privacy/requests", {
      method: "POST",
      cookie: eraseUser.cookie,
      body: { kind: "erasure" },
    });
    check(eraseRequest.status === 201, `regression erasure request failed: ${eraseRequest.text}`);
    const eraseBody = privacyRequestResponseSchema.parse(eraseRequest.json);
    const erased = await req(base, `/api/v1/privacy/requests/${eraseBody.request.id}/process`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(erased.status === 200, `regression erasure process failed: ${erased.text}`);
    const erasedBody = privacyRequestProcessResponseSchema.parse(erased.json);
    const graphTags = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_tag WHERE contact_id IN (?, ?)",
      [canonicalId, sourceId],
    );
    const graphContacts = await inspector.query<{
      id: string;
      display: string;
      fields: unknown;
      state: string;
    }>("SELECT id, display, fields, state FROM crm_contact WHERE id IN (?, ?) ORDER BY id", [
      canonicalId,
      sourceId,
    ]);
    const graphChannels = await inspector.query<{
      contact_id: string;
      kind: string;
      count: number | string;
    }>(
      "SELECT contact_id, kind, COUNT(*) AS count FROM crm_channel WHERE contact_id IN (?, ?) GROUP BY contact_id, kind ORDER BY contact_id, kind",
      [canonicalId, sourceId],
    );
    check(
      erasedBody.results.some(
        (entry) => entry.dataClass === "crm_contact" && entry.action === "anonymized",
      ) &&
        Number(graphTags[0]?.count) === 0 &&
        graphContacts.length === 2 &&
        graphContacts.every(
          (contact) =>
            contact.display === "Erased contact" &&
            JSON.stringify(parseJson(contact.fields)) === "{}",
        ) &&
        graphChannels.length === 1 &&
        graphChannels[0]?.contact_id === canonicalId &&
        graphChannels[0]?.kind === "subject" &&
        Number(graphChannels[0]?.count) === 2,
      `erasure did not clear merged alias tags/fields: ${JSON.stringify({
        graphTags,
        graphContacts,
        graphChannels,
      })}`,
    );
    const mergeMappings = await inspector.query<{ id: string; mapping: unknown }>(
      "SELECT id, mapping FROM crm_merge ORDER BY created_at, id",
    );
    check(
      mergeMappings.length === 2 &&
        mergeMappings.every((row) => {
          const mapping = parseJson(row.mapping) as Record<string, unknown>;
          const sourceState = mapping.sourceBefore as Record<string, unknown> | undefined;
          const canonicalState = mapping.canonicalBefore as Record<string, unknown> | undefined;
          const text = JSON.stringify(mapping);
          return (
            sourceState?.display === "[erased]" &&
            sourceState.fields !== null &&
            typeof sourceState.fields === "object" &&
            Object.keys(sourceState.fields as Record<string, unknown>).length === 0 &&
            canonicalState?.display === "[erased]" &&
            canonicalState.fields !== null &&
            typeof canonicalState.fields === "object" &&
            Object.keys(canonicalState.fields as Record<string, unknown>).length === 0 &&
            Array.isArray(mapping.dedupedSourceTags) &&
            mapping.dedupedSourceTags.length === 0 &&
            Array.isArray(mapping.subjects) &&
            mapping.subjects.length === 0 &&
            mapping.targetSubject === null &&
            !text.includes("Alias Canonical") &&
            !text.includes("Alias Source") &&
            !text.includes("alias-source-subject") &&
            !text.includes("Shared Tag") &&
            !text.includes("Source Only") &&
            !text.includes("Source Tag") &&
            !text.includes(`user:${eraseUser.id}`) &&
            !text.includes('"tier"')
          );
        }),
      `erasure left pre-erasure values in merge mapping: ${JSON.stringify(mergeMappings)}`,
    );
    const afterEraseSourceTag = crmContactListResponseSchema.parse(
      (
        await req(base, "/api/v1/contacts?tag=source%20tag", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(afterEraseSourceTag.contacts.length === 0, "erased contact tags still matched filter");
    pass(
      `M16.C regression ${dialect}: merge moved/deduped tags with reversible mapping, rejected post-merge tag changes and erasure scrubbed alias tags/mapping`,
    );

    const scoreRule = await req(base, "/api/v1/crm/score-rules", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        label: "Regression three channels",
        metric: "channel_count",
        comparator: "gte",
        value: "3",
        points: 10,
      },
    });
    check(scoreRule.status === 201, `regression score rule failed: ${scoreRule.text}`);
    crmScoreRuleResponseSchema.parse(scoreRule.json);
    const explicitIntake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Rescore Explicit",
        verifiedSubject: "rescore-explicit-subject",
        channels: [{ kind: "phone", value: "+1 555 010 9001" }],
        activity: { sourceKey: "m16c-reg-rescore-a", kind: "rescore" },
      },
    });
    check(
      explicitIntake.status === 201,
      `regression explicit intake failed: ${explicitIntake.text}`,
    );
    const explicitIntakeBody = crmIntakeResponseSchema.parse(explicitIntake.json);
    const explicitId = explicitIntakeBody.contact.id;
    check(
      explicitIntakeBody.leads[0]?.score === 0,
      `explicit lead initial score mismatch: ${JSON.stringify(explicitIntakeBody.leads)}`,
    );
    const explicitRescoreImport = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: "reg-rescore-explicit",
        rows: [
          {
            rowKey: "explicit-update",
            contactId: explicitId,
            channels: [{ kind: "email", value: "rescore.explicit@example.test" }],
            fields: { tier: "updated" },
          },
        ],
      },
    });
    check(
      explicitRescoreImport.status === 201,
      `regression explicit rescore import failed: ${explicitRescoreImport.text}`,
    );
    const explicitImportBody = crmImportResponseSchema.parse(explicitRescoreImport.json);
    check(
      explicitImportBody.rows[0]?.outcome === "updated" &&
        explicitImportBody.rows[0]?.contactId === explicitId &&
        explicitImportBody.rows[0]?.channelsAdded === 1 &&
        explicitImportBody.rows[0]?.fieldsChanged === 1,
      `explicit rescore outcome mismatch: ${JSON.stringify(explicitImportBody)}`,
    );
    const explicitAfter = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${explicitId}`, { cookie: ownerCookie })).json,
    );
    check(
      explicitAfter.leads[0]?.score === 10,
      `import explicit contact did not rescore lead: ${JSON.stringify(explicitAfter.leads)}`,
    );

    const subjectIntake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Rescore Subject",
        verifiedSubject: "rescore-subject-b",
        channels: [{ kind: "phone", value: "+1 555 010 9002" }],
        activity: { sourceKey: "m16c-reg-rescore-b", kind: "rescore" },
      },
    });
    check(subjectIntake.status === 201, `regression subject intake failed: ${subjectIntake.text}`);
    const subjectIntakeBody = crmIntakeResponseSchema.parse(subjectIntake.json);
    const subjectId = subjectIntakeBody.contact.id;
    check(
      subjectIntakeBody.leads[0]?.score === 0,
      `subject lead initial score mismatch: ${JSON.stringify(subjectIntakeBody.leads)}`,
    );
    const subjectRescoreImport = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: "reg-rescore-subject",
        rows: [
          {
            rowKey: "subject-update",
            channels: [
              { kind: "subject", value: "rescore-subject-b", verified: true },
              { kind: "email", value: "rescore.subject@example.test" },
            ],
            fields: { tier: "subject-updated" },
          },
        ],
      },
    });
    check(
      subjectRescoreImport.status === 201,
      `regression subject rescore import failed: ${subjectRescoreImport.text}`,
    );
    const subjectImportBody = crmImportResponseSchema.parse(subjectRescoreImport.json);
    check(
      subjectImportBody.rows[0]?.outcome === "updated" &&
        subjectImportBody.rows[0]?.contactId === subjectId &&
        subjectImportBody.rows[0]?.channelsAdded === 1 &&
        subjectImportBody.rows[0]?.fieldsChanged === 1,
      `subject rescore outcome mismatch: ${JSON.stringify(subjectImportBody)}`,
    );
    const subjectAfter = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${subjectId}`, { cookie: ownerCookie })).json,
    );
    check(
      subjectAfter.leads[0]?.score === 10,
      `import verified subject contact did not rescore lead: ${JSON.stringify(subjectAfter.leads)}`,
    );

    const ambiguousSetup = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: "reg-ambiguous-setup",
        rows: [
          {
            rowKey: "amb-a",
            display: "Ambiguous One",
            channels: [
              { kind: "subject", value: "dup-subject", verified: true },
              { kind: "phone", value: "+1 555 010 8011" },
            ],
          },
          {
            rowKey: "amb-b",
            display: "Ambiguous Two",
            channels: [{ kind: "phone", value: "+1 555 010 8012" }],
          },
        ],
      },
    });
    check(ambiguousSetup.status === 201, `ambiguous setup failed: ${ambiguousSetup.text}`);
    const ambiguousSetupBody = crmImportResponseSchema.parse(ambiguousSetup.json);
    const ambiguousA = ambiguousSetupBody.rows[0]?.contactId ?? "";
    const ambiguousB = ambiguousSetupBody.rows[1]?.contactId ?? "";
    const addSecondSubject = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: "reg-ambiguous-add-subject",
        rows: [
          {
            rowKey: "amb-b-subject",
            contactId: ambiguousB,
            channels: [{ kind: "subject", value: "dup-subject", verified: true }],
          },
        ],
      },
    });
    check(
      addSecondSubject.status === 201,
      `ambiguous add subject failed: ${addSecondSubject.text}`,
    );
    check(
      crmImportResponseSchema.parse(addSecondSubject.json).rows[0]?.outcome === "updated",
      "second verified subject link was not added",
    );
    const ambiguousImport = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: "reg-ambiguous-quarantine",
        rows: [
          {
            rowKey: "amb-incoming",
            display: "Ambiguous Incoming",
            channels: [
              { kind: "subject", value: "dup-subject", verified: true },
              { kind: "email", value: "ambiguous.incoming@example.test" },
            ],
            tags: ["Ambiguous Tag"],
            fields: { tier: "ambiguous" },
          },
        ],
      },
    });
    check(ambiguousImport.status === 201, `ambiguous quarantine failed: ${ambiguousImport.text}`);
    const ambiguousBody = crmImportResponseSchema.parse(ambiguousImport.json);
    const ambiguousOutcome = ambiguousBody.rows[0];
    check(
      ambiguousBody.candidates === 1 &&
        ambiguousBody.skipped === 0 &&
        ambiguousBody.created === 0 &&
        ambiguousOutcome?.outcome === "candidate" &&
        ambiguousOutcome.reason === null &&
        typeof ambiguousOutcome.contactId === "string" &&
        typeof ambiguousOutcome.reviewId === "string" &&
        ambiguousOutcome.contactId !== ambiguousA &&
        ambiguousOutcome.contactId !== ambiguousB &&
        ambiguousOutcome.channelsAdded === 2 &&
        ambiguousOutcome.tagsAdded === 1 &&
        ambiguousOutcome.fieldsChanged === 1,
      `ambiguous verified-subject quarantine outcome mismatch: ${JSON.stringify(ambiguousBody)}`,
    );
    const ambiguousReviewRows = await inspector.query<{
      kind: string;
      candidate_contact_ids: unknown;
      new_contact_id: string;
    }>("SELECT kind, candidate_contact_ids, new_contact_id FROM crm_review WHERE id = ?", [
      ambiguousOutcome?.reviewId,
    ]);
    const ambiguousReview = ambiguousReviewRows[0];
    const ambiguousCandidateIds = Array.isArray(parseJson(ambiguousReview?.candidate_contact_ids))
      ? (parseJson(ambiguousReview?.candidate_contact_ids) as string[]).sort()
      : [];
    check(
      ambiguousReview?.kind === "ambiguous_channel" &&
        ambiguousReview.new_contact_id === ambiguousOutcome?.contactId &&
        ambiguousCandidateIds.join(",") === [ambiguousA, ambiguousB].sort().join(","),
      `ambiguous review mismatch: ${JSON.stringify(ambiguousReviewRows)}`,
    );
    const ambiguousCandidateDetail = crmContactDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/contacts/${ambiguousOutcome?.contactId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      ambiguousCandidateDetail.contact.state === "candidate" &&
        ambiguousCandidateDetail.tags.some((tag) => tag.normalized === "ambiguous tag") &&
        ambiguousCandidateDetail.channels.length === 2,
      "ambiguous candidate state/tags mismatch",
    );
    const ambiguousABefore = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${ambiguousA}`, { cookie: ownerCookie })).json,
    );
    check(
      ambiguousABefore.contact.state === "active" &&
        ambiguousABefore.channels.length === 2 &&
        ambiguousABefore.tags.length === 0,
      "ambiguous existing contact was mutated or merged",
    );

    const verifiedSharedPhone = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: "reg-verified-shared-phone",
        rows: [
          {
            rowKey: "verified-shared",
            display: "Verified Shared Phone",
            channels: [
              { kind: "subject", value: "new-verified-subject", verified: true },
              { kind: "phone", value: "+1 555 010 8011" },
            ],
            tags: ["Verified Phone Tag"],
          },
        ],
      },
    });
    check(
      verifiedSharedPhone.status === 201,
      `verified shared phone import failed: ${verifiedSharedPhone.text}`,
    );
    const verifiedSharedBody = crmImportResponseSchema.parse(verifiedSharedPhone.json);
    const verifiedOutcome = verifiedSharedBody.rows[0];
    check(
      verifiedSharedBody.candidates === 1 &&
        verifiedSharedBody.created === 0 &&
        verifiedSharedBody.skipped === 0 &&
        verifiedOutcome?.outcome === "candidate" &&
        verifiedOutcome.reason === null &&
        typeof verifiedOutcome.contactId === "string" &&
        typeof verifiedOutcome.reviewId === "string" &&
        verifiedOutcome.contactId !== ambiguousA,
      `verified subject shared phone quarantine mismatch: ${JSON.stringify(verifiedSharedBody)}`,
    );
    const verifiedReviewRows = await inspector.query<{
      kind: string;
      candidate_contact_ids: unknown;
      new_contact_id: string;
    }>("SELECT kind, candidate_contact_ids, new_contact_id FROM crm_review WHERE id = ?", [
      verifiedOutcome?.reviewId,
    ]);
    const verifiedCandidateIds = Array.isArray(
      parseJson(verifiedReviewRows[0]?.candidate_contact_ids),
    )
      ? (parseJson(verifiedReviewRows[0]?.candidate_contact_ids) as string[])
      : [];
    check(
      verifiedReviewRows[0]?.kind === "duplicate_candidate" &&
        verifiedReviewRows[0]?.new_contact_id === verifiedOutcome?.contactId &&
        verifiedCandidateIds.join(",") === ambiguousA,
      `verified shared phone review mismatch: ${JSON.stringify(verifiedReviewRows)}`,
    );
    const ambiguousAAfter = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${ambiguousA}`, { cookie: ownerCookie })).json,
    );
    check(
      ambiguousAAfter.contact.state === "active" &&
        ambiguousAAfter.channels.length === 2 &&
        ambiguousAAfter.contact.id === ambiguousA,
      "verified subject import mutated shared-phone contact",
    );
    const candidateReviewCounts = await inspector.query<{ kind: string; count: number | string }>(
      "SELECT kind, COUNT(*) AS count FROM crm_review GROUP BY kind ORDER BY kind",
    );
    const candidateReviewMap = new Map(
      candidateReviewCounts.map((row) => [row.kind, Number(row.count)]),
    );
    check(
      candidateReviewMap.get("ambiguous_channel") === 1 &&
        candidateReviewMap.get("duplicate_candidate") === 1,
      `quarantine review row counts mismatch: ${JSON.stringify(candidateReviewCounts)}`,
    );
    const sharedImportKey = "shared-actor-import-key";
    const ownerSharedRows = [
      {
        rowKey: "owner-row",
        display: "Owner Idempotency Contact",
        channels: [{ kind: "email", value: "owner.idem@example.test" }],
        tags: ["OwnerIdem"],
      },
    ];
    const ownerSharedImport = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: { idempotencyKey: sharedImportKey, rows: ownerSharedRows },
    });
    check(
      ownerSharedImport.status === 201,
      `owner shared key import failed: ${ownerSharedImport.text}`,
    );
    const ownerSharedBody = crmImportResponseSchema.parse(ownerSharedImport.json);
    const ownerIdemRunId = ownerSharedBody.runId;
    const ownerIdemContactId = ownerSharedBody.rows[0]?.contactId ?? "";
    check(
      ownerSharedBody.replayed === false &&
        ownerSharedBody.created === 1 &&
        ownerIdemContactId.length > 0,
      `owner shared key import mismatch: ${JSON.stringify(ownerSharedBody)}`,
    );
    const staffSameImport = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: staffA.cookie,
      body: { idempotencyKey: sharedImportKey, rows: ownerSharedRows },
    });
    check(
      staffSameImport.status === 201,
      `cross-actor same import payload failed: ${staffSameImport.text}`,
    );
    const staffSameBody = crmImportResponseSchema.parse(staffSameImport.json);
    const staffSameText = JSON.stringify(staffSameBody);
    check(
      staffSameBody.replayed === false &&
        staffSameBody.runId !== ownerIdemRunId &&
        staffSameBody.candidates === 1 &&
        staffSameBody.rows[0]?.outcome === "candidate" &&
        staffSameBody.rows[0]?.contactId !== ownerIdemContactId &&
        typeof staffSameBody.rows[0]?.reviewId === "string" &&
        !staffSameText.includes(ownerIdemRunId) &&
        !staffSameText.includes(ownerIdemContactId),
      `cross-actor import leaked owner replay data: ${JSON.stringify(staffSameBody)}`,
    );
    const staffSameReplay = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: staffA.cookie,
      body: { idempotencyKey: sharedImportKey, rows: ownerSharedRows },
    });
    check(staffSameReplay.status === 200, `staff same-key replay failed: ${staffSameReplay.text}`);
    const staffSameReplayBody = crmImportResponseSchema.parse(staffSameReplay.json);
    check(
      staffSameReplayBody.replayed === true && staffSameReplayBody.runId === staffSameBody.runId,
      "staff import replay did not use staff scope",
    );
    expectError(
      await req(base, `/api/v1/crm/contacts/import-runs/${ownerIdemRunId}`, {
        cookie: staffA.cookie,
      }),
      403,
      "FORBIDDEN",
    );
    const diffImportKey = "shared-actor-import-diff-key";
    const ownerDiffImport = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: diffImportKey,
        rows: [
          {
            rowKey: "owner-diff",
            display: "Owner Diff Contact",
            channels: [{ kind: "email", value: "owner.diff@example.test" }],
          },
        ],
      },
    });
    check(ownerDiffImport.status === 201, `owner diff import failed: ${ownerDiffImport.text}`);
    const ownerDiffBody = crmImportResponseSchema.parse(ownerDiffImport.json);
    const ownerDiffRunId = ownerDiffBody.runId;
    const ownerDiffContactId = ownerDiffBody.rows[0]?.contactId ?? "";
    const staffDiffImport = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: staffA.cookie,
      body: {
        idempotencyKey: diffImportKey,
        rows: [
          {
            rowKey: "staff-diff",
            display: "Staff Diff Contact",
            channels: [{ kind: "email", value: "staff.diff@example.test" }],
            tags: ["StaffDiff"],
          },
        ],
      },
    });
    check(
      staffDiffImport.status === 201,
      `cross-actor different import rows failed: ${staffDiffImport.text}`,
    );
    const staffDiffBody = crmImportResponseSchema.parse(staffDiffImport.json);
    const staffDiffContactId = staffDiffBody.rows[0]?.contactId ?? "";
    const staffDiffText = JSON.stringify(staffDiffBody);
    check(
      staffDiffBody.replayed === false &&
        staffDiffBody.created === 1 &&
        staffDiffBody.runId !== ownerDiffRunId &&
        staffDiffContactId.length > 0 &&
        staffDiffContactId !== ownerDiffContactId &&
        !staffDiffText.includes(ownerDiffRunId) &&
        !staffDiffText.includes(ownerDiffContactId),
      `cross-actor different import rows mismatched: ${JSON.stringify(staffDiffBody)}`,
    );
    const staffDiffReplay = await req(base, "/api/v1/crm/contacts/import", {
      method: "POST",
      cookie: staffA.cookie,
      body: {
        idempotencyKey: diffImportKey,
        rows: [
          {
            rowKey: "staff-diff",
            display: "Staff Diff Contact",
            channels: [{ kind: "email", value: "staff.diff@example.test" }],
            tags: ["StaffDiff"],
          },
        ],
      },
    });
    check(
      staffDiffReplay.status === 200 &&
        crmImportResponseSchema.parse(staffDiffReplay.json).replayed === true &&
        crmImportResponseSchema.parse(staffDiffReplay.json).runId === staffDiffBody.runId,
      "staff diff import replay mismatch",
    );
    const installationRow = await inspector.query<{ id: string }>(
      "SELECT id FROM installation LIMIT 1",
    );
    const installationId = installationRow[0]?.id ?? "";
    const importScopeRows = await inspector.query<{
      installation_id: string;
      actor_key: string;
      idempotency_key: string;
    }>(
      "SELECT installation_id, actor_key, idempotency_key FROM crm_import_run WHERE idempotency_key IN (?, ?) ORDER BY idempotency_key, actor_key",
      [sharedImportKey, diffImportKey],
    );
    const expectedActors = [`user:${ownerId}`, `user:${staffA.id}`].sort().join(",");
    check(
      installationId.length > 0 &&
        importScopeRows.length === 4 &&
        importScopeRows.every((row) => row.installation_id === installationId) &&
        [sharedImportKey, diffImportKey].every(
          (key) =>
            importScopeRows
              .filter((row) => row.idempotency_key === key)
              .map((row) => row.actor_key)
              .sort()
              .join(",") === expectedActors,
        ),
      `import idempotency scope rows mismatch: ${JSON.stringify(importScopeRows)}`,
    );

    const sharedBulkKey = "shared-actor-bulk-key";
    const sharedBulkChanges = { addTags: ["OwnerBulk"] };
    const ownerSharedBulk = await req(base, "/api/v1/crm/contacts/bulk", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: sharedBulkKey,
        targetIds: [ownerIdemContactId],
        changes: sharedBulkChanges,
      },
    });
    check(ownerSharedBulk.status === 200, `owner shared key bulk failed: ${ownerSharedBulk.text}`);
    const ownerSharedBulkBody = crmBulkApplyResponseSchema.parse(ownerSharedBulk.json);
    check(
      ownerSharedBulkBody.replayed === false &&
        ownerSharedBulkBody.updated === 1 &&
        ownerSharedBulkBody.outcomes[0]?.contactId === ownerIdemContactId,
      `owner shared key bulk mismatch: ${JSON.stringify(ownerSharedBulkBody)}`,
    );
    const staffSameBulk = await req(base, "/api/v1/crm/contacts/bulk", {
      method: "POST",
      cookie: staffA.cookie,
      body: {
        idempotencyKey: sharedBulkKey,
        targetIds: [ownerIdemContactId],
        changes: sharedBulkChanges,
      },
    });
    check(staffSameBulk.status === 200, `cross-actor bulk same failed: ${staffSameBulk.text}`);
    const staffSameBulkBody = crmBulkApplyResponseSchema.parse(staffSameBulk.json);
    check(
      staffSameBulkBody.replayed === false &&
        staffSameBulkBody.runId !== ownerSharedBulkBody.runId &&
        staffSameBulkBody.updated === 0 &&
        staffSameBulkBody.skipped === 1 &&
        staffSameBulkBody.outcomes[0]?.outcome === "skipped" &&
        staffSameBulkBody.outcomes[0]?.reason === "contact_unavailable" &&
        staffSameBulkBody.outcomes[0]?.contactId === null &&
        staffSameBulkBody.outcomes[0]?.revision === null,
      `cross-actor bulk returned owner outcome: ${JSON.stringify(staffSameBulkBody)}`,
    );
    const diffBulkKey = "shared-actor-bulk-diff-key";
    const ownerDiffBulk = await req(base, "/api/v1/crm/contacts/bulk", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        idempotencyKey: diffBulkKey,
        targetIds: [ownerIdemContactId],
        changes: { addTags: ["OwnerBulkDiff"] },
      },
    });
    check(ownerDiffBulk.status === 200, `owner diff bulk failed: ${ownerDiffBulk.text}`);
    const ownerDiffBulkBody = crmBulkApplyResponseSchema.parse(ownerDiffBulk.json);
    const staffDiffBulk = await req(base, "/api/v1/crm/contacts/bulk", {
      method: "POST",
      cookie: staffA.cookie,
      body: {
        idempotencyKey: diffBulkKey,
        targetIds: [staffDiffContactId],
        changes: { addTags: ["StaffBulkDiff"] },
      },
    });
    check(
      staffDiffBulk.status === 200,
      `cross-actor different bulk rows failed: ${staffDiffBulk.text}`,
    );
    const staffDiffBulkBody = crmBulkApplyResponseSchema.parse(staffDiffBulk.json);
    check(
      staffDiffBulkBody.replayed === false &&
        staffDiffBulkBody.runId !== ownerDiffBulkBody.runId &&
        staffDiffBulkBody.updated === 1 &&
        staffDiffBulkBody.outcomes[0]?.contactId === staffDiffContactId &&
        staffDiffBulkBody.outcomes[0]?.revision !== null,
      `cross-actor different bulk rows mismatch: ${JSON.stringify(staffDiffBulkBody)}`,
    );
    const staffDiffBulkReplay = await req(base, "/api/v1/crm/contacts/bulk", {
      method: "POST",
      cookie: staffA.cookie,
      body: {
        idempotencyKey: diffBulkKey,
        targetIds: [staffDiffContactId],
        changes: { addTags: ["StaffBulkDiff"] },
      },
    });
    check(
      staffDiffBulkReplay.status === 200 &&
        crmBulkApplyResponseSchema.parse(staffDiffBulkReplay.json).replayed === true &&
        crmBulkApplyResponseSchema.parse(staffDiffBulkReplay.json).runId ===
          staffDiffBulkBody.runId,
      "staff diff bulk replay mismatch",
    );
    const bulkScopeRows = await inspector.query<{
      installation_id: string;
      actor_key: string;
      idempotency_key: string;
    }>(
      "SELECT installation_id, actor_key, idempotency_key FROM crm_bulk_run WHERE idempotency_key IN (?, ?) ORDER BY idempotency_key, actor_key",
      [sharedBulkKey, diffBulkKey],
    );
    check(
      bulkScopeRows.length === 4 &&
        bulkScopeRows.every((row) => row.installation_id === installationId) &&
        [sharedBulkKey, diffBulkKey].every(
          (key) =>
            bulkScopeRows
              .filter((row) => row.idempotency_key === key)
              .map((row) => row.actor_key)
              .sort()
              .join(",") === expectedActors,
        ),
      `bulk idempotency scope rows mismatch: ${JSON.stringify(bulkScopeRows)}`,
    );
    const ownerContactAfter = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${ownerIdemContactId}`, { cookie: ownerCookie })).json,
    );
    const staffContactAfter = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${staffDiffContactId}`, { cookie: staffA.cookie })).json,
    );
    check(
      ownerContactAfter.tags.some((tag) => tag.normalized === "ownerbulk") &&
        ownerContactAfter.tags.some((tag) => tag.normalized === "ownerbulkdiff") &&
        !ownerContactAfter.tags.some((tag) => tag.normalized === "staffbulkdiff") &&
        staffContactAfter.tags.some((tag) => tag.normalized === "staffbulkdiff") &&
        !staffContactAfter.tags.some((tag) => tag.normalized === "ownerbulk"),
      "cross-actor bulk tag isolation mismatch",
    );
    pass(
      `M16.C regression ${dialect}: actor/installation-scoped idempotency isolated import and bulk keys across users`,
    );
    pass(
      `M16.C regression ${dialect}: import updates rescored existing leads and ambiguous verified-subject/phone links quarantined candidates with reviews`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  await runRegressionScenario("sqlite");
  await runRegressionScenario("postgres");
  process.stdout.write("M16.C checks passed\n");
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
