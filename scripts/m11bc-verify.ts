#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  assessmentResultSchema,
  claimOwnerResponseSchema,
  formCreateResponseSchema,
  formPublishResponseSchema,
  formSubmissionReceiptSchema,
  instrumentReportResponseSchema,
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
  process.env.M11BC_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function _parseJson<T = Record<string, unknown>>(value: unknown): T {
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
const workDir = mkdtempSync(join(WORK_DIR, "m11bc-"));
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
    const path = join(workDir, `m11bc-${databaseCounter}.sqlite`);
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
  const name = `svc_m11bc_${process.pid}_${databaseCounter}`;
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
    BETTER_AUTH_SECRET: `m11bc-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m11bc-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m11bc-${dialect}@example.test`;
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
      body: { email: `noeval-m11bc-${dialect}@example.test`, password: PASSWORD, name: "No Eval" },
    });
    check(noEvalSignUp.status === 200, `no-eval signup failed: ${noEvalSignUp.text}`);
    const noEvalCookie = cookieHeader(noEvalSignUp.response);
    const adminPage = await req(base, "/admin/interactive");
    check(
      adminPage.status === 200 && adminPage.text.includes("Interactive questionnaires"),
      "interactive admin page missing",
    );

    async function createPublishedForm(
      suffix: string,
      fields: Array<Record<string, unknown>>,
      actions?: Array<Record<string, unknown>>,
    ) {
      const response = await req(base, "/api/v1/forms", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          key: `${suffix}-${dialect}`,
          fields,
          steps: [{ id: "step-1", title: "Questions" }],
          ...(actions !== undefined ? { actions } : {}),
        },
      });
      check(response.status === 201, `form ${suffix} create failed: ${response.text}`);
      const created = formCreateResponseSchema.parse(response.json);
      const publish = await req(
        base,
        `/api/v1/forms/${created.form.id}/versions/${created.version.id}/publish`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(publish.status === 200, `form ${suffix} publish failed: ${publish.text}`);
      formPublishResponseSchema.parse(publish.json);
      return {
        key: `${suffix}-${dialect}`,
        formId: created.form.id,
        versionId: created.version.id,
      };
    }
    async function createInstrument(body: Record<string, unknown>) {
      const response = await req(base, "/api/v1/instruments", {
        method: "POST",
        cookie: ownerCookie,
        body,
      });
      check(response.status === 201, `instrument ${String(body.key)} failed: ${response.text}`);
      return instrumentResponseSchema.parse(response.json).instrument;
    }
    async function previewInstrument(
      ref: string,
      version: number,
      answers: Record<string, unknown>,
      cookie?: string,
    ) {
      return req(base, `/api/v1/public/instruments/${encodeURIComponent(ref)}/evaluate`, {
        method: "POST",
        body: { version, answers },
        ...(cookie ? { cookie } : {}),
      });
    }

    // M11.B calculator with original currency and explicit rounding modes across versions.
    const calcForm = await createPublishedForm("calc", [
      {
        id: "quantity",
        key: "quantity",
        label: "Quantity",
        type: "short_text",
        required: true,
        stepId: "step-1",
      },
      {
        id: "unit_price",
        key: "unit_price",
        label: "Unit price (minor units)",
        type: "short_text",
        required: true,
        stepId: "step-1",
      },
    ]);
    const calcRules = {
      precision: 0,
      rounding: "half_up",
      scoreUnit: "currency_minor",
      inputs: [
        { key: "quantity", fieldKey: "quantity", type: "integer", unit: "scalar", required: true },
        {
          key: "unit_price",
          fieldKey: "unit_price",
          type: "number",
          unit: "currency_minor",
          required: true,
        },
      ],
      score: {
        op: "mul",
        left: { op: "input", key: "quantity" },
        right: { op: "input", key: "unit_price" },
      },
      reasons: [
        {
          key: "line_total",
          label: "Line total",
          expression: {
            op: "mul",
            left: { op: "input", key: "quantity" },
            right: { op: "input", key: "unit_price" },
          },
        },
      ],
    };
    const calcOutputs = {
      currency: "USD",
      indicative: true,
      saveOnSubmission: true,
      assumptions: ["Estimate uses entered quantity and unit price."],
      nextStep: "Review the estimate with staff.",
      m16SummaryFields: ["band", "score", "currency", "precision", "rounding"],
      bands: [
        {
          key: "estimate",
          label: "Indicative estimate",
          summary: "A price estimate calculated from your inputs.",
        },
      ],
    };
    const calcV1 = await createInstrument({
      key: "price-calc",
      name: "Price calculator",
      kind: "calculator",
      formVersionId: calcForm.versionId,
      rules: calcRules,
      outputs: calcOutputs,
    });
    const calcPreviewResponse = await previewInstrument("price-calc", 1, {
      quantity: "3",
      unit_price: "1250.5",
    });
    check(
      calcPreviewResponse.status === 200,
      `calculator preview failed: ${calcPreviewResponse.text}`,
    );
    const calcResult = interactiveEvaluationResponseSchema.parse(calcPreviewResponse.json);
    check(
      calcResult.score === 3752 &&
        calcResult.scoreFormatted === "3752" &&
        calcResult.scoreUnit === "currency_minor" &&
        calcResult.currency === "USD" &&
        calcResult.precision === 0 &&
        calcResult.rounding === "half_up" &&
        calcResult.scoreDisplay === "USD 37.52" &&
        calcResult.reasons[0]?.key === "line_total" &&
        calcResult.reasons[0]?.value === 3752 &&
        calcResult.reasons[0]?.unit === "currency_minor" &&
        calcResult.band.key === "estimate" &&
        calcResult.indicative === true,
      `calculator result mismatch: ${JSON.stringify(calcResult)}`,
    );
    const calcV2Response = await req(base, "/api/v1/instruments/price-calc/versions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "Price calculator half-even",
        kind: "calculator",
        formVersionId: calcForm.versionId,
        rules: { ...calcRules, rounding: "half_even" },
        outputs: calcOutputs,
      },
    });
    check(calcV2Response.status === 201, `calculator v2 failed: ${calcV2Response.text}`);
    const calcV2 = instrumentResponseSchema.parse(calcV2Response.json).instrument;
    check(calcV2.version === 2 && calcV2.id !== calcV1.id, "calculator v2 identity mismatch");
    const halfEvenResult = interactiveEvaluationResponseSchema.parse(
      (await previewInstrument("price-calc", 2, { quantity: "1", unit_price: "1250.5" })).json,
    );
    const halfUpResult = interactiveEvaluationResponseSchema.parse(
      (await previewInstrument("price-calc", 1, { quantity: "1", unit_price: "1250.5" })).json,
    );
    check(
      halfEvenResult.score === 1250 &&
        halfEvenResult.rounding === "half_even" &&
        halfEvenResult.scoreDisplay === "USD 12.50" &&
        halfUpResult.score === 1251 &&
        halfUpResult.rounding === "half_up" &&
        halfUpResult.scoreDisplay === "USD 12.51",
      `rounding mode mismatch: ${JSON.stringify({ halfEvenResult, halfUpResult })}`,
    );
    pass(
      `M11.B-1 ${dialect}: calculator produced original-currency estimate USD 37.52 with half_up precision 0, and version 2 half_even rounded 1250.5 minor units down to USD 12.50 while version 1 half_up rounded to USD 12.51`,
    );

    // M11.B weighted quiz / eligibility branches.
    const eligForm = await createPublishedForm("elig", [
      {
        id: "member",
        key: "member",
        label: "Member",
        type: "checkbox",
        required: true,
        stepId: "step-1",
      },
      {
        id: "plan",
        key: "plan",
        label: "Plan",
        type: "select",
        required: true,
        stepId: "step-1",
        options: [
          { value: "basic", label: "Basic" },
          { value: "plus", label: "Plus" },
        ],
      },
      { id: "age", key: "age", label: "Age", type: "short_text", required: true, stepId: "step-1" },
    ]);
    const eligRules = {
      precision: 2,
      rounding: "half_even",
      scoreUnit: "score",
      inputs: [
        {
          key: "member",
          fieldKey: "member",
          type: "boolean",
          unit: "score",
          required: true,
          trueValue: 1,
          falseValue: 0,
        },
        {
          key: "plan",
          fieldKey: "plan",
          type: "choice",
          unit: "score",
          required: true,
          choiceValues: { basic: 0, plus: 2 },
        },
        { key: "age", fieldKey: "age", type: "integer", unit: "scalar", required: true },
      ],
      score: {
        op: "add",
        left: { op: "input", key: "member" },
        right: { op: "input", key: "plan" },
      },
      reasons: [
        { key: "age_band", label: "Age", expression: { op: "input", key: "age" } },
        { key: "plan_weight", label: "Plan weight", expression: { op: "input", key: "plan" } },
      ],
    };
    const eligOutputs = {
      indicative: false,
      saveOnSubmission: false,
      assumptions: ["Weighted answers determine eligibility."],
      m16SummaryFields: ["band", "score", "routeToHuman"],
      bands: [
        {
          key: "eligible",
          label: "Eligible",
          summary: "Meets weighted eligibility threshold.",
          min: 2,
          minInclusive: true,
          nextStep: "Continue booking.",
        },
        {
          key: "review",
          label: "Needs review",
          summary: "Route uncertainty to a human.",
          max: 2,
          maxInclusive: false,
          routeToHuman: true,
          nextStep: "A staff member will review eligibility.",
        },
      ],
    };
    const eligInstrument = await createInstrument({
      key: "eligibility-quiz",
      name: "Eligibility quiz",
      kind: "eligibility",
      formVersionId: eligForm.versionId,
      rules: eligRules,
      outputs: eligOutputs,
    });
    const eligibleResult = interactiveEvaluationResponseSchema.parse(
      (
        await previewInstrument("eligibility-quiz", 1, {
          member: true,
          plan: "plus",
          age: "30",
        })
      ).json,
    );
    const reviewResult = interactiveEvaluationResponseSchema.parse(
      (
        await previewInstrument("eligibility-quiz", 1, {
          member: true,
          plan: "basic",
          age: "30",
        })
      ).json,
    );
    check(
      eligibleResult.band.key === "eligible" &&
        eligibleResult.score === 3 &&
        eligibleResult.routeToHuman === false &&
        eligibleResult.reasons[0]?.value === 30 &&
        eligibleResult.reasons[1]?.value === 2 &&
        reviewResult.band.key === "review" &&
        reviewResult.score === 1 &&
        reviewResult.routeToHuman === true &&
        reviewResult.nextStep === "A staff member will review eligibility.",
      `eligibility branch mismatch: ${JSON.stringify({ eligibleResult, reviewResult })}`,
    );
    const invalidChoice = await previewInstrument("eligibility-quiz", 1, {
      member: true,
      plan: "gold",
      age: "30",
    });
    expectError(invalidChoice, 400, "ASSESSMENT_INVALID_VALUES");
    check(
      invalidChoice.text.includes("plan") && invalidChoice.text.includes("offered"),
      `invalid choice field error mismatch: ${invalidChoice.text}`,
    );
    const missingMember = await previewInstrument("eligibility-quiz", 1, {
      plan: "plus",
      age: "30",
    });
    expectError(missingMember, 400, "ASSESSMENT_INVALID_VALUES");
    check(
      missingMember.text.includes("member") && missingMember.text.includes("required"),
      `missing boolean error mismatch: ${missingMember.text}`,
    );
    const transientCounts = await db.inspector.query<{
      results: number | string;
      events: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM assessment_result) AS results,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'assessment.saved') AS events`,
    );
    check(
      Number(transientCounts[0]?.results) === 0 &&
        Number(transientCounts[0]?.events) === 0 &&
        eligInstrument.kind === "eligibility",
      `M11.B previews wrote state: ${JSON.stringify(transientCounts)}`,
    );
    pass(
      `M11.B-2 ${dialect}: weighted checkbox/choice answers branched eligible score 3 versus human-review score 1; invalid/missing answers returned field errors and previews wrote no results/events`,
    );

    // M11.C survey scales with optional unanswered items excluded from denominators.
    const surveyForm = await createPublishedForm(
      "survey",
      [
        {
          id: "satisfaction",
          key: "satisfaction",
          label: "Satisfaction (1-5)",
          type: "short_text",
          required: false,
          stepId: "step-1",
        },
        {
          id: "recommendation",
          key: "recommendation",
          label: "Recommendation (0-10)",
          type: "short_text",
          required: false,
          stepId: "step-1",
        },
      ],
      [],
    );
    const surveyRules = {
      precision: 2,
      rounding: "half_up",
      scoreUnit: "score",
      inputs: [
        {
          key: "satisfaction",
          fieldKey: "satisfaction",
          type: "integer",
          unit: "score",
          required: false,
        },
        {
          key: "recommendation",
          fieldKey: "recommendation",
          type: "integer",
          unit: "score",
          required: false,
        },
      ],
      score: { op: "mean", inputs: ["satisfaction", "recommendation"] },
      reasons: [
        {
          key: "satisfaction",
          label: "Satisfaction",
          expression: { op: "input", key: "satisfaction" },
          skipWhenUnanswered: true,
        },
        {
          key: "recommendation",
          label: "Recommendation",
          expression: { op: "input", key: "recommendation" },
          skipWhenUnanswered: true,
        },
      ],
    };
    const surveyOutputs = {
      indicative: false,
      saveOnSubmission: true,
      assumptions: ["Averages divide by answered items only."],
      bands: [
        {
          key: "recorded",
          label: "Response recorded",
          summary: "Survey response recorded.",
        },
      ],
      survey: {
        satisfaction: { key: "satisfaction", label: "Satisfaction", scaleMin: 1, scaleMax: 5 },
        recommendation: {
          key: "recommendation",
          label: "Recommendation",
          scaleMin: 0,
          scaleMax: 10,
        },
      },
    };
    const surveyInstrument = await createInstrument({
      key: "wellbeing-survey",
      name: "Wellbeing survey",
      kind: "survey",
      formVersionId: surveyForm.versionId,
      rules: surveyRules,
      outputs: surveyOutputs,
    });
    const publicSurveyForm = publicFormResponseSchema.parse(
      (await req(base, `/api/v1/public/forms/${surveyForm.key}`)).json,
    );
    check(
      publicSurveyForm.form.instrument?.key === "wellbeing-survey" &&
        publicSurveyForm.form.instrument.kind === "survey",
      `survey form metadata mismatch: ${JSON.stringify(publicSurveyForm)}`,
    );
    const partialSurveyPreview = interactiveEvaluationResponseSchema.parse(
      (await previewInstrument("wellbeing-survey", 1, { satisfaction: "5" })).json,
    );
    check(
      partialSurveyPreview.score === 5 &&
        partialSurveyPreview.reasons.length === 1 &&
        partialSurveyPreview.reasons[0]?.key === "satisfaction" &&
        partialSurveyPreview.band.key === "recorded",
      `partial survey preview mismatch: ${JSON.stringify(partialSurveyPreview)}`,
    );
    const emptySurveyPreview = await previewInstrument("wellbeing-survey", 1, {});
    expectError(emptySurveyPreview, 400, "ASSESSMENT_INVALID_VALUES");
    check(
      emptySurveyPreview.text.includes("At least one answered input is required"),
      `empty survey preview error mismatch: ${emptySurveyPreview.text}`,
    );
    pass(
      `M11.C-1 ${dialect}: survey preview averaged only answered items, skipped unanswered reasons, and rejected zero answered items without persisting results`,
    );

    async function submitSurvey(answers: Record<string, unknown>, index: number) {
      const response = await req(base, `/api/v1/public/forms/${surveyForm.key}/submissions`, {
        method: "POST",
        headers: { "idempotency-key": `m11bc-survey-${dialect}-${index}` },
        body: { versionId: surveyForm.versionId, answers },
      });
      check(response.status === 201, `survey submission ${index} failed: ${response.text}`);
      const receipt = formSubmissionReceiptSchema.parse(response.json);
      check(receipt.assessment !== undefined, `survey submission ${index} missing assessment`);
      return assessmentResultSchema.parse(receipt.assessment);
    }
    const result1 = await submitSurvey({ satisfaction: "5", recommendation: "10" }, 1);
    const result2 = await submitSurvey({ satisfaction: "4" }, 2);
    const result3 = await submitSurvey({ recommendation: "6" }, 3);
    check(
      result1.score === 7.5 &&
        result1.scoreFormatted === "7.50" &&
        result1.reasons.length === 2 &&
        result1.bandKey === "recorded" &&
        result2.score === 4 &&
        result2.scoreFormatted === "4.00" &&
        result2.reasons.length === 1 &&
        result2.reasons[0]?.key === "satisfaction" &&
        result3.score === 6 &&
        result3.scoreFormatted === "6.00" &&
        result3.reasons.length === 1 &&
        result3.reasons[0]?.key === "recommendation" &&
        result1.instrumentId === surveyInstrument.id,
      `survey saved result mismatch: ${JSON.stringify({ result1, result2, result3 })}`,
    );
    const reportResponse = await req(base, "/api/v1/instruments/wellbeing-survey/report", {
      cookie: ownerCookie,
    });
    check(reportResponse.status === 200, `survey report failed: ${reportResponse.text}`);
    const report = instrumentReportResponseSchema.parse(reportResponse.json);
    const satisfactionItem = report.items.find((item) => item.key === "satisfaction");
    const recommendationItem = report.items.find((item) => item.key === "recommendation");
    check(
      report.instrumentKey === "wellbeing-survey" &&
        report.instrumentVersion === 1 &&
        report.kind === "survey" &&
        report.responseCount === 3 &&
        satisfactionItem?.validCount === 2 &&
        satisfactionItem?.sum === 9 &&
        satisfactionItem?.average === 4.5 &&
        satisfactionItem?.min === 4 &&
        satisfactionItem?.max === 5 &&
        recommendationItem?.validCount === 2 &&
        recommendationItem?.sum === 16 &&
        recommendationItem?.average === 8 &&
        recommendationItem?.min === 6 &&
        recommendationItem?.max === 10 &&
        report.satisfaction?.key === "satisfaction" &&
        report.satisfaction.validCount === 2 &&
        report.satisfaction.average === 4.5 &&
        report.satisfaction.percentage === 90 &&
        report.satisfaction.scaleMin === 1 &&
        report.satisfaction.scaleMax === 5 &&
        report.recommendation?.key === "recommendation" &&
        report.recommendation.validCount === 2 &&
        report.recommendation.average === 8 &&
        report.recommendation.promoters === 1 &&
        report.recommendation.passives === 0 &&
        report.recommendation.detractors === 1 &&
        report.recommendation.nps === 0 &&
        report.recommendation.scaleMin === 0 &&
        report.recommendation.scaleMax === 10,
      `survey report mismatch: ${JSON.stringify(report)}`,
    );
    expectError(
      await req(base, "/api/v1/instruments/wellbeing-survey/report"),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/instruments/wellbeing-survey/report", {
        cookie: noEvalCookie,
      }),
      403,
      "FORBIDDEN",
    );
    const versionReport = instrumentReportResponseSchema.parse(
      (
        await req(base, "/api/v1/instruments/wellbeing-survey/report?version=1", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(versionReport.responseCount === 3, "versioned report mismatch");
    expectError(
      await req(base, "/api/v1/instruments/wellbeing-survey/report?version=0", {
        cookie: ownerCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    const finalCounts = await db.inspector.query<{
      results: number | string;
      events: number | string;
      audits: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM assessment_result) AS results,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'assessment.saved') AS events,
        (SELECT COUNT(*) FROM audit WHERE action = 'assessment.saved') AS audits`,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(
      Number(finalCounts[0]?.results) === 3 &&
        Number(finalCounts[0]?.events) === 3 &&
        Number(finalCounts[0]?.audits) === 3 &&
        Number(schemaRow[0]?.schema_level) === 83,
      `final survey counts/schema mismatch: ${JSON.stringify({ finalCounts, schemaRow })}`,
    );
    pass(
      `M11.C-2 ${dialect}: three saved survey responses excluded unanswered items from per-response means; report valid counts 2/2, averages 4.5/8, satisfaction 90% and NPS 0 over 2 valid recommendation answers; report auth and schema 83 verified`,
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
  process.stdout.write("M11.B/M11.C checks passed\n");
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
