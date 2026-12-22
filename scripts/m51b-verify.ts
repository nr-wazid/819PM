#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  authorizeResponseSchema,
  claimOwnerResponseSchema,
  grantChangeResponseSchema,
  roleUpsertResponseSchema,
  scopeRecordListResponseSchema,
  scopeRecordSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M51B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJsonColumn(value: unknown): Record<string, unknown> {
  return typeof value === "string"
    ? (JSON.parse(value) as Record<string, unknown>)
    : ((value ?? {}) as Record<string, unknown>);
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
  const convert = (s: string) => {
    let i = 0;
    return s.replaceAll("?", () => `$${++i}`);
  };
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return (await pool.query(convert(s), p)).rows as T[];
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
const workDir = mkdtempSync(join(WORK_DIR, "m51b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m51b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m51b_${process.pid}`;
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
  const claimToken = `m51b-claim-token-${dialect}-${process.pid}`;
  const server = await startServer(
    {
      ...env,
      BETTER_AUTH_SECRET: `m51b-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m51b-${dialect}@example.test`;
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

    async function createUser(label: string): Promise<{ id: string; cookie: string }> {
      const email = `${label}-m51b-${dialect}@example.test`;
      const body = { email, password: PASSWORD, name: label };
      let signUp = await req(base, "/api/auth/sign-up/email", { method: "POST", body });
      if (signUp.status === 429) {
        // Better Auth's production rate limit is 3 sign-ups per 10 seconds per address.
        await new Promise((resolve) => setTimeout(resolve, 10_500));
        signUp = await req(base, "/api/auth/sign-up/email", { method: "POST", body });
      }
      check(signUp.status === 200, `${label} sign-up failed: ${signUp.status} ${signUp.text}`);
      const id = (signUp.json as { user?: { id?: string } }).user?.id;
      check(typeof id === "string" && id.length > 0, `${label} user id missing`);
      return { id, cookie: cookieHeader(signUp.response) };
    }
    const businessUser = await createUser("business");
    const locationUser = await createUser("location");
    const assignedUser = await createUser("assigned");
    const portalA = await createUser("portal-a");
    const portalB = await createUser("portal-b");
    check(ownerId !== businessUser.id, "owner id should be distinct");

    // Delegated role management API: create business/location/assigned roles, reject owner/system mutation.
    async function upsertRole(
      name: string,
      rules: Array<{ ability: string; scope: string }>,
      expectedRevision: number,
    ) {
      const result = await req(base, "/api/v1/roles", {
        method: "POST",
        cookie: ownerCookie,
        body: { name, rules },
      });
      check(result.status === 200, `role ${name} upsert failed: ${result.status} ${result.text}`);
      const parsed = roleUpsertResponseSchema.parse(result.json);
      check(parsed.policyRevision === expectedRevision, `role ${name} revision mismatch`);
      return parsed;
    }
    const businessRole = await upsertRole(
      "business_reader",
      [{ ability: "records.read", scope: "business" }],
      2,
    );
    check(businessRole.created && businessRole.changed, "business_reader should be created");
    const businessRoleRepeat = await upsertRole(
      "business_reader",
      [{ ability: "records.read", scope: "business" }],
      2,
    );
    check(
      !businessRoleRepeat.created && !businessRoleRepeat.changed,
      "idempotent role update should not change revision",
    );
    const locationRole = await upsertRole(
      "location_reader",
      [{ ability: "records.read", scope: "location" }],
      3,
    );
    check(locationRole.role.rules[0]?.scope === "location", "location role scope mismatch");
    const assignedRole = await upsertRole(
      "assigned_reader",
      [{ ability: "records.read", scope: "assigned" }],
      4,
    );
    check(assignedRole.role.rules[0]?.scope === "assigned", "assigned role scope mismatch");
    expectError(
      await req(base, "/api/v1/roles", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "owner", rules: [{ ability: "installation.manage", scope: "installation" }] },
      }),
      409,
      "ROLE_SYSTEM",
    );
    expectError(
      await req(base, "/api/v1/roles", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "bad_ability", rules: [{ ability: "unknown.ability", scope: "business" }] },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/roles", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "bad_scope", rules: [{ ability: "records.read", scope: "galaxy" }] },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/roles", {
        method: "POST",
        cookie: businessUser.cookie,
        body: { name: "escalated", rules: [{ ability: "roles.manage", scope: "installation" }] },
      }),
      403,
      "FORBIDDEN",
    );

    async function grant(
      role: string,
      userId: string,
      scopeKey: string,
      enabled: boolean,
      expectedRevision: number,
    ) {
      const result = await req(base, `/api/v1/roles/${role}/grants`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId, scopeKey, enabled },
      });
      check(
        result.status === 200,
        `grant ${role} ${scopeKey} failed: ${result.status} ${result.text}`,
      );
      const parsed = grantChangeResponseSchema.parse(result.json);
      check(parsed.policyRevision === expectedRevision, `grant revision mismatch for ${role}`);
      return parsed;
    }
    await grant("business_reader", businessUser.id, "business-acme", true, 5);
    await grant("location_reader", locationUser.id, "branch-a", true, 6);
    await grant("assigned_reader", assignedUser.id, "branch-a", true, 7);
    await grant("portal", portalA.id, "self", true, 8);
    await grant("portal", portalB.id, "self", true, 9);
    const portalRows = await inspector.query<{ name: string; scope: string }>(
      "SELECT r.name AS name, rule.scope AS scope FROM policy_role r JOIN policy_rule rule ON rule.role_id = r.id WHERE r.name = 'portal'",
    );
    check(
      portalRows.length === 1 && portalRows[0]?.scope === "self",
      "portal role preset missing self scope",
    );
    const roleAudit = await inspector.query<{ action: string; count: number | string }>(
      "SELECT action, COUNT(*) AS count FROM audit WHERE action = 'policy.role.upsert' GROUP BY action",
    );
    check(Number(roleAudit[0]?.count) === 3, "policy.role.upsert audit count mismatch");
    const policyEventsAfterGrants = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'policy.changed'",
    );
    check(
      Number(policyEventsAfterGrants[0]?.count) === 8,
      "policy.changed events after roles/grants mismatch",
    );

    // Create scope records owned/assigned across business, location, assignment and self boundaries.
    async function createRecord(input: {
      businessKey: string;
      locationKey?: string | null;
      ownerUserId?: string | null;
      assignedUserId?: string | null;
      title: string;
      detail: string;
    }) {
      const result = await req(base, "/api/v1/scope-records", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          businessKey: input.businessKey,
          locationKey: input.locationKey ?? null,
          ownerUserId: input.ownerUserId ?? null,
          assignedUserId: input.assignedUserId ?? null,
          title: input.title,
          detail: input.detail,
        },
      });
      check(result.status === 201, `scope record create failed: ${result.status} ${result.text}`);
      return scopeRecordSchema.parse(result.json);
    }
    const recA1 = await createRecord({
      businessKey: "business-acme",
      locationKey: "branch-a",
      ownerUserId: portalA.id,
      assignedUserId: assignedUser.id,
      title: "Service visit A",
      detail: "private-detail-a1",
    });
    const recSiblingA = await createRecord({
      businessKey: "business-acme",
      locationKey: "branch-a",
      ownerUserId: portalB.id,
      title: "Sibling record A",
      detail: "private-detail-sibling-a",
    });
    const recB1 = await createRecord({
      businessKey: "business-acme",
      locationKey: "branch-b",
      ownerUserId: portalB.id,
      title: "Branch B record",
      detail: "private-detail-b1",
    });
    const recAssigned = await createRecord({
      businessKey: "business-acme",
      locationKey: "branch-a",
      ownerUserId: portalB.id,
      assignedUserId: assignedUser.id,
      title: "Assigned record",
      detail: "private-detail-assigned",
    });
    const recUnassigned = await createRecord({
      businessKey: "business-acme",
      locationKey: "branch-a",
      ownerUserId: portalB.id,
      assignedUserId: locationUser.id,
      title: "Other staff record",
      detail: "private-detail-unassigned",
    });
    const recOther = await createRecord({
      businessKey: "business-other",
      locationKey: "branch-c",
      ownerUserId: portalB.id,
      title: "Other business record",
      detail: "private-detail-other",
    });
    const createdAudits = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'scope.record.created'",
    );
    check(createdAudits.length === 6, "scope record audit count mismatch");
    const auditText = JSON.stringify(createdAudits.map((row) => row.change));
    check(
      !auditText.includes("private-detail-") && !auditText.includes("Service visit"),
      "scope record audit leaked private content",
    );
    expectError(
      await req(base, "/api/v1/scope-records", {
        method: "POST",
        cookie: businessUser.cookie,
        body: {
          businessKey: "business-acme",
          title: "Forged",
          detail: "private-detail-forged",
        },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/scope-records", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          businessKey: "business-acme",
          ownerUserId: "missing-user-id",
          title: "Bad owner",
          detail: "private-detail-bad-owner",
        },
      }),
      400,
      "INVALID_REQUEST",
    );

    async function listRecords(cookie: string) {
      const result = await req(base, "/api/v1/scope-records", { cookie });
      check(result.status === 200, `scope record list failed: ${result.status} ${result.text}`);
      return scopeRecordListResponseSchema.parse(result.json);
    }
    const businessList = await listRecords(businessUser.cookie);
    check(
      businessList.total === 5 &&
        businessList.items.length === 5 &&
        businessList.items.every((item) => item.businessKey === "business-acme") &&
        !businessList.items.some(
          (item) => item.id === recOther.id || item.detail.includes("private-detail-other"),
        ),
      "business scope list/count mismatch",
    );
    check(
      businessList.items.some((item) => item.id === recB1.id),
      "business scope should include other location in same business",
    );
    const businessDenied = await req(base, `/api/v1/scope-records/${recOther.id}`, {
      cookie: businessUser.cookie,
    });
    expectError(businessDenied, 404, "NOT_FOUND");
    check(!businessDenied.text.includes("private-detail-other"), "denied record detail leaked");
    const businessAllowed = await req(base, `/api/v1/scope-records/${recA1.id}`, {
      cookie: businessUser.cookie,
    });
    check(
      businessAllowed.status === 200 &&
        scopeRecordSchema.parse(businessAllowed.json).detail === "private-detail-a1",
      "business scope matching read failed",
    );
    const locationList = await listRecords(locationUser.cookie);
    check(
      locationList.total === 4 &&
        locationList.items.every((item) => item.locationKey === "branch-a") &&
        !locationList.items.some((item) => item.id === recB1.id || item.id === recOther.id),
      "location scope list/count mismatch",
    );
    const locationDenied = await req(base, `/api/v1/scope-records/${recB1.id}`, {
      cookie: locationUser.cookie,
    });
    expectError(locationDenied, 404, "NOT_FOUND");
    check(!locationDenied.text.includes("private-detail-b1"), "other location detail leaked");
    const assignedList = await listRecords(assignedUser.cookie);
    check(
      assignedList.total === 2 &&
        assignedList.items.some((item) => item.id === recAssigned.id) &&
        assignedList.items.some((item) => item.id === recA1.id) &&
        !assignedList.items.some((item) => item.id === recUnassigned.id),
      "assigned scope list/count mismatch",
    );
    const assignedDenied = await req(base, `/api/v1/scope-records/${recUnassigned.id}`, {
      cookie: assignedUser.cookie,
    });
    expectError(assignedDenied, 404, "NOT_FOUND");
    check(!assignedDenied.text.includes("private-detail-unassigned"), "unassigned detail leaked");
    pass(
      `M51-B ${dialect}: business, location and assigned scopes filter lists, counts and direct reads; revocation applies next`,
    );

    // Portal self scope: sibling ID substitution never reads another subject's record.
    const portalAListRes = await req(base, "/api/v1/portal/records", { cookie: portalA.cookie });
    check(portalAListRes.status === 200, "portal A list failed");
    const portalAList = scopeRecordListResponseSchema.parse(portalAListRes.json);
    check(
      portalAList.total === 1 &&
        portalAList.items.length === 1 &&
        portalAList.items[0]?.id === recA1.id,
      "portal A self list should contain only own record",
    );
    const portalAOwn = await req(base, `/api/v1/portal/records/${recA1.id}`, {
      cookie: portalA.cookie,
    });
    check(
      portalAOwn.status === 200 &&
        scopeRecordSchema.parse(portalAOwn.json).detail === "private-detail-a1",
      "portal A own record read failed",
    );
    const portalASibling = await req(base, `/api/v1/portal/records/${recSiblingA.id}`, {
      cookie: portalA.cookie,
    });
    expectError(portalASibling, 404, "NOT_FOUND");
    check(
      !portalASibling.text.includes("private-detail-sibling-a"),
      "portal sibling detail leaked to portal A",
    );
    const portalBListRes = await req(base, "/api/v1/portal/records", { cookie: portalB.cookie });
    const portalBList = scopeRecordListResponseSchema.parse(portalBListRes.json);
    check(
      portalBList.total === 5 &&
        !portalBList.items.some((item) => item.id === recA1.id) &&
        portalBList.items.some((item) => item.id === recSiblingA.id),
      "portal B self list mismatch",
    );
    const portalBSibling = await req(base, `/api/v1/portal/records/${recA1.id}`, {
      cookie: portalB.cookie,
    });
    expectError(portalBSibling, 404, "NOT_FOUND");
    check(
      !portalBSibling.text.includes("private-detail-a1"),
      "portal sibling detail leaked to portal B",
    );
    // Explicit resource scope reasons through the authorize endpoint.
    async function authorize(
      cookie: string,
      params: Record<string, string>,
    ): Promise<{ allowed: boolean; reason: string }> {
      const query = new URLSearchParams(params).toString();
      const result = await req(base, `/api/v1/policy/authorize?${query}`, { cookie });
      check(result.status === 200, `authorize resource failed: ${result.status} ${result.text}`);
      return authorizeResponseSchema.parse(result.json);
    }
    const selfDenied = await authorize(portalA.cookie, {
      ability: "portal.self",
      scopeKey: "self",
      businessKey: "business-acme",
      resourceType: "scope_record",
      resourceId: recSiblingA.id,
      locationKey: "branch-a",
      ownerUserId: portalB.id,
    });
    check(
      !selfDenied.allowed && selfDenied.reason === "not_owner",
      `portal sibling authorize reason mismatch: ${JSON.stringify(selfDenied)}`,
    );
    const assignedDeniedAuthorize = await authorize(assignedUser.cookie, {
      ability: "records.read",
      scopeKey: "branch-a",
      businessKey: "business-acme",
      resourceType: "scope_record",
      resourceId: recUnassigned.id,
      locationKey: "branch-a",
      assignedUserId: locationUser.id,
    });
    check(
      !assignedDeniedAuthorize.allowed && assignedDeniedAuthorize.reason === "not_assigned",
      "assigned scope authorize reason mismatch",
    );
    const assignedAllowedAuthorize = await authorize(assignedUser.cookie, {
      ability: "records.read",
      scopeKey: "branch-a",
      businessKey: "business-acme",
      resourceType: "scope_record",
      resourceId: recAssigned.id,
      locationKey: "branch-a",
      assignedUserId: assignedUser.id,
    });
    check(assignedAllowedAuthorize.allowed, "assigned record should be allowed");
    const businessMismatch = await authorize(businessUser.cookie, {
      ability: "records.read",
      scopeKey: "business-acme",
      businessKey: "business-other",
      resourceType: "scope_record",
      resourceId: recOther.id,
      locationKey: "branch-c",
    });
    check(
      !businessMismatch.allowed && businessMismatch.reason === "scope_mismatch",
      "business scope mismatch reason incorrect",
    );
    pass(
      `M51-B ${dialect}: portal self scope denies sibling record IDs; resource authorize reports not_owner, not_assigned and scope_mismatch`,
    );

    // Revoke location grant and confirm immediate exclusion from reads and counts.
    await grant("location_reader", locationUser.id, "branch-a", false, 10);
    const revokedList = await listRecords(locationUser.cookie);
    check(
      revokedList.total === 0 && revokedList.items.length === 0,
      "revoked location list not empty",
    );
    const revokedDetail = await req(base, `/api/v1/scope-records/${recA1.id}`, {
      cookie: locationUser.cookie,
    });
    expectError(revokedDetail, 404, "NOT_FOUND");
    const revokedAuthorize = await authorize(locationUser.cookie, {
      ability: "records.read",
      scopeKey: "branch-a",
      businessKey: "business-acme",
      resourceType: "scope_record",
      resourceId: recA1.id,
      locationKey: "branch-a",
    });
    check(
      !revokedAuthorize.allowed && revokedAuthorize.reason === "no_grant",
      "revoked resource should be no_grant",
    );
    const grantRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_grant WHERE user_id = ? AND scope_key = 'branch-a'",
      [locationUser.id],
    );
    check(Number(grantRows[0]?.count) === 0, "revoked grant still stored");
    const finalRevision = await inspector.query<{ revision: number | string }>(
      "SELECT revision FROM policy_head",
    );
    check(Number(finalRevision[0]?.revision) === 10, "final policy revision mismatch");
    const finalEvents = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'policy.changed'",
    );
    check(Number(finalEvents[0]?.count) === 9, "final policy.changed outbox count mismatch");
    const grantChangeAudits = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'policy.grant.change'",
    );
    check(
      grantChangeAudits.some(
        (row) =>
          parseJsonColumn(row.change).enabled === false &&
          parseJsonColumn(row.change).scopeKey === "branch-a",
      ),
      "revocation audit missing",
    );
    pass(
      `M51-B ${dialect}: revoking a location grant immediately removes list, count and direct-record access`,
    );

    const rolesPage = await req(base, "/admin/roles");
    check(
      rolesPage.status === 200 && rolesPage.text.includes("Roles and access"),
      "roles admin page missing",
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M51.B checks passed\n");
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
