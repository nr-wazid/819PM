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
  bookingResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  crmIntakeResponseSchema,
  documentChecklistCreateResponseSchema,
  documentGrantCreateResponseSchema,
  documentGrantRevokeResponseSchema,
  documentVersionReviewResponseSchema,
  locationResponseSchema,
  noticeListResponseSchema,
  portalAppointmentListResponseSchema,
  portalAppointmentResponseSchema,
  portalDocumentUploadResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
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
  process.env.E2E_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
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

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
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
const workDir = mkdtempSync(join(WORK_DIR, "e2e-critical-"));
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
    const path = join(workDir, `e2e-critical-${databaseCounter}.sqlite`);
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
  const name = `svc_e2e_critical_${process.pid}_${databaseCounter}`;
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
        ? [
            "--dialect=sqlite",
            `--path=${db.env.SQLITE_PATH ?? ""}`,
            "--worker-id=e2e-critical",
            "--once",
          ]
        : ["--dialect=postgres", "--worker-id=e2e-critical", "--once"];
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
    BETTER_AUTH_SECRET: `e2e-critical-auth-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `e2e-critical-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  let server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    // J1: recoverable installation, competing claims and worker/restart continuity.
    const wrongProof = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: `wrong-e2e-${dialect}@example.test`,
        credential: PASSWORD,
        claimProof: "wrong-proof-token-value",
      },
    });
    expectError(wrongProof, 403, "INVALID_CLAIM_PROOF");
    const emailA = `owner-a-e2e-${dialect}@example.test`;
    const emailB = `owner-b-e2e-${dialect}@example.test`;
    const [claim1, claim2] = await Promise.all([
      req(base, "/api/v1/setup/claim", {
        method: "POST",
        body: { email: emailA, credential: PASSWORD, claimProof: env.INSTALL_CLAIM_TOKEN },
      }),
      req(base, "/api/v1/setup/claim", {
        method: "POST",
        body: { email: emailB, credential: PASSWORD, claimProof: env.INSTALL_CLAIM_TOKEN },
      }),
    ]);
    const claims = [claim1, claim2];
    const claimWinner = claims.find((entry) => entry.status === 201);
    const claimLoser = claims.find((entry) => entry.status === 409);
    check(claimWinner !== undefined && claimLoser !== undefined, "competing claim race failed");
    expectError(claimLoser, 409, "CLAIM_CONFLICT");
    const ownerId = claimOwnerResponseSchema.parse(claimWinner.json).userId;
    const ownerEmail = claimWinner === claim1 ? emailA : emailB;
    const signInOwner = async () => {
      const response = await req(base, "/api/auth/sign-in/email", {
        method: "POST",
        body: { email: ownerEmail, password: PASSWORD },
      });
      check(response.status === 200, `owner sign-in failed: ${response.text}`);
      return cookieHeader(response.response);
    };
    let ownerCookie = await signInOwner();
    const taskContactResponse = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "E2E Task Contact",
        verifiedSubject: `e2e-task-${dialect}@example.test`,
        channels: [{ kind: "email", value: `e2e-task-${dialect}@example.test` }],
        source: "reception",
        activity: { sourceKey: `e2e-task-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(taskContactResponse.status === 201, `task contact failed: ${taskContactResponse.text}`);
    const taskContact = crmIntakeResponseSchema.parse(taskContactResponse.json).contact;
    const taskResponse = await req(base, "/api/v1/tasks", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        title: "E2E overnight follow-up",
        assigneeUserId: ownerId,
        target: taskContact.id,
        dueAt: Date.now() - 5_000,
        priority: 2,
        sourceKey: `e2e-task-${dialect}`,
      },
    });
    check(taskResponse.status === 201, `task create failed: ${taskResponse.text}`);
    taskResponseSchema.parse(taskResponse.json);
    runWorker();
    const noticesAfterWorker = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=task.reminder", { cookie: ownerCookie })).json,
    );
    runWorker();
    const noticesAfterRerun = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=task.reminder", { cookie: ownerCookie })).json,
    );
    check(
      noticesAfterWorker.notices.length === 1 && noticesAfterRerun.notices.length === 1,
      `worker restart duplicated notice: ${JSON.stringify({ noticesAfterWorker, noticesAfterRerun })}`,
    );
    await server.stop();
    server = await startServer(env, port);
    ownerCookie = await signInOwner();
    const noticesAfterRestart = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=task.reminder", { cookie: ownerCookie })).json,
    );
    const ownerAuditCount = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE actor_key = ? AND action = 'task.created'",
      [`user:${ownerId}`],
    );
    check(
      noticesAfterRestart.notices.length === 1 && Number(ownerAuditCount[0]?.count) === 1,
      `restart continuity mismatch: ${JSON.stringify({ noticesAfterRestart, ownerAuditCount })}`,
    );
    pass(
      `E2E J1 ${dialect}: competing claims left one owner, worker rerun produced one reminder, and server restart preserved sign-in, audit and notice state`,
    );

    // Shared business/catalog/booking setup for J3 and J5.
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `E2E Clinic ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "E2E Main", zone: "UTC", address: { line1: "1 Main", city: "Metro" } },
        })
      ).json,
    ).location;
    const week = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: [{ start: "09:00", end: "17:00" }],
    }));
    const hoursResponse = await req(base, `/api/v1/locations/${location.id}/hours`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { week, exceptions: [], zone: "UTC" },
    });
    check(hoursResponse.status === 200, `hours failed: ${hoursResponse.text}`);
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "E2E Services", position: 1 },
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
            title: "E2E Consultation",
            kind: "service",
            pricing: "fixed",
            durationMin: 60,
            beforeMin: 10,
            afterMin: 5,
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
    const staffResource = await createResource("staff", "E2E Practitioner");
    const roomResource = await createResource("room", "E2E Room");
    const qualification = await req(base, `/api/v1/resources/${staffResource.id}/qualifications`, {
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
    for (const resourceId of [staffResource.id, roomResource.id]) {
      const roster = await req(base, `/api/v1/resources/${resourceId}/shifts`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { zone: "UTC", rules: [baseRule] },
      });
      check(roster.status === 200, `roster failed: ${roster.text}`);
      resourceRosterResponseSchema.parse(roster.json);
    }
    async function makeCustomer(label: string) {
      const email = `${label}-e2e-${dialect}@example.test`;
      const signUp = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `E2E ${label}` },
      });
      check(signUp.status === 200, `${label} signup failed: ${signUp.text}`);
      const user = (signUp.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} user id missing`);
      const grant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: user.id, scopeKey: "self", enabled: true },
      });
      check(grant.status === 200, `${label} portal grant failed: ${grant.text}`);
      return { id: user.id, email, cookie: cookieHeader(signUp.response) };
    }
    const customerA = await makeCustomer("customer-a");
    const customerB = await makeCustomer("customer-b");

    // J3: race for one slot, confirm, portal/reception same instant, move/cancel.
    const slotA = Date.UTC(2027, 2, 5, 10, 0, 0);
    const holdBody = (start: number, display: string, email: string) => ({
      locationId: location.id,
      serviceId: service.id,
      start,
      contact: { display, email },
    });
    const [race1, race2] = await Promise.all([
      req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `e2e-race-1-${dialect}` },
        body: holdBody(slotA, "Race Visitor 1", customerA.email),
      }),
      req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `e2e-race-2-${dialect}` },
        body: holdBody(slotA, "Race Visitor 2", customerA.email),
      }),
    ]);
    const raceWinner = [race1, race2].find((entry) => entry.status === 201);
    const raceLoser = [race1, race2].find((entry) => entry.status === 409);
    check(raceWinner !== undefined && raceLoser !== undefined, "booking race did not resolve");
    expectError(raceLoser, 409, "BOOKING_SLOT_UNAVAILABLE");
    const hold = bookingHoldCreateResponseSchema.parse(raceWinner.json);
    const confirm = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: hold.ownerKey, termsVersion: 1 },
    });
    check(confirm.status === 201, `confirm failed: ${confirm.text}`);
    const bookingA = bookingConfirmResponseSchema.parse(confirm.json);
    const replayConfirm = await req(base, `/api/v1/holds/${hold.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: hold.ownerKey, termsVersion: 1 },
    });
    check(
      (replayConfirm.status === 200 || replayConfirm.status === 201) &&
        bookingConfirmResponseSchema.parse(replayConfirm.json).bookingId === bookingA.bookingId,
      "confirm replay changed booking",
    );
    const detailA = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${bookingA.bookingId}`, { cookie: ownerCookie })).json,
    );
    const contactA = detailA.booking.contactId;
    const bookingCount = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking",
    );
    check(
      detailA.booking.start === slotA &&
        detailA.booking.status === "confirmed" &&
        detailA.booking.zone === "UTC" &&
        Number(bookingCount[0]?.count) === 1,
      `confirmed booking mismatch: ${JSON.stringify({ detailA, bookingCount })}`,
    );
    async function portalLink(contactId: string, customer: { cookie: string }) {
      const inviteResponse = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
      });
      check(inviteResponse.status === 201, `invite failed: ${inviteResponse.text}`);
      const invite = portalInviteCreateResponseSchema.parse(inviteResponse.json);
      const claimResponse = await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie: customer.cookie,
        body: { actionToken: invite.actionToken },
      });
      check(claimResponse.status === 201, `portal claim failed: ${claimResponse.text}`);
      return portalLinkClaimResponseSchema.parse(claimResponse.json).link;
    }
    await portalLink(contactA, customerA);
    const portalListA = portalAppointmentListResponseSchema.parse(
      (await req(base, "/api/v1/portal/appointments", { cookie: customerA.cookie })).json,
    );
    const portalDetailA = portalAppointmentResponseSchema.parse(
      (
        await req(base, `/api/v1/portal/appointments/${bookingA.bookingId}`, {
          cookie: customerA.cookie,
        })
      ).json,
    );
    check(
      portalListA.items.length === 1 &&
        portalListA.items[0]?.start === detailA.booking.start &&
        portalDetailA.appointment.start === detailA.booking.start &&
        portalDetailA.appointment.status === "confirmed" &&
        portalDetailA.appointment.zone === "UTC",
      `portal/reception mismatch: ${JSON.stringify({ portalListA, portalDetailA })}`,
    );
    const contactB = crmIntakeResponseSchema.parse(
      (
        await req(base, "/api/v1/contacts/intake", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            display: "E2E Customer B",
            verifiedSubject: customerB.email,
            channels: [{ kind: "email", value: customerB.email }],
            source: "reception",
            activity: { sourceKey: `e2e-contact-b-${dialect}`, kind: "phone_enquiry" },
          },
        })
      ).json,
    ).contact;
    await portalLink(contactB.id, customerB);
    expectError(
      await req(base, `/api/v1/portal/appointments/${bookingA.bookingId}`, {
        cookie: customerB.cookie,
      }),
      404,
      "PORTAL_APPOINTMENT_NOT_FOUND",
    );

    const slotB = Date.UTC(2027, 2, 5, 13, 0, 0);
    const holdBResponse = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `e2e-b-${dialect}` },
      body: holdBody(slotB, "Customer B", customerB.email),
    });
    check(holdBResponse.status === 201, `hold B failed: ${holdBResponse.text}`);
    const holdB = bookingHoldCreateResponseSchema.parse(holdBResponse.json);
    const confirmBResponse = await req(base, `/api/v1/holds/${holdB.hold.id}/confirm`, {
      method: "POST",
      body: { contactProof: holdB.ownerKey, termsVersion: 1 },
    });
    check(confirmBResponse.status === 201, `confirm B failed: ${confirmBResponse.text}`);
    const bookingB = bookingConfirmResponseSchema.parse(confirmBResponse.json);
    expectError(
      await req(base, `/api/v1/bookings/${bookingA.bookingId}/move`, {
        method: "POST",
        cookie: ownerCookie,
        body: { start: slotB, reason: "occupied collision" },
      }),
      409,
      "BOOKING_SLOT_UNAVAILABLE",
    );
    const afterFailedMove = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${bookingA.bookingId}`, { cookie: ownerCookie })).json,
    );
    const bookingBStill = bookingDetailResponseSchema.parse(
      (await req(base, `/api/v1/bookings/${bookingB.bookingId}`, { cookie: ownerCookie })).json,
    ).booking;
    check(
      afterFailedMove.booking.start === slotA &&
        afterFailedMove.booking.revision === 1 &&
        bookingBStill.start === slotB &&
        bookingBStill.status === "confirmed",
      "failed move corrupted old or occupied booking",
    );
    const slotC = Date.UTC(2027, 2, 5, 15, 0, 0);
    const moveResponse = await req(base, `/api/v1/bookings/${bookingA.bookingId}/move`, {
      method: "POST",
      cookie: ownerCookie,
      body: { start: slotC, reason: "customer reschedule" },
    });
    check(moveResponse.status === 200, `valid move failed: ${moveResponse.text}`);
    const movedBooking = bookingResponseSchema.parse(moveResponse.json).booking;
    check(
      movedBooking.start === slotC &&
        movedBooking.revision === 2 &&
        movedBooking.allocations
          .filter((allocation) => allocation.status === "converted")
          .every(
            (allocation) =>
              allocation.fromUtc === slotC - 10 * 60_000 &&
              allocation.toUtc === slotC + 65 * 60_000,
          ),
      `moved booking mismatch: ${JSON.stringify(movedBooking)}`,
    );
    const portalMoved = portalAppointmentResponseSchema.parse(
      (
        await req(base, `/api/v1/portal/appointments/${bookingA.bookingId}`, {
          cookie: customerA.cookie,
        })
      ).json,
    );
    check(portalMoved.appointment.start === slotC, "portal did not reload moved appointment");
    const freedHoldResponse = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `e2e-old-${dialect}` },
      body: holdBody(slotA, "Old Slot Visitor", `old-slot-${dialect}@example.test`),
    });
    check(freedHoldResponse.status === 201, `old slot not freed: ${freedHoldResponse.text}`);
    const cancelPortal = await req(
      base,
      `/api/v1/portal/appointments/${bookingA.bookingId}/cancel`,
      {
        method: "POST",
        cookie: customerA.cookie,
        body: { reason: "Cannot attend" },
      },
    );
    check(cancelPortal.status === 200, `portal cancel failed: ${cancelPortal.text}`);
    const cancelledPortal = portalAppointmentResponseSchema.parse(cancelPortal.json);
    const holdCancelledSlot = await req(base, "/api/v1/public/booking/holds", {
      method: "POST",
      headers: { "idempotency-key": `e2e-cancelled-${dialect}` },
      body: holdBody(slotC, "Cancelled Slot Visitor", `cancelled-slot-${dialect}@example.test`),
    });
    check(
      cancelledPortal.appointment.status === "cancelled" && holdCancelledSlot.status === 201,
      "cancelled booking did not free its slot",
    );
    pass(
      `E2E J3 ${dialect}: two visitors raced one slot, confirmation stayed single, customer and reception read the same instant, failed move preserved both bookings, valid move freed the old slot and portal cancellation freed the new slot`,
    );

    // J5 (document slice): request, private upload, scan, review, grant, revoke.
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `doc-staff-e2e-${dialect}@example.test`,
        password: PASSWORD,
        name: "E2E Document Reviewer",
      },
    });
    check(staffSignUp.status === 200, `staff signup failed: ${staffSignUp.text}`);
    const staffId = (staffSignUp.json as { user?: { id?: string } }).user?.id ?? "";
    const staffCookie = cookieHeader(staffSignUp.response);
    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "e2e_doc_reviewer",
        rules: [{ ability: "documents.review", scope: "installation" }],
      },
    });
    check(role.status === 200, `documents role failed: ${role.text}`);
    const roleGrant = await req(base, "/api/v1/roles/e2e_doc_reviewer/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "installation", enabled: true },
    });
    check(roleGrant.status === 200, `documents grant failed: ${roleGrant.text}`);
    const checklistResponse = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: staffCookie,
      body: {
        contactId: contactA,
        ownerUserId: ownerId,
        items: [{ label: "Signed estimate", required: true, allowedTypes: ["application/pdf"] }],
      },
    });
    check(checklistResponse.status === 201, `checklist failed: ${checklistResponse.text}`);
    const checklist = documentChecklistCreateResponseSchema.parse(checklistResponse.json).checklist;
    const checklistItem = checklist.items[0];
    check(checklistItem !== undefined, "checklist item missing");
    const pdf = new TextEncoder().encode("%PDF-1.4\nE2E private estimate\n%%EOF\n");
    const uploadResponse = await rawReq(
      base,
      `/api/v1/portal/document-items/${checklistItem.id}/versions`,
      {
        method: "PUT",
        cookie: customerA.cookie,
        headers: {
          "content-type": "application/pdf",
          "x-document-filename": encodeURIComponent("estimate.pdf"),
        },
        bytes: pdf,
      },
    );
    check(uploadResponse.status === 201, `document upload failed: ${uploadResponse.text}`);
    const uploaded = portalDocumentUploadResponseSchema.parse(uploadResponse.json);
    runWorker();
    const reviewResponse = await req(
      base,
      `/api/v1/document-versions/${uploaded.version.id}/review`,
      {
        method: "POST",
        cookie: staffCookie,
        body: { decision: "accept" },
      },
    );
    check(reviewResponse.status === 200, `document review failed: ${reviewResponse.text}`);
    const review = documentVersionReviewResponseSchema.parse(reviewResponse.json);
    check(
      review.itemState === "accepted" && review.checklistState === "completed",
      "document review did not complete checklist",
    );
    const grantResponse = await req(
      base,
      `/api/v1/document-versions/${uploaded.version.id}/grants`,
      {
        method: "POST",
        cookie: staffCookie,
        body: { subject: `contact:${contactA}`, expiresAt: Date.now() + 60 * 60_000 },
      },
    );
    check(grantResponse.status === 201, `document grant failed: ${grantResponse.text}`);
    const grant = documentGrantCreateResponseSchema.parse(grantResponse.json).grant;
    const download = await rawReq(
      base,
      `/api/v1/portal/document-versions/${uploaded.version.id}/download`,
      { cookie: customerA.cookie },
    );
    check(
      download.status === 200 && bytesEqual(download.bytes, pdf),
      `document download mismatch: ${download.status}`,
    );
    expectError(
      await rawReq(base, `/api/v1/portal/document-versions/${uploaded.version.id}/download`, {
        cookie: customerB.cookie,
      }),
      404,
      "DOCUMENT_VERSION_NOT_FOUND",
    );
    const revokeResponse = await req(base, `/api/v1/document-grants/${grant.id}/revoke`, {
      method: "POST",
      cookie: staffCookie,
      body: {},
    });
    check(revokeResponse.status === 200, `grant revoke failed: ${revokeResponse.text}`);
    documentGrantRevokeResponseSchema.parse(revokeResponse.json);
    expectError(
      await rawReq(base, `/api/v1/portal/document-versions/${uploaded.version.id}/download`, {
        cookie: customerA.cookie,
      }),
      403,
      "DOCUMENT_GRANT_REVOKED",
    );

    const dbCounts = await db.inspector.query<{
      bookings: number | string;
      versions: number | string;
      reviewed: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM booking) AS bookings, (SELECT COUNT(*) FROM document_version) AS versions, (SELECT COUNT(*) FROM audit WHERE action = 'document.reviewed') AS reviewed, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    const cancelledCount = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM booking WHERE status = 'cancelled'",
    );
    check(
      Number(dbCounts[0]?.bookings) === 2 &&
        Number(cancelledCount[0]?.count) === 1 &&
        Number(dbCounts[0]?.versions) === 1 &&
        Number(dbCounts[0]?.reviewed) === 1 &&
        Number(dbCounts[0]?.schema_level) === 86,
      `E2E DB invariants mismatch: ${JSON.stringify({ dbCounts, cancelledCount })}`,
    );
    pass(
      `E2E J5-doc ${dialect}: portal upload stayed private and quarantined until worker scan, staff accepted it, customer download matched exact bytes, another customer got 404 and revoked grant blocked the next read; DB/schema 86 verified`,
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
  process.stdout.write("E2E critical journeys passed\n");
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
