#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  crmIntakeResponseSchema,
  grantChangeResponseSchema,
  noticeListResponseSchema,
  roleUpsertResponseSchema,
  taskAssignmentResponseSchema,
  taskDetailResponseSchema,
  taskListResponseSchema,
  taskResponseSchema,
  taskStateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M39B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const DAY_MS = 24 * 60 * 60 * 1000;
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};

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
const workDir = mkdtempSync(join(WORK_DIR, "m39b-"));
const cleanupPaths: string[] = [];
let databaseCounter = 0;

interface DbFixture {
  env: Record<string, string>;
  inspector: Inspector;
  handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
  workerArgs: string[];
  workerEnv: Record<string, string>;
}
async function createDb(dialect: "sqlite" | "postgres"): Promise<DbFixture> {
  databaseCounter += 1;
  if (dialect === "sqlite") {
    const path = join(workDir, `m39b-${databaseCounter}.sqlite`);
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: sqliteInspector(path),
      handle: openSqliteDatabase(path),
      workerArgs: ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m39b", "--once"],
      workerEnv: { ...STORAGE_ENV },
    };
  }
  const name = `svc_m39b_${process.pid}_${databaseCounter}`;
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
    workerArgs: ["--dialect=postgres", "--worker-id=w-m39b", "--once"],
    workerEnv: { DATABASE_URL: target, ...STORAGE_ENV },
  };
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const runWorker = () => {
    const result = spawnSync(process.execPath, [WORKER_CLI, ...db.workerArgs], {
      env: { ...process.env, ...db.workerEnv },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const port = await freePort();
  const server = await startServer(
    {
      ...db.env,
      BETTER_AUTH_SECRET: `m39b-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m39b-claim-${dialect}-${process.pid}`,
      ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
      ...STORAGE_ENV,
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: `owner-m39b-${dialect}@example.test`,
        credential: PASSWORD,
        claimProof: `m39b-claim-${dialect}-${process.pid}`,
      },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: `owner-m39b-${dialect}@example.test`, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    async function makeUser(label: string): Promise<{ id: string; cookie: string }> {
      const signUp = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: {
          email: `${label}-m39b-${dialect}@example.test`,
          password: PASSWORD,
          name: label,
        },
      });
      check(signUp.status === 200, `${label} signup failed: ${signUp.text}`);
      const user = (signUp.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} user id missing`);
      return { id: user.id, cookie: cookieHeader(signUp.response) };
    }
    const staffA = await makeUser("staffa");
    const staffB = await makeUser("staffb");
    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "task_staff",
        rules: [
          { ability: "tasks.assign", scope: "installation" },
          { ability: "crm.manage", scope: "installation" },
        ],
      },
    });
    check(role.status === 200, `role create failed: ${role.text}`);
    roleUpsertResponseSchema.parse(role.json);
    for (const user of [staffA, staffB]) {
      const grant = await req(base, "/api/v1/roles/task_staff/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: user.id, scopeKey: "installation", enabled: true },
      });
      check(grant.status === 200, `grant failed: ${grant.text}`);
      grantChangeResponseSchema.parse(grant.json);
    }
    const intake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Recurring Contact",
        verifiedSubject: `recurring-m39b-${dialect}@example.test`,
        channels: [{ kind: "email", value: `recurring-m39b-${dialect}@example.test` }],
        source: "reception",
        activity: { sourceKey: `m39b-contact-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(intake.status === 201, `contact intake failed: ${intake.text}`);
    const contact = crmIntakeResponseSchema.parse(intake.json).contact;

    const tasksPage = await req(base, "/admin/tasks");
    check(tasksPage.status === 200 && tasksPage.text.includes("Tasks"), "tasks admin page missing");

    // Recurring follow-up creation and completion.
    const recurringDue = Date.now() + 3 * DAY_MS;
    const recurringUntil = recurringDue + 10 * DAY_MS;
    expectError(
      await req(base, "/api/v1/tasks", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          title: "Recurring follow-up",
          assigneeUserId: staffA.id,
          target: contact.id,
          sourceKey: `recurring-no-due-${dialect}`,
          recurrence: { frequency: "daily" },
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/tasks", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          title: "Recurring follow-up",
          assigneeUserId: staffA.id,
          target: contact.id,
          dueAt: recurringDue,
          sourceKey: `recurring-bad-until-${dialect}`,
          recurrence: { frequency: "daily", until: recurringDue - 1 },
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    const createRecurring = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: "Recurring follow-up",
        assigneeUserId: staffA.id,
        target: contact.id,
        dueAt: recurringDue,
        priority: 3,
        sourceKey: `recurring-${dialect}`,
        recurrence: { frequency: "daily", interval: 2, until: recurringUntil },
        escalationMinutes: 30,
      },
    });
    check(createRecurring.status === 201, `recurring create failed: ${createRecurring.text}`);
    const recurringTask = taskResponseSchema.parse(createRecurring.json).task;
    check(
      recurringTask.recurrenceFrequency === "daily" &&
        recurringTask.recurrenceInterval === 2 &&
        recurringTask.recurrenceUntil === recurringUntil &&
        recurringTask.escalationMinutes === 30 &&
        recurringTask.parentTaskId === null,
      `recurring task fields mismatch: ${JSON.stringify(recurringTask)}`,
    );
    const completeRecurring = await req(base, `/api/v1/tasks/${recurringTask.id}/state`, {
      method: "POST",
      cookie: staffA.cookie,
      body: { state: "done", reason: "first occurrence done" },
    });
    check(completeRecurring.status === 200, `recurring complete failed: ${completeRecurring.text}`);
    taskStateResponseSchema.parse(completeRecurring.json);
    const openAfterRecurring = taskListResponseSchema.parse(
      (
        await req(base, `/api/v1/tasks?assignee=all&state=open&target=${contact.id}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const nextTasks = openAfterRecurring.tasks.filter(
      (task) => task.parentTaskId === recurringTask.id,
    );
    check(
      nextTasks.length === 1,
      `recurrence did not create exactly one next task: ${JSON.stringify(openAfterRecurring)}`,
    );
    const nextTask = nextTasks[0];
    check(
      nextTask !== undefined &&
        nextTask.dueAt === recurringDue + 2 * DAY_MS &&
        nextTask.title === "Recurring follow-up" &&
        nextTask.assigneeUserId === staffA.id &&
        nextTask.target === contact.id &&
        nextTask.priority === 3 &&
        nextTask.state === "open" &&
        nextTask.recurrenceFrequency === "daily" &&
        nextTask.recurrenceInterval === 2 &&
        nextTask.escalationMinutes === 30 &&
        nextTask.revision === 1 &&
        nextTask.reminderGeneration === 1 &&
        nextTask.sourceKey.startsWith("task-recurrence:"),
      `next recurrence task mismatch: ${JSON.stringify(nextTask)}`,
    );
    const nextJobs = await db.inspector.query<{ kind: string; due_at: number | string }>(
      "SELECT kind, due_at FROM job WHERE CAST(payload AS text) LIKE ? ORDER BY kind ASC",
      [`%${nextTask.id}%`],
    );
    check(
      nextJobs.length === 2 &&
        nextJobs.some(
          (job) => job.kind === "task.remind" && Number(job.due_at) === nextTask.dueAt,
        ) &&
        nextJobs.some(
          (job) =>
            job.kind === "task.escalate" &&
            Number(job.due_at) === (nextTask.dueAt ?? 0) + 30 * 60_000,
        ),
      `recurrence reminder/escalation jobs mismatch: ${JSON.stringify(nextJobs)}`,
    );
    const recurrenceAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'task.recurrence_created' AND target_key = ?",
      [`task:${nextTask.id}`],
    );
    check(recurrenceAudit.length === 1, "recurrence audit missing");
    const nextEvents = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'task.assigned' AND aggregate_id = ?",
      [nextTask.id],
    );
    check(
      nextEvents.length === 1 &&
        (parseJson(nextEvents[0]?.payload) as { version?: number }).version === 1,
      "recurrence task.assigned event missing",
    );
    const replayComplete = await req(base, `/api/v1/tasks/${recurringTask.id}/state`, {
      method: "POST",
      cookie: staffA.cookie,
      body: { state: "done" },
    });
    check(replayComplete.status === 200, `recurrence replay failed: ${replayComplete.text}`);
    const taskCountAfterReplay = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM task",
    );
    check(Number(taskCountAfterReplay[0]?.count) === 2, "recurrence replay duplicated task");

    const cutoffDue = Date.now() + 10 * DAY_MS;
    const cutoffCreate = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: "Recurrence until cutoff",
        assigneeUserId: staffA.id,
        target: contact.id,
        dueAt: cutoffDue,
        sourceKey: `cutoff-${dialect}`,
        recurrence: { frequency: "weekly", until: cutoffDue },
      },
    });
    check(cutoffCreate.status === 201, `cutoff create failed: ${cutoffCreate.text}`);
    const cutoffTask = taskResponseSchema.parse(cutoffCreate.json).task;
    const cutoffComplete = await req(base, `/api/v1/tasks/${cutoffTask.id}/state`, {
      method: "POST",
      cookie: staffA.cookie,
      body: { state: "done" },
    });
    check(cutoffComplete.status === 200, `cutoff complete failed: ${cutoffComplete.text}`);
    const taskCountAfterCutoff = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM task",
    );
    check(
      Number(taskCountAfterCutoff[0]?.count) === 3,
      "recurrence created task beyond until cutoff",
    );
    pass(
      `M39.B-1 ${dialect}: recurring task completion created one next occurrence with copied schedule/escalation, jobs, audit and versioned event; until cutoff and replay prevented duplicates`,
    );

    // Escalation notice after overdue threshold.
    const escalationDue = Date.now() - 5 * 60_000;
    const createEscalation = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: "Escalation follow-up",
        assigneeUserId: staffA.id,
        target: contact.id,
        dueAt: escalationDue,
        priority: 4,
        sourceKey: `escalate-${dialect}`,
        escalationMinutes: 1,
      },
    });
    check(
      createEscalation.status === 201,
      `escalation task create failed: ${createEscalation.text}`,
    );
    const escalationTask = taskResponseSchema.parse(createEscalation.json).task;
    runWorker();
    const staffAReminders = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=task.reminder", { cookie: staffA.cookie })).json,
    );
    const staffAEsclations = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=task.escalation", { cookie: staffA.cookie })).json,
    );
    const ownerEscalations = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=task.escalation", { cookie: ownerCookie })).json,
    );
    const staffBEscalations = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=task.escalation", { cookie: staffB.cookie })).json,
    );
    const expectedReminder = `task.reminder:${escalationTask.id}:g1`;
    const expectedEscalation = `task.escalation:${escalationTask.id}:g1`;
    check(
      staffAReminders.notices.length === 1 &&
        staffAReminders.notices[0]?.sourceKey === expectedReminder &&
        staffAReminders.notices[0]?.target === `/admin/tasks?task=${escalationTask.id}` &&
        staffAReminders.notices[0]?.severity === "warning",
      `assignee reminder mismatch: ${JSON.stringify(staffAReminders)}`,
    );
    for (const notices of [staffAEsclations, ownerEscalations, staffBEscalations]) {
      check(
        notices.notices.length === 1 &&
          notices.notices[0]?.sourceKey === expectedEscalation &&
          notices.notices[0]?.target === `/admin/tasks?task=${escalationTask.id}` &&
          notices.notices[0]?.severity === "critical" &&
          notices.notices[0]?.accessible === true,
        `escalation notice mismatch: ${JSON.stringify(notices)}`,
      );
    }
    const escalationAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'task.escalated'",
    );
    check(
      escalationAudit.length === 1 &&
        (parseJson(escalationAudit[0]?.change) as { created?: number }).created === 3 &&
        (parseJson(escalationAudit[0]?.change) as { recipients?: number }).recipients === 3,
      `escalation audit mismatch: ${JSON.stringify(escalationAudit)}`,
    );
    pass(
      `M39.B-2 ${dialect}: overdue task sent warning reminder to assignee and critical escalation notice once to each tasks.assign recipient`,
    );

    // Editing due date cancels previous reminder occurrence.
    const createDueEdit = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: "Due edit follow-up",
        assigneeUserId: staffA.id,
        target: contact.id,
        dueAt: Date.now() - 60_000,
        sourceKey: `due-edit-${dialect}`,
        escalationMinutes: 1,
      },
    });
    check(createDueEdit.status === 201, `due edit task create failed: ${createDueEdit.text}`);
    const dueEditTask = taskResponseSchema.parse(createDueEdit.json).task;
    const movedFutureDue = Date.now() + 3 * DAY_MS;
    const moveFuture = await req(base, `/api/v1/tasks/${dueEditTask.id}/assignment`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        userId: staffA.id,
        dueAt: movedFutureDue,
        escalationMinutes: 1,
        reason: "move due date",
      },
    });
    check(moveFuture.status === 200, `move future failed: ${moveFuture.text}`);
    const moved = taskAssignmentResponseSchema.parse(moveFuture.json);
    check(
      moved.version === 2 &&
        moved.task.dueAt === movedFutureDue &&
        moved.task.reminderGeneration === 2,
      `due edit future response mismatch: ${JSON.stringify(moved)}`,
    );
    runWorker();
    const dueEditNoticesAfterFuture = await db.inspector.query<{ source_key: string }>(
      "SELECT source_key FROM notice WHERE source_key LIKE ?",
      [`%${dueEditTask.id}%`],
    );
    check(
      dueEditNoticesAfterFuture.length === 0,
      `old due occurrence fired after due edit: ${JSON.stringify(dueEditNoticesAfterFuture)}`,
    );
    const oldJobs = await db.inspector.query<{ dedupe_key: string; state: string }>(
      "SELECT dedupe_key, state FROM job WHERE dedupe_key LIKE ? ORDER BY dedupe_key",
      [`%${dueEditTask.id}:g1`],
    );
    check(
      oldJobs.length === 2 && oldJobs.every((job) => job.state === "completed"),
      `stale generation jobs not completed without send: ${JSON.stringify(oldJobs)}`,
    );
    const movedPastDue = Date.now() - 120_000;
    const movePast = await req(base, `/api/v1/tasks/${dueEditTask.id}/assignment`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        userId: staffA.id,
        dueAt: movedPastDue,
        escalationMinutes: 1,
        reason: "due now again",
      },
    });
    check(movePast.status === 200, `move past failed: ${movePast.text}`);
    const movedAgain = taskAssignmentResponseSchema.parse(movePast.json);
    check(
      movedAgain.version === 3 &&
        movedAgain.task.dueAt === movedPastDue &&
        movedAgain.task.reminderGeneration === 3,
      `due edit past response mismatch: ${JSON.stringify(movedAgain)}`,
    );
    runWorker();
    const dueEditNotices = await db.inspector.query<{
      recipient_user_id: string;
      source_key: string;
      kind: string;
    }>(
      "SELECT recipient_user_id, source_key, kind FROM notice WHERE source_key LIKE ? ORDER BY kind ASC",
      [`%${dueEditTask.id}%`],
    );
    const reminderRows = dueEditNotices.filter((notice) => notice.kind === "task.reminder");
    const escalationRows = dueEditNotices.filter((notice) => notice.kind === "task.escalation");
    check(
      reminderRows.length === 1 &&
        reminderRows[0]?.recipient_user_id === staffA.id &&
        reminderRows[0]?.source_key === `task.reminder:${dueEditTask.id}:g3` &&
        escalationRows.length === 3 &&
        escalationRows.every(
          (notice) => notice.source_key === `task.escalation:${dueEditTask.id}:g3`,
        ) &&
        dueEditNotices.every(
          (notice) => !notice.source_key.includes(":g1") && !notice.source_key.includes(":g2"),
        ),
      `new due occurrence notices mismatch: ${JSON.stringify(dueEditNotices)}`,
    );
    const dueEditEvents = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'task.assigned' AND aggregate_id = ? ORDER BY stream_sequence",
      [dueEditTask.id],
    );
    check(
      dueEditEvents.length === 3 &&
        dueEditEvents.every(
          (row, index) => (parseJson(row.payload) as { version?: number }).version === index + 1,
        ),
      `due edit task.assigned stream mismatch: ${JSON.stringify(dueEditEvents)}`,
    );
    const dueEditAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'task.assigned' AND target_key = ? ORDER BY at ASC, id ASC",
      [`task:${dueEditTask.id}`],
    );
    check(
      dueEditAudit.length === 2 &&
        (parseJson(dueEditAudit[0]?.change) as { dueAt?: number }).dueAt === movedFutureDue &&
        (parseJson(dueEditAudit[1]?.change) as { revision?: number }).revision === 3,
      `due edit audit mismatch: ${JSON.stringify(dueEditAudit)}`,
    );
    pass(
      `M39.B-3 ${dialect}: editing due date invalidated old generation jobs without sending; new due occurrence delivered only for latest generation with versioned events/history`,
    );

    const audits = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'task.%'",
    );
    for (const row of audits) {
      const serialized = JSON.stringify(parseJson(row.change));
      check(
        !serialized.includes("Recurring follow-up") &&
          !serialized.includes("Escalation follow-up") &&
          !serialized.includes("Due edit follow-up") &&
          !serialized.includes("Recurring Contact"),
        `task audit leaked title/display: ${row.action} ${serialized}`,
      );
    }
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 58, "schema level 58 not recorded");
    pass(`M39.B-4 ${dialect}: task audit rows remain title-free and schema level 58 recorded`);
  } finally {
    await server.stop();
    await db.handle.close();
    await db.inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M39.B checks passed\n");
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
