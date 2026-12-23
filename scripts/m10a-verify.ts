#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  formCreateResponseSchema,
  formDetailResponseSchema,
  formListResponseSchema,
  formPublishResponseSchema,
  formSubmissionDetailResponseSchema,
  formSubmissionListResponseSchema,
  formSubmissionReceiptSchema,
  formVersionResponseSchema,
  noticeListResponseSchema,
  publicFormResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M10A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function parseJson<T = Record<string, unknown>>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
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
const workDir = mkdtempSync(join(WORK_DIR, "m10a-"));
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
    const path = join(workDir, `m10a-${databaseCounter}.sqlite`);
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    return {
      env: { DB_DIALECT: "sqlite", SQLITE_PATH: path },
      inspector: sqliteInspector(path),
      handle: openSqliteDatabase(path),
      workerArgs: ["--dialect=sqlite", `--path=${path}`, "--worker-id=w-m10a", "--once"],
      workerEnv: { ...STORAGE_ENV },
    };
  }
  const name = `svc_m10a_${process.pid}_${databaseCounter}`;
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
    workerArgs: ["--dialect=postgres", "--worker-id=w-m10a", "--once"],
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
      ...STORAGE_ENV,
      BETTER_AUTH_SECRET: `m10a-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `m10a-claim-${dialect}-${process.pid}`,
      ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
    },
    port,
  );
  const base = server.baseUrl;
  try {
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: {
        email: `owner-m10a-${dialect}@example.test`,
        credential: PASSWORD,
        claimProof: `m10a-claim-${dialect}-${process.pid}`,
      },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: `owner-m10a-${dialect}@example.test`, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    const noFormSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `noform-m10a-${dialect}@example.test`, password: PASSWORD, name: "No Forms" },
    });
    check(noFormSignUp.status === 200, `no-form signup failed: ${noFormSignUp.text}`);
    const noFormCookie = cookieHeader(noFormSignUp.response);
    const noFormUser = (noFormSignUp.json as { user?: { id?: string } }).user;
    check(typeof noFormUser?.id === "string", "no-form user id missing");

    const ownerRules = await db.inspector.query<{ ability: string }>(
      "SELECT r.ability FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability IN ('forms.manage', 'forms.submit') ORDER BY r.ability",
    );
    check(
      ownerRules.map((row) => row.ability).join(",") === "forms.manage,forms.submit",
      "owner forms abilities missing",
    );
    const adminPage = await req(base, "/admin/forms");
    check(adminPage.status === 200 && adminPage.text.includes("Forms"), "forms admin page missing");
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/forms"),
      "forms nav link missing",
    );
    expectError(await req(base, "/api/v1/forms"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/forms", { cookie: noFormCookie }), 403, "FORBIDDEN");

    const formKey = `enquiry-${dialect}`;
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
      {
        id: "topic",
        key: "topic",
        label: "Topic",
        type: "select",
        required: true,
        stepId: "step-2",
        options: [
          { value: "facial", label: "Facial" },
          { value: "massage", label: "Massage" },
        ],
      },
      {
        id: "details",
        key: "details",
        label: "Details",
        type: "long_text",
        required: true,
        stepId: "step-2",
      },
      {
        id: "facial_only",
        key: "facial-only",
        label: "Facial notes",
        type: "short_text",
        required: true,
        stepId: "step-2",
      },
    ];
    const steps = [
      { id: "step-1", title: "About you" },
      { id: "step-2", title: "Your enquiry" },
    ];
    const conditions = {
      facial_only: { fieldId: "topic", operator: "equals", value: "facial" },
    };
    const invalidCreate = await req(base, "/api/v1/forms", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: `${formKey}-bad`,
        fields: [{ ...fields[0], stepId: "missing-step" }],
        steps,
      },
    });
    expectError(invalidCreate, 400, "INVALID_REQUEST");
    const invalidCycle = await req(base, "/api/v1/forms", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: `${formKey}-cycle`,
        fields,
        steps,
        conditions: {
          name: { fieldId: "email", operator: "is_answered" },
          email: { fieldId: "name", operator: "is_answered" },
        },
      },
    });
    expectError(invalidCycle, 400, "INVALID_REQUEST");

    const createForm = await req(base, "/api/v1/forms", {
      method: "POST",
      cookie: ownerCookie,
      body: { key: formKey, fields, steps, conditions },
    });
    check(createForm.status === 201, `form create failed: ${createForm.text}`);
    const created = formCreateResponseSchema.parse(createForm.json);
    check(
      created.form.key === formKey &&
        created.form.liveVersionId === null &&
        created.version.number === 1 &&
        created.version.actions.length === 3 &&
        created.version.actions.map((action) => action.kind).join(",") ===
          "contact_intake,consent_record,notification",
      `created form mismatch: ${JSON.stringify(created)}`,
    );
    expectError(
      await req(base, "/api/v1/forms", {
        method: "POST",
        cookie: ownerCookie,
        body: { key: formKey, fields, steps, conditions },
      }),
      409,
      "FORM_KEY_CONFLICT",
    );
    const formId = created.form.id;
    const version1 = created.version;
    expectError(
      await req(base, `/api/v1/public/forms/${formKey}`),
      404,
      "FORM_VERSION_NOT_PUBLISHED",
    );
    const publish1 = await req(base, `/api/v1/forms/${formId}/versions/${version1.id}/publish`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(publish1.status === 200, `publish failed: ${publish1.text}`);
    const published = formPublishResponseSchema.parse(publish1.json);
    check(
      published.form.liveVersionId === version1.id && published.version.publishedAt !== null,
      "publish state mismatch",
    );
    const publicForm = publicFormResponseSchema.parse(
      (await req(base, `/api/v1/public/forms/${formKey}`)).json,
    );
    check(
      publicForm.form.versionId === version1.id &&
        publicForm.form.fields.length === 5 &&
        publicForm.form.steps.length === 2 &&
        publicForm.form.conditions.facial_only?.operator === "equals",
      `public form mismatch: ${JSON.stringify(publicForm)}`,
    );
    const formPage = await req(base, `/forms/${formKey}`);
    check(
      formPage.status === 200 && formPage.text.includes("Form"),
      `public form page missing: ${formPage.status}`,
    );
    pass(
      `M10.A-1 ${dialect}: form validation, durable draft/publish, public metadata and authorization verified`,
    );

    // M10-1: valid two-step submission idempotency, hidden discard, consent, CRM + notification intent.
    const idempotencyKey = `form-sub-${dialect}-1`;
    const submissionBody = {
      versionId: version1.id,
      answers: {
        name: "Ada Lovelace",
        email: `ada-m10a-${dialect}@example.test`,
        topic: "massage",
        details: "Please call after lunch",
        facial_only: "hidden-answer-marker",
      },
      consents: [{ purpose: "marketing_email", channel: "email", granted: true }],
      source: {
        pageUrl: `https://example.test/forms/${formKey}?email=leak@example.test#fragment`,
        locale: "en",
        submissionKey: idempotencyKey,
      },
    };
    const submit1 = await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: submissionBody,
    });
    check(submit1.status === 201, `submission failed: ${submit1.text}`);
    const receipt1 = formSubmissionReceiptSchema.parse(submit1.json);
    check(
      receipt1.status === "received" &&
        receipt1.versionId === version1.id &&
        receipt1.submissionId !== null,
      `submission receipt mismatch: ${JSON.stringify(receipt1)}`,
    );
    const submissionId = receipt1.submissionId;
    check(submissionId !== null, "submission id missing");
    const retry1 = await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: submissionBody,
    });
    check(retry1.status === 200, `submission retry failed: ${retry1.text}`);
    const retryReceipt = formSubmissionReceiptSchema.parse(retry1.json);
    check(
      retryReceipt.status === "duplicate" && retryReceipt.submissionId === submissionId,
      "idempotent retry did not return duplicate receipt",
    );
    const countsAfterSubmit = await db.inspector.query<{
      submissions: number | string;
      actions: number | string;
      activities: number | string;
      jobs: number | string;
      consents: number | string;
      events: number | string;
      audits: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM form_submission) AS submissions,
        (SELECT COUNT(*) FROM form_submission_action) AS actions,
        (SELECT COUNT(*) FROM crm_activity WHERE source_key = ?) AS activities,
        (SELECT COUNT(*) FROM job WHERE kind = 'notice.event') AS jobs,
        (SELECT COUNT(*) FROM consent WHERE subject = ?) AS consents,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'form.submitted') AS events,
        (SELECT COUNT(*) FROM audit WHERE action = 'form.submission_received') AS audits`,
      [`form-submission:${submissionId}`, `email:ada-m10a-${dialect}@example.test`],
    );
    check(
      Number(countsAfterSubmit[0]?.submissions) === 1 &&
        Number(countsAfterSubmit[0]?.actions) === 3 &&
        Number(countsAfterSubmit[0]?.activities) === 1 &&
        Number(countsAfterSubmit[0]?.jobs) === 1 &&
        Number(countsAfterSubmit[0]?.consents) === 1 &&
        Number(countsAfterSubmit[0]?.events) === 1 &&
        Number(countsAfterSubmit[0]?.audits) === 1,
      `idempotent submission duplicated durable effects: ${JSON.stringify(countsAfterSubmit)}`,
    );
    const detail = formSubmissionDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/forms/${formId}/submissions/${submissionId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      detail.submission.status === "processed" &&
        detail.submission.identityStatus === "created" &&
        detail.submission.contactId !== null &&
        detail.submission.activityId !== null &&
        detail.submission.subjectKey === `email:ada-m10a-${dialect}@example.test` &&
        detail.submission.answers.name === "Ada Lovelace" &&
        detail.submission.answers.email === `ada-m10a-${dialect}@example.test` &&
        detail.submission.answers.topic === "massage" &&
        detail.submission.answers.details === "Please call after lunch" &&
        !("facial_only" in detail.submission.answers) &&
        !JSON.stringify(detail).includes("hidden-answer-marker") &&
        !JSON.stringify(detail.submission.attribution).includes("leak@example.test") &&
        JSON.stringify(detail.submission.attribution).includes(`/forms/${formKey}`) &&
        detail.actions.length === 3 &&
        detail.actions.some(
          (action) =>
            action.actionKind === "contact_intake" &&
            action.outcome === "completed" &&
            action.detail.activityId === detail.submission.activityId,
        ) &&
        detail.actions.some(
          (action) =>
            action.actionKind === "consent_record" &&
            action.outcome === "completed" &&
            action.detail.count === 1,
        ) &&
        detail.actions.some(
          (action) => action.actionKind === "notification" && action.outcome === "queued",
        ),
      `submission detail mismatch: ${JSON.stringify(detail)}`,
    );
    const consentRows = await db.inspector.query<{
      purpose: string;
      channel: string;
      choice: string;
      source: string;
    }>("SELECT purpose, channel, choice, source FROM consent WHERE subject = ?", [
      `email:ada-m10a-${dialect}@example.test`,
    ]);
    check(
      consentRows.length === 1 &&
        consentRows[0]?.purpose === "marketing_email" &&
        consentRows[0]?.channel === "email" &&
        consentRows[0]?.choice === "granted" &&
        consentRows[0]?.source === `form:${formKey}`,
      `consent record mismatch: ${JSON.stringify(consentRows)}`,
    );
    const submissionAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'form.submission_received'",
    );
    check(
      submissionAudit.length === 1 &&
        !JSON.stringify(parseJson(submissionAudit[0]?.change)).includes("Ada Lovelace") &&
        !JSON.stringify(parseJson(submissionAudit[0]?.change)).includes("hidden-answer-marker") &&
        (parseJson(submissionAudit[0]?.change) as { hiddenFieldCount?: number })
          .hiddenFieldCount === 1,
      "submission audit leaked answers or missed hidden count",
    );
    const submittedOutbox = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'form.submitted'",
    );
    const submittedPayload = parseJson(submittedOutbox[0]?.payload);
    check(
      submittedOutbox.length === 1 &&
        Object.keys(submittedPayload).sort().join(",") === "submissionId,versionId" &&
        submittedPayload.submissionId === submissionId,
      "form.submitted event mismatch",
    );
    const csvExport = await req(base, `/api/v1/forms/${formId}/submissions/export.csv`, {
      cookie: ownerCookie,
    });
    check(
      csvExport.status === 200 &&
        csvExport.text.includes(submissionId) &&
        csvExport.text.includes("Ada Lovelace") &&
        !csvExport.text.includes("hidden-answer-marker") &&
        !csvExport.text.includes("leak@example.test"),
      "submissions CSV export mismatch",
    );
    runWorker();
    const ownerNotices = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=form.submission", { cookie: ownerCookie })).json,
    );
    const noFormNotices = noticeListResponseSchema.parse(
      (await req(base, "/api/v1/notices?kind=form.submission", { cookie: noFormCookie })).json,
    );
    check(
      ownerNotices.notices.length === 1 &&
        ownerNotices.notices[0]?.target === `/admin/forms?submission=${submissionId}` &&
        ownerNotices.notices[0]?.sourceKey === `form.submission:${submissionId}` &&
        noFormNotices.notices.length === 0,
      `form notification mismatch: owner=${JSON.stringify(ownerNotices)} other=${JSON.stringify(noFormNotices)}`,
    );
    pass(
      `M10.A-2 ${dialect}: two-step submission retry produced one submission/activity/notification intent; hidden answer discarded; consent, CRM contact/activity, audit, outbox and CSV verified`,
    );

    // M10-2 missing visible required field fails with no writes.
    const beforeMissing = await db.inspector.query<{
      submissions: number | string;
      activities: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM form_submission) AS submissions, (SELECT COUNT(*) FROM crm_activity) AS activities",
    );
    expectError(
      await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
        method: "POST",
        headers: { "idempotency-key": `missing-${dialect}` },
        body: {
          versionId: version1.id,
          answers: {
            name: "Grace Hopper",
            email: `grace-m10a-${dialect}@example.test`,
            topic: "massage",
          },
        },
      }),
      400,
      "FORM_INVALID_VALUES",
    );
    expectError(
      await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
        method: "POST",
        headers: { "idempotency-key": `unknown-${dialect}` },
        body: {
          versionId: version1.id,
          answers: {
            name: "Grace Hopper",
            email: `grace-m10a-${dialect}@example.test`,
            topic: "massage",
            details: "Hello",
            unknownField: "x",
          },
        },
      }),
      400,
      "FORM_INVALID_VALUES",
    );
    const afterMissing = await db.inspector.query<{
      submissions: number | string;
      activities: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM form_submission) AS submissions, (SELECT COUNT(*) FROM crm_activity) AS activities",
    );
    check(
      Number(beforeMissing[0]?.submissions) === Number(afterMissing[0]?.submissions) &&
        Number(beforeMissing[0]?.activities) === Number(afterMissing[0]?.activities),
      "invalid answers wrote submission or activity",
    );
    // Hidden required field is not enforced when condition is false.
    const hiddenRequired = await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
      method: "POST",
      headers: { "idempotency-key": `hidden-${dialect}` },
      body: {
        versionId: version1.id,
        answers: {
          name: "Grace Hopper",
          email: `grace-m10a-${dialect}@example.test`,
          topic: "massage",
          details: "No hidden answer needed",
        },
      },
    });
    check(
      hiddenRequired.status === 201,
      `hidden required field blocked submission: ${hiddenRequired.text}`,
    );
    formSubmissionReceiptSchema.parse(hiddenRequired.json);
    pass(
      `M10.A-3 ${dialect}: missing visible required field and unknown field rejected without writes; hidden required field not enforced`,
    );

    // M10-3 outdated version conflicts without attaching answers; idempotency conflict and trap.
    expectError(
      await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
        method: "POST",
        headers: { "idempotency-key": idempotencyKey },
        body: { ...submissionBody, answers: { ...submissionBody.answers, details: "Different" } },
      }),
      409,
      "FORM_IDEMPOTENCY_CONFLICT",
    );
    const trapResult = await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
      method: "POST",
      headers: { "idempotency-key": `trap-${dialect}` },
      body: {
        versionId: version1.id,
        answers: {
          name: "Bot",
          email: `bot-m10a-${dialect}@example.test`,
          topic: "massage",
          details: "spam",
        },
        source: { trap: "filled" },
      },
    });
    check(trapResult.status === 202, `trap status mismatch: ${trapResult.text}`);
    check(
      formSubmissionReceiptSchema.parse(trapResult.json).status === "ignored",
      "trap receipt mismatch",
    );
    const version2Fields = fields.map((field) =>
      field.id === "details" ? { ...field, label: "Enquiry details (updated)" } : field,
    );
    const createV2 = await req(base, `/api/v1/forms/${formId}/versions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { fields: version2Fields, steps, conditions },
    });
    check(createV2.status === 201, `version2 create failed: ${createV2.text}`);
    const version2 = formVersionResponseSchema.parse(createV2.json).version;
    check(version2.number === 2, "version2 number mismatch");
    const publish2 = await req(base, `/api/v1/forms/${formId}/versions/${version2.id}/publish`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(publish2.status === 200, `publish2 failed: ${publish2.text}`);
    const publicV2 = publicFormResponseSchema.parse(
      (await req(base, `/api/v1/public/forms/${formKey}`)).json,
    );
    check(publicV2.form.versionId === version2.id, "public form did not switch to v2");
    const beforeConflict = await db.inspector.query<{
      submissions: number | string;
      activities: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM form_submission) AS submissions, (SELECT COUNT(*) FROM crm_activity) AS activities",
    );
    expectError(
      await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
        method: "POST",
        headers: { "idempotency-key": `outdated-${dialect}` },
        body: {
          versionId: version1.id,
          answers: {
            name: "Old Form",
            email: `old-m10a-${dialect}@example.test`,
            topic: "massage",
            details: "Stale version answer",
          },
        },
      }),
      409,
      "FORM_VERSION_CONFLICT",
    );
    const afterConflict = await db.inspector.query<{
      submissions: number | string;
      activities: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM form_submission) AS submissions, (SELECT COUNT(*) FROM crm_activity) AS activities",
    );
    check(
      Number(beforeConflict[0]?.submissions) === Number(afterConflict[0]?.submissions) &&
        Number(beforeConflict[0]?.activities) === Number(afterConflict[0]?.activities),
      "outdated form submission wrote data",
    );
    const v2Submit = await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
      method: "POST",
      headers: { "idempotency-key": `v2-${dialect}` },
      body: {
        versionId: version2.id,
        answers: {
          name: "New Form",
          email: `new-m10a-${dialect}@example.test`,
          topic: "facial",
          details: "Facial details",
          facial_only: "Visible facial field",
        },
      },
    });
    check(v2Submit.status === 201, `v2 submit failed: ${v2Submit.text}`);
    const v2Detail = formSubmissionDetailResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/forms/${formId}/submissions/${formSubmissionReceiptSchema.parse(v2Submit.json).submissionId}`,
          { cookie: ownerCookie },
        )
      ).json,
    );
    check(
      v2Detail.submission.answers.facial_only === "Visible facial field",
      "visible conditional field not stored",
    );
    const list = formSubmissionListResponseSchema.parse(
      (
        await req(base, `/api/v1/forms/${formId}/submissions?status=processed`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(list.submissions.length >= 3, "submission list filter mismatch");
    const detailForm = formDetailResponseSchema.parse(
      (await req(base, `/api/v1/forms/${formId}`, { cookie: ownerCookie })).json,
    );
    expectError(
      await req(
        base,
        `/api/v1/forms/${formId}/submissions/${submissionId}/actions/consent_record/retry`,
        { method: "POST", cookie: ownerCookie, body: {} },
      ),
      409,
      "FORM_ACTION_NOT_RETRYABLE",
    );
    expectError(
      await req(
        base,
        `/api/v1/forms/${formId}/submissions/${submissionId}/actions/missing-action/retry`,
        { method: "POST", cookie: ownerCookie, body: {} },
      ),
      404,
      "FORM_ACTION_NOT_FOUND",
    );
    const formsList = formListResponseSchema.parse(
      (await req(base, "/api/v1/forms", { cookie: ownerCookie })).json,
    );
    check(
      detailForm.versions.length === 2 &&
        detailForm.form.liveVersionId === version2.id &&
        formsList.forms.some((form) => form.id === formId),
      "form detail/list mismatch",
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 73, "schema level 73 not recorded");
    pass(
      `M10.A-4 ${dialect}: outdated version conflict wrote nothing; idempotency conflict/trap/list/retry guards and schema level 73 verified`,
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
  process.stdout.write("M10.A checks passed\n");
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
