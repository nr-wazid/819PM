#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  assessmentResultListResponseSchema,
  assessmentResultSchema,
  claimOwnerResponseSchema,
  formCreateResponseSchema,
  formPublishResponseSchema,
  formSubmissionReceiptSchema,
  instrumentListResponseSchema,
  instrumentResponseSchema,
  interactiveEvaluationResponseSchema,
  publicFormResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M11A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m11a-"));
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
    const path = join(workDir, `m11a-${databaseCounter}.sqlite`);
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
  const name = `svc_m11a_${process.pid}_${databaseCounter}`;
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
    BETTER_AUTH_SECRET: `m11a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m11a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m11a-${dialect}@example.test`;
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
    const noEvalSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `noeval-m11a-${dialect}@example.test`, password: PASSWORD, name: "No Eval" },
    });
    check(noEvalSignUp.status === 200, `no-eval signup failed: ${noEvalSignUp.text}`);
    const noEvalCookie = cookieHeader(noEvalSignUp.response);

    const ownerRules = await db.inspector.query<{ ability: string }>(
      "SELECT r.ability FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = 'interactive.evaluate'",
    );
    check(ownerRules.length === 1, "owner interactive.evaluate rule missing");
    const adminPage = await req(base, "/admin/interactive");
    check(
      adminPage.status === 200 && adminPage.text.includes("Interactive questionnaires"),
      "interactive admin page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/interactive"),
      "interactive nav link missing",
    );
    expectError(await req(base, "/api/v1/instruments"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/instruments", { cookie: noEvalCookie }), 403, "FORBIDDEN");

    const formKey = `wellbeing-form-${dialect}`;
    const fields = [
      {
        id: "q1",
        key: "q1",
        label: "Primary score",
        type: "short_text",
        required: true,
        stepId: "step-1",
      },
      {
        id: "q2",
        key: "q2",
        label: "Secondary score",
        type: "short_text",
        required: true,
        stepId: "step-1",
      },
      {
        id: "divisor",
        key: "divisor",
        label: "Days",
        type: "short_text",
        required: true,
        stepId: "step-1",
      },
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
        id: "hidden_detail",
        key: "hidden_detail",
        label: "Branch detail",
        type: "short_text",
        required: false,
        stepId: "step-1",
      },
    ];
    const steps = [{ id: "step-1", title: "Wellbeing questions" }];
    const conditions = {
      hidden_detail: { fieldId: "q1", operator: "equals", value: "99" },
    };
    const createFormResponse = await req(base, "/api/v1/forms", {
      method: "POST",
      cookie: ownerCookie,
      body: { key: formKey, fields, steps, conditions },
    });
    check(createFormResponse.status === 201, `form create failed: ${createFormResponse.text}`);
    const createdForm = formCreateResponseSchema.parse(createFormResponse.json);
    const formId = createdForm.form.id;
    const formVersionId = createdForm.version.id;
    const publishResponse = await req(
      base,
      `/api/v1/forms/${formId}/versions/${formVersionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(publishResponse.status === 200, `publish failed: ${publishResponse.text}`);
    formPublishResponseSchema.parse(publishResponse.json);

    const rulesV1 = {
      precision: 2,
      rounding: "half_up",
      scoreUnit: "score",
      inputs: [
        { key: "q1", fieldKey: "q1", type: "number", unit: "score", required: true },
        { key: "q2", fieldKey: "q2", type: "number", unit: "score", required: true },
        { key: "divisor", fieldKey: "divisor", type: "number", unit: "scalar", required: true },
      ],
      score: {
        op: "add",
        left: { op: "input", key: "q2" },
        right: {
          op: "div",
          left: { op: "input", key: "q1" },
          right: { op: "input", key: "divisor" },
        },
      },
      reasons: [
        {
          key: "daily_load",
          label: "Daily load",
          expression: {
            op: "div",
            left: { op: "input", key: "q1" },
            right: { op: "input", key: "divisor" },
          },
        },
        { key: "symptom_total", label: "Symptom total", expression: { op: "input", key: "q2" } },
      ],
    };
    const outputsV1 = {
      indicative: true,
      saveOnSubmission: true,
      assumptions: [
        "Answers are self-reported.",
        "Scores are rounded half-up to 2 decimals before banding.",
      ],
      nextStep: "Discuss these answers with a qualified practitioner.",
      m16SummaryFields: ["band", "score", "routeToHuman", "reason.daily_load"],
      bands: [
        {
          key: "high",
          label: "High",
          summary: "High reported symptom load.",
          min: 10,
          minInclusive: true,
          nextStep: "Book a consultation with a clinician.",
        },
        {
          key: "moderate",
          label: "Moderate",
          summary: "Moderate reported symptom load.",
          min: 5,
          minInclusive: true,
          max: 10,
          maxInclusive: false,
          nextStep: "A staff member should review this with you.",
          routeToHuman: true,
        },
        {
          key: "low",
          label: "Low",
          summary: "Low reported symptom load.",
          max: 5,
          maxInclusive: false,
          nextStep: "Monitor and seek advice if symptoms change.",
        },
      ],
    };
    const badRules = {
      ...rulesV1,
      score: {
        op: "add",
        left: { op: "input", key: "q1" },
        right: { op: "const", value: 5 },
      },
    };
    const invalidInstrument = await req(base, "/api/v1/instruments", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: "bad-units",
        name: "Bad units",
        kind: "screening",
        formVersionId,
        rules: badRules,
        outputs: outputsV1,
      },
    });
    expectError(invalidInstrument, 400, "INSTRUMENT_INVALID_RULES");
    const createInstrumentResponse = await req(base, "/api/v1/instruments", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: "wellbeing-score",
        name: "Wellbeing screening",
        kind: "screening",
        formVersionId,
        rules: rulesV1,
        outputs: outputsV1,
        scale: 20,
      },
    });
    check(
      createInstrumentResponse.status === 201,
      `instrument create failed: ${createInstrumentResponse.text}`,
    );
    const instrumentV1 = instrumentResponseSchema.parse(createInstrumentResponse.json).instrument;
    check(
      instrumentV1.key === "wellbeing-score" &&
        instrumentV1.version === 1 &&
        instrumentV1.kind === "screening" &&
        instrumentV1.formVersionId === formVersionId &&
        instrumentV1.scale === 20 &&
        instrumentV1.rules.inputs.length === 3 &&
        instrumentV1.outputs.bands.length === 3,
      `instrument v1 mismatch: ${JSON.stringify(instrumentV1)}`,
    );
    expectError(
      await req(base, "/api/v1/instruments", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          key: "wellbeing-score",
          name: "Duplicate key",
          kind: "screening",
          formVersionId,
          rules: rulesV1,
          outputs: outputsV1,
        },
      }),
      409,
      "INSTRUMENT_KEY_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/instruments", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          key: "other-instrument",
          name: "Other instrument",
          kind: "quiz",
          formVersionId,
          rules: rulesV1,
          outputs: outputsV1,
        },
      }),
      409,
      "INSTRUMENT_VERSION_CONFLICT",
    );
    const instrumentList = instrumentListResponseSchema.parse(
      (await req(base, "/api/v1/instruments", { cookie: ownerCookie })).json,
    );
    check(
      instrumentList.instruments.length === 1 &&
        instrumentList.instruments[0]?.id === instrumentV1.id,
      "instrument list mismatch",
    );
    const publicForm = publicFormResponseSchema.parse(
      (await req(base, `/api/v1/public/forms/${formKey}`)).json,
    );
    check(
      publicForm.form.instrument?.key === "wellbeing-score" &&
        publicForm.form.instrument.version === 1 &&
        publicForm.form.instrument.saveOnSubmission === true &&
        publicForm.form.instrument.scale === 20,
      `public form instrument metadata mismatch: ${JSON.stringify(publicForm)}`,
    );
    const formPage = await req(base, `/forms/${formKey}`);
    check(formPage.status === 200 && formPage.text.includes("Form"), "public form page missing");
    const auditCreated = await db.inspector.query<{ action: string }>(
      "SELECT action FROM audit WHERE action IN ('instrument.created','instrument.version_created') ORDER BY action",
    );
    check(
      auditCreated.length === 1 && auditCreated[0]?.action === "instrument.created",
      "instrument audit mismatch",
    );
    pass(
      `M11.A-1 ${dialect}: owner interactive.evaluate rule, pages, published-form binding, typed rule validation (unit mismatch/key/version conflicts) and instrument v1 persisted`,
    );

    // M11-1: inclusive threshold, ordered bands, precision/rounding, explainable reasons; previews transient.
    const previewAnswers = { q1: "10", q2: "0", divisor: "1" };
    const adminPreview = await req(base, "/api/v1/instruments/wellbeing-score/evaluate", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 1, answers: previewAnswers },
    });
    check(adminPreview.status === 200, `admin preview failed: ${adminPreview.text}`);
    const evalHigh = interactiveEvaluationResponseSchema.parse(adminPreview.json);
    check(
      evalHigh.instrumentKey === "wellbeing-score" &&
        evalHigh.instrumentVersion === 1 &&
        evalHigh.band.key === "high" &&
        evalHigh.score === 10 &&
        evalHigh.scoreFormatted === "10.00" &&
        evalHigh.scoreUnit === "score" &&
        evalHigh.scale === 20 &&
        evalHigh.reasons.length === 2 &&
        evalHigh.reasons[0]?.key === "daily_load" &&
        evalHigh.reasons[0]?.formatted === "10.00" &&
        evalHigh.reasons[0]?.value === 10 &&
        evalHigh.assumptions.length === 2 &&
        evalHigh.nextStep === "Book a consultation with a clinician." &&
        evalHigh.indicative === true &&
        evalHigh.routeToHuman === false,
      `threshold inclusive result mismatch: ${JSON.stringify(evalHigh)}`,
    );
    expectError(
      await req(base, "/api/v1/instruments/wellbeing-score/evaluate", {
        method: "POST",
        body: { version: 1, answers: previewAnswers },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/instruments/wellbeing-score/evaluate", {
        method: "POST",
        cookie: noEvalCookie,
        body: { version: 1, answers: previewAnswers },
      }),
      403,
      "FORBIDDEN",
    );
    const publicPreview = await req(base, "/api/v1/public/instruments/wellbeing-score/evaluate", {
      method: "POST",
      body: { version: 1, answers: { q1: "9", q2: "0", divisor: "1" } },
    });
    check(publicPreview.status === 200, `public preview failed: ${publicPreview.text}`);
    const evalModerate = interactiveEvaluationResponseSchema.parse(publicPreview.json);
    check(
      evalModerate.band.key === "moderate" &&
        evalModerate.score === 9 &&
        evalModerate.routeToHuman === true &&
        evalModerate.nextStep === "A staff member should review this with you.",
      `moderate result mismatch: ${JSON.stringify(evalModerate)}`,
    );
    const thresholdModerate = interactiveEvaluationResponseSchema.parse(
      (
        await req(base, "/api/v1/public/instruments/wellbeing-score/evaluate", {
          method: "POST",
          body: { version: 1, answers: { q1: "5", q2: "0", divisor: "1" } },
        })
      ).json,
    );
    check(
      thresholdModerate.band.key === "moderate" && thresholdModerate.score === 5,
      `moderate inclusive threshold mismatch: ${JSON.stringify(thresholdModerate)}`,
    );
    const thresholdLow = interactiveEvaluationResponseSchema.parse(
      (
        await req(base, "/api/v1/public/instruments/wellbeing-score/evaluate", {
          method: "POST",
          body: { version: 1, answers: { q1: "4.9", q2: "0", divisor: "1" } },
        })
      ).json,
    );
    check(
      thresholdLow.band.key === "low" && thresholdLow.score === 4.9,
      `low threshold mismatch: ${JSON.stringify(thresholdLow)}`,
    );
    const precisionResult = interactiveEvaluationResponseSchema.parse(
      (
        await req(base, "/api/v1/public/instruments/wellbeing-score/evaluate", {
          method: "POST",
          body: { version: 1, answers: { q1: "19", q2: "0", divisor: "3" } },
        })
      ).json,
    );
    check(
      precisionResult.score === 6.33 &&
        precisionResult.scoreFormatted === "6.33" &&
        precisionResult.band.key === "moderate",
      `rounding precision mismatch: ${JSON.stringify(precisionResult)}`,
    );
    const transientCounts = await db.inspector.query<{
      results: number | string;
      events: number | string;
      audits: number | string;
      submissions: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM assessment_result) AS results,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'assessment.saved') AS events,
        (SELECT COUNT(*) FROM audit WHERE action = 'assessment.saved') AS audits,
        (SELECT COUNT(*) FROM form_submission) AS submissions`,
    );
    check(
      Number(transientCounts[0]?.results) === 0 &&
        Number(transientCounts[0]?.events) === 0 &&
        Number(transientCounts[0]?.audits) === 0 &&
        Number(transientCounts[0]?.submissions) === 0,
      `preview was not transient: ${JSON.stringify(transientCounts)}`,
    );
    pass(
      `M11.A-2 ${dialect}: inclusive threshold chose high at 10, moderate at 5 and low below 5; 19/3 rounded half-up to 6.33; reasons/assumptions/indicative/human routing returned; admin/public previews wrote zero results/events`,
    );

    // M11-2: invalid divisor and missing/invalid inputs are field errors, never fabricated results.
    const zeroPreview = await req(base, "/api/v1/public/instruments/wellbeing-score/evaluate", {
      method: "POST",
      body: { version: 1, answers: { q1: "10", q2: "0", divisor: "0" } },
    });
    expectError(zeroPreview, 400, "ASSESSMENT_INVALID_VALUES");
    check(
      zeroPreview.text.includes("divisor") && zeroPreview.text.includes("divisor must not be zero"),
      `zero divisor error lacks field detail: ${zeroPreview.text}`,
    );
    const zeroAdmin = await req(base, "/api/v1/instruments/wellbeing-score/evaluate", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 1, answers: { q1: "10", q2: "0", divisor: "0" } },
    });
    expectError(zeroAdmin, 400, "ASSESSMENT_INVALID_VALUES");
    const missingInput = await req(base, "/api/v1/public/instruments/wellbeing-score/evaluate", {
      method: "POST",
      body: { version: 1, answers: { q1: "10", q2: "0" } },
    });
    expectError(missingInput, 400, "ASSESSMENT_INVALID_VALUES");
    check(
      missingInput.text.includes("divisor") && missingInput.text.includes("answer is required"),
      `missing input error lacks field detail: ${missingInput.text}`,
    );
    const invalidNumber = await req(base, "/api/v1/public/instruments/wellbeing-score/evaluate", {
      method: "POST",
      body: { version: 1, answers: { q1: "abc", q2: "0", divisor: "1" } },
    });
    expectError(invalidNumber, 400, "ASSESSMENT_INVALID_VALUES");
    check(
      invalidNumber.text.includes("q1") && invalidNumber.text.includes("finite number"),
      `invalid number error lacks field detail: ${invalidNumber.text}`,
    );
    const zeroSubmission = await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
      method: "POST",
      headers: { "idempotency-key": `m11a-zero-${dialect}` },
      body: {
        versionId: formVersionId,
        answers: {
          q1: "10",
          q2: "0",
          divisor: "0",
          name: "Invalid Submission",
          email: `invalid-m11a-${dialect}@example.test`,
        },
      },
    });
    expectError(zeroSubmission, 400, "ASSESSMENT_INVALID_VALUES");
    check(
      zeroSubmission.text.includes("divisor") &&
        zeroSubmission.text.includes("divisor must not be zero"),
      `submission zero divisor error lacks field detail: ${zeroSubmission.text}`,
    );
    const zeroCounts = await db.inspector.query<{
      submissions: number | string;
      results: number | string;
      events: number | string;
      audits: number | string;
      contacts: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM form_submission) AS submissions,
        (SELECT COUNT(*) FROM assessment_result) AS results,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'assessment.saved') AS events,
        (SELECT COUNT(*) FROM audit WHERE action = 'assessment.saved') AS audits,
        (SELECT COUNT(*) FROM crm_contact) AS contacts`,
    );
    check(
      Number(zeroCounts[0]?.submissions) === 0 &&
        Number(zeroCounts[0]?.results) === 0 &&
        Number(zeroCounts[0]?.events) === 0 &&
        Number(zeroCounts[0]?.audits) === 0 &&
        Number(zeroCounts[0]?.contacts) === 0,
      `invalid divisor wrote partial data: ${JSON.stringify(zeroCounts)}`,
    );
    pass(
      `M11.A-3 ${dialect}: zero divisor, missing input and non-numeric input returned 400 field errors; invalid form submission wrote no submission, result, CRM contact, audit or event`,
    );

    // M11-3: saved result on submission without marketing consent, CRM approved summary, audit/outbox; versioning reproducibility.
    const submissionBody = {
      versionId: formVersionId,
      answers: {
        q1: "9",
        q2: "0",
        divisor: "1",
        name: "Mira Patient",
        email: `mira-m11a-${dialect}@example.test`,
        hidden_detail: "hidden-answer-marker",
      },
      source: {
        pageUrl: `https://example.test/forms/${formKey}?email=leak@example.test#fragment`,
        locale: "en",
        submissionKey: `m11a-sub-${dialect}`,
      },
    };
    const submitResponse = await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
      method: "POST",
      headers: { "idempotency-key": `m11a-sub-${dialect}` },
      body: submissionBody,
    });
    check(submitResponse.status === 201, `valid submission failed: ${submitResponse.text}`);
    const receipt = formSubmissionReceiptSchema.parse(submitResponse.json);
    check(
      receipt.status === "received" &&
        receipt.submissionId !== null &&
        receipt.versionId === formVersionId &&
        receipt.assessment !== undefined,
      `submission receipt missing assessment: ${JSON.stringify(receipt)}`,
    );
    const savedV1 = assessmentResultSchema.parse(receipt.assessment);
    check(
      savedV1.instrumentKey === "wellbeing-score" &&
        savedV1.instrumentVersion === 1 &&
        savedV1.instrumentId === instrumentV1.id &&
        savedV1.submissionId === receipt.submissionId &&
        savedV1.bandKey === "moderate" &&
        savedV1.bandLabel === "Moderate" &&
        savedV1.score === 9 &&
        savedV1.scoreFormatted === "9.00" &&
        savedV1.reasons.length === 2 &&
        savedV1.assumptions.length === 2 &&
        savedV1.indicative === true &&
        savedV1.routeToHuman === true &&
        savedV1.nextStep === "A staff member should review this with you.",
      `saved assessment mismatch: ${JSON.stringify(savedV1)}`,
    );
    const submissionId = receipt.submissionId;
    const resultRows = await db.inspector.query<{
      id: string;
      instrument_id: string;
      submission_id: string;
      band: string;
      score: string | number | null;
      route_to_human: number | boolean;
    }>(
      "SELECT id, instrument_id, submission_id, band, score, route_to_human FROM assessment_result WHERE id = ?",
      [savedV1.id],
    );
    check(
      resultRows.length === 1 &&
        resultRows[0]?.instrument_id === instrumentV1.id &&
        resultRows[0]?.submission_id === submissionId &&
        resultRows[0]?.band === "moderate" &&
        String(resultRows[0]?.score) === "9.00" &&
        (resultRows[0]?.route_to_human === true || Number(resultRows[0]?.route_to_human) === 1),
      `saved result row mismatch: ${JSON.stringify(resultRows)}`,
    );
    const savedAudits = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'assessment.saved'",
    );
    const savedAuditText = JSON.stringify(savedAudits.map((row) => parseJson(row.change)));
    check(
      savedAudits.length === 1 &&
        !savedAuditText.includes("Mira Patient") &&
        !savedAuditText.includes(`mira-m11a-${dialect}@example.test`) &&
        !savedAuditText.includes("hidden-answer-marker") &&
        savedAuditText.includes(savedV1.id),
      `assessment audit mismatch/leak: ${savedAuditText}`,
    );
    const savedEvents = await db.inspector.query<{ payload: unknown; aggregate_id: string }>(
      "SELECT payload, aggregate_id FROM outbox WHERE event_type = 'assessment.saved'",
    );
    const savedEventPayload = parseJson<Record<string, unknown>>(savedEvents[0]?.payload);
    check(
      savedEvents.length === 1 &&
        Object.keys(savedEventPayload).sort().join(",") === "resultId,submissionId" &&
        savedEventPayload.resultId === savedV1.id &&
        savedEventPayload.submissionId === submissionId &&
        savedEvents[0]?.aggregate_id === savedV1.id,
      `assessment.saved outbox mismatch: ${JSON.stringify(savedEvents)}`,
    );
    const formEvents = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'form.submitted'",
    );
    const formEventPayload = parseJson<Record<string, unknown>>(formEvents[0]?.payload);
    check(
      formEvents.length === 1 &&
        Object.keys(formEventPayload).sort().join(",") === "submissionId,versionId" &&
        formEventPayload.submissionId === submissionId,
      `form.submitted event changed: ${JSON.stringify(formEvents)}`,
    );
    const submissionDetail = await req(
      base,
      `/api/v1/forms/${formId}/submissions/${submissionId}`,
      { cookie: ownerCookie },
    );
    check(submissionDetail.status === 200, "submission detail failed");
    const submissionDetailJson = submissionDetail.json as {
      submission: { answers: Record<string, unknown>; contactId: string | null };
    };
    check(
      !("hidden_detail" in submissionDetailJson.submission.answers) &&
        submissionDetailJson.submission.contactId !== null,
      "hidden answer persisted or contact missing",
    );
    const contactId = submissionDetailJson.submission.contactId;
    const crmAssessment = await db.inspector.query<{ summary: unknown; contact_id: string }>(
      "SELECT summary, contact_id FROM crm_activity WHERE source_key = ?",
      [`assessment:${savedV1.id}`],
    );
    const crmSummary = parseJson<Record<string, unknown>>(crmAssessment[0]?.summary);
    const crmSummaryKeys = Object.keys(crmSummary).sort().join(",");
    const crmSummaryText = JSON.stringify(crmSummary);
    check(
      crmAssessment.length === 1 &&
        crmAssessment[0]?.contact_id === contactId &&
        crmSummaryKeys ===
          "band,instrumentKey,instrumentVersion,reason.daily_load,resultId,routeToHuman,score" &&
        crmSummary.band === "moderate" &&
        crmSummary.score === 9 &&
        crmSummary.routeToHuman === true &&
        crmSummary["reason.daily_load"] === 9 &&
        !crmSummaryText.includes("Mira Patient") &&
        !crmSummaryText.includes(`mira-m11a-${dialect}@example.test`) &&
        !crmSummaryText.includes("hidden-answer-marker"),
      `M16 approved assessment summary mismatch/leak: ${crmSummaryText}`,
    );
    const resultsResponse = assessmentResultListResponseSchema.parse(
      (
        await req(base, "/api/v1/instruments/wellbeing-score/results", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      resultsResponse.results.length === 1 && resultsResponse.results[0]?.id === savedV1.id,
      `instrument results listing mismatch: ${JSON.stringify(resultsResponse)}`,
    );
    expectError(
      await req(base, "/api/v1/instruments/wellbeing-score/results", { cookie: noEvalCookie }),
      403,
      "FORBIDDEN",
    );
    const retryResponse = await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
      method: "POST",
      headers: { "idempotency-key": `m11a-sub-${dialect}` },
      body: submissionBody,
    });
    check(retryResponse.status === 200, `submission retry failed: ${retryResponse.text}`);
    const retryReceipt = formSubmissionReceiptSchema.parse(retryResponse.json);
    check(
      retryReceipt.status === "duplicate" && retryReceipt.submissionId === submissionId,
      "assessment retry was not idempotent",
    );
    const retryCounts = await db.inspector.query<{
      results: number | string;
      events: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM assessment_result) AS results,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'assessment.saved') AS events`,
    );
    check(
      Number(retryCounts[0]?.results) === 1 && Number(retryCounts[0]?.events) === 1,
      `assessment retry duplicated results/events: ${JSON.stringify(retryCounts)}`,
    );

    const rulesV2 = {
      ...rulesV1,
      reasons: rulesV1.reasons,
    };
    const outputsV2 = {
      ...outputsV1,
      assumptions: ["Answers are self-reported.", "Version 2 uses an 8-point high threshold."],
      bands: [
        {
          key: "high",
          label: "High",
          summary: "High reported symptom load (v2 threshold).",
          min: 8,
          minInclusive: true,
          nextStep: "Book a consultation with a clinician.",
        },
        {
          key: "moderate",
          label: "Moderate",
          summary: "Moderate reported symptom load (v2).",
          min: 4,
          minInclusive: true,
          max: 8,
          maxInclusive: false,
          nextStep: "A staff member should review this with you.",
          routeToHuman: true,
        },
        {
          key: "low",
          label: "Low",
          summary: "Low reported symptom load (v2).",
          max: 4,
          maxInclusive: false,
          nextStep: "Monitor and seek advice if symptoms change.",
        },
      ],
    };
    const version2Response = await req(base, "/api/v1/instruments/wellbeing-score/versions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Wellbeing screening v2",
        kind: "screening",
        formVersionId,
        rules: rulesV2,
        outputs: outputsV2,
        scale: 20,
      },
    });
    check(version2Response.status === 201, `instrument v2 failed: ${version2Response.text}`);
    const instrumentV2 = instrumentResponseSchema.parse(version2Response.json).instrument;
    check(
      instrumentV2.id !== instrumentV1.id &&
        instrumentV2.key === "wellbeing-score" &&
        instrumentV2.version === 2 &&
        instrumentV2.outputs.bands[0]?.min === 8,
      `instrument v2 mismatch: ${JSON.stringify(instrumentV2)}`,
    );
    const oldResultAfterEdit = assessmentResultListResponseSchema.parse(
      (
        await req(base, `/api/v1/instruments/${instrumentV1.id}/results`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      oldResultAfterEdit.results.length === 1 &&
        oldResultAfterEdit.results[0]?.id === savedV1.id &&
        oldResultAfterEdit.results[0]?.bandKey === "moderate" &&
        oldResultAfterEdit.results[0]?.score === 9 &&
        oldResultAfterEdit.results[0]?.instrumentVersion === 1,
      `editing rubric altered earlier saved result: ${JSON.stringify(oldResultAfterEdit)}`,
    );
    const oldRubricEval = interactiveEvaluationResponseSchema.parse(
      (
        await req(base, "/api/v1/instruments/wellbeing-score/evaluate", {
          method: "POST",
          cookie: ownerCookie,
          body: { version: 1, answers: { q1: "9", q2: "0", divisor: "1" } },
        })
      ).json,
    );
    const newRubricEval = interactiveEvaluationResponseSchema.parse(
      (
        await req(base, "/api/v1/instruments/wellbeing-score/evaluate", {
          method: "POST",
          cookie: ownerCookie,
          body: { version: 2, answers: { q1: "9", q2: "0", divisor: "1" } },
        })
      ).json,
    );
    check(
      oldRubricEval.instrumentVersion === 1 &&
        oldRubricEval.band.key === "moderate" &&
        newRubricEval.instrumentVersion === 2 &&
        newRubricEval.band.key === "high",
      `rubric versions not independently reproducible: ${JSON.stringify({ oldRubricEval, newRubricEval })}`,
    );
    const publicFormV2 = publicFormResponseSchema.parse(
      (await req(base, `/api/v1/public/forms/${formKey}`)).json,
    );
    check(
      publicFormV2.form.instrument?.version === 2,
      `public form did not switch to instrument v2: ${JSON.stringify(publicFormV2)}`,
    );
    const submitV2 = await req(base, `/api/v1/public/forms/${formKey}/submissions`, {
      method: "POST",
      headers: { "idempotency-key": `m11a-sub-v2-${dialect}` },
      body: {
        versionId: formVersionId,
        answers: {
          q1: "9",
          q2: "0",
          divisor: "1",
          name: "Mira Patient",
          email: `mira-m11a-${dialect}@example.test`,
        },
      },
    });
    check(submitV2.status === 201, `v2 submission failed: ${submitV2.text}`);
    const receiptV2 = formSubmissionReceiptSchema.parse(submitV2.json);
    check(
      receiptV2.assessment?.instrumentVersion === 2 &&
        receiptV2.assessment.instrumentId === instrumentV2.id &&
        receiptV2.assessment.bandKey === "high" &&
        receiptV2.assessment.score === 9,
      `v2 saved assessment mismatch: ${JSON.stringify(receiptV2.assessment)}`,
    );
    const allResults = await db.inspector.query<{
      instrument_id: string;
      band: string;
      score: string | number | null;
    }>("SELECT instrument_id, band, score FROM assessment_result ORDER BY created_at, id");
    check(
      allResults.length === 2 &&
        allResults.some(
          (row) =>
            row.instrument_id === instrumentV1.id &&
            row.band === "moderate" &&
            String(row.score) === "9.00",
        ) &&
        allResults.some(
          (row) =>
            row.instrument_id === instrumentV2.id &&
            row.band === "high" &&
            String(row.score) === "9.00",
        ),
      `versioned results rows mismatch: ${JSON.stringify(allResults)}`,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    const assessmentEvents = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'assessment.saved'",
    );
    check(
      Number(schemaRow[0]?.schema_level) === 81 && Number(assessmentEvents[0]?.count) === 2,
      "schema 81 or assessment event count mismatch",
    );
    pass(
      `M11.A-4 ${dialect}: saved submission without marketing consent persisted result, assessment.saved outbox, redacted audit and approved M16 summary; retry stayed idempotent; rubric v2 left v1 result reproducible and new submission used v2; schema 81 verified`,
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
  process.stdout.write("M11.A checks passed\n");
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
