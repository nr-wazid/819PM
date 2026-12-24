#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  bookingConfirmResponseSchema,
  bookingDetailResponseSchema,
  bookingHoldCreateResponseSchema,
  catalogAvailabilityResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  formCreateResponseSchema,
  formPublishResponseSchema,
  formSubmissionReceiptSchema,
  hoursConfigResponseSchema,
  hoursUpdateResponseSchema,
  locationResponseSchema,
  noticeListResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
  taskResponseSchema,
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
  process.env.M13C56B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function _expectError(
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
const workDir = mkdtempSync(join(WORK_DIR, "m13c56b-"));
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
    const path = join(workDir, `m13c56b-${databaseCounter}.sqlite`);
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
  const name = `svc_m13c56b_${process.pid}_${databaseCounter}`;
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
        ? ["--dialect=sqlite", `--path=${db.env.SQLITE_PATH ?? ""}`, "--worker-id=w-m13c", "--once"]
        : ["--dialect=postgres", "--worker-id=w-m13c", "--once"];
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
    BETTER_AUTH_SECRET: `m13c56b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m13c56b-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m13c56b-${dialect}@example.test`;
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
      body: {
        email: `norole-m13c56b-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Role",
      },
    });
    check(noRoleSignUp.status === 200, `no-role signup failed: ${noRoleSignUp.text}`);
    const noRoleCookie = cookieHeader(noRoleSignUp.response);
    const businessPage = await req(base, "/admin/business");
    check(businessPage.status === 200, "business admin page missing");
    const noticesPage = await req(base, "/notices");
    check(noticesPage.status === 200, "notices page missing");

    // Fixture: business, location/hours, service/offering, resources and two confirmed appointments.
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Conflict Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Conflict Studio",
            zone: "UTC",
            address: { line1: "1 Main", city: "Metro" },
          },
        })
      ).json,
    ).location;
    const openWeek = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "09:00", end: "17:00" }],
    }));
    const initialHours = await req(base, `/api/v1/locations/${location.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week: openWeek, exceptions: [], zone: "UTC" },
    });
    check(initialHours.status === 200, `hours initial failed: ${initialHours.text}`);
    const initialSaved = hoursUpdateResponseSchema.parse(initialHours.json);
    check(
      initialSaved.version === 1 && initialSaved.conflicts.length === 0,
      "initial hours mismatch",
    );
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Consults", position: 1 },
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
            title: "Consultation",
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
    const staff = await createResource("staff", "Practitioner");
    const room = await createResource("room", "Room");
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
    async function book(label: string, start: number) {
      const holdResponse = await req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `m13c-hold-${label}-${dialect}` },
        body: {
          locationId: location.id,
          serviceId: service.id,
          start,
          contact: {
            display: `Guest ${label}`,
            email: `guest-${label}-m13c-${dialect}@example.test`,
          },
        },
      });
      check(holdResponse.status === 201, `hold ${label} failed: ${holdResponse.text}`);
      const hold = bookingHoldCreateResponseSchema.parse(holdResponse.json);
      const confirm = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
        method: "POST",
        body: { contactProof: hold.ownerKey, termsVersion: 1 },
      });
      check(confirm.status === 201, `confirm ${label} failed: ${confirm.text}`);
      return {
        holdId: hold.hold.id,
        ownerKey: hold.ownerKey,
        bookingId: bookingConfirmResponseSchema.parse(confirm.json).bookingId,
      };
    }
    const booking1 = await book("one", Date.UTC(2027, 2, 5, 10, 0, 0));
    const booking2 = await book("two", Date.UTC(2027, 2, 6, 10, 0, 0));

    // M13.C closure flags existing paid appointments and leaves them confirmed; availability closes.
    const closureSave = await req(base, `/api/v1/locations/${location.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        week: openWeek,
        exceptions: [{ day: "2027-03-05", intervals: [] }],
        zone: "UTC",
      },
    });
    check(closureSave.status === 200, `closure save failed: ${closureSave.text}`);
    const closed = hoursUpdateResponseSchema.parse(closureSave.json);
    check(
      closed.version === 2 &&
        closed.conflicts.length === 1 &&
        closed.conflicts[0]?.kind === "booking_outside_hours" &&
        closed.conflicts[0]?.reference === booking1.bookingId,
      `closure conflicts mismatch: ${JSON.stringify(closed)}`,
    );
    const bookingStatusRows = await db.inspector.query<{ id: string; status: string }>(
      "SELECT id, status FROM booking WHERE id IN (?, ?)",
      [booking1.bookingId, booking2.bookingId],
    );
    check(
      bookingStatusRows.length === 2 &&
        bookingStatusRows.every((row) => row.status === "confirmed"),
      "closure altered confirmed bookings",
    );
    const conflictHistory = await db.inspector.query<{
      booking_id: string;
      action: string;
      detail: unknown;
    }>("SELECT booking_id, action, detail FROM booking_history WHERE action = 'hours_conflict'");
    const historyDetail = parseJson<Record<string, unknown>>(conflictHistory[0]?.detail);
    check(
      conflictHistory.length === 1 &&
        conflictHistory[0]?.booking_id === booking1.bookingId &&
        historyDetail.hoursVersion === 2 &&
        historyDetail.reason === "booking_outside_hours",
      `conflict booking history mismatch: ${JSON.stringify(conflictHistory)}`,
    );
    const conflictAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'hours.conflicts_flagged'",
    );
    check(
      conflictAudit.length === 1 &&
        Number(parseJson<{ conflictCount?: number }>(conflictAudit[0]?.change).conflictCount) === 1,
      "conflict audit mismatch",
    );
    const detailBooking1 = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${booking1.bookingId}`, { cookie: ownerCookie })).json,
    );
    check(
      detailBooking1.booking.status === "confirmed" &&
        detailBooking1.history.some((entry) => entry.action === "hours_conflict"),
      `booking detail conflict history missing: ${JSON.stringify(detailBooking1.history)}`,
    );
    const closedAvailability = catalogAvailabilityResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/public/booking/availability?locationId=${location.id}&serviceId=${service.id}&date=2027-03-05&stepMin=30`,
        )
      ).json,
    );
    const openAvailability = catalogAvailabilityResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/public/booking/availability?locationId=${location.id}&serviceId=${service.id}&date=2027-03-06&stepMin=30`,
        )
      ).json,
    );
    check(
      closedAvailability.slots.length === 0 && openAvailability.slots.length > 0,
      `availability closure mismatch: closed=${closedAvailability.slots.length} open=${openAvailability.slots.length}`,
    );
    const reopenSave = await req(base, `/api/v1/locations/${location.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week: openWeek, exceptions: [], zone: "UTC" },
    });
    const reopened = hoursUpdateResponseSchema.parse(reopenSave.json);
    check(
      reopened.version === 3 && reopened.conflicts.length === 0,
      `reopened hours conflicts mismatch: ${JSON.stringify(reopened)}`,
    );
    const hoursConfig = hoursConfigResponseSchema.parse(
      (await req(base, `/api/v1/locations/${location.id}/hours`, { cookie: ownerCookie })).json,
    );
    check(
      hoursConfig.version === 3 && hoursConfig.exceptions.length === 0,
      "reopen hours not persisted",
    );
    pass(
      `M13.C ${dialect}: closure flagged only the conflicting future paid appointment with booking history/audit, left bookings confirmed, removed closed-date availability and reopened cleanly`,
    );

    // M56.B business alerts: new leads, due tasks and appointment changes; replay leaves counts stable.
    const formCreate = await req(base, "/api/v1/forms", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: "alert_form",
        fields: [
          {
            id: "name",
            key: "name",
            label: "Name",
            type: "short_text",
            required: true,
            stepId: "step-1",
          },
          {
            id: "email",
            key: "email",
            label: "Email",
            type: "email",
            required: true,
            stepId: "step-1",
          },
        ],
        steps: [{ id: "step-1", title: "Contact" }],
      },
    });
    check(formCreate.status === 201, `form create failed: ${formCreate.text}`);
    const form = formCreateResponseSchema.parse(formCreate.json);
    const publish = await req(
      base,
      `/api/v1/forms/${form.form.id}/versions/${form.version.id}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(publish.status === 200, `form publish failed: ${publish.text}`);
    formPublishResponseSchema.parse(publish.json);
    const submissionBody = {
      versionId: form.version.id,
      answers: { name: "Alert Lead", email: `lead-m13c-${dialect}@example.test` },
    };
    const submit = await req(base, "/api/v1/public/forms/alert_form/submissions", {
      method: "POST",
      headers: { "idempotency-key": `m13c-lead-${dialect}` },
      body: submissionBody,
    });
    check(submit.status === 201, `form submit failed: ${submit.text}`);
    const receipt = formSubmissionReceiptSchema.parse(submit.json);
    check(receipt.submissionId !== null, "lead submission id missing");
    const leadRows = await db.inspector.query<{ id: string; contact_id: string }>(
      `SELECT l.id, l.contact_id FROM crm_lead l
       JOIN crm_channel ch ON ch.contact_id = l.contact_id
       WHERE ch.kind = 'email' AND ch.normalized = ?`,
      [`lead-m13c-${dialect}@example.test`],
    );
    check(leadRows.length === 1, `expected one form CRM lead, got ${JSON.stringify(leadRows)}`);
    const leadId = leadRows[0]?.id ?? "";
    const contactId = leadRows[0]?.contact_id ?? "";
    runWorker();
    const ownerLeadNotices = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=business.new_lead", { cookie: ownerCookie })).json,
    );
    const formLeadNotice = ownerLeadNotices.notices.find(
      (notice) => notice.sourceKey === `business.new_lead:${leadId}`,
    );
    const ownerLeadNoticeCount = ownerLeadNotices.notices.length;
    check(
      formLeadNotice !== undefined &&
        formLeadNotice.target === `/admin/crm?lead=${leadId}` &&
        formLeadNotice.accessible === true &&
        formLeadNotice.severity === "info",
      `new lead notice mismatch: ${JSON.stringify(ownerLeadNotices)}`,
    );
    const noRoleLeadNotices = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=business.new_lead", { cookie: noRoleCookie })).json,
    );
    check(noRoleLeadNotices.notices.length === 0, "unentitled user received new lead alert");
    const leadNoticeId = formLeadNotice.id;
    const leadNoticeOutbox = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'notice.created' AND CAST(payload AS text) LIKE ?",
      [`%${leadNoticeId}%`],
    );
    check(Number(leadNoticeOutbox[0]?.count) === 1, "new lead notice outbox not emitted once");
    const retrySubmit = await req(base, "/api/v1/public/forms/alert_form/submissions", {
      method: "POST",
      headers: { "idempotency-key": `m13c-lead-${dialect}` },
      body: submissionBody,
    });
    check(retrySubmit.status === 200, `form retry failed: ${retrySubmit.text}`);
    runWorker();
    const leadNoticesAfterReplay = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=business.new_lead", { cookie: ownerCookie })).json,
    );
    check(
      leadNoticesAfterReplay.notices.length === ownerLeadNoticeCount &&
        leadNoticesAfterReplay.notices.filter(
          (notice) => notice.sourceKey === `business.new_lead:${leadId}`,
        ).length === 1,
      "lead alert replay changed counts",
    );

    const dueAt = Date.now() - 5_000;
    const taskCreate = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: "Follow up Alert Lead",
        assigneeUserId: ownerId,
        target: contactId,
        dueAt,
        priority: 3,
        sourceKey: `m13c-task-${dialect}`,
      },
    });
    check(taskCreate.status === 201, `task create failed: ${taskCreate.text}`);
    const task = taskResponseSchema.parse(taskCreate.json).task;
    runWorker();
    const ownerTaskNotices = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=business.task_due", { cookie: ownerCookie })).json,
    );
    check(
      ownerTaskNotices.notices.length === 1 &&
        ownerTaskNotices.notices[0]?.sourceKey === `business.task_due:${task.id}:${dueAt}` &&
        ownerTaskNotices.notices[0]?.target === `/admin/tasks?task=${task.id}`,
      `task due notice mismatch: ${JSON.stringify(ownerTaskNotices)}`,
    );
    const taskNoticeId = ownerTaskNotices.notices[0]?.id ?? "";
    const taskNoticeOutbox = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'notice.created' AND CAST(payload AS text) LIKE ?",
      [`%${taskNoticeId}%`],
    );
    check(Number(taskNoticeOutbox[0]?.count) === 1, "task due notice outbox duplicated");
    const taskReplay = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: "Follow up Alert Lead",
        assigneeUserId: ownerId,
        target: contactId,
        dueAt,
        priority: 3,
        sourceKey: `m13c-task-${dialect}`,
      },
    });
    check(
      taskReplay.status === 200 || taskReplay.status === 201,
      `task replay failed: ${taskReplay.text}`,
    );
    runWorker();
    const taskNoticesAfter = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=business.task_due", { cookie: ownerCookie })).json,
    );
    check(taskNoticesAfter.notices.length === 1, "task alert replay/reminder changed counts");

    const ownerBookingNoticesBefore = noticeListResponseSchema.parse(
      (
        await req(base, "/api/v1/notices?kind=business.appointment_changed", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      ownerBookingNoticesBefore.notices.length === 2 &&
        ownerBookingNoticesBefore.notices.some(
          (notice) => notice.target === `/admin/bookings?booking=${booking1.bookingId}`,
        ) &&
        ownerBookingNoticesBefore.notices.some(
          (notice) => notice.target === `/admin/bookings?booking=${booking2.bookingId}`,
        ),
      `confirmed appointment alerts mismatch: ${JSON.stringify(ownerBookingNoticesBefore)}`,
    );
    const cancelResponse = await req(base, `/api/v1/bookings/${booking1.bookingId}/cancel`, {
      method: "POST",
      cookie: ownerCookie,
      body: { reason: "hours conflict follow-up" },
    });
    check(cancelResponse.status === 200, `cancel booking failed: ${cancelResponse.text}`);
    runWorker();
    const ownerBookingNoticesAfter = noticeListResponseSchema.parse(
      (
        await req(base, "/api/v1/notices?kind=business.appointment_changed", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      ownerBookingNoticesAfter.notices.length === 3 &&
        ownerBookingNoticesAfter.notices.some(
          (notice) =>
            notice.sourceKey.startsWith(
              `business.appointment_changed:booking:${booking1.bookingId}:cancelled:`,
            ) &&
            notice.target === `/admin/bookings?booking=${booking1.bookingId}` &&
            notice.severity === "warning",
        ),
      `cancellation alert mismatch: ${JSON.stringify(ownerBookingNoticesAfter)}`,
    );
    const confirmReplay = await req(base, `/api/v1/holds/${booking2.holdId}/confirm`, {
      method: "POST",
      body: { contactProof: booking2.ownerKey, termsVersion: 1 },
    });
    check(confirmReplay.status === 200, `confirm replay failed: ${confirmReplay.text}`);
    runWorker();
    const ownerBookingNoticesStable = noticeListResponseSchema.parse(
      (
        await req(base, "/api/v1/notices?kind=business.appointment_changed", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      ownerBookingNoticesStable.notices.length === 3,
      "appointment alert replay changed counts",
    );
    const noRoleBookingNotices = noticeListResponseSchema.parse(
      (
        await req(base, "/api/v1/notices?kind=business.appointment_changed", {
          cookie: noRoleCookie,
        })
      ).json,
    );
    check(noRoleBookingNotices.notices.length === 0, "unentitled user received appointment alert");
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 86, "schema 86 mismatch");
    pass(
      `M56.B ${dialect}: new lead, due task and appointment change alerts fanned out only to entitled staff, emitted one notice.created each, targets/severities verified and replay/worker reruns kept counts stable; schema 86 verified`,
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
  process.stdout.write("M13.C/M56.B checks passed\n");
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
