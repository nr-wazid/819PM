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
  documentChecklistCreateResponseSchema,
  orderFollowUpMutationResponseSchema,
  orderResponseSchema,
  portalDocumentUploadResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};
const PG_ADMIN_URL =
  process.env.M35B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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

async function rawReq(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    bytes?: Uint8Array;
    headers?: Record<string, string>;
    cookie?: string;
  } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.bytes as unknown as BodyInit | undefined,
    redirect: "manual",
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, response, bytes, text };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m35b-"));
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
    const path = join(workDir, `m35b-${databaseCounter}.sqlite`);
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
  const name = `svc_m35b_${process.pid}_${databaseCounter}`;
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
  const runWorker = () => {
    const args =
      dialect === "sqlite"
        ? ["--dialect=sqlite", `--path=${db.env.SQLITE_PATH ?? ""}`, "--worker-id=w-m35b", "--once"]
        : ["--dialect=postgres", "--worker-id=w-m35b", "--once"];
    const result = spawnSync(process.execPath, [WORKER_CLI, ...args], {
      env: { ...process.env, ...db.env, ...STORAGE_ENV },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m35b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m35b-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m35b-${dialect}@example.test`;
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
    const ownerCookie = cookieHeader(ownerSignIn.response);
    async function makeUser(label: string) {
      const email = `${label}-m35b-${dialect}@example.test`;
      const response = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M35B ${label}` },
      });
      check(response.status === 200, `${label} signup failed: ${response.text}`);
      const user = (response.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} id missing`);
      return { id: user.id, email, cookie: cookieHeader(response.response) };
    }
    const staff = await makeUser("staff");
    const customer = await makeUser("customer");
    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "order_ops", rules: [{ ability: "orders.advance", scope: "installation" }] },
    });
    check(role.status === 200, `order role failed: ${role.text}`);
    const grant = await req(base, "/api/v1/roles/order_ops/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staff.id, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `order grant failed: ${grant.text}`);
    const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: customer.id, scopeKey: "self", enabled: true },
    });
    check(portalGrant.status === 200, `portal grant failed: ${portalGrant.text}`);
    const contactRes = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: `Order Client ${dialect}`,
        verifiedSubject: customer.email,
        channels: [{ kind: "email", value: customer.email }],
        source: "reception",
        activity: { sourceKey: `m35b-contact-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(contactRes.status === 201, `contact failed: ${contactRes.text}`);
    const contact = crmIntakeResponseSchema.parse(contactRes.json).contact;
    const inviteRes = await req(base, "/api/v1/portal/links/invites", {
      method: "POST",
      cookie: ownerCookie,
      body: { contactId: contact.id, expiresInMinutes: 60 },
    });
    check(inviteRes.status === 201, `portal invite failed: ${inviteRes.text}`);
    const invite = portalInviteCreateResponseSchema.parse(inviteRes.json);
    const claimRes = await req(base, "/api/v1/portal/links/claim", {
      method: "POST",
      cookie: customer.cookie,
      body: { actionToken: invite.actionToken },
    });
    check(claimRes.status === 201, `portal claim failed: ${claimRes.text}`);
    portalLinkClaimResponseSchema.parse(claimRes.json);
    expectError(await req(base, "/api/v1/orders"), 401, "UNAUTHENTICATED");

    const checklistRes = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contact.id,
        ownerUserId: ownerId,
        dueAt: Date.now() + 24 * 60 * 60_000,
        items: [
          {
            label: "Signed contract",
            required: true,
            allowedTypes: ["application/pdf"],
          },
        ],
      },
    });
    check(checklistRes.status === 201, `checklist failed: ${checklistRes.text}`);
    const checklist = documentChecklistCreateResponseSchema.parse(checklistRes.json).checklist;
    const item = checklist.items[0];
    check(item !== undefined && item.state === "requested", "checklist item missing");

    const orderRes = await req(base, "/api/v1/orders", {
      method: "POST",
      cookie: staff.cookie,
      body: {
        sourceKey: `m35b-order-${dialect}`,
        contactId: contact.id,
        assignedUserId: ownerId,
        agreement: { type: "direct", description: "Collaboration test order" },
        checklistId: checklist.id,
        milestones: [
          { title: "Kickoff", required: true, customerVisible: true },
          { title: "Delivery", required: true, customerVisible: false },
        ],
      },
    });
    check(orderRes.status === 201, `order create failed: ${orderRes.text}`);
    const order = orderResponseSchema.parse(orderRes.json).order;
    check(
      order.assignedUserId === ownerId &&
        order.version === 1 &&
        order.assignments.length === 0 &&
        order.followUps.length === 0 &&
        order.documentReadiness.ready === false &&
        order.documentReadiness.requiredTotal === 1 &&
        order.documentReadiness.acceptedRequired === 0 &&
        order.documentReadiness.blockers.length === 1 &&
        order.documentReadiness.blockers[0]?.label === "Signed contract" &&
        order.documentReadiness.blockers[0]?.state === "requested",
      `initial order readiness mismatch: ${JSON.stringify(order)}`,
    );
    const ordersPage = await req(base, "/admin/orders");
    check(
      ordersPage.status === 200 && ordersPage.text.includes("Service orders"),
      "orders page missing",
    );

    expectError(
      await req(base, `/api/v1/orders/${order.id}/assign`, {
        method: "POST",
        cookie: staff.cookie,
        body: { assigneeUserId: "user_missing_000" },
      }),
      400,
      "INVALID_REQUEST",
    );
    const assignRes = await req(base, `/api/v1/orders/${order.id}/assign`, {
      method: "POST",
      cookie: staff.cookie,
      body: { assigneeUserId: staff.id, reason: "Primary delivery owner" },
    });
    check(assignRes.status === 200, `assign failed: ${assignRes.text}`);
    const assigned = orderResponseSchema.parse(assignRes.json).order;
    check(
      assigned.assignedUserId === staff.id &&
        assigned.version === order.version + 1 &&
        assigned.assignments.length === 1 &&
        assigned.assignments[0]?.fromUserId === ownerId &&
        assigned.assignments[0]?.toUserId === staff.id &&
        assigned.assignments[0]?.reason === "Primary delivery owner" &&
        assigned.assignments[0]?.actorUserId === staff.id,
      `assignment mismatch: ${JSON.stringify(assigned)}`,
    );
    const assignReplay = await req(base, `/api/v1/orders/${order.id}/assign`, {
      method: "POST",
      cookie: staff.cookie,
      body: { assigneeUserId: staff.id, reason: "Duplicate request" },
    });
    check(assignReplay.status === 200, `assign replay failed: ${assignReplay.text}`);
    const assignedReplay = orderResponseSchema.parse(assignReplay.json).order;
    const assignmentAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'order.assigned' AND target_key = ?",
      [`order:${order.id}`],
    );
    check(
      assignedReplay.assignedUserId === staff.id &&
        assignedReplay.version === assigned.version &&
        assignedReplay.assignments.length === 1 &&
        Number(assignmentAudit[0]?.count) === 1,
      `assignment replay changed state: ${JSON.stringify({ assignedReplay, assignmentAudit })}`,
    );
    pass(
      `M35.B-1 ${dialect}: staff assignment moved the order from the owner to the delivery user with one version increment/assignment history row, replayed without another change, and rejected an unknown user`,
    );

    const dueAt = Date.now() + 24 * 60 * 60_000;
    const followUpBody = {
      sourceKey: `m35b-followup-${dialect}`,
      title: "Request signed contract",
      assigneeUserId: staff.id,
      dueAt,
      priority: 2,
      reason: "Needs customer signature",
    };
    const followUpRes = await req(base, `/api/v1/orders/${order.id}/follow-ups`, {
      method: "POST",
      cookie: staff.cookie,
      body: followUpBody,
    });
    check(followUpRes.status === 201, `follow-up create failed: ${followUpRes.text}`);
    const followUpMutation = orderFollowUpMutationResponseSchema.parse(followUpRes.json);
    const followUp = followUpMutation.followUp;
    check(
      followUpMutation.replayed === false &&
        followUp.state === "open" &&
        followUp.title === "Request signed contract" &&
        followUp.assigneeUserId === staff.id &&
        followUp.dueAt === dueAt &&
        followUp.priority === 2 &&
        followUp.taskId !== null &&
        followUpMutation.order.followUps.length === 1,
      `follow-up create mismatch: ${JSON.stringify(followUpMutation)}`,
    );
    const taskRow = await db.inspector.query<{
      id: string;
      title: string;
      assignee_user_id: string;
      target: string;
      state: string;
      source_key: string;
      due_at: number | string;
      priority: number | string;
    }>(
      "SELECT id, title, assignee_user_id, target, state, source_key, due_at, priority FROM task WHERE id = ?",
      [followUp.taskId ?? ""],
    );
    const reminderJobs = await db.inspector.query<{ state: string; dedupe_key: string }>(
      "SELECT state, dedupe_key FROM job WHERE kind = 'task.remind'",
    );
    const followUpAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'order.follow_up_created' AND target_key = ?",
      [`order:${order.id}`],
    );
    check(
      taskRow.length === 1 &&
        taskRow[0]?.title === "Request signed contract" &&
        taskRow[0]?.assignee_user_id === staff.id &&
        taskRow[0]?.target === contact.id &&
        taskRow[0]?.state === "open" &&
        taskRow[0]?.source_key === `order_follow_up:${followUp.id}` &&
        Number(taskRow[0]?.due_at) === dueAt &&
        Number(taskRow[0]?.priority) === 2 &&
        reminderJobs.length === 1 &&
        reminderJobs[0]?.dedupe_key === `task.remind:${followUp.taskId}:g1` &&
        Number(followUpAudit[0]?.count) === 1,
      `follow-up task/reminder mismatch: ${JSON.stringify({ taskRow, reminderJobs, followUpAudit })}`,
    );
    const followUpReplayRes = await req(base, `/api/v1/orders/${order.id}/follow-ups`, {
      method: "POST",
      cookie: staff.cookie,
      body: followUpBody,
    });
    check(followUpReplayRes.status === 200, `follow-up replay failed: ${followUpReplayRes.text}`);
    const followUpReplay = orderFollowUpMutationResponseSchema.parse(followUpReplayRes.json);
    const followUpConflict = await req(base, `/api/v1/orders/${order.id}/follow-ups`, {
      method: "POST",
      cookie: staff.cookie,
      body: { ...followUpBody, title: "Different follow-up" },
    });
    expectError(followUpConflict, 409, "ORDER_FOLLOW_UP_SOURCE_CONFLICT");
    const countsAfterFollowUp = await db.inspector.query<{
      follow_ups: number | string;
      tasks: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM order_follow_up) AS follow_ups, (SELECT COUNT(*) FROM task) AS tasks",
    );
    check(
      followUpReplay.replayed === true &&
        followUpReplay.followUp.id === followUp.id &&
        followUpReplay.followUp.taskId === followUp.taskId &&
        Number(countsAfterFollowUp[0]?.follow_ups) === 1 &&
        Number(countsAfterFollowUp[0]?.tasks) === 1,
      `follow-up replay duplicated rows: ${JSON.stringify({ followUpReplay, countsAfterFollowUp })}`,
    );
    const completeRes = await req(
      base,
      `/api/v1/orders/${order.id}/follow-ups/${followUp.id}/complete`,
      {
        method: "POST",
        cookie: staff.cookie,
        body: { reason: "Contract requested" },
      },
    );
    check(completeRes.status === 200, `follow-up complete failed: ${completeRes.text}`);
    const completed = orderFollowUpMutationResponseSchema.parse(completeRes.json);
    const taskAfterComplete = await db.inspector.query<{ state: string }>(
      "SELECT state FROM task WHERE id = ?",
      [followUp.taskId ?? ""],
    );
    const completeAuditCounts = await db.inspector.query<{
      completed: number | string;
      task_changed: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM audit WHERE action = 'order.follow_up_completed' AND target_key = ?) AS completed, (SELECT COUNT(*) FROM audit WHERE action = 'task.state_changed' AND target_key = ?) AS task_changed",
      [`order:${order.id}`, `task:${followUp.taskId ?? ""}`],
    );
    check(
      completed.replayed === false &&
        completed.followUp.state === "done" &&
        completed.order.followUps[0]?.state === "done" &&
        taskAfterComplete[0]?.state === "done" &&
        Number(completeAuditCounts[0]?.completed) === 1 &&
        Number(completeAuditCounts[0]?.task_changed) === 1,
      `follow-up completion mismatch: ${JSON.stringify({
        completed,
        taskAfterComplete,
        completeAuditCounts,
      })}`,
    );
    const completeReplay = await req(
      base,
      `/api/v1/orders/${order.id}/follow-ups/${followUp.id}/complete`,
      {
        method: "POST",
        cookie: staff.cookie,
        body: {},
      },
    );
    check(
      completeReplay.status === 200,
      `follow-up complete replay failed: ${completeReplay.text}`,
    );
    const completedReplay = orderFollowUpMutationResponseSchema.parse(completeReplay.json);
    const completeAuditAfterReplay = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'order.follow_up_completed' AND target_key = ?",
      [`order:${order.id}`],
    );
    check(
      completedReplay.replayed === true &&
        completedReplay.followUp.id === followUp.id &&
        Number(completeAuditAfterReplay[0]?.count) === 1,
      `follow-up completion replay duplicated audit: ${JSON.stringify(completedReplay)}`,
    );
    pass(
      `M35.B-2 ${dialect}: a follow-up created one linked M39 task and reminder job, replayed idempotently, rejected source conflicts, and completion closed both follow-up and task exactly once`,
    );

    const uploadUrl = `/api/v1/portal/document-items/${item.id}/versions`;
    const pdfV1 = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Dialect (${dialect}-m35b-v1) >>\nendobj\n%%EOF\n`,
    );
    const uploadV1 = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customer.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("signed-contract-v1.pdf"),
      },
      bytes: pdfV1,
    });
    check(uploadV1.status === 201, `contract v1 upload failed: ${uploadV1.text}`);
    const parsedV1 = portalDocumentUploadResponseSchema.parse(uploadV1.json);
    const version1 = parsedV1.version;
    runWorker();
    const orderAfterUpload = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${order.id}`, { cookie: staff.cookie })).json,
    ).order;
    check(
      orderAfterUpload.documentReadiness.ready === false &&
        orderAfterUpload.documentReadiness.blockers[0]?.state === "ready_for_review" &&
        orderAfterUpload.documentReadiness.acceptedRequired === 0,
      `readiness after upload/scan mismatch: ${JSON.stringify(orderAfterUpload.documentReadiness)}`,
    );
    const rejectRes = await req(base, `/api/v1/document-versions/${version1.id}/review`, {
      method: "POST",
      cookie: ownerCookie,
      body: { decision: "needs_changes", reason: "Please sign page 2" },
    });
    check(rejectRes.status === 200, `contract rejection failed: ${rejectRes.text}`);
    const orderAfterReject = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${order.id}`, { cookie: staff.cookie })).json,
    ).order;
    check(
      orderAfterReject.documentReadiness.ready === false &&
        orderAfterReject.documentReadiness.blockers[0]?.state === "needs_changes" &&
        orderAfterReject.documentReadiness.checklistState === "open",
      `readiness after rejection mismatch: ${JSON.stringify(orderAfterReject.documentReadiness)}`,
    );
    const pdfV2 = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Dialect (${dialect}-m35b-v2) >>\nendobj\n%%EOF\n`,
    );
    const uploadV2 = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customer.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("signed-contract-v2.pdf"),
      },
      bytes: pdfV2,
    });
    check(uploadV2.status === 201, `contract v2 upload failed: ${uploadV2.text}`);
    const parsedV2 = portalDocumentUploadResponseSchema.parse(uploadV2.json);
    const version2 = parsedV2.version;
    check(version2.number === 2, `replacement version number mismatch: ${version2.number}`);
    runWorker();
    const orderAfterReplacementScan = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${order.id}`, { cookie: staff.cookie })).json,
    ).order;
    check(
      orderAfterReplacementScan.documentReadiness.ready === false &&
        orderAfterReplacementScan.documentReadiness.blockers[0]?.state === "ready_for_review",
      `readiness after replacement scan mismatch: ${JSON.stringify(orderAfterReplacementScan.documentReadiness)}`,
    );
    const acceptRes = await req(base, `/api/v1/document-versions/${version2.id}/review`, {
      method: "POST",
      cookie: ownerCookie,
      body: { decision: "accept" },
    });
    check(acceptRes.status === 200, `contract acceptance failed: ${acceptRes.text}`);
    const orderAfterAccept = orderResponseSchema.parse(
      (await req(base, `/api/v1/orders/${order.id}`, { cookie: staff.cookie })).json,
    ).order;
    check(
      orderAfterAccept.documentReadiness.ready === true &&
        orderAfterAccept.documentReadiness.checklistState === "completed" &&
        orderAfterAccept.documentReadiness.requiredTotal === 1 &&
        orderAfterAccept.documentReadiness.acceptedRequired === 1 &&
        orderAfterAccept.documentReadiness.blockers.length === 0 &&
        orderAfterAccept.version === assigned.version,
      `readiness after accepted replacement mismatch: ${JSON.stringify(orderAfterAccept.documentReadiness)}`,
    );
    pass(
      `M35.B-3 ${dialect}: order readiness moved requested -> ready_for_review -> needs_changes -> ready_for_review -> ready with zero blockers only after the replacement document was accepted`,
    );

    const counts = await db.inspector.query<{
      assignments: number | string;
      follow_ups: number | string;
      tasks: number | string;
      versions: number | string;
      accepted_items: number | string;
      completed_checklists: number | string;
      reminders: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM order_assignment) AS assignments, (SELECT COUNT(*) FROM order_follow_up) AS follow_ups, (SELECT COUNT(*) FROM task) AS tasks, (SELECT COUNT(*) FROM document_version) AS versions, (SELECT COUNT(*) FROM document_item WHERE state = 'accepted') AS accepted_items, (SELECT COUNT(*) FROM document_checklist WHERE state = 'completed') AS completed_checklists, (SELECT COUNT(*) FROM job WHERE kind = 'task.remind') AS reminders, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    const followUpAuditRows = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'order.follow_up_created'",
    );
    const auditText = followUpAuditRows
      .map((row) => JSON.stringify(parseJson(row.change)))
      .join(" ");
    check(
      Number(counts[0]?.assignments) === 1 &&
        Number(counts[0]?.follow_ups) === 1 &&
        Number(counts[0]?.tasks) === 1 &&
        Number(counts[0]?.versions) === 2 &&
        Number(counts[0]?.accepted_items) === 1 &&
        Number(counts[0]?.completed_checklists) === 1 &&
        Number(counts[0]?.reminders) === 1 &&
        Number(counts[0]?.schema_level) === 89 &&
        !auditText.includes(customer.email),
      `M35.B persistence invariants mismatch: ${JSON.stringify(counts)}`,
    );
    pass(
      `M35.B-4 ${dialect}: 1 assignment, 1 follow-up, 1 linked task/reminder, 2 document versions and 1 accepted item completed the checklist at schema 89 with no customer email in follow-up audit`,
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
  process.stdout.write("M35.B checks passed\n");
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
