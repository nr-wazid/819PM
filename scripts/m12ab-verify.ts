#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  catalogCategoryResponseSchema,
  catalogServiceResponseSchema,
  claimOwnerResponseSchema,
  engagementCreativeResponseSchema,
  engagementPlacementResponseSchema,
  experimentConversionResponseSchema,
  experimentExposeResponseSchema,
  experimentListResponseSchema,
  experimentPreviewResponseSchema,
  experimentReportResponseSchema,
  experimentResolveResponseSchema,
  experimentResponseSchema,
  formCreateResponseSchema,
  formPublishResponseSchema,
  locationResponseSchema,
  offerResponseSchema,
  preferenceUpdateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M12AB_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m12ab-"));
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
    const path = join(workDir, `m12ab-${databaseCounter}.sqlite`);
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
  const name = `svc_m12ab_${process.pid}_${databaseCounter}`;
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

function utcLocalMinute(ms: number): string {
  const d = new Date(Math.floor(ms / 60_000) * 60_000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
async function visitor(base: string) {
  const response = await req(base, "/api/v1/preferences");
  check(response.status === 200, `preferences failed: ${response.text}`);
  const cookie = cookieHeader(response.response);
  check(cookie.includes("pref_subject="), "pref_subject cookie missing");
  return { cookie };
}
async function setAnalytics(base: string, cookie: string, choice: "granted" | "denied") {
  const response = await req(base, "/api/v1/preferences/analytics", {
    method: "PUT",
    cookie,
    body: { channel: "web", choice, policyVersion: 1 },
  });
  check(response.status === 200, `analytics ${choice} failed: ${response.text}`);
  preferenceUpdateResponseSchema.parse(response.json);
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const port = await freePort();
  const env = {
    ...db.env,
    BETTER_AUTH_SECRET: `m12ab-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m12ab-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m12ab-${dialect}@example.test`;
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
    const noExpSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `noexp-m12ab-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Experiments",
      },
    });
    check(noExpSignUp.status === 200, `no-exp signup failed: ${noExpSignUp.text}`);
    const noExpCookie = cookieHeader(noExpSignUp.response);
    const adminPage = await req(base, "/admin/experiments");
    check(
      adminPage.status === 200 && adminPage.text.includes("Experiments"),
      `experiments admin page missing: ${adminPage.status}`,
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/experiments"),
      "experiments nav missing",
    );
    const ownerRules = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = 'experiments.launch'",
    );
    check(Number(ownerRules[0]?.count) === 1, "owner experiments.launch rule missing");
    expectError(await req(base, "/api/v1/experiments"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/experiments", { cookie: noExpCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/experiments", {
        method: "POST",
        cookie: noExpCookie,
        body: {},
      }),
      400,
      "INVALID_REQUEST",
    );

    // Fixture: catalog, form draft, offers and engagement creatives.
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: { name: `Experiment Biz ${dialect}`, locale: "en", currency: "USD", contact: {} },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const location = locationResponseSchema.parse(
      (
        await req(base, "/api/v1/locations", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Experiment Studio",
            zone: "UTC",
            address: { line1: "1 Main", city: "Metro" },
          },
        })
      ).json,
    ).location;
    const category = catalogCategoryResponseSchema.parse(
      (
        await req(base, "/api/v1/catalog/categories", {
          method: "POST",
          cookie: ownerCookie,
          body: { name: "Experiment services", position: 1 },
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
            title: "Experiment service",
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
      { method: "PUT", cookie: ownerCookie, body: { amount: 999, currency: "USD", visible: true } },
    );
    check(offering.status === 200, `offering failed: ${offering.text}`);

    const formCreate = await req(base, "/api/v1/forms", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: "experiment_form",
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
    const formCreated = formCreateResponseSchema.parse(formCreate.json);
    const formId = formCreated.form.id;
    const formVersionId = formCreated.version.id;

    const now = Date.now();
    async function createOffer(code: string) {
      const response = await req(base, "/api/v1/offers", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          code,
          kind: "percent",
          amount: 1000,
          currency: "USD",
          starts: now - 60 * 60_000,
          ends: now + 3 * 60 * 60_000,
        },
      });
      check(response.status === 201, `offer ${code} failed: ${response.text}`);
      return offerResponseSchema.parse(response.json).offer;
    }
    const offerArchived = await createOffer("ARCHIVED10");
    const archiveResponse = await req(base, `/api/v1/offers/${offerArchived.id}/archive`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(archiveResponse.status === 200, `offer archive failed: ${archiveResponse.text}`);
    const offerActive = await createOffer("ACTIVE10");

    const engagementPlacement = engagementPlacementResponseSchema.parse(
      (
        await req(base, "/api/v1/engagement/placements", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name: "Experiment placement",
            kind: "floating",
            slot: "exp-slot",
            priority: 5,
            groupKey: "home",
          },
        })
      ).json,
    ).placement;
    const activPlacement = await req(
      base,
      `/api/v1/engagement/placements/${engagementPlacement.id}/state`,
      { method: "POST", cookie: ownerCookie, body: { action: "activate" } },
    );
    check(activPlacement.status === 200, `placement activate failed: ${activPlacement.text}`);
    async function createCreative(name: string, title: string) {
      const response = await req(
        base,
        `/api/v1/engagement/placements/${engagementPlacement.id}/creatives`,
        {
          method: "POST",
          cookie: ownerCookie,
          body: {
            name,
            content: { title, body: `${title} body`, ctaLabel: "Open" },
            trigger: { type: "immediate" },
            audience: { pages: ["experiment-target"], devices: ["mobile", "tablet", "desktop"] },
            caps: {
              maxShown: 2,
              window: "day",
              scope: "session",
              cooldownMinutes: 0,
              dismissMinutes: 60,
            },
            action: { type: "dismiss" },
          },
        },
      );
      check(response.status === 201, `creative ${name} failed: ${response.text}`);
      return engagementCreativeResponseSchema.parse(response.json).creative;
    }
    const creativeControl = await createCreative("Headline control", "Original headline");
    const creativeVariant = await createCreative("Headline variant", "Alternate headline");
    const creativeDraft = await createCreative("Draft headline", "Unpublished headline");
    const windowStart = utcLocalMinute(Date.now() - 30 * 60_000);
    const windowEnd = utcLocalMinute(Date.now() + 90 * 60_000);
    async function achieveCreative(creativeId: string) {
      const scheduled = await req(
        base,
        `/api/v1/engagement/placements/${engagementPlacement.id}/schedule`,
        {
          method: "POST",
          cookie: ownerCookie,
          body: { creativeId, window: { start: windowStart, end: windowEnd }, zone: "UTC" },
        },
      );
      check(scheduled.status === 200, `creative schedule failed: ${scheduled.text}`);
      const activated = await req(base, `/api/v1/engagement/creatives/${creativeId}/state`, {
        method: "POST",
        cookie: ownerCookie,
        body: { action: "activate" },
      });
      check(activated.status === 200, `creative activate failed: ${activated.text}`);
    }

    async function createExperiment(body: Record<string, unknown>) {
      const response = await req(base, "/api/v1/experiments", {
        method: "POST",
        cookie: ownerCookie,
        body,
      });
      return response;
    }
    const formVariants = [
      {
        key: "control",
        label: "Control form",
        content: { title: "Control form", body: "Original form copy" },
        formId,
      },
      {
        key: "variant_b",
        label: "Variant B form",
        content: { title: "Variant B form", body: "Alternate form copy" },
        formId,
      },
    ];
    const createFormExp = await createExperiment({
      name: "Form experiment",
      target: "experiment_form",
      kind: "form",
      exclusionGroup: "exp-form-group",
      variants: formVariants,
      controlKey: "control",
    });
    check(createFormExp.status === 201, `form experiment create failed: ${createFormExp.text}`);
    const formExperiment = experimentResponseSchema.parse(createFormExp.json).experiment;
    check(
      formExperiment.state === "draft" &&
        formExperiment.weights === null &&
        formExperiment.goal === null &&
        formExperiment.startAt === null &&
        formExperiment.variants.length === 2,
      `form experiment draft mismatch: ${JSON.stringify(formExperiment)}`,
    );
    expectError(
      await createExperiment({
        name: "Bad variants",
        target: "x",
        kind: "page",
        exclusionGroup: "group-x",
        variants: [
          { key: "control", label: "A", content: { title: "A" } },
          { key: "control", label: "B", content: { title: "B" } },
        ],
      }),
      400,
      "EXPERIMENT_INVALID_VARIANTS",
    );
    const previewDraft = experimentPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/experiments/${formExperiment.id}/preview`, {
          method: "POST",
          cookie: ownerCookie,
          body: { device: "mobile" },
        })
      ).json,
    );
    check(
      previewDraft.device === "mobile" &&
        previewDraft.weightsFrozen === false &&
        previewDraft.variants.every((variant) => variant.weightBps === null),
      `draft preview mismatch: ${JSON.stringify(previewDraft)}`,
    );
    const previewCounts = await db.inspector.query<{
      assignments: number | string;
      shown: number | string;
      audits: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM experiment_assignment) AS assignments,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'experiment.exposed') AS shown,
        (SELECT COUNT(*) FROM audit WHERE action IN ('experiment.assigned','experiment.exposed','experiment.converted')) AS audits`,
    );
    check(
      Number(previewCounts[0]?.assignments) === 0 &&
        Number(previewCounts[0]?.shown) === 0 &&
        Number(previewCounts[0]?.audits) === 0,
      "preview entered audience or wrote measurement rows",
    );
    const startWindow = { start: now - 60 * 60_000, end: now + 3 * 60 * 60_000 };
    const startBody = (overrides: Record<string, unknown> = {}) => ({
      weights: [
        { key: "control", weightBps: 5000 },
        { key: "variant_b", weightBps: 5000 },
      ],
      goal: "form_submission",
      window: startWindow,
      conversionWindowMs: 60_000,
      ...overrides,
    });
    expectError(
      await req(base, `/api/v1/experiments/${formExperiment.id}/start`, {
        method: "POST",
        cookie: ownerCookie,
        body: startBody({
          weights: [
            { key: "control", weightBps: 5000 },
            { key: "variant_b", weightBps: 4999 },
          ],
        }),
      }),
      400,
      "EXPERIMENT_INVALID_WEIGHTS",
    );
    expectError(
      await req(base, `/api/v1/experiments/${formExperiment.id}/start`, {
        method: "POST",
        cookie: ownerCookie,
        body: startBody({
          weights: [
            { key: "control", weightBps: 5000 },
            { key: "variant_b", weightBps: 5000 },
            { key: "extra", weightBps: 0 },
          ],
        }),
      }),
      400,
      "EXPERIMENT_INVALID_WEIGHTS",
    );
    expectError(
      await req(base, `/api/v1/experiments/${formExperiment.id}/start`, {
        method: "POST",
        cookie: ownerCookie,
        body: startBody({ window: { start: startWindow.end, end: startWindow.start } }),
      }),
      400,
      "EXPERIMENT_INVALID_WINDOW",
    );
    expectError(
      await req(base, `/api/v1/experiments/${formExperiment.id}/start`, {
        method: "POST",
        cookie: ownerCookie,
        body: startBody(),
      }),
      409,
      "EXPERIMENT_CONTENT_UNPUBLISHED",
    );
    const stillDraft = experimentResponseSchema.parse(
      (await req(base, `/api/v1/experiments/${formExperiment.id}`, { cookie: ownerCookie })).json,
    ).experiment;
    check(
      stillDraft.state === "draft" && stillDraft.weights === null,
      "invalid start changed draft",
    );
    const publishForm = await req(
      base,
      `/api/v1/forms/${formId}/versions/${formVersionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(publishForm.status === 200, `form publish failed: ${publishForm.text}`);
    formPublishResponseSchema.parse(publishForm.json);
    const startedFormExp = await req(base, `/api/v1/experiments/${formExperiment.id}/start`, {
      method: "POST",
      cookie: ownerCookie,
      body: startBody(),
    });
    check(startedFormExp.status === 200, `form experiment start failed: ${startedFormExp.text}`);
    const runningFormExp = experimentResponseSchema.parse(startedFormExp.json).experiment;
    check(
      runningFormExp.state === "running" &&
        runningFormExp.goal === "form_submission" &&
        runningFormExp.weights?.length === 2 &&
        runningFormExp.startAt === startWindow.start &&
        runningFormExp.endAt === startWindow.end &&
        runningFormExp.conversionWindowMs === 60_000,
      `running form experiment mismatch: ${JSON.stringify(runningFormExp)}`,
    );
    expectError(
      await req(base, `/api/v1/experiments/${formExperiment.id}/start`, {
        method: "POST",
        cookie: ownerCookie,
        body: startBody(),
      }),
      409,
      "EXPERIMENT_STATE_CONFLICT",
    );
    const previewRunning = experimentPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/experiments/${formExperiment.id}/preview`, {
          method: "POST",
          cookie: ownerCookie,
          body: { device: "desktop" },
        })
      ).json,
    );
    check(
      previewRunning.weightsFrozen &&
        previewRunning.variants.every((variant) => variant.weightBps === 5000),
      `running preview mismatch: ${JSON.stringify(previewRunning)}`,
    );
    pass(
      `M12.A-1 ${dialect}: experiments.launch auth, draft/preview, invalid weights/window, unpublished form blocking activation, frozen weights after start and previews without audience writes verified`,
    );

    // M12-1/M12-3: stable assignment, separate exposure, single conversion, window expiry and consent withdrawal.
    const visitorA = await visitor(base);
    await setAnalytics(base, visitorA.cookie, "granted");
    const resolveA1 = experimentResolveResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/resolve`, {
          method: "POST",
          cookie: visitorA.cookie,
        })
      ).json,
    );
    check(
      resolveA1.assigned &&
        resolveA1.measured &&
        !resolveA1.exposed &&
        resolveA1.assignmentId !== null &&
        (resolveA1.variantKey === "control" || resolveA1.variantKey === "variant_b"),
      `visitor A resolve mismatch: ${JSON.stringify(resolveA1)}`,
    );
    const resolveA2 = experimentResolveResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/resolve`, {
          method: "POST",
          cookie: visitorA.cookie,
        })
      ).json,
    );
    check(
      resolveA2.assignmentId === resolveA1.assignmentId &&
        resolveA2.variantKey === resolveA1.variantKey &&
        resolveA2.assigned,
      "returning visitor assignment changed across refreshes",
    );
    const afterResolveCounts = await db.inspector.query<{
      assignments: number | string;
      assigned_audits: number | string;
      exposed_events: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM experiment_assignment WHERE experiment_id = ?) AS assignments,
        (SELECT COUNT(*) FROM audit WHERE action = 'experiment.assigned') AS assigned_audits,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'experiment.exposed') AS exposed_events`,
      [formExperiment.id],
    );
    check(
      Number(afterResolveCounts[0]?.assignments) === 1 &&
        Number(afterResolveCounts[0]?.assigned_audits) === 1 &&
        Number(afterResolveCounts[0]?.exposed_events) === 0,
      `resolve counts mismatch: ${JSON.stringify(afterResolveCounts)}`,
    );
    const reportAssigned = experimentReportResponseSchema.parse(
      (await req(base, `/api/v1/experiments/${formExperiment.id}/report`, { cookie: ownerCookie }))
        .json,
    );
    check(
      reportAssigned.totals.assigned === 1 &&
        reportAssigned.totals.exposed === 0 &&
        reportAssigned.totals.converted === 0 &&
        reportAssigned.minSample === 30 &&
        reportAssigned.variants.every((variant) => variant.insufficientData),
      `assigned report mismatch: ${JSON.stringify(reportAssigned)}`,
    );
    expectError(
      await req(base, `/api/v1/public/experiments/${formExperiment.id}/conversions`, {
        method: "POST",
        cookie: visitorA.cookie,
        body: { factKey: "before-exposure" },
      }),
      409,
      "EXPERIMENT_NOT_EXPOSED",
    );
    const exposeA1 = experimentExposeResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/expose`, {
          method: "POST",
          cookie: visitorA.cookie,
        })
      ).json,
    );
    check(
      exposeA1.counted &&
        !exposeA1.replayed &&
        exposeA1.assignmentId === resolveA1.assignmentId &&
        exposeA1.variant === resolveA1.variantKey &&
        exposeA1.exposedAt !== null,
      `expose A mismatch: ${JSON.stringify(exposeA1)}`,
    );
    const exposeA2 = experimentExposeResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/expose`, {
          method: "POST",
          cookie: visitorA.cookie,
        })
      ).json,
    );
    check(
      exposeA2.replayed && exposeA2.exposedAt === exposeA1.exposedAt && exposeA2.counted,
      "exposure replay mismatch",
    );
    const exposureEvents = await db.inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'experiment.exposed'",
    );
    const exposurePayload = parseJson<Record<string, unknown>>(exposureEvents[0]?.payload);
    check(
      exposureEvents.length === 1 &&
        Object.keys(exposurePayload).sort().join(",") === "assignmentId,variant" &&
        exposurePayload.assignmentId === resolveA1.assignmentId &&
        exposurePayload.variant === resolveA1.variantKey,
      `experiment exposed event mismatch: ${JSON.stringify(exposureEvents)}`,
    );
    const convertA1 = experimentConversionResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/conversions`, {
          method: "POST",
          cookie: visitorA.cookie,
          body: { factKey: "fact-a-1" },
        })
      ).json,
    );
    check(
      convertA1.counted &&
        !convertA1.replayed &&
        convertA1.conversionId !== null &&
        convertA1.goal === "form_submission" &&
        convertA1.factKey === "fact-a-1" &&
        convertA1.occurredAt !== null,
      `conversion A mismatch: ${JSON.stringify(convertA1)}`,
    );
    const convertA2 = experimentConversionResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/conversions`, {
          method: "POST",
          cookie: visitorA.cookie,
          body: { factKey: "fact-a-2" },
        })
      ).json,
    );
    check(
      convertA2.replayed && convertA2.conversionId === convertA1.conversionId && convertA2.counted,
      "duplicate conversion counted twice",
    );
    const conversionRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM experiment_conversion WHERE experiment_id = ?",
      [formExperiment.id],
    );
    check(Number(conversionRows[0]?.count) === 1, "conversion row duplicated");
    const reportConverted = experimentReportResponseSchema.parse(
      (await req(base, `/api/v1/experiments/${formExperiment.id}/report`, { cookie: ownerCookie }))
        .json,
    );
    const variantARow = reportConverted.variants.find(
      (variant) => variant.key === resolveA1.variantKey,
    );
    check(
      reportConverted.totals.assigned === 1 &&
        reportConverted.totals.exposed === 1 &&
        reportConverted.totals.converted === 1 &&
        variantARow?.converted === 1 &&
        variantARow.conversionRateBps === 10_000 &&
        variantARow.exposureRateBps === 10_000 &&
        variantARow.insufficientData === true,
      `converted report mismatch: ${JSON.stringify(reportConverted)}`,
    );

    const visitorB = await visitor(base);
    await setAnalytics(base, visitorB.cookie, "granted");
    const resolveB = experimentResolveResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/resolve`, {
          method: "POST",
          cookie: visitorB.cookie,
        })
      ).json,
    );
    const exposeB = experimentExposeResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/expose`, {
          method: "POST",
          cookie: visitorB.cookie,
        })
      ).json,
    );
    check(resolveB.assignmentId !== null && exposeB.counted, "visitor B setup failed");
    await db.inspector.run("UPDATE experiment_assignment SET exposed_at = ? WHERE id = ?", [
      Date.now() - 120_000,
      resolveB.assignmentId,
    ]);
    expectError(
      await req(base, `/api/v1/public/experiments/${formExperiment.id}/conversions`, {
        method: "POST",
        cookie: visitorB.cookie,
        body: { factKey: "fact-b-late" },
      }),
      409,
      "EXPERIMENT_CONVERSION_WINDOW_EXPIRED",
    );

    const visitorC = await visitor(base);
    await setAnalytics(base, visitorC.cookie, "granted");
    const resolveC = experimentResolveResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/resolve`, {
          method: "POST",
          cookie: visitorC.cookie,
        })
      ).json,
    );
    check(resolveC.measured && resolveC.assignmentId !== null, "visitor C resolve failed");
    const exposeC = experimentExposeResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/expose`, {
          method: "POST",
          cookie: visitorC.cookie,
        })
      ).json,
    );
    check(exposeC.counted, "visitor C expose failed");
    await setAnalytics(base, visitorC.cookie, "denied");
    const resolveCWithdrawn = experimentResolveResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/resolve`, {
          method: "POST",
          cookie: visitorC.cookie,
        })
      ).json,
    );
    check(
      !resolveCWithdrawn.assigned &&
        !resolveCWithdrawn.measured &&
        resolveCWithdrawn.reason === "consent_denied" &&
        resolveCWithdrawn.variantKey === "control" &&
        resolveCWithdrawn.variant.content.title.length > 0,
      `withdrawn consent still measured or blocked access: ${JSON.stringify(resolveCWithdrawn)}`,
    );
    const exposeCWithdrawn = experimentExposeResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/expose`, {
          method: "POST",
          cookie: visitorC.cookie,
        })
      ).json,
    );
    const convertCWithdrawn = experimentConversionResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/conversions`, {
          method: "POST",
          cookie: visitorC.cookie,
          body: { factKey: "fact-c-withdrawn" },
        })
      ).json,
    );
    const cConversionRows = await db.inspector.query<{ count: number | string }>(
      `SELECT COUNT(*) AS count FROM experiment_conversion c
       JOIN experiment_assignment a ON a.id = c.assignment_id
       WHERE a.id = ?`,
      [resolveC.assignmentId],
    );
    check(
      !exposeCWithdrawn.counted &&
        exposeCWithdrawn.reason === "consent_denied" &&
        !convertCWithdrawn.counted &&
        convertCWithdrawn.reason === "consent_denied" &&
        Number(cConversionRows[0]?.count) === 0,
      "withdrawn consent wrote further measurement",
    );
    pass(
      `M12.A-2 ${dialect}: deterministic assignment across refreshes, assignment/exposure separation, one conversion per goal/window, exposure replay idempotency, conversion-window expiry and consent withdrawal verified`,
    );

    // M12.B: headline/form/offer experiments, exclusion-group concurrency and ending decisions.
    const headlineBlocked = experimentResponseSchema.parse(
      (
        await createExperiment({
          name: "Headline experiment",
          target: "experiment-target",
          kind: "headline",
          exclusionGroup: "exp-headline-group",
          variants: [
            {
              key: "control",
              label: "Control headline",
              content: { title: "Original headline" },
              creativeId: creativeControl.id,
            },
            {
              key: "variant_b",
              label: "Variant headline",
              content: { title: "Alternate headline" },
              creativeId: creativeVariant.id,
            },
          ],
        })
      ).json,
    ).experiment;
    const headlineDraftBlocked = experimentResponseSchema.parse(
      (
        await createExperiment({
          name: "Draft headline experiment",
          target: "experiment-target",
          kind: "headline",
          exclusionGroup: "exp-headline-draft-group",
          variants: [
            {
              key: "control",
              label: "Control",
              content: { title: "A" },
              creativeId: creativeDraft.id,
            },
            {
              key: "variant_b",
              label: "Variant",
              content: { title: "B" },
              creativeId: creativeDraft.id,
            },
          ],
        })
      ).json,
    ).experiment;
    expectError(
      await req(base, `/api/v1/experiments/${headlineDraftBlocked.id}/start`, {
        method: "POST",
        cookie: ownerCookie,
        body: startBody(),
      }),
      409,
      "EXPERIMENT_CONTENT_UNPUBLISHED",
    );
    await achieveCreative(creativeControl.id);
    await achieveCreative(creativeVariant.id);
    const headlineStart = await req(base, `/api/v1/experiments/${headlineBlocked.id}/start`, {
      method: "POST",
      cookie: ownerCookie,
      body: startBody(),
    });
    check(headlineStart.status === 200, `headline start failed: ${headlineStart.text}`);
    const headlinePreview = experimentPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/experiments/${headlineBlocked.id}/preview`, {
          method: "POST",
          cookie: ownerCookie,
          body: { device: "mobile" },
        })
      ).json,
    );
    check(
      headlinePreview.kind === "headline" &&
        headlinePreview.device === "mobile" &&
        headlinePreview.variants.some((variant) => variant.creativeId === creativeVariant.id),
      `headline preview mismatch: ${JSON.stringify(headlinePreview)}`,
    );

    const offerBlocked = experimentResponseSchema.parse(
      (
        await createExperiment({
          name: "Archived offer experiment",
          target: "offer-target",
          kind: "offer",
          exclusionGroup: "exp-offer-blocked-group",
          variants: [
            {
              key: "control",
              label: "Control offer",
              content: { title: "Offer A" },
              offerId: offerArchived.id,
            },
            {
              key: "variant_b",
              label: "Variant offer",
              content: { title: "Offer B" },
              offerId: offerArchived.id,
            },
          ],
        })
      ).json,
    ).experiment;
    expectError(
      await req(base, `/api/v1/experiments/${offerBlocked.id}/start`, {
        method: "POST",
        cookie: ownerCookie,
        body: startBody(),
      }),
      409,
      "EXPERIMENT_CONTENT_UNPUBLISHED",
    );
    const offerExp = experimentResponseSchema.parse(
      (
        await createExperiment({
          name: "Active offer experiment",
          target: "offer-target",
          kind: "offer",
          exclusionGroup: "exp-offer-group",
          variants: [
            {
              key: "control",
              label: "Control offer",
              content: { title: "Offer A" },
              offerId: offerActive.id,
            },
            {
              key: "variant_b",
              label: "Variant offer",
              content: { title: "Offer B" },
              offerId: offerActive.id,
            },
          ],
        })
      ).json,
    ).experiment;
    const offerStart = await req(base, `/api/v1/experiments/${offerExp.id}/start`, {
      method: "POST",
      cookie: ownerCookie,
      body: startBody(),
    });
    check(offerStart.status === 200, `offer start failed: ${offerStart.text}`);
    const offerPreview = experimentPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/experiments/${offerExp.id}/preview`, {
          method: "POST",
          cookie: ownerCookie,
          body: { device: "desktop" },
        })
      ).json,
    );
    check(
      offerPreview.kind === "offer" &&
        offerPreview.variants.every((variant) => variant.offerId === offerActive.id),
      `offer preview mismatch: ${JSON.stringify(offerPreview)}`,
    );

    const pageVariants = [
      { key: "control", label: "Control page", content: { title: "Page A" } },
      { key: "variant_b", label: "Variant page", content: { title: "Page B" } },
    ];
    const concurrentA = experimentResponseSchema.parse(
      (
        await createExperiment({
          name: "Exclusion A",
          target: "page-a",
          kind: "page",
          exclusionGroup: "exclusive-group",
          variants: pageVariants,
        })
      ).json,
    ).experiment;
    const concurrentB = experimentResponseSchema.parse(
      (
        await createExperiment({
          name: "Exclusion B",
          target: "page-b",
          kind: "page",
          exclusionGroup: "exclusive-group",
          variants: pageVariants,
        })
      ).json,
    ).experiment;
    for (const experiment of [concurrentA, concurrentB]) {
      const started = await req(base, `/api/v1/experiments/${experiment.id}/start`, {
        method: "POST",
        cookie: ownerCookie,
        body: startBody(),
      });
      check(started.status === 200, `exclusion start failed: ${started.text}`);
    }
    const visitorD = await visitor(base);
    await setAnalytics(base, visitorD.cookie, "granted");
    const [resA, resB] = await Promise.all([
      req(base, `/api/v1/public/experiments/${concurrentA.id}/resolve`, {
        method: "POST",
        cookie: visitorD.cookie,
      }),
      req(base, `/api/v1/public/experiments/${concurrentB.id}/resolve`, {
        method: "POST",
        cookie: visitorD.cookie,
      }),
    ]);
    check(
      resA.status === 200 && resB.status === 200,
      `concurrent resolves failed: ${resA.text} ${resB.text}`,
    );
    const parsedA = experimentResolveResponseSchema.parse(resA.json);
    const parsedB = experimentResolveResponseSchema.parse(resB.json);
    const assignedCount = [parsedA, parsedB].filter((entry) => entry.assigned).length;
    const conflict = [parsedA, parsedB].find((entry) => !entry.assigned);
    check(
      assignedCount === 1 &&
        conflict?.reason === "exclusion_group_conflict" &&
        conflict.measured === false &&
        conflict.variantKey === "control",
      `exclusion group double-assigned: ${JSON.stringify({ parsedA, parsedB })}`,
    );
    const groupAssignments = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM experiment_assignment WHERE exclusion_group = 'exclusive-group'",
    );
    check(
      Number(groupAssignments[0]?.count) === 1,
      "exclusion group persisted multiple assignments",
    );

    const endRunning = experimentResponseSchema.parse(
      (
        await req(base, `/api/v1/experiments/${formExperiment.id}/end`, {
          method: "POST",
          cookie: ownerCookie,
          body: { decision: "restore_control" },
        })
      ).json,
    ).experiment;
    check(
      endRunning.state === "ended" &&
        endRunning.outcome?.decision === "restore_control" &&
        endRunning.outcome.variantKey === undefined,
      `restore_control end mismatch: ${JSON.stringify(endRunning)}`,
    );
    const endReplay = await req(base, `/api/v1/experiments/${formExperiment.id}/end`, {
      method: "POST",
      cookie: ownerCookie,
      body: { decision: "restore_control" },
    });
    check(endReplay.status === 200, `end replay failed: ${endReplay.text}`);
    const endedResolve = experimentResolveResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${formExperiment.id}/resolve`, {
          method: "POST",
          cookie: visitorA.cookie,
        })
      ).json,
    );
    check(
      !endedResolve.assigned &&
        !endedResolve.measured &&
        endedResolve.reason === "experiment_ended" &&
        endedResolve.variantKey === "control",
      `ended resolve mismatch: ${JSON.stringify(endedResolve)}`,
    );
    expectError(
      await req(base, `/api/v1/experiments/${concurrentB.id}/end`, {
        method: "POST",
        cookie: ownerCookie,
        body: { decision: "release_variant" },
      }),
      400,
      "EXPERIMENT_INVALID_END",
    );
    const releaseB = await req(base, `/api/v1/experiments/${concurrentB.id}/end`, {
      method: "POST",
      cookie: ownerCookie,
      body: { decision: "release_variant", variantKey: "variant_b" },
    });
    check(releaseB.status === 200, `release_variant end failed: ${releaseB.text}`);
    const visitorE = await visitor(base);
    await setAnalytics(base, visitorE.cookie, "granted");
    const releasedResolve = experimentResolveResponseSchema.parse(
      (
        await req(base, `/api/v1/public/experiments/${concurrentB.id}/resolve`, {
          method: "POST",
          cookie: visitorE.cookie,
        })
      ).json,
    );
    check(
      !releasedResolve.assigned &&
        releasedResolve.reason === "experiment_ended" &&
        releasedResolve.variantKey === "variant_b",
      `released variant fallback mismatch: ${JSON.stringify(releasedResolve)}`,
    );
    const list = experimentListResponseSchema.parse(
      (await req(base, "/api/v1/experiments", { cookie: ownerCookie })).json,
    );
    check(list.experiments.length >= 6, "experiment list mismatch");
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 77, "schema 77 mismatch");
    pass(
      `M12.B ${dialect}: headline/form/offer published-content validation, previews, exclusion-group concurrent resolve produced one assignment, restore_control/release_variant endings and schema 77 verified`,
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
  process.stdout.write("M12.A/M12.B checks passed\n");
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
