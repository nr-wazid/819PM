#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  crmContactDetailResponseSchema,
  crmIntakeResponseSchema,
  crmMergeResponseSchema,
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
  process.env.M39A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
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
const workDir = mkdtempSync(join(WORK_DIR, "m39a-"));
const cleanupPaths: string[] = [];
let databaseCounter = 0;

interface DbFixture {
  env: Record<string, string>;
  inspector: Inspector;
  handle: ReturnType<typeof openSqliteDatabase> | ReturnType<typeof openPostgresDatabase>;
  workerArgs: string[];
  workerEnv: Record<string, string>;
}
async function createDb(dialect: "sqlite" | "postgres", label: string): Promise<DbFixture> {
  databaseCounter += 1;
  if (dialect === "sqlite") {
    const path = join(workDir, `m39a-${label}.sqlite`);
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: sqliteInspector(path),
      handle: openSqliteDatabase(path),
      workerArgs: ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m39a", "--once"],
      workerEnv: { ...STORAGE_ENV },
    };
  }
  const name = `svc_m39a_${label}_${process.pid}_${databaseCounter}`;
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
    workerArgs: ["--dialect=postgres", "--worker-id=w-m39a", "--once"],
    workerEnv: { DATABASE_URL: target, ...STORAGE_ENV },
  };
}

const TITLE = "Private follow-up title";

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect, "main");
  const runWorker = () => {
    const result = spawnSync(process.execPath, [WORKER_CLI, ...db.workerArgs], {
      env: { ...process.env, ...db.workerEnv },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const baseEnv = {
    BETTER_AUTH_SECRET: `m39a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    ...STORAGE_ENV,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const port = await freePort();
  const server = await startServer(
    { ...db.env, ...baseEnv, INSTALL_CLAIM_TOKEN: `m39a-claim-${dialect}-${process.pid}` },
    port,
  );
  const base = server.baseUrl;
  try {
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: `owner-m39a-${dialect}@example.test`,
        credential: PASSWORD,
        claimProof: `m39a-claim-${dialect}-${process.pid}`,
      },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    const _ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: `owner-m39a-${dialect}@example.test`, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    async function makeUser(label: string): Promise<{ id: string; cookie: string }> {
      const signUp = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: {
          email: `${label}-m39a-${dialect}@example.test`,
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

    async function makeRole(name: string, rules: Array<{ ability: string; scope: string }>) {
      const role = await req(base, "/api/v1/roles", {
        method: "POST",
        cookie: ownerCookie,
        body: { name, rules },
      });
      check(role.status === 200, `role ${name} failed: ${role.text}`);
      roleUpsertResponseSchema.parse(role.json);
    }
    async function grant(roleName: string, userId: string, scopeKey = "installation") {
      const result = await req(base, `/api/v1/roles/${roleName}/grants`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId, scopeKey, enabled: true },
      });
      check(result.status === 200, `grant ${roleName} failed: ${result.text}`);
      grantChangeResponseSchema.parse(result.json);
    }
    await makeRole("task_staff", [
      { ability: "tasks.assign", scope: "installation" },
      { ability: "crm.manage", scope: "installation" },
    ]);
    await grant("task_staff", staffA.id);
    await makeRole("task_switch", [{ ability: "crm.manage", scope: "installation" }]);
    await grant("task_switch", staffB.id);

    const ownerRule = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = 'tasks.assign'",
    );
    check(Number(ownerRule[0]?.count) === 1, "owner tasks.assign rule missing");

    const intake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Task Target Contact",
        verifiedSubject: `target-m39a-${dialect}@example.test`,
        channels: [{ kind: "email", value: `target-m39a-${dialect}@example.test` }],
        source: "reception",
        activity: { sourceKey: `m39a-contact-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(intake.status === 201, `contact intake failed: ${intake.text}`);
    const contact = crmIntakeResponseSchema.parse(intake.json).contact;

    const tasksPage = await req(base, "/admin/tasks");
    check(
      tasksPage.status === 200 && tasksPage.text.includes("Tasks"),
      `tasks admin page missing: ${tasksPage.status}`,
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/tasks"),
      "tasks nav link missing from home",
    );

    expectError(await req(base, "/api/v1/tasks"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/tasks", { cookie: staffB.cookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/tasks", {
        method: "POST",
        cookie: staffB.cookie,
        body: {
          title: TITLE,
          assigneeUserId: staffA.id,
          target: contact.id,
          sourceKey: `forbidden-${dialect}`,
        },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/tasks", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          title: TITLE,
          assigneeUserId: staffA.id,
          target: "missing-contact",
          sourceKey: `missing-target-${dialect}`,
        },
      }),
      404,
      "TASK_TARGET_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/tasks", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          title: TITLE,
          assigneeUserId: "missing-user",
          target: contact.id,
          sourceKey: `missing-user-${dialect}`,
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    // M39-2: assignment to someone outside the target's branch is rejected without a task.
    await makeRole("task_switch", [{ ability: "tasks.assign", scope: "installation" }]);
    expectError(
      await req(base, "/api/v1/tasks", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          title: TITLE,
          assigneeUserId: staffB.id,
          target: contact.id,
          sourceKey: `outside-${dialect}`,
        },
      }),
      403,
      "TASK_ASSIGNEE_FORBIDDEN",
    );
    const noTaskRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM task",
    );
    check(Number(noTaskRows[0]?.count) === 0, "rejected assignment created a task");
    pass(
      `M39.A-1 ${dialect}: task authorization, target validation, outside-branch assignment rejection and admin link verified`,
    );

    // M39-1: completed follow-up disappears from overdue and appears once on the timeline.
    const now = Date.now();
    const pastDue = now - 60_000;
    const createTask1 = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: TITLE,
        assigneeUserId: staffA.id,
        target: contact.id,
        dueAt: pastDue,
        priority: 4,
        sourceKey: `overdue-${dialect}`,
        reason: "initial follow-up",
      },
    });
    check(createTask1.status === 201, `task create failed: ${createTask1.text}`);
    const task1 = taskResponseSchema.parse(createTask1.json).task;
    check(
      task1.state === "open" &&
        task1.assigneeUserId === staffA.id &&
        task1.target === contact.id &&
        task1.dueAt === pastDue &&
        task1.priority === 4 &&
        task1.overdue === true &&
        task1.revision === 1 &&
        task1.reminderGeneration === 1,
      `created task mismatch: ${JSON.stringify(task1)}`,
    );
    const replayCreate = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: TITLE,
        assigneeUserId: staffA.id,
        target: contact.id,
        dueAt: pastDue,
        priority: 4,
        sourceKey: `overdue-${dialect}`,
        reason: "initial follow-up",
      },
    });
    check(replayCreate.status === 200, `task replay failed: ${replayCreate.text}`);
    check(
      taskResponseSchema.parse(replayCreate.json).task.id === task1.id,
      "task source-key replay changed task id",
    );
    const replayCounts = await db.inspector.query<{
      tasks: number | string;
      changes: number | string;
      jobs: number | string;
      events: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM task) AS tasks, (SELECT COUNT(*) FROM task_change) AS changes, (SELECT COUNT(*) FROM job WHERE kind = 'task.remind') AS jobs, (SELECT COUNT(*) FROM outbox WHERE event_type = 'task.assigned') AS events",
    );
    check(
      Number(replayCounts[0]?.tasks) === 1 &&
        Number(replayCounts[0]?.changes) === 1 &&
        Number(replayCounts[0]?.jobs) === 1 &&
        Number(replayCounts[0]?.events) === 1,
      `task replay duplicated state: ${JSON.stringify(replayCounts)}`,
    );

    const myTasks = taskListResponseSchema.parse(
      (await req(base, "/api/v1/tasks?assignee=me&overdue=true", { cookie: staffA.cookie })).json,
    );
    check(
      myTasks.tasks.length === 1 &&
        myTasks.tasks[0]?.id === task1.id &&
        myTasks.tasks[0]?.overdue === true,
      "my overdue list mismatch",
    );
    const ownerTeam = taskListResponseSchema.parse(
      (await req(base, `/api/v1/tasks?assignee=all&target=${contact.id}`, { cookie: ownerCookie }))
        .json,
    );
    check(
      ownerTeam.tasks.some((entry) => entry.id === task1.id),
      "owner team filter missing task",
    );

    const detailBefore = taskDetailResponseSchema.parse(
      (await req(base, `/api/v1/tasks/${task1.id}`, { cookie: staffA.cookie })).json,
    );
    check(
      detailBefore.changes.length === 1 &&
        detailBefore.changes[0]?.seq === 1 &&
        detailBefore.changes[0]?.kind === "created" &&
        detailBefore.changes[0]?.reason === "initial follow-up",
      "task creation change missing",
    );

    const completeTask1 = await req(base, `/api/v1/tasks/${task1.id}/state`, {
      method: "POST",
      cookie: staffA.cookie,
      body: { state: "done", reason: "follow-up completed" },
    });
    check(completeTask1.status === 200, `complete failed: ${completeTask1.text}`);
    const doneTask1 = taskStateResponseSchema.parse(completeTask1.json);
    check(
      doneTask1.version === 2 &&
        doneTask1.task.state === "done" &&
        doneTask1.task.overdue === false &&
        doneTask1.task.reminderGeneration === 2,
      `completed task mismatch: ${JSON.stringify(doneTask1)}`,
    );
    const overdueAfter = taskListResponseSchema.parse(
      (await req(base, "/api/v1/tasks?assignee=me&overdue=true", { cookie: staffA.cookie })).json,
    );
    check(overdueAfter.tasks.length === 0, "completed task stayed overdue");
    const doneList = taskListResponseSchema.parse(
      (
        await req(base, `/api/v1/tasks?assignee=me&state=done&target=${contact.id}`, {
          cookie: staffA.cookie,
        })
      ).json,
    );
    check(
      doneList.tasks.length === 1 && doneList.tasks[0]?.overdue === false,
      "completed task filter mismatch",
    );
    const timeline1 = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${contact.id}`, { cookie: ownerCookie })).json,
    );
    const completionActivities = timeline1.activities.filter(
      (activity) => activity.sourceKey === `task.completed:${task1.id}`,
    );
    check(
      completionActivities.length === 1 &&
        completionActivities[0]?.kind === "task.completed" &&
        completionActivities[0]?.summary.taskId === task1.id,
      "task completion did not appear once on timeline",
    );
    expectError(
      await req(base, `/api/v1/tasks/${task1.id}/state`, {
        method: "POST",
        cookie: staffA.cookie,
        body: { state: "cancelled" },
      }),
      409,
      "TASK_STATE_CONFLICT",
    );
    expectError(
      await req(base, `/api/v1/tasks/${task1.id}/assignment`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: staffB.id, dueAt: pastDue, reason: "too late" },
      }),
      409,
      "TASK_STATE_CONFLICT",
    );
    const replayComplete = await req(base, `/api/v1/tasks/${task1.id}/state`, {
      method: "POST",
      cookie: staffA.cookie,
      body: { state: "done" },
    });
    check(replayComplete.status === 200, `complete replay failed: ${replayComplete.text}`);
    const timelineAfterReplay = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${contact.id}`, { cookie: ownerCookie })).json,
    );
    check(
      timelineAfterReplay.activities.filter(
        (activity) => activity.sourceKey === `task.completed:${task1.id}`,
      ).length === 1,
      "completion replay duplicated timeline activity",
    );
    pass(
      `M39.A-2 ${dialect}: overdue completion clears overdue, records one timeline activity, history survives replay and invalid transitions fail closed`,
    );

    // M39-3: reassignment supersedes the old reminder so the former assignee gets none.
    const createTask2 = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: "Reassigned follow-up",
        assigneeUserId: staffA.id,
        target: contact.id,
        dueAt: pastDue,
        priority: 2,
        sourceKey: `reassign-${dialect}`,
      },
    });
    check(createTask2.status === 201, `task2 create failed: ${createTask2.text}`);
    const task2 = taskResponseSchema.parse(createTask2.json).task;
    expectError(
      await req(base, `/api/v1/tasks/${task2.id}/assignment`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: staffB.id, dueAt: pastDue, reason: "outside" },
      }),
      403,
      "TASK_ASSIGNEE_FORBIDDEN",
    );
    await makeRole("task_switch", [
      { ability: "tasks.assign", scope: "installation" },
      { ability: "crm.manage", scope: "installation" },
    ]);
    const reassign = await req(base, `/api/v1/tasks/${task2.id}/assignment`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffB.id, dueAt: pastDue, reason: "shift swap" },
    });
    check(reassign.status === 200, `reassign failed: ${reassign.text}`);
    const reassigned = taskAssignmentResponseSchema.parse(reassign.json);
    check(
      reassigned.version === 2 &&
        reassigned.task.assigneeUserId === staffB.id &&
        reassigned.task.reminderGeneration === 2 &&
        reassigned.task.revision === 2,
      `reassigned task mismatch: ${JSON.stringify(reassigned)}`,
    );
    const task2Detail = taskDetailResponseSchema.parse(
      (await req(base, `/api/v1/tasks/${task2.id}`, { cookie: ownerCookie })).json,
    );
    check(
      task2Detail.changes.length === 2 &&
        task2Detail.changes[1]?.seq === 2 &&
        task2Detail.changes[1]?.kind === "reassigned" &&
        task2Detail.changes[1]?.reason === "shift swap" &&
        task2Detail.changes[1]?.change.previousAssigneeUserId === staffA.id &&
        task2Detail.changes[1]?.change.assigneeUserId === staffB.id,
      "reassignment change history mismatch",
    );

    runWorker();

    const staffANotices = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=task.reminder", { cookie: staffA.cookie })).json,
    );
    check(
      staffANotices.notices.length === 0,
      `former assignee received reminder: ${JSON.stringify(staffANotices)}`,
    );
    const staffBNotices = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=task.reminder", { cookie: staffB.cookie })).json,
    );
    check(
      staffBNotices.notices.length === 1 &&
        staffBNotices.notices[0]?.sourceKey === `task.reminder:${task2.id}:g2` &&
        staffBNotices.notices[0]?.target === `/admin/tasks?task=${task2.id}` &&
        staffBNotices.notices[0]?.accessible === true &&
        staffBNotices.notices[0]?.severity === "warning",
      `new assignee reminder mismatch: ${JSON.stringify(staffBNotices)}`,
    );
    const reminderAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'task.reminder_sent'",
    );
    check(
      reminderAudit.length === 1 &&
        (parseJson(reminderAudit[0]?.change) as { assigneeUserId?: string }).assigneeUserId ===
          staffB.id,
      "task reminder audit mismatch",
    );
    const reminderOutbox = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'notice.created' AND CAST(payload AS text) LIKE ?",
      [`%${staffBNotices.notices[0]?.id ?? ""}%`],
    );
    check(Number(reminderOutbox[0]?.count) === 1, "task reminder notice event count mismatch");
    const task2Events = await db.inspector.query<{
      stream_sequence: number | string;
      payload: unknown;
    }>(
      "SELECT stream_sequence, payload FROM outbox WHERE event_type = 'task.assigned' AND aggregate_id = ? ORDER BY stream_sequence",
      [task2.id],
    );
    check(
      task2Events.length === 2 &&
        task2Events.every((row, index) => {
          const payload = parseJson(row.payload) as Record<string, unknown>;
          return (
            Number(row.stream_sequence) === index + 1 &&
            Object.keys(payload).sort().join(",") === "taskId,version" &&
            payload.version === index + 1
          );
        }),
      `task.assigned event stream mismatch: ${JSON.stringify(task2Events)}`,
    );
    pass(
      `M39.A-3 ${dialect}: reassignment superseded reminder, new assignee received notice and outbox task.assigned versioned`,
    );

    // Reopening increments reminder generation and schedules a fresh reminder.
    const reopen = await req(base, `/api/v1/tasks/${task1.id}/state`, {
      method: "POST",
      cookie: staffA.cookie,
      body: { state: "open", reason: "customer replied" },
    });
    check(reopen.status === 200, `reopen failed: ${reopen.text}`);
    const reopened = taskStateResponseSchema.parse(reopen.json);
    check(
      reopened.version === 3 &&
        reopened.task.state === "open" &&
        reopened.task.reminderGeneration === 3 &&
        reopened.task.overdue === true,
      `reopened task mismatch: ${JSON.stringify(reopened)}`,
    );

    // Complete task2 as staffB; completion stays idempotent and history preserved after merge.
    const completeTask2 = await req(base, `/api/v1/tasks/${task2.id}/state`, {
      method: "POST",
      cookie: staffB.cookie,
      body: { state: "done", reason: "done by new assignee" },
    });
    check(completeTask2.status === 200, `task2 complete failed: ${completeTask2.text}`);
    const task2Done = taskStateResponseSchema.parse(completeTask2.json);
    check(task2Done.task.state === "done", "task2 not done");

    const intake2 = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Archived Target",
        verifiedSubject: `archive-m39a-${dialect}@example.test`,
        channels: [{ kind: "email", value: `archive-m39a-${dialect}@example.test` }],
        source: "reception",
        activity: { sourceKey: `m39a-archive-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(intake2.status === 201, `second contact failed: ${intake2.text}`);
    const archiveContact = crmIntakeResponseSchema.parse(intake2.json).contact;
    const createTask3 = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: "Archived-target follow-up",
        assigneeUserId: staffA.id,
        target: archiveContact.id,
        priority: 1,
        sourceKey: `archive-task-${dialect}`,
      },
    });
    check(createTask3.status === 201, `task3 create failed: ${createTask3.text}`);
    const task3 = taskResponseSchema.parse(createTask3.json).task;
    const completeTask3 = await req(base, `/api/v1/tasks/${task3.id}/state`, {
      method: "POST",
      cookie: ownerCookie,
      body: { state: "done" },
    });
    check(completeTask3.status === 200, `task3 complete failed: ${completeTask3.text}`);
    const merge = await req(base, `/api/v1/contacts/${contact.id}/merge`, {
      method: "POST",
      cookie: ownerCookie,
      body: { sourceId: archiveContact.id, sourceVersion: 1, choices: {} },
    });
    check(merge.status === 200, `merge failed: ${merge.text}`);
    crmMergeResponseSchema.parse(merge.json);
    const archivedTaskDetail = taskDetailResponseSchema.parse(
      (await req(base, `/api/v1/tasks/${task3.id}`, { cookie: ownerCookie })).json,
    );
    check(
      archivedTaskDetail.task.state === "done" &&
        archivedTaskDetail.changes.length === 2 &&
        archivedTaskDetail.changes[1]?.kind === "completed",
      "completed task history not preserved after target merge",
    );

    runWorker();
    const staffAFinal = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=task.reminder", { cookie: staffA.cookie })).json,
    );
    check(
      staffAFinal.notices.length === 1 &&
        staffAFinal.notices[0]?.sourceKey === `task.reminder:${task1.id}:g3`,
      `reopened reminder mismatch: ${JSON.stringify(staffAFinal)}`,
    );

    const allAudits = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'task.%'",
    );
    check(allAudits.length >= 6, "task audit rows missing");
    for (const row of allAudits) {
      const serialized = JSON.stringify(parseJson(row.change));
      check(
        !serialized.includes(TITLE) &&
          !serialized.includes("Reassigned follow-up") &&
          !serialized.includes("Task Target Contact"),
        `task audit leaked title or target display: ${row.action} ${serialized}`,
      );
    }
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 91, "schema level 91 not recorded");
    pass(
      `M39.A-4 ${dialect}: reopen incremented generation, reminder delivered once with no title leak, merged-target history preserved and schema level 91 recorded`,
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
  process.stdout.write("M39.A checks passed\n");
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
