#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  bookingConfirmResponseSchema,
  bookingHoldCreateResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  formCreateResponseSchema,
  formPublishResponseSchema,
  formSubmissionReceiptSchema,
  funnelFactResponseSchema,
  funnelListResponseSchema,
  funnelReportResponseSchema,
  funnelVersionResponseSchema,
  locationResponseSchema,
  resourceQualificationResponseSchema,
  resourceResponseSchema,
  resourceRosterResponseSchema,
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
  process.env.M21A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m21a-"));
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
    const path = join(workDir, `m21a-${databaseCounter}.sqlite`);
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
  const name = `svc_m21a_${process.pid}_${databaseCounter}`;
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
  const port = await freePort();
  const env = {
    ...db.env,
    BETTER_AUTH_SECRET: `m21a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m21a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const runWorker = () => {
    const args =
      dialect === "sqlite"
        ? ["--dialect=sqlite", `--path=${db.env.SQLITE_PATH ?? ""}`, "--worker-id=w-m21a", "--once"]
        : ["--dialect=postgres", "--worker-id=w-m21a", "--once"];
    const result = spawnSync(process.execPath, [WORKER_CLI, ...args], {
      env: {
        ...process.env,
        ...db.env,
        ...STORAGE_ENV,
        BETTER_AUTH_SECRET: env.BETTER_AUTH_SECRET,
      },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m21a-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: env.INSTALL_CLAIM_TOKEN },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const noFunnelSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `nofunnel-m21a-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Funnel",
      },
    });
    check(noFunnelSignUp.status === 200, `no-funnel signup failed: ${noFunnelSignUp.text}`);
    const noFunnelCookie = cookieHeader(noFunnelSignUp.response);
    const adminPage = await req(base, "/admin/funnels");
    check(
      adminPage.status === 200 && adminPage.text.includes("Funnels"),
      `funnels admin page missing: ${adminPage.status}`,
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/funnels"),
      "funnels nav missing",
    );
    const ownerRules = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = 'funnels.publish'",
    );
    check(Number(ownerRules[0]?.count) === 1, "owner funnels.publish rule missing");
    expectError(await req(base, "/api/v1/funnels"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/funnels", { cookie: noFunnelCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/funnels/lead_booking/versions", {
        method: "POST",
        cookie: noFunnelCookie,
        body: { steps: [], goal: "x", inactivityMin: 1 },
      }),
      400,
      "INVALID_REQUEST",
    );

    // Fixture: business, location, hours, bookable service, resources/rosters and public form.
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Funnel Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Funnel Studio", zone: "UTC", address: { line1: "1 Main", city: "Metro" } },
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

    const formKey = "contact_form";
    const fields = [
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
    ];
    const steps = [{ id: "step-1", title: "Contact" }];
    const formCreate = await req(base, "/api/v1/forms", {
      method: "POST",
      cookie: ownerCookie,
      body: { key: formKey, fields, steps },
    });
    check(formCreate.status === 201, `form create failed: ${formCreate.text}`);
    const form = formCreateResponseSchema.parse(formCreate.json);
    const publish = await req(
      base,
      `/api/v1/forms/${form.form.id}/versions/${form.version.id}/publish`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      },
    );
    check(publish.status === 200, `form publish failed: ${publish.text}`);
    formPublishResponseSchema.parse(publish.json);

    async function submitFormWithCorrelation(label: string, correlation: string) {
      const response = await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
        method: "POST",
        headers: { "idempotency-key": `m21a-sub-${label}-${dialect}` },
        body: {
          versionId: form.version.id,
          answers: {
            name: `Guest ${label}`,
            email: `guest-${label}-m21a-${dialect}@example.test`,
          },
          source: {
            pageUrl: `https://example.test/landing?correlation=${encodeURIComponent(correlation)}`,
            submissionKey: `m21a-sub-${label}-${dialect}`,
            correlation,
          },
        },
      });
      check(response.status === 201, `form submit ${label} failed: ${response.text}`);
      return formSubmissionReceiptSchema.parse(response.json).submissionId;
    }
    async function bookWithCorrelation(label: string, correlation: string, hourUtc: number) {
      const start = Date.UTC(2027, 2, 5, hourUtc, 0, 0);
      const holdResponse = await req(base, "/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "idempotency-key": `m21a-hold-${label}-${dialect}` },
        body: {
          locationId: location.id,
          serviceId: service.id,
          start,
          contact: {
            display: `Guest ${label}`,
            email: `guest-${label}-m21a-${dialect}@example.test`,
          },
        },
      });
      check(holdResponse.status === 201, `hold ${label} failed: ${holdResponse.text}`);
      const holdParsed = bookingHoldCreateResponseSchema.parse(holdResponse.json);
      const hold = holdParsed.hold;
      const confirm = await req(base, `/api/v1/holds/${hold.id}/confirm`, {
        method: "POST",
        body: { contactProof: holdParsed.ownerKey, termsVersion: 1, correlation },
      });
      check(confirm.status === 201, `confirm ${label} failed: ${confirm.text}`);
      return bookingConfirmResponseSchema.parse(confirm.json).bookingId;
    }

    const formSub1 = await submitFormWithCorrelation("c1", "journey:c1-000001");
    const formSub2 = await submitFormWithCorrelation("c2", "journey:c2-000002");
    const formSub3 = await submitFormWithCorrelation("c3", "journey:c3-000003");
    const booking1 = await bookWithCorrelation("c1", "journey:c1-000001", 10);
    const booking2 = await bookWithCorrelation("c2", "journey:c2-000002", 12);
    const booking3 = await bookWithCorrelation("c3", "journey:c3-000003", 14);
    const submissionRows = await db.inspector.query<{ attribution: unknown }>(
      "SELECT attribution FROM form_submission WHERE id = ?",
      [formSub1],
    );
    const attribution = parseJson<{ correlation?: string }>(submissionRows[0]?.attribution);
    const bookingRows = await db.inspector.query<{ policy: unknown }>(
      "SELECT policy FROM booking WHERE id = ?",
      [booking1],
    );
    const bookingPolicy = parseJson<{ correlation?: string }>(bookingRows[0]?.policy);
    check(
      attribution.correlation === "journey:c1-000001" &&
        bookingPolicy.correlation === "journey:c1-000001",
      "form/booking correlation persistence mismatch",
    );

    // Version graph validation and publishing.
    const funnelSteps = [
      { key: "landing", label: "Landing page", kind: "page", source: "/landing" },
      { key: "enquiry", label: "Enquiry", kind: "form_submission", source: formKey },
      { key: "booking", label: "Booking", kind: "booking", source: service.id, optional: true },
      {
        key: "confirmation",
        label: "Confirmation",
        kind: "confirmation",
        source: service.id,
        next: [],
      },
    ];
    expectError(
      await req(base, "/api/v1/funnels/lead_booking/versions", {
        method: "POST",
        cookie: noFunnelCookie,
        body: { steps: funnelSteps, goal: "confirmation", inactivityMin: 1 },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/funnels/lead_booking/versions", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          steps: [
            { key: "a", label: "A", kind: "page", source: "/a", next: ["b"] },
            { key: "b", label: "B", kind: "page", source: "/b", next: ["a"] },
          ],
          goal: "b",
          inactivityMin: 1,
        },
      }),
      400,
      "FUNNEL_INVALID_GRAPH",
    );
    expectError(
      await req(base, "/api/v1/funnels/lead_booking/versions", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          steps: [
            { key: "a", label: "A", kind: "page", source: "/a", next: ["b", "c"] },
            { key: "b", label: "B", kind: "page", source: "/b", next: [] },
            { key: "c", label: "C", kind: "page", source: "/c", next: [] },
          ],
          goal: "c",
          inactivityMin: 1,
        },
      }),
      400,
      "FUNNEL_INVALID_GRAPH",
    );
    const version1Response = await req(base, "/api/v1/funnels/lead_booking/versions", {
      method: "POST",
      cookie: ownerCookie,
      body: { steps: funnelSteps, goal: "confirmation", inactivityMin: 1 },
    });
    check(version1Response.status === 201, `v1 create failed: ${version1Response.text}`);
    const version1 = funnelVersionResponseSchema.parse(version1Response.json).version;
    check(
      version1.version === 1 &&
        version1.goal === "confirmation" &&
        version1.inactivityMin === 1 &&
        version1.steps.length === 4 &&
        version1.steps[0]?.next?.join(",") === "enquiry" &&
        version1.steps[3]?.next?.length === 0,
      `version1 mismatch: ${JSON.stringify(version1)}`,
    );
    const funnelList = funnelListResponseSchema.parse(
      (await req(base, "/api/v1/funnels", { cookie: ownerCookie })).json,
    );
    check(
      funnelList.funnels.length === 1 &&
        funnelList.funnels[0]?.key === "lead_booking" &&
        funnelList.funnels[0]?.versions.length === 1,
      `funnel list mismatch: ${JSON.stringify(funnelList)}`,
    );
    pass(
      `M21.A-1 ${dialect}: funnels.publish auth, admin/nav, graph cycle/dead-end validation, immutable version publish and list verified`,
    );

    // M21-1/M21-2: pinned v1 journey, verified facts, optional booking, reload cannot convert.
    const c1 = "journey:c1-000001";
    const c2 = "journey:c2-000002";
    const pageC1 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: { correlation: c1, stepKey: "landing", sourceKey: "page:c1-1", path: "/landing" },
    });
    check(pageC1.status === 201, `page C1 failed: ${pageC1.text}`);
    const pageC1Parsed = funnelFactResponseSchema.parse(pageC1.json);
    check(
      pageC1Parsed.state === "active" &&
        pageC1Parsed.completed === false &&
        pageC1Parsed.journey.versionId === version1.id &&
        pageC1Parsed.replayed === false,
      `page C1 mismatch: ${JSON.stringify(pageC1Parsed)}`,
    );
    const version2 = funnelVersionResponseSchema.parse(
      (
        await req(base, "/api/v1/funnels/lead_booking/versions", {
          method: "POST",
          cookie: ownerCookie,
          body: { steps: funnelSteps, goal: "confirmation", inactivityMin: 2 },
        })
      ).json,
    ).version;
    check(version2.version === 2 && version2.id !== version1.id, "v2 publish mismatch");
    const jobsAfterC1 = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM job WHERE kind = 'funnel.abandonment' AND CAST(payload AS text) LIKE ?",
      [`%${pageC1Parsed.journey.id}%`],
    );
    check(Number(jobsAfterC1[0]?.count) === 1, "abandonment job not enqueued");

    const formFactC1 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: {
        correlation: c1,
        stepKey: "enquiry",
        sourceKey: `form_submission:${formSub1}`,
        submissionId: formSub1,
      },
    });
    check(formFactC1.status === 201, `form fact C1 failed: ${formFactC1.text}`);
    const formFactC1Parsed = funnelFactResponseSchema.parse(formFactC1.json);
    check(
      formFactC1Parsed.journey.versionId === version1.id &&
        formFactC1Parsed.journey.id === pageC1Parsed.journey.id &&
        formFactC1Parsed.state === "active",
      `form C1 did not stay pinned to v1: ${JSON.stringify(formFactC1Parsed)}`,
    );
    const replayFormC1 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: {
        correlation: c1,
        stepKey: "enquiry",
        sourceKey: `form_submission:${formSub1}`,
        submissionId: formSub1,
      },
    });
    check(replayFormC1.status === 200, `replay C1 status failed: ${replayFormC1.text}`);
    const replayParsed = funnelFactResponseSchema.parse(replayFormC1.json);
    check(
      replayParsed.replayed === true && replayParsed.fact.id === formFactC1Parsed.fact.id,
      "fact replay mismatch",
    );
    expectError(
      await req(base, "/api/v1/public/funnels/lead_booking/facts", {
        method: "POST",
        body: {
          correlation: c1,
          stepKey: "enquiry",
          sourceKey: "wrong-correlation-form",
          submissionId: formSub2,
        },
      }),
      409,
      "FUNNEL_FACT_INVALID",
    );
    expectError(
      await req(base, "/api/v1/public/funnels/lead_booking/facts", {
        method: "POST",
        body: { correlation: c1, stepKey: "landing", sourceKey: "bad-page", path: "/other" },
      }),
      409,
      "FUNNEL_FACT_INVALID",
    );
    const bookingFactC1 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: {
        correlation: c1,
        stepKey: "booking",
        sourceKey: `booking:${booking1}`,
        bookingId: booking1,
      },
    });
    check(bookingFactC1.status === 201, `booking C1 failed: ${bookingFactC1.text}`);
    check(
      funnelFactResponseSchema.parse(bookingFactC1.json).completed === false,
      "booking fact should not complete",
    );
    expectError(
      await req(base, "/api/v1/public/funnels/lead_booking/facts", {
        method: "POST",
        body: {
          correlation: c1,
          stepKey: "confirmation",
          sourceKey: "confirmation-reload-1",
          path: "/confirmation",
        },
      }),
      409,
      "FUNNEL_FACT_INVALID",
    );
    expectError(
      await req(base, "/api/v1/public/funnels/lead_booking/facts", {
        method: "POST",
        body: {
          correlation: c1,
          stepKey: "confirmation",
          sourceKey: "confirmation-missing",
          bookingId: "missing-booking",
        },
      }),
      409,
      "FUNNEL_FACT_INVALID",
    );
    expectError(
      await req(base, "/api/v1/public/funnels/lead_booking/facts", {
        method: "POST",
        body: {
          correlation: c2,
          stepKey: "confirmation",
          sourceKey: "confirmation-wrong-correlation",
          bookingId: booking1,
        },
      }),
      409,
      "FUNNEL_FACT_INVALID",
    );
    const beforeConfirmFact = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM funnel_step_fact WHERE journey_id = ?",
      [pageC1Parsed.journey.id],
    );
    check(Number(beforeConfirmFact[0]?.count) === 3, "invalid/reload facts were stored");
    const confirmFactC1 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: {
        correlation: c1,
        stepKey: "confirmation",
        sourceKey: `confirmation:${booking1}`,
        bookingId: booking1,
      },
    });
    check(confirmFactC1.status === 201, `confirmation C1 failed: ${confirmFactC1.text}`);
    const confirmC1Parsed = funnelFactResponseSchema.parse(confirmFactC1.json);
    check(
      confirmC1Parsed.completed === true &&
        confirmC1Parsed.state === "completed" &&
        confirmC1Parsed.journey.versionId === version1.id &&
        confirmC1Parsed.journey.completedAt !== null,
      `confirmation C1 mismatch: ${JSON.stringify(confirmC1Parsed)}`,
    );
    pass(
      `M21.A-2 ${dialect}: v1 pinned journey completed from verified page/form/booking/confirmation facts; form/booking correlations matched; reload confirmation, wrong correlation and wrong path rejected with no facts`,
    );

    // M21-3 abandonment, late confirmation cancel/no-op, late fact correcting abandoned, optional step skip and report.
    const pageC2 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: { correlation: c2, stepKey: "landing", sourceKey: "page:c2-1", path: "/landing" },
    });
    check(pageC2.status === 201, `page C2 failed: ${pageC2.text}`);
    const journeyC2 = funnelFactResponseSchema.parse(pageC2.json).journey;
    check(journeyC2.versionId === version2.id, "C2 not pinned to v2");
    const formFactC2 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: {
        correlation: c2,
        stepKey: "enquiry",
        sourceKey: `form_submission:${formSub2}`,
        submissionId: formSub2,
      },
    });
    check(formFactC2.status === 201, `form C2 failed: ${formFactC2.text}`);
    const confirmC2 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: {
        correlation: c2,
        stepKey: "confirmation",
        sourceKey: `confirmation:${booking2}`,
        bookingId: booking2,
      },
    });
    check(confirmC2.status === 201, `confirm C2 failed: ${confirmC2.text}`);
    const confirmC2Parsed = funnelFactResponseSchema.parse(confirmC2.json);
    check(
      confirmC2Parsed.completed === true && confirmC2Parsed.state === "completed",
      `optional booking skip did not complete C2: ${JSON.stringify(confirmC2Parsed)}`,
    );
    await db.inspector.run(
      "UPDATE job SET due_at = ? WHERE kind = 'funnel.abandonment' AND CAST(payload AS text) LIKE ?",
      [Date.now() - 1000, `%${journeyC2.id}%`],
    );
    runWorker();
    const abandonedForC2 = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'funnel.abandoned' AND CAST(payload AS text) LIKE ?",
      [`%${journeyC2.id}%`],
    );
    check(Number(abandonedForC2[0]?.count) === 0, "completed journey was abandoned by worker");

    const c3 = "journey:c3-000003";
    const pageC3 = funnelFactResponseSchema.parse(
      (
        await req(base, "/api/v1/public/funnels/lead_booking/facts", {
          method: "POST",
          body: { correlation: c3, stepKey: "landing", sourceKey: "page:c3-1", path: "/landing" },
        })
      ).json,
    );
    await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: {
        correlation: c3,
        stepKey: "enquiry",
        sourceKey: `form_submission:${formSub3}`,
        submissionId: formSub3,
      },
    });
    const journeyC3 = pageC3.journey;
    await db.inspector.run("UPDATE funnel_journey SET last_at = ? WHERE id = ?", [
      Date.now() - 180_000,
      journeyC3.id,
    ]);
    await db.inspector.run(
      "UPDATE job SET due_at = ? WHERE kind = 'funnel.abandonment' AND CAST(payload AS text) LIKE ?",
      [Date.now() - 1000, `%${journeyC3.id}%`],
    );
    runWorker();
    const abandonedC3 = await db.inspector.query<{
      state: string;
      abandoned_at: number | string | null;
    }>("SELECT state, abandoned_at FROM funnel_journey WHERE id = ?", [journeyC3.id]);
    check(
      abandonedC3[0]?.state === "abandoned" && Number(abandonedC3[0]?.abandoned_at) > 0,
      "journey C3 was not abandoned",
    );
    const c3Outbox = await db.inspector.query<{ payload: unknown; trace: string }>(
      "SELECT payload, trace FROM outbox WHERE event_type = 'funnel.abandoned' AND CAST(payload AS text) LIKE ?",
      [`%${journeyC3.id}%`],
    );
    const c3Payload = parseJson<Record<string, unknown>>(c3Outbox[0]?.payload);
    check(
      c3Outbox.length === 1 &&
        Object.keys(c3Payload).sort().join(",") === "journeyId,versionId" &&
        c3Payload.journeyId === journeyC3.id &&
        c3Payload.versionId === version2.id,
      `C3 abandoned outbox mismatch: ${JSON.stringify(c3Outbox)}`,
    );
    const bookingFactC3 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: {
        correlation: c3,
        stepKey: "booking",
        sourceKey: `booking:${booking3}`,
        bookingId: booking3,
      },
    });
    check(bookingFactC3.status === 201, `booking C3 failed: ${bookingFactC3.text}`);
    const confirmFactC3 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: {
        correlation: c3,
        stepKey: "confirmation",
        sourceKey: `confirmation:${booking3}`,
        bookingId: booking3,
      },
    });
    check(confirmFactC3.status === 201, `late confirmation C3 failed: ${confirmFactC3.text}`);
    const lateC3 = funnelFactResponseSchema.parse(confirmFactC3.json);
    check(
      lateC3.completed === true &&
        lateC3.state === "completed" &&
        lateC3.journey.completedAt !== null,
      `late fact did not correct abandonment: ${JSON.stringify(lateC3)}`,
    );

    const c4 = "journey:c4-000004";
    const pageC4 = funnelFactResponseSchema.parse(
      (
        await req(base, "/api/v1/public/funnels/lead_booking/facts", {
          method: "POST",
          body: { correlation: c4, stepKey: "landing", sourceKey: "page:c4-1", path: "/landing" },
        })
      ).json,
    );
    await db.inspector.run("UPDATE funnel_journey SET last_at = ? WHERE id = ?", [
      Date.now() - 180_000,
      pageC4.journey.id,
    ]);
    await db.inspector.run(
      "UPDATE job SET due_at = ? WHERE kind = 'funnel.abandonment' AND CAST(payload AS text) LIKE ?",
      [Date.now() - 1000, `%${pageC4.journey.id}%`],
    );
    runWorker();
    const c4Row = await db.inspector.query<{ state: string }>(
      "SELECT state FROM funnel_journey WHERE id = ?",
      [pageC4.journey.id],
    );
    check(c4Row[0]?.state === "abandoned", "C4 journey not abandoned");
    const c5 = "journey:c5-000005";
    const pageC5 = await req(base, "/api/v1/public/funnels/lead_booking/facts", {
      method: "POST",
      body: { correlation: c5, stepKey: "landing", sourceKey: "page:c5-1", path: "/landing" },
    });
    check(pageC5.status === 201, `page C5 failed: ${pageC5.text}`);

    const reportV1 = funnelReportResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/funnels/lead_booking/report?versionId=${encodeURIComponent(version1.id)}&from=0&to=${Date.now() + 3_600_000}`,
          { cookie: ownerCookie },
        )
      ).json,
    );
    check(
      reportV1.version === 1 &&
        reportV1.denominator === 1 &&
        reportV1.completed === 1 &&
        reportV1.abandoned === 0 &&
        reportV1.active === 0 &&
        reportV1.completionBps === 10_000 &&
        reportV1.steps.every((step) => step.reached === 1 && step.dropOff === 0) &&
        reportV1.privacy.journeys === 1 &&
        reportV1.privacy.correlatedJourneys === 1 &&
        reportV1.privacy.pageFacts === 1 &&
        reportV1.privacy.verifiedEntityFacts === 3 &&
        reportV1.privacy.totalFacts === 4,
      `report v1 mismatch: ${JSON.stringify(reportV1)}`,
    );
    const reportV2 = funnelReportResponseSchema.parse(
      (
        await req(base, "/api/v1/funnels/lead_booking/report?from=0&to=9007199254740991", {
          cookie: ownerCookie,
        })
      ).json,
    );
    const landingStep = reportV2.steps.find((step) => step.stepKey === "landing");
    const enquiryStep = reportV2.steps.find((step) => step.stepKey === "enquiry");
    const bookingStep = reportV2.steps.find((step) => step.stepKey === "booking");
    const confirmationStep = reportV2.steps.find((step) => step.stepKey === "confirmation");
    check(
      reportV2.version === 2 &&
        reportV2.denominator === 4 &&
        reportV2.completed === 2 &&
        reportV2.abandoned === 1 &&
        reportV2.active === 1 &&
        reportV2.completionBps === 5000 &&
        landingStep?.reached === 4 &&
        landingStep.dropOff === 0 &&
        enquiryStep?.reached === 2 &&
        enquiryStep.dropOff === 2 &&
        bookingStep?.reached === 1 &&
        bookingStep.dropOff === 0 &&
        bookingStep.optional === true &&
        confirmationStep?.reached === 2 &&
        confirmationStep.dropOff === 0 &&
        confirmationStep.conversionBps === 5000 &&
        reportV2.privacy.journeys === 4 &&
        reportV2.privacy.correlatedJourneys === 4 &&
        reportV2.privacy.pageFacts === 4 &&
        reportV2.privacy.verifiedEntityFacts === 5 &&
        reportV2.privacy.totalFacts === 9,
      `report v2 mismatch: ${JSON.stringify(reportV2)}`,
    );
    expectError(
      await req(base, "/api/v1/funnels/lead_booking/report", { cookie: noFunnelCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/funnels/missing/report", { cookie: ownerCookie }),
      404,
      "FUNNEL_NOT_FOUND",
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 69, "schema 69 mismatch");
    pass(
      `M21.A-3 ${dialect}: worker abandonment emitted one funnel.abandoned outbox event, completed journey skipped abandonment, late confirmation corrected abandoned journey, optional step skipped, reports showed denominator/drop-off/conversion/privacy coverage and schema 69 verified`,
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
  process.stdout.write("M21.A checks passed\n");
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
