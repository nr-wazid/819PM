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
  documentChecklistResponseSchema,
  documentGrantCreateResponseSchema,
  documentGrantRevokeResponseSchema,
  documentReminderMutationResponseSchema,
  documentReminderResponseSchema,
  documentVersionReviewResponseSchema,
  portalDocumentUploadResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalSharedDocumentsResponseSchema,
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
  process.env.M38B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && a.every((value, index) => value === b[index]);
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m38b-"));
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
    const path = join(workDir, `m38b-${databaseCounter}.sqlite`);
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
  const name = `svc_m38b_${process.pid}_${databaseCounter}`;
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
        ? ["--dialect=sqlite", `--path=${db.env.SQLITE_PATH ?? ""}`, "--worker-id=w-m38b", "--once"]
        : ["--dialect=postgres", "--worker-id=w-m38b", "--once"];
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
    BETTER_AUTH_SECRET: `m38b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m38b-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m38b-${dialect}@example.test`;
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
      const email = `${label}-m38b-${dialect}@example.test`;
      const response = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M38B ${label}` },
      });
      check(response.status === 200, `${label} signup failed: ${response.text}`);
      const user = (response.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} id missing`);
      const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: user.id, scopeKey: "self", enabled: true },
      });
      check(portalGrant.status === 200, `${label} portal grant failed: ${portalGrant.text}`);
      return { id: user.id, email, cookie: cookieHeader(response.response) };
    }
    const customerA = await makeUser("owner-client");
    const customerC = await makeUser("shared-recipient");
    async function intake(label: string, user: { email: string }) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Document Client ${label} ${dialect}`,
          verifiedSubject: user.email,
          channels: [{ kind: "email", value: user.email }],
          source: "reception",
          activity: { sourceKey: `m38b-contact-${label}-${dialect}`, kind: "phone_enquiry" },
        },
      });
      check(response.status === 201, `contact ${label} failed: ${response.text}`);
      return crmIntakeResponseSchema.parse(response.json).contact;
    }
    const contactA = await intake("A", customerA);
    const contactC = await intake("C", customerC);
    async function linkPortal(contactId: string, customer: { cookie: string }) {
      const inviteRes = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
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
    }
    await linkPortal(contactA.id, customerA);
    await linkPortal(contactC.id, customerC);

    const checklistRes = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contactA.id,
        ownerUserId: ownerId,
        dueAt: Date.now() + 60_000,
        items: [{ label: "Signed agreement", required: true, allowedTypes: ["application/pdf"] }],
      },
    });
    check(checklistRes.status === 201, `checklist failed: ${checklistRes.text}`);
    const checklist = documentChecklistCreateResponseSchema.parse(checklistRes.json).checklist;
    const item = checklist.items[0];
    check(
      checklist.state === "open" &&
        checklist.reminders.length === 0 &&
        checklist.grants.length === 0 &&
        item !== undefined &&
        item.state === "requested",
      `initial checklist mismatch: ${JSON.stringify(checklist)}`,
    );
    const adminPage = await req(base, "/admin/documents");
    const portalPage = await req(base, "/portal/documents");
    check(
      adminPage.status === 200 &&
        adminPage.text.includes("Documents and checklists") &&
        portalPage.status === 200 &&
        portalPage.text.includes("Document checklist"),
      "document pages missing",
    );

    const scheduledFor = Date.now() + 1500;
    const reminderBody = {
      sourceKey: `m38b-reminder1-${dialect}`,
      scheduledFor,
      note: "Agreement deadline approaching",
    };
    const reminder1Res = await req(base, `/api/v1/document-checklists/${checklist.id}/reminders`, {
      method: "POST",
      cookie: ownerCookie,
      body: reminderBody,
    });
    check(reminder1Res.status === 201, `reminder1 failed: ${reminder1Res.text}`);
    const reminder1 = documentReminderMutationResponseSchema.parse(reminder1Res.json);
    check(
      reminder1.replayed === false &&
        reminder1.reminder.state === "scheduled" &&
        reminder1.reminder.scheduledFor === scheduledFor &&
        reminder1.reminder.note === "Agreement deadline approaching" &&
        reminder1.checklist.reminders.length === 1,
      `reminder1 mismatch: ${JSON.stringify(reminder1)}`,
    );
    const reminder1ReplayRes = await req(
      base,
      `/api/v1/document-checklists/${checklist.id}/reminders`,
      { method: "POST", cookie: ownerCookie, body: reminderBody },
    );
    check(reminder1ReplayRes.status === 200, `reminder replay failed: ${reminder1ReplayRes.text}`);
    const reminder1Replay = documentReminderMutationResponseSchema.parse(reminder1ReplayRes.json);
    expectError(
      await req(base, `/api/v1/document-checklists/${checklist.id}/reminders`, {
        method: "POST",
        cookie: ownerCookie,
        body: { ...reminderBody, note: "Different" },
      }),
      409,
      "DOCUMENT_REMINDER_SOURCE_CONFLICT",
    );
    const reminderJobs = await db.inspector.query<{ state: string; dedupe_key: string }>(
      "SELECT state, dedupe_key FROM job WHERE kind = 'document.remind' ORDER BY dedupe_key ASC",
    );
    check(
      reminder1Replay.replayed === true &&
        reminder1Replay.reminder.id === reminder1.reminder.id &&
        reminderJobs.length === 1 &&
        reminderJobs[0]?.dedupe_key === `document.remind:${reminder1.reminder.id}` &&
        reminderJobs[0]?.state === "pending",
      `reminder replay/job mismatch: ${JSON.stringify({ reminder1Replay, reminderJobs })}`,
    );
    const reminder2Res = await req(base, `/api/v1/document-checklists/${checklist.id}/reminders`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceKey: `m38b-reminder2-${dialect}`,
        scheduledFor: Date.now() + 86_400_000,
        note: "Later follow-up",
      },
    });
    check(reminder2Res.status === 201, `reminder2 failed: ${reminder2Res.text}`);
    const reminder2 = documentReminderMutationResponseSchema.parse(reminder2Res.json);
    const cancelRes = await req(
      base,
      `/api/v1/document-checklists/${checklist.id}/reminders/${reminder2.reminder.id}/cancel`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(cancelRes.status === 200, `reminder cancel failed: ${cancelRes.text}`);
    const cancelled = documentReminderResponseSchema.parse(cancelRes.json);
    const cancelReplayRes = await req(
      base,
      `/api/v1/document-checklists/${checklist.id}/reminders/${reminder2.reminder.id}/cancel`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    const cancelReplay = documentReminderResponseSchema.parse(cancelReplayRes.json);
    check(
      cancelled.replayed === false &&
        cancelled.reminder.state === "cancelled" &&
        cancelReplay.replayed === true &&
        cancelReplay.reminder.id === reminder2.reminder.id,
      `reminder cancellation mismatch: ${JSON.stringify({ cancelled, cancelReplay })}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 1700));
    runWorker();
    const checklistAfterReminder = documentChecklistResponseSchema.parse(
      (
        await req(base, `/api/v1/document-checklists/${checklist.id}`, {
          cookie: ownerCookie,
        })
      ).json,
    ).checklist;
    const sentReminder = checklistAfterReminder.reminders.find(
      (reminder) => reminder.id === reminder1.reminder.id,
    );
    const cancelledReminder = checklistAfterReminder.reminders.find(
      (reminder) => reminder.id === reminder2.reminder.id,
    );
    const reminderNotices = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM notice WHERE kind = 'business.document_due'",
    );
    const reminderAudit = await db.inspector.query<{
      scheduled: number | string;
      sent: number | string;
      cancelled: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM audit WHERE action = 'document.reminder_scheduled' AND target_key = ?) AS scheduled, (SELECT COUNT(*) FROM audit WHERE action = 'document.reminder_sent' AND target_key = ?) AS sent, (SELECT COUNT(*) FROM audit WHERE action = 'document.reminder_cancelled' AND target_key = ?) AS cancelled",
      [
        `document_checklist:${checklist.id}`,
        `document_checklist:${checklist.id}`,
        `document_checklist:${checklist.id}`,
      ],
    );
    expectError(
      await req(
        base,
        `/api/v1/document-checklists/${checklist.id}/reminders/${reminder1.reminder.id}/cancel`,
        { method: "POST", cookie: ownerCookie, body: {} },
      ),
      409,
      "DOCUMENT_REMINDER_STATE_INVALID",
    );
    check(
      sentReminder?.state === "sent" &&
        sentReminder.sentAt !== null &&
        cancelledReminder?.state === "cancelled" &&
        Number(reminderNotices[0]?.count) >= 1 &&
        Number(reminderAudit[0]?.scheduled) === 2 &&
        Number(reminderAudit[0]?.sent) === 1 &&
        Number(reminderAudit[0]?.cancelled) === 1,
      `reminder worker mismatch: ${JSON.stringify({
        sentReminder,
        cancelledReminder,
        reminderNotices,
        reminderAudit,
      })}`,
    );
    pass(
      `M38.B-1 ${dialect}: deadline reminder scheduling was idempotent with one job; cancellation was idempotent; the worker sent the due reminder once (state sent/sentAt, staff business.document_due alert, audit) while the cancelled future reminder stayed silent`,
    );

    const pdfBytes = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Dialect (${dialect}-m38b) >>\nendobj\n%%EOF\n`,
    );
    const uploadRes = await rawReq(base, `/api/v1/portal/document-items/${item.id}/versions`, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("agreement.pdf"),
      },
      bytes: pdfBytes,
    });
    check(uploadRes.status === 201, `upload failed: ${uploadRes.text}`);
    const uploaded = portalDocumentUploadResponseSchema.parse(uploadRes.json);
    runWorker();
    const reviewRes = await req(base, `/api/v1/document-versions/${uploaded.version.id}/review`, {
      method: "POST",
      cookie: ownerCookie,
      body: { decision: "accept" },
    });
    check(reviewRes.status === 200, `review failed: ${reviewRes.text}`);
    const reviewed = documentVersionReviewResponseSchema.parse(reviewRes.json);
    check(
      reviewed.version.state === "accepted" && reviewed.checklistState === "completed",
      `review mismatch: ${JSON.stringify(reviewed)}`,
    );
    expectError(
      await req(base, `/api/v1/document-checklists/${checklist.id}/reminders`, {
        method: "POST",
        cookie: ownerCookie,
        body: { sourceKey: `m38b-closed-${dialect}`, scheduledFor: Date.now() + 60_000 },
      }),
      409,
      "DOCUMENT_REMINDER_STATE_INVALID",
    );

    const versionId = uploaded.version.id;
    const sharedBefore = portalSharedDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/shared-documents", { cookie: customerC.cookie })).json,
    ).documents;
    const downloadBefore = await rawReq(
      base,
      `/api/v1/portal/document-versions/${versionId}/download`,
      { cookie: customerC.cookie },
    );
    check(
      sharedBefore.length === 0,
      `unexpected pre-grant shared docs: ${JSON.stringify(sharedBefore)}`,
    );
    expectError(downloadBefore, 404, "DOCUMENT_VERSION_NOT_FOUND");
    const ownNoGrant = await rawReq(
      base,
      `/api/v1/portal/document-versions/${versionId}/download`,
      { cookie: customerA.cookie },
    );
    expectError(ownNoGrant, 403, "DOCUMENT_GRANT_REQUIRED");

    const grant1Res = await req(base, `/api/v1/document-versions/${versionId}/grants`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        subject: `contact:${contactC.id}`,
        expiresAt: Date.now() + 60 * 60_000,
        scope: "download",
        note: "For external adviser",
      },
    });
    check(grant1Res.status === 201, `shared grant failed: ${grant1Res.text}`);
    const grant1 = documentGrantCreateResponseSchema.parse(grant1Res.json).grant;
    check(
      grant1.subject === `contact:${contactC.id}` &&
        grant1.scope === "download" &&
        grant1.note === "For external adviser" &&
        grant1.revokedAt === null,
      `shared grant mismatch: ${JSON.stringify(grant1)}`,
    );
    const sharedActive = portalSharedDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/shared-documents", { cookie: customerC.cookie })).json,
    ).documents;
    const sharedDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${versionId}/download`,
      { cookie: customerC.cookie },
    );
    check(
      sharedActive.length === 1 &&
        sharedActive[0]?.grantId === grant1.id &&
        sharedActive[0]?.versionId === versionId &&
        sharedActive[0]?.itemLabel === "Signed agreement" &&
        sharedActive[0]?.canDownload === true &&
        sharedActive[0]?.grant.note === "For external adviser" &&
        sharedActive[0]?.grant.scope === "download" &&
        sharedDownload.status === 200 &&
        bytesEqual(sharedDownload.bytes, pdfBytes) &&
        (sharedDownload.response.headers.get("cache-control") ?? "").includes("private") &&
        (sharedDownload.response.headers.get("content-disposition") ?? "").includes("attachment"),
      `shared active view/download mismatch: ${JSON.stringify({
        sharedActive,
        status: sharedDownload.status,
        text: sharedDownload.text,
      })}`,
    );

    const revokeRes = await req(base, `/api/v1/document-grants/${grant1.id}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(revokeRes.status === 200, `grant revoke failed: ${revokeRes.text}`);
    const revoked = documentGrantRevokeResponseSchema.parse(revokeRes.json).grant;
    const revokedDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${versionId}/download`,
      { cookie: customerC.cookie },
    );
    expectError(revokedDownload, 403, "DOCUMENT_GRANT_REVOKED");
    const sharedAfterRevoke = portalSharedDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/shared-documents", { cookie: customerC.cookie })).json,
    ).documents;
    check(
      revoked.revokedAt !== null &&
        sharedAfterRevoke.length === 1 &&
        sharedAfterRevoke[0]?.canDownload === false &&
        sharedAfterRevoke[0]?.grant.revokedAt !== null,
      `revocation visibility mismatch: ${JSON.stringify({ revoked, sharedAfterRevoke })}`,
    );

    const grant2Res = await req(base, `/api/v1/document-versions/${versionId}/grants`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        subject: `contact:${contactC.id}`,
        expiresAt: Date.now() + 60_000,
        scope: "download",
      },
    });
    check(grant2Res.status === 201, `re-grant failed: ${grant2Res.text}`);
    const grant2 = documentGrantCreateResponseSchema.parse(grant2Res.json).grant;
    const reGrantDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${versionId}/download`,
      { cookie: customerC.cookie },
    );
    check(reGrantDownload.status === 200, `re-granted download failed: ${reGrantDownload.text}`);
    await db.inspector.run("UPDATE document_file_grant SET expires_at = ? WHERE id = ?", [
      Date.now() - 1000,
      grant2.id,
    ]);
    const expiredDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${versionId}/download`,
      { cookie: customerC.cookie },
    );
    expectError(expiredDownload, 403, "DOCUMENT_GRANT_EXPIRED");
    const sharedAfterExpiry = portalSharedDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/shared-documents", { cookie: customerC.cookie })).json,
    ).documents;
    check(
      sharedAfterExpiry.length === 2 &&
        sharedAfterExpiry.every((entry) => entry.canDownload === false) &&
        sharedAfterExpiry.some(
          (entry) => entry.grantId === grant2.id && entry.grant.expiresAt <= Date.now(),
        ),
      `expired share visibility mismatch: ${JSON.stringify(sharedAfterExpiry)}`,
    );
    pass(
      `M38.B-2 ${dialect}: cross-contact scoped download sharing stayed hidden before grant, listed and downloaded after grant, returned 403 DOCUMENT_GRANT_REVOKED on the next read after revocation, and returned 403 DOCUMENT_GRANT_EXPIRED after expiry`,
    );

    const counts = await db.inspector.query<{
      checklists: number | string;
      items: number | string;
      versions: number | string;
      grants: number | string;
      reminders: number | string;
      sent_reminders: number | string;
      cancelled_reminders: number | string;
      notices: number | string;
      downloads: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM document_checklist) AS checklists, (SELECT COUNT(*) FROM document_item) AS items, (SELECT COUNT(*) FROM document_version) AS versions, (SELECT COUNT(*) FROM document_file_grant) AS grants, (SELECT COUNT(*) FROM document_reminder) AS reminders, (SELECT COUNT(*) FROM document_reminder WHERE state = 'sent') AS sent_reminders, (SELECT COUNT(*) FROM document_reminder WHERE state = 'cancelled') AS cancelled_reminders, (SELECT COUNT(*) FROM notice WHERE kind = 'business.document_due') AS notices, (SELECT COUNT(*) FROM audit WHERE action = 'document.version_downloaded') AS downloads, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    const auditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'document.%'",
    );
    const actionCounts = new Map<string, number>();
    for (const row of auditRows)
      actionCounts.set(row.action, (actionCounts.get(row.action) ?? 0) + 1);
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      Number(counts[0]?.checklists) === 1 &&
        Number(counts[0]?.items) === 1 &&
        Number(counts[0]?.versions) === 1 &&
        Number(counts[0]?.grants) === 2 &&
        Number(counts[0]?.reminders) === 2 &&
        Number(counts[0]?.sent_reminders) === 1 &&
        Number(counts[0]?.cancelled_reminders) === 1 &&
        Number(counts[0]?.notices) >= 1 &&
        Number(counts[0]?.downloads) === 2 &&
        Number(counts[0]?.schema_level) === 82 &&
        actionCounts.get("document.reminder_scheduled") === 2 &&
        actionCounts.get("document.reminder_sent") === 1 &&
        actionCounts.get("document.reminder_cancelled") === 1 &&
        actionCounts.get("document.grant_created") === 2 &&
        actionCounts.get("document.grant_revoked") === 1 &&
        !auditText.includes("For external adviser") &&
        !auditText.includes("agreement.pdf") &&
        !auditText.includes(customerA.email) &&
        !auditText.includes(customerC.email),
      `M38.B persistence/redaction mismatch: ${JSON.stringify({
        counts,
        actionCounts: Object.fromEntries(actionCounts),
      })}`,
    );
    pass(
      `M38.B-3 ${dialect}: 1 checklist/item/version, 2 scoped grants, 2 reminders and 2 portal downloads persisted at schema 82 with audit redaction; revoked grant stayed revoked across subsequent reads`,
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
  process.stdout.write("M38.B checks passed\n");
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
