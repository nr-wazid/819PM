#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  crmContactDetailResponseSchema,
  crmContactListResponseSchema,
  crmIntakeResponseSchema,
  crmLeadResponseSchema,
  crmNoteResponseSchema,
  crmPipelineResponseSchema,
  crmScoreRuleDeleteResponseSchema,
  crmScoreRuleListResponseSchema,
  crmScoreRuleResponseSchema,
  crmSegmentDeleteResponseSchema,
  crmSegmentListResponseSchema,
  crmSegmentMembersResponseSchema,
  crmSegmentResponseSchema,
  crmStageDeleteResponseSchema,
  crmStageListResponseSchema,
  crmStageResponseSchema,
  grantChangeResponseSchema,
  roleUpsertResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M16B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m16b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m16b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m16b_${process.pid}`;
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
  const claimToken = `m16b-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m16b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const page = await req(base, "/admin/crm");
    check(
      page.status === 200 && page.text.includes("CRM contacts and enquiries"),
      "CRM admin page missing",
    );
    const ownerEmail = `owner-m16b-${dialect}@example.test`;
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
    const staffA = await signUpUser(base, `staff-a-m16b-${dialect}@example.test`, "Staff A");
    const staffB = await signUpUser(base, `staff-b-m16b-${dialect}@example.test`, "Staff B");
    const receptionist = await signUpUser(
      base,
      `reception-m16b-${dialect}@example.test`,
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
    expectError(await req(base, "/api/v1/contacts"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/contacts", { cookie: receptionist.cookie }),
      403,
      "FORBIDDEN",
    );
    const restrictedEmptyResponse = await req(base, "/api/v1/contacts", {
      cookie: staffA.cookie,
    });
    check(
      restrictedEmptyResponse.status === 200,
      `restricted staff contacts status ${restrictedEmptyResponse.status}: ${restrictedEmptyResponse.text}`,
    );
    const restrictedEmpty = crmContactListResponseSchema.parse(restrictedEmptyResponse.json);
    check(restrictedEmpty.contacts.length === 0, "restricted staff should start with no contacts");
    expectError(
      await req(base, "/api/v1/crm/stages", {
        method: "POST",
        cookie: staffA.cookie,
        body: { label: "Blocked" },
      }),
      403,
      "FORBIDDEN",
    );

    // Configurable stages.
    const initialStages = crmStageListResponseSchema.parse(
      (await req(base, "/api/v1/crm/stages", { cookie: ownerCookie })).json,
    );
    check(
      initialStages.stages.length === 1 &&
        initialStages.stages[0]?.pipeline === "default" &&
        initialStages.stages[0]?.label === "New",
      "seeded CRM stage missing",
    );
    const defaultStageId = initialStages.stages[0]?.id ?? "";
    const qualifiedCreate = await req(base, "/api/v1/crm/stages", {
      method: "POST",
      cookie: ownerCookie,
      body: { pipeline: "sales", label: "Qualified", position: 1 },
    });
    check(qualifiedCreate.status === 201, `qualified stage create failed: ${qualifiedCreate.text}`);
    const qualifiedStage = crmStageResponseSchema.parse(qualifiedCreate.json).stage;
    const qualifiedUpdate = await req(base, `/api/v1/crm/stages/${qualifiedStage.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { label: "Qualified Lead", position: 3 },
    });
    check(qualifiedUpdate.status === 200, `qualified stage update failed: ${qualifiedUpdate.text}`);
    const qualifiedLeadStage = crmStageResponseSchema.parse(qualifiedUpdate.json).stage;
    check(
      qualifiedLeadStage.label === "Qualified Lead" &&
        qualifiedLeadStage.position === 3 &&
        qualifiedLeadStage.revision === 2,
      "qualified stage update mismatch",
    );
    const contactedCreate = await req(base, "/api/v1/crm/stages", {
      method: "POST",
      cookie: ownerCookie,
      body: { pipeline: "sales", label: "Contacted", position: 2 },
    });
    check(contactedCreate.status === 201, "contacted stage create failed");
    crmStageResponseSchema.parse(contactedCreate.json);
    const tempStage = crmStageResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/stages", {
          method: "POST",
          cookie: ownerCookie,
          body: { label: "Temp", position: 2 },
        })
      ).json,
    ).stage;
    expectError(
      await req(base, "/api/v1/crm/stages", {
        method: "POST",
        cookie: ownerCookie,
        body: { pipeline: "sales", label: "qualified lead" },
      }),
      409,
      "CRM_STAGE_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/crm/stages", {
        method: "POST",
        cookie: ownerCookie,
        body: { pipeline: "sales", label: "Other", position: 2 },
      }),
      409,
      "CRM_STAGE_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/crm/stages/missing-stage", {
        method: "PUT",
        cookie: ownerCookie,
        body: { label: "Nope" },
      }),
      404,
      "CRM_STAGE_NOT_FOUND",
    );
    const tempDelete = await req(base, `/api/v1/crm/stages/${tempStage.id}`, {
      method: "DELETE",
      cookie: ownerCookie,
    });
    check(
      tempDelete.status === 200 &&
        crmStageDeleteResponseSchema.parse(tempDelete.json).deleted === true,
      "empty stage delete failed",
    );
    expectError(
      await req(base, `/api/v1/crm/stages/${tempStage.id}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      404,
      "CRM_STAGE_NOT_FOUND",
    );
    pass(
      `M16.B ${dialect}: configurable stages created, renamed/repositioned, conflict-checked and empty stage deleted while restricted staff denied`,
    );

    // Contacts, activities and configurable scoring rules.
    const aminaCreate = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Amina Walkin",
        verifiedSubject: "amina-subject",
        channels: [
          { kind: "phone", value: "+1 555 010 0200" },
          { kind: "email", value: "amina@example.test" },
        ],
        source: "walk_in",
        activity: { sourceKey: `m16b-visit-1-${dialect}`, kind: "walk_in" },
      },
    });
    check(aminaCreate.status === 201, `amina intake failed: ${aminaCreate.text}`);
    const aminaFirst = crmIntakeResponseSchema.parse(aminaCreate.json);
    const aminaContactId = aminaFirst.contact.id;
    const aminaLeadId = aminaFirst.leads[0]?.id ?? "";
    check(
      aminaFirst.leads.length === 1 &&
        aminaFirst.leads[0]?.score === 0 &&
        aminaFirst.leads[0]?.assignedUserId === null &&
        aminaFirst.leads[0]?.stageId === defaultStageId &&
        aminaFirst.channels.length === 3,
      "amina initial contact/lead mismatch",
    );
    const rule1 = crmScoreRuleResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/score-rules", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            label: "Walk-in source",
            metric: "source",
            comparator: "eq",
            value: "walk_in",
            points: 25,
          },
        })
      ).json,
    );
    check(rule1.rescoredLeadCount === 1 && rule1.rule.enabled, "source rule create mismatch");
    const rule2 = crmScoreRuleResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/score-rules", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            label: "Two activities",
            metric: "activity_count",
            comparator: "gte",
            value: "2",
            points: 10,
          },
        })
      ).json,
    );
    const rule3 = crmScoreRuleResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/score-rules", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            label: "Has channel",
            metric: "channel_count",
            comparator: "gte",
            value: "1",
            points: 5,
          },
        })
      ).json,
    );
    check(
      rule2.rescoredLeadCount === 1 && rule3.rescoredLeadCount === 1,
      "rule rescoring mismatch",
    );
    expectError(
      await req(base, "/api/v1/crm/score-rules", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          label: "Bad count comparator",
          metric: "activity_count",
          comparator: "contains",
          value: "1",
          points: 5,
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/crm/score-rules", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          label: "Bad count value",
          metric: "channel_count",
          comparator: "gte",
          value: "abc",
          points: 5,
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/crm/score-rules", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          label: "Bad text comparator",
          metric: "source",
          comparator: "gte",
          value: "walk_in",
          points: 5,
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/crm/score-rules", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          label: "walk-in source",
          metric: "source",
          comparator: "eq",
          value: "walk_in",
          points: 1,
        },
      }),
      409,
      "CRM_SCORE_RULE_CONFLICT",
    );
    const aminaSecond = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: staffA.cookie,
      body: {
        verifiedSubject: "amina-subject",
        channels: [{ kind: "email", value: "amina@example.test" }],
        source: "walk_in",
        activity: { sourceKey: `m16b-visit-2-${dialect}`, kind: "walk_in" },
      },
    });
    expectError(aminaSecond, 403, "FORBIDDEN");
    const aminaSecondOwner = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        verifiedSubject: "amina-subject",
        channels: [{ kind: "email", value: "amina@example.test" }],
        source: "walk_in",
        activity: { sourceKey: `m16b-visit-2-${dialect}`, kind: "walk_in" },
      },
    });
    check(aminaSecondOwner.status === 200, `amina second intake failed: ${aminaSecondOwner.text}`);
    const aminaSecondBody = crmIntakeResponseSchema.parse(aminaSecondOwner.json);
    check(
      aminaSecondBody.contact.id === aminaContactId && aminaSecondBody.leads[0]?.score === 40,
      `amina second intake score mismatch: ${JSON.stringify(aminaSecondBody.leads)}`,
    );
    const rule2Updated = crmScoreRuleResponseSchema.parse(
      (
        await req(base, `/api/v1/crm/score-rules/${rule2.rule.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { points: 20 },
        })
      ).json,
    );
    check(rule2Updated.rule.points === 20, "rule2 update failed");
    const rule3Disabled = crmScoreRuleResponseSchema.parse(
      (
        await req(base, `/api/v1/crm/score-rules/${rule3.rule.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { enabled: false },
        })
      ).json,
    );
    check(rule3Disabled.rule.enabled === false, "rule3 disable failed");
    const rule1Deleted = await req(base, `/api/v1/crm/score-rules/${rule1.rule.id}`, {
      method: "DELETE",
      cookie: ownerCookie,
    });
    check(rule1Deleted.status === 200, "rule1 delete failed");
    crmScoreRuleDeleteResponseSchema.parse(rule1Deleted.json);
    expectError(
      await req(base, `/api/v1/crm/score-rules/${rule1.rule.id}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      404,
      "CRM_SCORE_RULE_NOT_FOUND",
    );
    const benIntake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Ben Cold",
        channels: [{ kind: "phone", value: "+1 555 010 0300" }],
        source: "web_form",
        activity: { sourceKey: `m16b-web-1-${dialect}`, kind: "web_form" },
      },
    });
    check(benIntake.status === 201, `ben intake failed: ${benIntake.text}`);
    const benFirst = crmIntakeResponseSchema.parse(benIntake.json);
    const benContactId = benFirst.contact.id;
    const benLeadId = benFirst.leads[0]?.id ?? "";
    const rulesList = crmScoreRuleListResponseSchema.parse(
      (await req(base, "/api/v1/crm/score-rules", { cookie: ownerCookie })).json,
    );
    check(
      rulesList.rules.length === 2 && benFirst.leads[0]?.score === 0,
      "scoring rules final list or Ben score mismatch",
    );
    pass(
      `M16.B ${dialect}: configurable lead scoring rescored contacts on intake/rule changes, rejected invalid rules and removed deleted rule points`,
    );

    // Staff assignment and restricted owner views; private vs team notes.
    const teamNote = crmNoteResponseSchema.parse(
      (
        await req(base, `/api/v1/contacts/${aminaContactId}/notes`, {
          method: "POST",
          cookie: ownerCookie,
          body: { body: "Team handoff note", visibility: "team" },
        })
      ).json,
    ).note;
    const ownerPrivateNote = crmNoteResponseSchema.parse(
      (
        await req(base, `/api/v1/contacts/${aminaContactId}/notes`, {
          method: "POST",
          cookie: ownerCookie,
          body: { body: "Owner private note", visibility: "private" },
        })
      ).json,
    ).note;
    const assignA = await req(base, `/api/v1/crm/leads/${aminaLeadId}/assign`, {
      method: "POST",
      cookie: ownerCookie,
      body: { assignedUserId: staffA.id },
    });
    check(assignA.status === 200, `assign staffA failed: ${assignA.text}`);
    const assignALead = crmLeadResponseSchema.parse(assignA.json).lead;
    check(
      assignALead.assignedUserId === staffA.id,
      `assign staffA lead mismatch: ${JSON.stringify(assignALead)}`,
    );
    const aminaAfterAssignA = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${aminaContactId}`, { cookie: ownerCookie })).json,
    );
    check(
      aminaAfterAssignA.contact.ownerUserId === staffA.id &&
        aminaAfterAssignA.leads[0]?.score === 20,
      "contact owner or final score after assign mismatch",
    );
    const staffAList = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts", { cookie: staffA.cookie })).json,
    );
    check(
      staffAList.contacts.length === 1 && staffAList.contacts[0]?.contact.id === aminaContactId,
      "staffA should see only assigned contact",
    );
    const staffADetailA = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${aminaContactId}`, { cookie: staffA.cookie })).json,
    );
    check(
      staffADetailA.notes.length === 1 &&
        staffADetailA.notes[0]?.id === teamNote.id &&
        staffADetailA.notes.every((note) => note.id !== ownerPrivateNote.id),
      "staffA private note visibility mismatch",
    );
    const staffANote = crmNoteResponseSchema.parse(
      (
        await req(base, `/api/v1/contacts/${aminaContactId}/notes`, {
          method: "POST",
          cookie: staffA.cookie,
          body: { body: "Staff A private note", visibility: "private" },
        })
      ).json,
    ).note;
    const staffADetailOwn = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${aminaContactId}`, { cookie: staffA.cookie })).json,
    );
    check(
      staffADetailOwn.notes.length === 2 &&
        staffADetailOwn.notes.some((note) => note.id === staffANote.id) &&
        staffADetailOwn.notes.every((note) => note.id !== ownerPrivateNote.id),
      "staffA own private note mismatch",
    );
    const ownerDetailNotes = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${aminaContactId}`, { cookie: ownerCookie })).json,
    );
    check(
      ownerDetailNotes.notes.length === 2 &&
        ownerDetailNotes.notes.some((note) => note.id === ownerPrivateNote.id) &&
        ownerDetailNotes.notes.every((note) => note.id !== staffANote.id),
      "owner private note visibility mismatch",
    );
    const staffBListBefore = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts", { cookie: staffB.cookie })).json,
    );
    check(staffBListBefore.contacts.length === 0, "staffB should not see staffA contact");
    expectError(
      await req(base, `/api/v1/contacts/${aminaContactId}`, { cookie: staffB.cookie }),
      403,
      "FORBIDDEN",
    );
    const staffAPipeline = crmPipelineResponseSchema.parse(
      (await req(base, "/api/v1/crm/pipeline", { cookie: staffA.cookie })).json,
    );
    check(
      staffAPipeline.stages.flatMap((stage) => stage.leads).length === 1 &&
        staffAPipeline.stages.flatMap((stage) => stage.leads)[0]?.id === aminaLeadId,
      "staffA pipeline scope mismatch",
    );
    const reassignB = await req(base, `/api/v1/crm/leads/${aminaLeadId}/assign`, {
      method: "POST",
      cookie: ownerCookie,
      body: { assignedUserId: staffB.id },
    });
    check(reassignB.status === 200, `reassign staffB failed: ${reassignB.text}`);
    const staffAAfterReassign = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts", { cookie: staffA.cookie })).json,
    );
    check(
      staffAAfterReassign.contacts.length === 0 &&
        crmPipelineResponseSchema
          .parse((await req(base, "/api/v1/crm/pipeline", { cookie: staffA.cookie })).json)
          .stages.flatMap((stage) => stage.leads).length === 0,
      "former restricted owner still sees reassigned lead",
    );
    expectError(
      await req(base, `/api/v1/contacts/${aminaContactId}`, { cookie: staffA.cookie }),
      403,
      "FORBIDDEN",
    );
    const staffBListAfter = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts", { cookie: staffB.cookie })).json,
    );
    const staffBDetail = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${aminaContactId}`, { cookie: staffB.cookie })).json,
    );
    check(
      staffBListAfter.contacts.length === 1 &&
        staffBListAfter.contacts[0]?.contact.id === aminaContactId &&
        staffBDetail.contact.ownerUserId === staffB.id &&
        staffBDetail.notes.length === 1 &&
        staffBDetail.notes[0]?.id === teamNote.id,
      "new assignee restricted view mismatch",
    );
    const unassign = await req(base, `/api/v1/crm/leads/${aminaLeadId}/assign`, {
      method: "POST",
      cookie: ownerCookie,
      body: { assignedUserId: null },
    });
    check(
      unassign.status === 200 &&
        crmLeadResponseSchema.parse(unassign.json).lead.assignedUserId === null,
      "unassign lead failed",
    );
    const staffBAfterUnassign = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts", { cookie: staffB.cookie })).json,
    );
    check(staffBAfterUnassign.contacts.length === 0, "unassigned lead remained visible to staffB");
    expectError(
      await req(base, `/api/v1/crm/leads/${aminaLeadId}/assign`, {
        method: "POST",
        cookie: ownerCookie,
        body: { assignedUserId: "missing-user" },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/crm/leads/missing-lead/assign", {
        method: "POST",
        cookie: ownerCookie,
        body: { assignedUserId: null },
      }),
      404,
      "CRM_LEAD_NOT_FOUND",
    );
    const assignAgain = await req(base, `/api/v1/crm/leads/${aminaLeadId}/assign`, {
      method: "POST",
      cookie: ownerCookie,
      body: { assignedUserId: staffA.id },
    });
    check(
      assignAgain.status === 200,
      `assign staffA again failed: ${assignAgain.status} ${assignAgain.text}`,
    );
    pass(
      `M16.B ${dialect}: staff assignment scoped contacts/pipeline/notes; reassignment removed former restricted owner immediately and private notes stayed author-scoped`,
    );

    // Move lead stage and stage deletion guard.
    const moveStage = await req(base, `/api/v1/crm/leads/${aminaLeadId}/stage`, {
      method: "POST",
      cookie: ownerCookie,
      body: { stageId: qualifiedLeadStage.id },
    });
    check(moveStage.status === 200, `move lead stage failed: ${moveStage.text}`);
    check(
      crmLeadResponseSchema.parse(moveStage.json).lead.stageId === qualifiedLeadStage.id,
      "lead stage not updated",
    );
    expectError(
      await req(base, `/api/v1/crm/leads/${aminaLeadId}/stage`, {
        method: "POST",
        cookie: ownerCookie,
        body: { stageId: "missing-stage" },
      }),
      404,
      "CRM_STAGE_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/crm/leads/missing-lead/stage", {
        method: "POST",
        cookie: ownerCookie,
        body: { stageId: qualifiedLeadStage.id },
      }),
      404,
      "CRM_LEAD_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/crm/stages/${defaultStageId}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      409,
      "CRM_STAGE_IN_USE",
    );

    // Dynamic segments evaluated from current contact/lead state.
    const scoredSegment = crmSegmentResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/segments", {
          method: "POST",
          cookie: ownerCookie,
          body: { label: "Scored contacts", rules: { minScore: 10 } },
        })
      ).json,
    ).segment;
    const qualifiedEmailSegment = crmSegmentResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/segments", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            label: "Qualified email",
            rules: { channelKind: "email", stageId: qualifiedLeadStage.id },
          },
        })
      ).json,
    ).segment;
    const walkInSegment = crmSegmentResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/segments", {
          method: "POST",
          cookie: ownerCookie,
          body: { label: "Walk-in activity", rules: { activityKind: "walk_in" } },
        })
      ).json,
    ).segment;
    const salesSegment = crmSegmentResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/segments", {
          method: "POST",
          cookie: ownerCookie,
          body: { label: "Sales pipeline", rules: { pipeline: "sales" } },
        })
      ).json,
    ).segment;
    const assignedSegment = crmSegmentResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/segments", {
          method: "POST",
          cookie: ownerCookie,
          body: { label: "Assigned staff A", rules: { assignedUserId: staffA.id } },
        })
      ).json,
    ).segment;
    const tempSegment = crmSegmentResponseSchema.parse(
      (
        await req(base, "/api/v1/crm/segments", {
          method: "POST",
          cookie: ownerCookie,
          body: { label: "Temp segment", rules: { minScore: 99 } },
        })
      ).json,
    ).segment;
    expectError(
      await req(base, "/api/v1/crm/segments", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "scored contacts", rules: { minScore: 1 } },
      }),
      409,
      "CRM_SEGMENT_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/crm/segments", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "Empty", rules: {} },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/crm/segments", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "Bad range", rules: { minScore: 5, maxScore: 2 } },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/crm/segments", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "Unknown field", rules: { email: "x@example.test" } },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/crm/segments", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "Bad stage", rules: { stageId: "missing-stage" } },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/crm/segments", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "Bad assignee", rules: { assignedUserId: "missing-user" } },
      }),
      400,
      "INVALID_REQUEST",
    );
    const segmentList = crmSegmentListResponseSchema.parse(
      (await req(base, "/api/v1/crm/segments", { cookie: ownerCookie })).json,
    );
    check(
      segmentList.segments.length === 6 &&
        segmentList.segments.every(
          (item) =>
            item.memberCount ===
            (item.segment.id === tempSegment.id || item.segment.id === scoredSegment.id
              ? item.memberCount
              : 1),
        ) &&
        segmentList.segments.find((item) => item.segment.id === scoredSegment.id)?.memberCount ===
          1,
      `owner segment member counts mismatch: ${JSON.stringify(segmentList)}`,
    );
    const scoredMembers = crmSegmentMembersResponseSchema.parse(
      (await req(base, `/api/v1/crm/segments/${scoredSegment.id}/members`, { cookie: ownerCookie }))
        .json,
    );
    check(
      scoredMembers.count === 1 && scoredMembers.members[0]?.contact.id === aminaContactId,
      `scored segment members mismatch: ${JSON.stringify(scoredMembers)}`,
    );
    const updateScoredToMax = await req(base, `/api/v1/crm/segments/${scoredSegment.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { rules: { maxScore: 0 } },
    });
    check(updateScoredToMax.status === 200, `segment update max failed: ${updateScoredToMax.text}`);
    const maxZeroMembers = crmSegmentMembersResponseSchema.parse(
      (await req(base, `/api/v1/crm/segments/${scoredSegment.id}/members`, { cookie: ownerCookie }))
        .json,
    );
    check(
      maxZeroMembers.count === 1 && maxZeroMembers.members[0]?.contact.id === benContactId,
      "dynamic segment did not switch to zero-score contact",
    );
    const updateScoredBack = await req(base, `/api/v1/crm/segments/${scoredSegment.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { rules: { minScore: 10 }, label: "Scored contacts" },
    });
    check(updateScoredBack.status === 200, "segment update back failed");
    const rule2Zero = crmScoreRuleResponseSchema.parse(
      (
        await req(base, `/api/v1/crm/score-rules/${rule2.rule.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { points: 0 },
        })
      ).json,
    );
    check(rule2Zero.rule.points === 0, "rule2 zero points update failed");
    const scoredAfterZero = crmSegmentMembersResponseSchema.parse(
      (await req(base, `/api/v1/crm/segments/${scoredSegment.id}/members`, { cookie: ownerCookie }))
        .json,
    );
    check(
      scoredAfterZero.count === 0,
      `dynamic segment did not reflect rescored lead: ${JSON.stringify(scoredAfterZero)}`,
    );
    const rule2Restore = crmScoreRuleResponseSchema.parse(
      (
        await req(base, `/api/v1/crm/score-rules/${rule2.rule.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { points: 20 },
        })
      ).json,
    );
    check(rule2Restore.rule.points === 20, "rule2 restore update failed");
    const scoredRestored = crmSegmentMembersResponseSchema.parse(
      (await req(base, `/api/v1/crm/segments/${scoredSegment.id}/members`, { cookie: ownerCookie }))
        .json,
    );
    check(
      scoredRestored.count === 1 && scoredRestored.members[0]?.contact.id === aminaContactId,
      "dynamic segment did not restore after rescoring",
    );
    for (const segment of [qualifiedEmailSegment, walkInSegment, salesSegment, assignedSegment]) {
      const members = crmSegmentMembersResponseSchema.parse(
        (await req(base, `/api/v1/crm/segments/${segment.id}/members`, { cookie: ownerCookie }))
          .json,
      );
      check(
        members.count === 1 && members.members[0]?.contact.id === aminaContactId,
        `segment ${segment.id} membership mismatch: ${JSON.stringify(members)}`,
      );
    }
    const segmentDelete = await req(base, `/api/v1/crm/segments/${tempSegment.id}`, {
      method: "DELETE",
      cookie: ownerCookie,
    });
    check(
      segmentDelete.status === 200 &&
        crmSegmentDeleteResponseSchema.parse(segmentDelete.json).deleted === true,
      "temp segment delete failed",
    );
    expectError(
      await req(base, `/api/v1/crm/segments/${tempSegment.id}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      404,
      "CRM_SEGMENT_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/crm/segments/missing-segment/members", { cookie: ownerCookie }),
      404,
      "CRM_SEGMENT_NOT_FOUND",
    );
    const staffASegments = crmSegmentListResponseSchema.parse(
      (await req(base, "/api/v1/crm/segments", { cookie: staffA.cookie })).json,
    );
    check(
      staffASegments.segments.length === 5 &&
        staffASegments.segments.every((item) => item.memberCount === 1),
      `restricted segment counts mismatch: ${JSON.stringify(staffASegments)}`,
    );
    const staffAMembers = crmSegmentMembersResponseSchema.parse(
      (
        await req(base, `/api/v1/crm/segments/${scoredSegment.id}/members`, {
          cookie: staffA.cookie,
        })
      ).json,
    );
    check(
      staffAMembers.count === 1 && staffAMembers.members[0]?.contact.id === aminaContactId,
      "restricted segment members mismatch",
    );
    const staffBSegments = crmSegmentListResponseSchema.parse(
      (await req(base, "/api/v1/crm/segments", { cookie: staffB.cookie })).json,
    );
    check(
      staffBSegments.segments.every((item) => item.memberCount === 0),
      "staffB should see zero scoped segment members",
    );
    expectError(
      await req(base, "/api/v1/crm/segments", {
        method: "POST",
        cookie: staffA.cookie,
        body: { label: "Blocked", rules: { minScore: 1 } },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/crm/score-rules", {
        method: "POST",
        cookie: staffA.cookie,
        body: {
          label: "Blocked rule",
          metric: "source",
          comparator: "eq",
          value: "walk_in",
          points: 1,
        },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, `/api/v1/crm/stages/${qualifiedLeadStage.id}`, {
        method: "PUT",
        cookie: staffA.cookie,
        body: { label: "Nope" },
      }),
      403,
      "FORBIDDEN",
    );
    pass(
      `M16.B ${dialect}: dynamic segments evaluated live across score/stage/channel/activity/assignment rules, updated, deleted and stayed scoped for restricted staff`,
    );

    // Final DB invariants, audit counts/redaction and restart persistence.
    const stageRows = await inspector.query<{
      id: string;
      pipeline: string;
      label: string;
      position: number;
    }>("SELECT id, pipeline, label, position FROM crm_stage ORDER BY pipeline, position");
    check(
      stageRows.length === 3 &&
        stageRows.some(
          (row) =>
            row.pipeline === "sales" &&
            row.label === "Qualified Lead" &&
            Number(row.position) === 3,
        ) &&
        stageRows.some(
          (row) =>
            row.pipeline === "sales" && row.label === "Contacted" && Number(row.position) === 2,
        ),
      `final stage rows mismatch: ${JSON.stringify(stageRows)}`,
    );
    const contactRows = await inspector.query<{
      id: string;
      display: string;
      owner_user_id: string | null;
      state: string;
    }>("SELECT id, display, owner_user_id, state FROM crm_contact ORDER BY display");
    check(
      contactRows.length === 2 &&
        contactRows.find((row) => row.id === aminaContactId)?.owner_user_id === staffA.id &&
        contactRows.find((row) => row.id === benContactId)?.owner_user_id === null &&
        contactRows.every((row) => row.state === "active"),
      `final contact rows mismatch: ${JSON.stringify(contactRows)}`,
    );
    const leadRows = await inspector.query<{
      id: string;
      contact_id: string;
      stage_id: string;
      score: number;
      assigned_user_id: string | null;
    }>("SELECT id, contact_id, stage_id, score, assigned_user_id FROM crm_lead ORDER BY id");
    check(
      leadRows.length === 2 &&
        leadRows.find((row) => row.id === aminaLeadId)?.score === 20 &&
        leadRows.find((row) => row.id === aminaLeadId)?.stage_id === qualifiedLeadStage.id &&
        leadRows.find((row) => row.id === aminaLeadId)?.assigned_user_id === staffA.id &&
        leadRows.find((row) => row.id === benLeadId)?.score === 0 &&
        leadRows.find((row) => row.id === benLeadId)?.stage_id === defaultStageId &&
        leadRows.find((row) => row.id === benLeadId)?.assigned_user_id === null,
      `final lead rows mismatch: ${JSON.stringify(leadRows)}`,
    );
    const noteRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_note",
    );
    check(Number(noteRows[0]?.count) === 3, "final note count mismatch");
    const segmentRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_segment",
    );
    check(Number(segmentRows[0]?.count) === 5, "final segment count mismatch");
    const ruleRows = await inspector.query<{ label: string; enabled: unknown; points: number }>(
      "SELECT label, enabled, points FROM crm_score_rule ORDER BY label",
    );
    check(
      ruleRows.length === 2 &&
        ruleRows.some(
          (row) =>
            row.label === "Two activities" && Number(row.points) === 20 && Boolean(row.enabled),
        ) &&
        ruleRows.some((row) => row.label === "Has channel" && !row.enabled),
      `final score rule rows mismatch: ${JSON.stringify(ruleRows)}`,
    );
    const auditCounts = await inspector.query<{ action: string; count: number | string }>(
      "SELECT action, COUNT(*) AS count FROM audit WHERE action LIKE 'crm.%' GROUP BY action ORDER BY action",
    );
    const auditMap = new Map(auditCounts.map((row) => [row.action, Number(row.count)]));
    check(
      auditMap.get("crm.stage_created") === 3 &&
        auditMap.get("crm.stage_updated") === 1 &&
        auditMap.get("crm.stage_deleted") === 1 &&
        auditMap.get("crm.contact_created") === 2 &&
        auditMap.get("crm.activity_recorded") === 3 &&
        auditMap.get("crm.note_created") === 3 &&
        auditMap.get("crm.lead_assigned") === 4 &&
        auditMap.get("crm.lead_stage_changed") === 1 &&
        auditMap.get("crm.score_rule_created") === 3 &&
        auditMap.get("crm.score_rule_updated") === 4 &&
        auditMap.get("crm.score_rule_deleted") === 1 &&
        auditMap.get("crm.segment_created") === 6 &&
        auditMap.get("crm.segment_updated") === 2 &&
        auditMap.get("crm.segment_deleted") === 1,
      `M16.B audit counts mismatch: ${JSON.stringify(auditCounts)}`,
    );
    const auditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'crm.%'",
    );
    const auditText = auditRows
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      !auditText.includes("Amina") &&
        !auditText.includes("Ben") &&
        !auditText.includes("amina@example.test") &&
        !auditText.includes("Team handoff note") &&
        !auditText.includes("Owner private note") &&
        !auditText.includes("Staff A private note") &&
        !auditText.includes("555 010 0200") &&
        !auditText.includes("555 010 0300"),
      `M16.B audit leaked content or PII: ${auditText}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 82, "schema level 82 not recorded");
    pass(
      `M16.B ${dialect}: stage/score/segment/lead/contact/note counts, audit counts, redaction and schema 82 verified`,
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const ownerCookie2 = cookieHeader(
      (
        await req(base, "/api/auth/sign-in/email", {
          method: "POST",
          body: { email: ownerEmail, password: PASSWORD },
        })
      ).response,
    );
    const staffASignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: `staff-a-m16b-${dialect}@example.test`, password: PASSWORD },
    });
    check(staffASignIn.status === 200, "staffA restart sign-in failed");
    const staffACookie2 = cookieHeader(staffASignIn.response);
    const reloadedPipeline = crmPipelineResponseSchema.parse(
      (await req(base, "/api/v1/crm/pipeline", { cookie: ownerCookie2 })).json,
    );
    const reloadedAminaLead = reloadedPipeline.stages
      .flatMap((stage) => stage.leads)
      .find((lead) => lead.id === aminaLeadId);
    const reloadedStaffAContacts = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts", { cookie: staffACookie2 })).json,
    );
    const reloadedMembers = crmSegmentMembersResponseSchema.parse(
      (
        await req(base, `/api/v1/crm/segments/${scoredSegment.id}/members`, {
          cookie: ownerCookie2,
        })
      ).json,
    );
    check(
      reloadedAminaLead?.score === 20 &&
        reloadedAminaLead?.stageId === qualifiedLeadStage.id &&
        reloadedAminaLead?.assignedUserId === staffA.id &&
        reloadedStaffAContacts.contacts.length === 1 &&
        reloadedStaffAContacts.contacts[0]?.contact.id === aminaContactId &&
        reloadedMembers.count === 1 &&
        reloadedMembers.members[0]?.contact.id === aminaContactId,
      "M16.B state did not persist after restart",
    );
    pass(
      `M16.B ${dialect}: stages, saved rule configuration, lead scores/assignment, dynamic segment members and restricted access persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M16.B checks passed\n");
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
