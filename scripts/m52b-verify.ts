#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  crmContactDetailResponseSchema,
  crmContactListResponseSchema,
  fieldMaskListResponseSchema,
  fieldMaskResponseSchema,
  preferencesListResponseSchema,
  preferenceUpdateResponseSchema,
  privacyExportDocumentSchema,
  privacyRequestResponseSchema,
  roleUpsertResponseSchema,
  scopeRecordListResponseSchema,
  searchResponseSchema,
  serviceCheckResponseSchema,
  serviceIdentityListResponseSchema,
  serviceIdentityResponseSchema,
  serviceIdentityWhoamiResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M52B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const EMAIL_MARKER = "ada.private@example.test";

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
interface Inspector {
  query<T>(sqlText: string, params?: unknown[]): Promise<T[]>;
  write(sqlText: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const read = new Database(path, { readonly: true });
  const writeDb = new Database(path);
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return read.query(sqlText).all(...params) as T[];
    },
    async write(sqlText: string, params: unknown[] = []) {
      writeDb.query(sqlText).run(...params);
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
    let i = 0;
    return s.replaceAll("?", () => `$${++i}`);
  };
  return {
    async query<T>(sqlText: string, params: unknown[] = []) {
      return (await pool.query(convert(sqlText), params)).rows as T[];
    },
    async write(sqlText: string, params: unknown[] = []) {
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
function cookieHeader(response: Response, name?: string): string {
  return setCookies(response)
    .map((raw) => raw.split(";")[0] ?? "")
    .filter((pair) => pair.length > 0 && (name === undefined || pair.startsWith(`${name}=`)))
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
  check(
    result.response.headers.get("x-trace-id") === (parsed.success ? parsed.data.traceId : ""),
    "trace mismatch",
  );
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m52b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const ledgerPath = join(workDir, `ledger-${dialect}.jsonl`);
  let env: Record<string, string>;
  let inspector: Inspector;
  let handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
  let workerArgs: string[];
  let workerEnv: Record<string, string>;
  if (dialect === "sqlite") {
    const path = join(workDir, "m52b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    handle = openSqliteDatabase(path);
    workerArgs = ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m52b", "--once"];
    workerEnv = {};
  } else {
    const name = `svc_m52b_${process.pid}`;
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
    handle = openPostgresDatabase(target);
    workerArgs = ["--dialect=postgres", "--worker-id=w-m52b", "--once"];
    workerEnv = { DATABASE_URL: target };
  }
  const runWorker = () => {
    const result = spawnSync(process.execPath, [WORKER_CLI, ...workerArgs], {
      env: { ...process.env, ...workerEnv },
      encoding: "utf8",
      timeout: 40_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const claimToken = `m52b-claim-token-${dialect}-${process.pid}`;
  const port = await freePort();
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m52b-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
      ERASURE_LEDGER_PATH: ledgerPath,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m52b-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    // Secondary user with crm.private.read proves requiredAbility unmasking.
    const readerEmail = `reader-m52b-${dialect}@example.test`;
    const readerSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: readerEmail, password: PASSWORD, name: "Reader" },
    });
    check(readerSignUp.status === 200, `reader sign-up failed: ${readerSignUp.text}`);
    const readerId = String((readerSignUp.json as { user?: { id?: string } }).user?.id ?? "");
    check(readerId.length > 0, "reader userId missing");
    const readerCookie = cookieHeader(readerSignUp.response);
    const roleUpsert = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "mask-reader",
        rules: [
          { ability: "crm.manage", scope: "installation" },
          { ability: "crm.private.read", scope: "installation" },
          { ability: "search.query", scope: "installation" },
        ],
      },
    });
    check(
      roleUpsert.status === 200 || roleUpsert.status === 201,
      `role upsert failed: ${roleUpsert.text}`,
    );
    roleUpsertResponseSchema.parse(roleUpsert.json);
    const roleGrant = await req(base, "/api/v1/roles/mask-reader/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: readerId, scopeKey: "installation", enabled: true },
    });
    check(roleGrant.status === 200, `reader grant failed: ${roleGrant.text}`);

    // Create a visitor contact with email + phone channels.
    const intake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Ada Sample",
        channels: [
          { kind: "email", value: EMAIL_MARKER, verified: true },
          { kind: "phone", value: "+15551234567", verified: false },
          { kind: "subject", value: `user:${ownerId}`, verified: true },
        ],
        source: "m52b",
        activity: { sourceKey: `m52b-intake-${dialect}`, kind: "enquiry" },
      },
    });
    check(intake.status === 201, `contact intake failed: ${intake.text}`);
    const contact = (intake.json as { contact?: { id?: string } }).contact;
    check(typeof contact?.id === "string", "contact id missing");
    const contactId = contact.id;

    // M51.C field mask creation, policy revision/audit/outbox.
    const revisionBefore = Number(
      (await inspector.query<{ revision: number | string }>("SELECT revision FROM policy_head"))[0]
        ?.revision ?? 0,
    );
    const maskPut = await req(base, "/api/v1/field-masks/contact/channel.email", {
      method: "PUT",
      cookie: ownerCookie,
      body: { masked: true, requiredAbility: "crm.private.read", mode: "omit" },
    });
    check(maskPut.status === 200, `field mask PUT failed: ${maskPut.text}`);
    const savedMask = fieldMaskResponseSchema.parse(maskPut.json).mask;
    check(
      savedMask.masked === true &&
        savedMask.mode === "omit" &&
        savedMask.requiredAbility === "crm.private.read",
      `field mask response mismatch: ${JSON.stringify(savedMask)}`,
    );
    const maskRows = await inspector.query<{
      masked: number | boolean;
      required_ability: string;
      mode: string;
    }>(
      "SELECT masked, required_ability, mode FROM privacy_field_mask WHERE resource_type = 'contact' AND field_key = 'channel.email'",
    );
    check(
      maskRows.length === 1 &&
        Boolean(maskRows[0]?.masked) &&
        maskRows[0]?.required_ability === "crm.private.read" &&
        maskRows[0]?.mode === "omit",
      "field mask DB row mismatch",
    );
    const revisionAfterMask = Number(
      (await inspector.query<{ revision: number | string }>("SELECT revision FROM policy_head"))[0]
        ?.revision ?? 0,
    );
    check(revisionAfterMask === revisionBefore + 1, "field mask did not bump policy revision");
    const maskAudit = await inspector.query<{ change: unknown; action: string }>(
      "SELECT action, change FROM audit WHERE action = 'field_mask.updated'",
    );
    check(maskAudit.length === 1, "field mask audit missing");
    const maskOutbox = await inspector.query<{ event_type: string }>(
      "SELECT event_type FROM outbox WHERE event_type = 'policy.changed' AND aggregate_id = ?",
      ["field_mask:contact.channel.email"],
    );
    check(maskOutbox.length === 1, "field mask policy.changed outbox missing");
    const masksList = fieldMaskListResponseSchema.parse(
      (await req(base, "/api/v1/field-masks", { cookie: ownerCookie })).json,
    );
    check(masksList.masks.length === 1, "field mask list mismatch");
    expectError(
      await req(base, "/api/v1/field-masks/contact/channel.phone", {
        method: "PUT",
        cookie: ownerCookie,
        body: { masked: true, requiredAbility: "not.an.ability" },
      }),
      400,
      "INVALID_REQUEST",
    );
    pass(
      `M51.C-1 ${dialect}: field mask persisted with policy revision/audit/outbox and rejected invalid abilities`,
    );

    // Masked vs unmasked API contact read.
    const ownerContacts = await req(base, "/api/v1/contacts", { cookie: ownerCookie });
    check(ownerContacts.status === 200, `owner contacts failed: ${ownerContacts.text}`);
    crmContactListResponseSchema.parse(ownerContacts.json);
    check(
      !ownerContacts.text.includes(EMAIL_MARKER) && ownerContacts.text.includes("+15551234567"),
      "owner contact list leaked masked email or hid unmasked phone",
    );
    const ownerDetail = await req(base, `/api/v1/contacts/${contactId}`, {
      cookie: ownerCookie,
    });
    check(ownerDetail.status === 200, `owner contact detail failed: ${ownerDetail.text}`);
    const ownerDetailBody = crmContactDetailResponseSchema.parse(ownerDetail.json);
    check(
      !ownerDetail.text.includes(EMAIL_MARKER) &&
        ownerDetailBody.channels.every((channel) => channel.kind !== "email"),
      "owner contact detail leaked masked email channel",
    );
    const readerContacts = await req(base, "/api/v1/contacts", { cookie: readerCookie });
    check(readerContacts.status === 200, `reader contacts failed: ${readerContacts.text}`);
    crmContactListResponseSchema.parse(readerContacts.json);
    check(
      readerContacts.text.includes(EMAIL_MARKER),
      "crm.private.read holder should see unmasked email channel",
    );
    pass(
      `M51.C-2 ${dialect}: masked contact channel omitted for owner and visible with crm.private.read`,
    );

    // Staff search snippets mask dynamically at query time.
    const reindex = await req(base, "/api/v1/search/reindex", {
      method: "POST",
      cookie: ownerCookie,
      body: { audience: "staff" },
    });
    check(reindex.status === 202, `search reindex enqueue failed: ${reindex.text}`);
    runWorker();
    const ownerSearch = await req(base, "/api/v1/search?scope=staff&q=Ada&locale=en", {
      cookie: ownerCookie,
    });
    check(ownerSearch.status === 200, `owner search failed: ${ownerSearch.text}`);
    const ownerSearchBody = searchResponseSchema.parse(ownerSearch.json);
    check(
      ownerSearchBody.items.some((item) => item.subject === `contact:${contactId}`) &&
        !ownerSearch.text.includes(EMAIL_MARKER),
      "owner search snippet leaked masked email or missed contact result",
    );
    const readerSearch = await req(base, "/api/v1/search?scope=staff&q=Ada&locale=en", {
      cookie: readerCookie,
    });
    check(readerSearch.status === 200, `reader search failed: ${readerSearch.text}`);
    searchResponseSchema.parse(readerSearch.json);
    check(
      readerSearch.text.includes(EMAIL_MARKER),
      "reader with crm.private.read should see email in staff search snippet",
    );
    const searchRow = await inspector.query<{ projection: unknown }>(
      "SELECT projection FROM search_row WHERE audience = 'staff' AND subject = ? LIMIT 1",
      [`contact:${contactId}`],
    );
    check(
      searchRow.length === 1 &&
        JSON.stringify(parseJson(searchRow[0]?.projection)).includes(EMAIL_MARKER),
      "search row fixture missing email projection",
    );
    pass(
      `M51.C-3 ${dialect}: search indexing kept stored data while masked queries omitted the column and granted queries included it`,
    );

    // Scoped service identities.
    const serviceCreate = await req(base, "/api/v1/service-identities", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "branch-sync",
        abilities: ["contacts.read", "records.read"],
        scopeKey: "branch-a",
      },
    });
    check(serviceCreate.status === 201, `service identity create failed: ${serviceCreate.text}`);
    const serviceCreated = serviceIdentityResponseSchema.parse(serviceCreate.json);
    check(
      typeof serviceCreated.token === "string" &&
        serviceCreated.token.startsWith("svc_") &&
        serviceCreated.identity.state === "active",
      "service identity token format mismatch",
    );
    const serviceToken = serviceCreated.token as string;
    const serviceId = serviceCreated.identity.id;
    const serviceDb = await inspector.query<{ token_hash: string; state: string }>(
      "SELECT token_hash, state FROM service_identity WHERE id = ?",
      [serviceId],
    );
    check(
      serviceDb.length === 1 &&
        serviceDb[0]?.token_hash !== serviceToken &&
        serviceDb[0]?.token_hash.length === 64,
      "service identity token hash storage mismatch",
    );
    const serviceList = serviceIdentityListResponseSchema.parse(
      (await req(base, "/api/v1/service-identities", { cookie: ownerCookie })).json,
    );
    check(
      serviceList.identities.length === 1 && !JSON.stringify(serviceList).includes(serviceToken),
      "service identity list leaked token or missed row",
    );
    const whoami = await req(base, "/api/v1/service/whoami", {
      headers: { "x-service-key": serviceToken },
    });
    check(whoami.status === 200, `service whoami failed: ${whoami.text}`);
    const whoamiBody = serviceIdentityWhoamiResponseSchema.parse(whoami.json);
    check(
      whoamiBody.identity.id === serviceId && whoamiBody.policyRevision >= revisionAfterMask,
      "service whoami mismatch",
    );
    const serviceAllowed = await req(
      base,
      "/api/v1/service/check?ability=records.read&scopeKey=branch-a",
      { headers: { authorization: `Bearer ${serviceToken}` } },
    );
    check(serviceAllowed.status === 200, `service check allowed failed: ${serviceAllowed.text}`);
    check(
      serviceCheckResponseSchema.parse(serviceAllowed.json).allowed === true,
      "branch-a service check should allow",
    );
    const serviceScopeDenied = await req(
      base,
      "/api/v1/service/check?ability=records.read&scopeKey=branch-b",
      { headers: { authorization: `Bearer ${serviceToken}` } },
    );
    check(
      serviceScopeDenied.status === 200 &&
        serviceCheckResponseSchema.parse(serviceScopeDenied.json).allowed === false &&
        serviceCheckResponseSchema.parse(serviceScopeDenied.json).reason === "scope_mismatch",
      "service scope check should deny branch-b",
    );
    const serviceAbilityDenied = await req(
      base,
      "/api/v1/service/check?ability=crm.manage&scopeKey=branch-a",
      { headers: { authorization: `Bearer ${serviceToken}` } },
    );
    check(
      serviceAbilityDenied.status === 200 &&
        serviceCheckResponseSchema.parse(serviceAbilityDenied.json).reason ===
          "ability_not_granted",
      "service ability check should deny ungranted ability",
    );
    const serviceContacts = await req(base, "/api/v1/service/contacts", {
      headers: { authorization: `Bearer ${serviceToken}` },
    });
    check(serviceContacts.status === 200, `service contacts failed: ${serviceContacts.text}`);
    crmContactListResponseSchema.parse(serviceContacts.json);
    check(
      !serviceContacts.text.includes(EMAIL_MARKER),
      "service contacts without crm.private.read leaked email",
    );
    const serviceMasked = await req(base, "/api/v1/service-identities", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "masked-sync",
        abilities: ["contacts.read", "crm.private.read"],
        scopeKey: "installation",
      },
    });
    check(serviceMasked.status === 201, `masked service create failed: ${serviceMasked.text}`);
    const maskedToken = serviceIdentityResponseSchema.parse(serviceMasked.json).token;
    check(typeof maskedToken === "string", "masked service token missing");
    const serviceUnmaskedContacts = await req(base, "/api/v1/service/contacts", {
      headers: { "x-service-key": maskedToken as string },
    });
    check(
      serviceUnmaskedContacts.status === 200 && serviceUnmaskedContacts.text.includes(EMAIL_MARKER),
      "service identity with crm.private.read should see unmasked email",
    );
    // Scope records via service identity.
    for (const [title, locationKey] of [
      ["Branch A record", "branch-a"],
      ["Branch B record", "branch-b"],
    ] as const) {
      const created = await req(base, "/api/v1/scope-records", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          businessKey: "business-acme",
          locationKey,
          ownerUserId: ownerId,
          assignedUserId: null,
          title,
          detail: `detail-${locationKey}`,
        },
      });
      check(created.status === 201, `scope record create failed: ${created.text}`);
    }
    const scopedRecords = await req(base, "/api/v1/service/scope-records", {
      headers: { "x-service-key": serviceToken },
    });
    check(scopedRecords.status === 200, `service scope-records failed: ${scopedRecords.text}`);
    const scopedRecordsBody = scopeRecordListResponseSchema.parse(scopedRecords.json);
    check(
      scopedRecordsBody.total === 1 &&
        scopedRecordsBody.items[0]?.locationKey === "branch-a" &&
        !scopedRecords.text.includes("Branch B record"),
      "scoped service identity saw records outside its branch",
    );
    // Rotate and revoke invalidate prior tokens immediately.
    const rotate = await req(base, `/api/v1/service-identities/${serviceId}/rotate`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(rotate.status === 200, `service rotate failed: ${rotate.text}`);
    const rotated = serviceIdentityResponseSchema.parse(rotate.json);
    check(
      typeof rotated.token === "string" &&
        rotated.token !== serviceToken &&
        rotated.identity.rotatedAt !== null,
      "service rotate response mismatch",
    );
    const oldTokenResult = await req(base, "/api/v1/service/whoami", {
      headers: { "x-service-key": serviceToken },
    });
    expectError(oldTokenResult, 401, "UNAUTHENTICATED");
    const newTokenResult = await req(base, "/api/v1/service/whoami", {
      headers: { "x-service-key": rotated.token as string },
    });
    check(newTokenResult.status === 200, `rotated service token failed: ${newTokenResult.text}`);
    const revoke = await req(base, `/api/v1/service-identities/${serviceId}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(revoke.status === 200, `service revoke failed: ${revoke.text}`);
    check(
      serviceIdentityResponseSchema.parse(revoke.json).identity.state === "revoked",
      "service revoke state mismatch",
    );
    expectError(
      await req(base, "/api/v1/service/whoami", {
        headers: { "x-service-key": rotated.token as string },
      }),
      403,
      "SERVICE_IDENTITY_NOT_ACTIVE",
    );
    const auditTexts = await inspector.query<{ change: unknown }>("SELECT change FROM audit");
    const outboxTexts = await inspector.query<{ payload: unknown }>("SELECT payload FROM outbox");
    check(
      !JSON.stringify(auditTexts).includes(serviceToken) &&
        !JSON.stringify(auditTexts).includes(rotated.token as string) &&
        !JSON.stringify(outboxTexts).includes(serviceToken) &&
        !JSON.stringify(outboxTexts).includes(rotated.token as string),
      "service identity token leaked into audit/outbox",
    );
    pass(
      `M51.C-4 ${dialect}: scoped service identities checked branch scope, masked fields, rotated and revoked immediately without token leakage`,
    );

    // M52.B identity verification: unverified and spoofed subject rejected.
    expectError(
      await req(base, "/api/v1/privacy/requests", {
        method: "POST",
        body: { kind: "export" },
      }),
      401,
      "IDENTITY_REQUIRED",
    );
    const noRequests = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM data_request",
    );
    check(Number(noRequests[0]?.count) === 0, "unverified request created a data_request");
    const visitorPrefs = await req(base, "/api/v1/preferences");
    check(visitorPrefs.status === 200, "visitor preferences failed");
    const visitorCookie = cookieHeader(visitorPrefs.response, "pref_subject");
    check(visitorCookie.length > 0, "visitor pref cookie missing");
    const visitorToken = decodeURIComponent(visitorCookie.slice("pref_subject=".length));
    const visitorSubject = visitorToken.slice(0, visitorToken.lastIndexOf("."));
    expectError(
      await req(base, "/api/v1/privacy/requests", {
        method: "POST",
        cookie: visitorCookie,
        body: { kind: "export", subject: `user:${ownerId}` },
      }),
      400,
      "INVALID_REQUEST",
    );
    const visitorRequest = await req(base, "/api/v1/privacy/requests", {
      method: "POST",
      cookie: visitorCookie,
      body: { kind: "export", scopeKey: "installation", expiresInMs: 60_000 },
    });
    check(visitorRequest.status === 201, `visitor export failed: ${visitorRequest.text}`);
    const visitorBody = privacyRequestResponseSchema.parse(visitorRequest.json);
    check(
      visitorBody.request.subject === visitorSubject &&
        visitorBody.request.verifiedVia === "preference_cookie" &&
        visitorBody.request.state === "completed" &&
        visitorBody.export !== undefined &&
        visitorBody.export.url.startsWith("/api/v1/privacy/exports/pexp_"),
      `visitor export response mismatch: ${JSON.stringify(visitorBody)}`,
    );
    const visitorExport = await req(base, visitorBody.export.url);
    check(visitorExport.status === 200, `visitor export link failed: ${visitorExport.text}`);
    const visitorDocument = privacyExportDocumentSchema.parse(visitorExport.json);
    check(
      visitorDocument.subject === visitorSubject &&
        visitorDocument.contributors.map((entry) => entry.key).join(",") ===
          "business,contacts,preferences,scope_records",
      "visitor export document mismatch",
    );
    pass(
      `M52.B-1 ${dialect}: request identity verified by session or signed preference link; unverified and spoofed subjects created no request`,
    );

    // Owner session export: includes scoped records and preferences, omits masked email.
    const ownerPref = await req(base, "/api/v1/preferences/marketing_email", {
      method: "PUT",
      cookie: ownerCookie,
      body: { channel: "email", choice: "granted", policyVersion: 1 },
    });
    check(ownerPref.status === 200, `owner preference failed: ${ownerPref.text}`);
    preferenceUpdateResponseSchema.parse(ownerPref.json);
    const ownerRecord = await req(base, "/api/v1/scope-records", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        businessKey: "business-acme",
        locationKey: "branch-a",
        ownerUserId: ownerId,
        assignedUserId: null,
        title: "Owner subject record",
        detail: "Subject export marker",
      },
    });
    check(ownerRecord.status === 201, `owner record failed: ${ownerRecord.text}`);
    const ownerExportReq = await req(base, "/api/v1/privacy/requests", {
      method: "POST",
      cookie: ownerCookie,
      body: { kind: "export", scopeKey: "installation", expiresInMs: 60_000 },
    });
    check(ownerExportReq.status === 201, `owner export failed: ${ownerExportReq.text}`);
    const ownerExportBody = privacyRequestResponseSchema.parse(ownerExportReq.json);
    check(
      ownerExportBody.request.subject === `user:${ownerId}` &&
        ownerExportBody.request.verifiedVia === "session" &&
        ownerExportBody.export !== undefined,
      "owner export response mismatch",
    );
    const ownerExportLink = await req(base, ownerExportBody.export.url);
    check(ownerExportLink.status === 200, `owner export link failed: ${ownerExportLink.text}`);
    check(
      ownerExportLink.response.headers.get("cache-control") === "no-store" &&
        (ownerExportLink.response.headers.get("content-disposition") ?? "").includes(
          "privacy-export-",
        ),
      "private export headers mismatch",
    );
    const ownerDocument = privacyExportDocumentSchema.parse(ownerExportLink.json);
    check(
      ownerDocument.subject === `user:${ownerId}` &&
        ownerDocument.maskedFields.includes("contact:channel.email") &&
        !ownerExportLink.text.includes(EMAIL_MARKER) &&
        ownerExportLink.text.includes("Subject export marker") &&
        ownerExportLink.text.includes("marketing_email"),
      "owner scoped export content or masking mismatch",
    );
    const exportRows = await inspector.query<{
      digest: string;
      token_hash: string;
      access_count: number | string;
      payload: unknown;
    }>(
      "SELECT digest, token_hash, access_count, payload FROM privacy_export ORDER BY created_at ASC, id ASC",
    );
    const ownerExportRow = exportRows[exportRows.length - 1];
    check(
      ownerExportRow !== undefined &&
        ownerExportRow.token_hash.length === 64 &&
        !JSON.stringify(parseJson(ownerExportRow.payload)).includes(EMAIL_MARKER) &&
        Number(ownerExportRow.access_count) === 1,
      "persisted export row mismatch",
    );
    pass(
      `M52.B-2 ${dialect}: session-verified scoped export compiled contributors, omitted masked email and served a no-store private link`,
    );

    // Expiring private link refuses access after expiry.
    const shortReq = await req(base, "/api/v1/privacy/requests", {
      method: "POST",
      cookie: ownerCookie,
      body: { kind: "export", scopeKey: "installation", expiresInMs: 30 },
    });
    check(shortReq.status === 201, `short export failed: ${shortReq.text}`);
    const shortBody = privacyRequestResponseSchema.parse(shortReq.json);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expectError(await req(base, shortBody.export?.url ?? ""), 410, "EXPORT_LINK_EXPIRED");
    const shortExpiredRow = await inspector.query<{ access_count: number | string }>(
      "SELECT access_count FROM privacy_export WHERE request_id = ?",
      [shortBody.request.id],
    );
    check(
      shortExpiredRow.length === 1 && Number(shortExpiredRow[0]?.access_count) === 0,
      "expired export link was counted as accessed",
    );
    const missingExport = await req(
      base,
      "/api/v1/privacy/exports/pexp_missing_token_value_123456",
    );
    expectError(missingExport, 404, "EXPORT_NOT_FOUND");
    pass(`M52.B-3 ${dialect}: private export link expired with 410 and unknown links returned 404`);

    // M51.C masked values absent from audit/outbox events; event payloads omit exports and tokens.
    const allAudit = await inspector.query<{ change: unknown }>("SELECT change FROM audit");
    const allOutbox = await inspector.query<{ payload: unknown }>("SELECT payload FROM outbox");
    check(
      allAudit.every((row) => !JSON.stringify(parseJson(row.change)).includes(EMAIL_MARKER)) &&
        allOutbox.every((row) => !JSON.stringify(parseJson(row.payload)).includes(EMAIL_MARKER)),
      "masked contact email appeared in audit or outbox events",
    );
    check(
      !allOutbox.some((row) => {
        const text = JSON.stringify(parseJson(row.payload));
        return text.includes("pexp_") || text.includes("Subject export marker");
      }),
      "export token or payload leaked into outbox events",
    );
    const exportAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'privacy.export.compiled'",
    );
    check(
      exportAudit.length === 3 &&
        exportAudit.every(
          (row) =>
            !JSON.stringify(parseJson(row.change)).includes("ada.private") &&
            !JSON.stringify(parseJson(row.change)).includes("pexp_"),
        ),
      "export audit leaked token or masked value",
    );
    // Unmasking re-exposes the channel on next read without changing stored data.
    const unmask = await req(base, "/api/v1/field-masks/contact/channel.email", {
      method: "PUT",
      cookie: ownerCookie,
      body: { masked: false },
    });
    check(unmask.status === 200, `unmask failed: ${unmask.text}`);
    check(
      fieldMaskResponseSchema.parse(unmask.json).mask.masked === false,
      "unmask response mismatch",
    );
    const ownerUnmasked = await req(base, "/api/v1/contacts", { cookie: ownerCookie });
    check(
      ownerUnmasked.status === 200 && ownerUnmasked.text.includes(EMAIL_MARKER),
      "unmasking did not re-expose channel",
    );
    pass(
      `M51.C-5 ${dialect}: masked values stayed absent from audit/outbox events, export payloads/tokens did not leak, and unmasking took effect`,
    );
    const ledgerExists = existsSync(ledgerPath);
    check(
      !ledgerExists || readFileSync(ledgerPath, "utf8").trim().length === 0,
      "unexpected erasure ledger writes",
    );
  } finally {
    await server.stop();
    await handle.close();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M52.B checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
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
