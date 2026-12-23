#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  bookingEmbedCreateResponseSchema,
  claimOwnerResponseSchema,
  engagementCandidatesResponseSchema,
  engagementCreativeDetailResponseSchema,
  engagementCreativeResponseSchema,
  engagementCreativeScheduleResponseSchema,
  engagementDismissResponseSchema,
  engagementDisplayResponseSchema,
  engagementPlacementListResponseSchema,
  engagementPlacementResponseSchema,
  engagementPreviewResponseSchema,
  preferenceUpdateResponseSchema,
  shortLinkCreateResponseSchema,
} from "@sbp/contracts";
import { parseEngagementWindow } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M09AB_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m09ab-"));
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
    const path = join(workDir, `m09ab-${databaseCounter}.sqlite`);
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
  const name = `svc_m09ab_${process.pid}_${databaseCounter}`;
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
function cookieHeaderFrom(response: Response): string {
  return cookieHeader(response);
}
async function visitor(base: string) {
  const response = await req(base, "/api/v1/preferences");
  check(response.status === 200, `preferences failed: ${response.text}`);
  const cookie = cookieHeaderFrom(response.response);
  check(cookie.includes("pref_subject="), "pref_subject cookie missing");
  return { cookie };
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const port = await freePort();
  const env = {
    ...db.env,
    BETTER_AUTH_SECRET: `m09ab-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m09ab-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m09ab-${dialect}@example.test`;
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
    const noManageSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `nomanage-m09ab-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Manage",
      },
    });
    check(noManageSignUp.status === 200, `no-manage signup failed: ${noManageSignUp.text}`);
    const noManageCookie = cookieHeader(noManageSignUp.response);
    const adminPage = await req(base, "/admin/engagement");
    check(
      adminPage.status === 200 && adminPage.text.includes("Engagement placements"),
      `engagement admin page missing: ${adminPage.status}`,
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/engagement"),
      "engagement nav missing",
    );
    const publicPage = await req(base, "/engagement");
    check(
      publicPage.status === 200 && publicPage.text.includes("Engagement preview"),
      `engagement public page missing: ${publicPage.status}`,
    );
    const ownerRules = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = 'engagement.manage'",
    );
    check(Number(ownerRules[0]?.count) === 1, "owner engagement.manage rule missing");
    expectError(await req(base, "/api/v1/engagement/placements"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/engagement/placements", { cookie: noManageCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/engagement/placements", {
        method: "POST",
        cookie: noManageCookie,
        body: { name: "Nope", kind: "banner", slot: "top", groupKey: "g" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/engagement/placements", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Bad kind", kind: "popup", slot: "top", groupKey: "g" },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/engagement/creatives/unknown/preview", {
        method: "POST",
        cookie: noManageCookie,
        body: { context: { pageKey: "landing" } },
      }),
      403,
      "FORBIDDEN",
    );

    async function createPlacement(
      name: string,
      kind: string,
      priority: number,
      slot: string,
      groupKey = "home",
      activate = true,
    ) {
      const response = await req(base, "/api/v1/engagement/placements", {
        method: "POST",
        cookie: ownerCookie,
        body: { name, kind, slot, priority, groupKey },
      });
      check(response.status === 201, `placement ${name} failed: ${response.text}`);
      const parsed = engagementPlacementResponseSchema.parse(response.json).placement;
      check(parsed.state === "draft", `placement ${name} should start draft`);
      if (activate) {
        const activated = await req(base, `/api/v1/engagement/placements/${parsed.id}/state`, {
          method: "POST",
          cookie: ownerCookie,
          body: { action: "activate" },
        });
        check(activated.status === 200, `placement activate failed: ${activated.text}`);
        const active = engagementPlacementResponseSchema.parse(activated.json).placement;
        check(active.state === "active", "placement not active");
        return active;
      }
      return parsed;
    }

    async function createCreative(placementId: string, overrides: Record<string, unknown> = {}) {
      const body = {
        name: "Creative",
        content: {
          title: "Weekend offer",
          body: "Book this weekend and save.",
          ctaLabel: "Book now",
        },
        trigger: { type: "immediate" },
        audience: { pages: ["landing"], devices: ["mobile", "tablet", "desktop"] },
        caps: {
          maxShown: 3,
          window: "day",
          scope: "session",
          cooldownMinutes: 0,
          dismissMinutes: 60,
        },
        action: { type: "dismiss" },
        ...overrides,
      };
      const response = await req(base, `/api/v1/engagement/placements/${placementId}/creatives`, {
        method: "POST",
        cookie: ownerCookie,
        body,
      });
      return response;
    }

    async function scheduleAndActivate(
      placementId: string,
      creativeId: string,
      window: { start: string; end: string },
      zone = "UTC",
    ) {
      const scheduled = await req(base, `/api/v1/engagement/placements/${placementId}/schedule`, {
        method: "POST",
        cookie: ownerCookie,
        body: { creativeId, window, zone },
      });
      check(scheduled.status === 200, `schedule failed: ${scheduled.text}`);
      const parsed = engagementCreativeScheduleResponseSchema.parse(scheduled.json);
      check(parsed.state === "scheduled", `schedule state mismatch: ${parsed.state}`);
      const activated = await req(base, `/api/v1/engagement/creatives/${creativeId}/state`, {
        method: "POST",
        cookie: ownerCookie,
        body: { action: "activate" },
      });
      check(activated.status === 200, `activate failed: ${activated.text}`);
      const creative = engagementCreativeResponseSchema.parse(activated.json).creative;
      check(creative.state === "active", `activate state mismatch: ${creative.state}`);
      return { scheduled: parsed, creative };
    }

    const windowStart = utcLocalMinute(Date.now() - 30 * 60_000);
    const windowEnd = utcLocalMinute(Date.now() + 90 * 60_000);
    const pastStart = utcLocalMinute(Date.now() - 120 * 60_000);
    const pastEnd = utcLocalMinute(Date.now() - 60 * 60_000);

    // M09.A-1 placement/creative validation, local window scheduling, preview with zero impressions.
    const fixedWeekend = parseEngagementWindow(
      { start: "2027-03-06T09:00", end: "2027-03-07T17:00" },
      "America/New_York",
    );
    check(
      fixedWeekend.ok &&
        fixedWeekend.window.startAt === Date.UTC(2027, 2, 6, 14, 0) &&
        fixedWeekend.window.endAt === Date.UTC(2027, 2, 7, 22, 0) &&
        fixedWeekend.window.endAt - 1 < fixedWeekend.window.endAt,
      "fixed weekend local window mismatch",
    );
    check(
      !parseEngagementWindow(
        { start: "2027-03-14T02:30", end: "2027-03-14T10:00" },
        "America/New_York",
      ).ok,
      "spring-forward gap window should be rejected",
    );

    const bannerPlacement = await createPlacement(
      "Weekend mobile banner",
      "banner",
      20,
      "top-banner",
    );
    const modalOne = await createPlacement("Weekend popup A", "modal", 10, "center");
    const modalTwo = await createPlacement("Second popup B", "modal", 5, "center");
    const draftPlacement = await createPlacement(
      "Draft placement",
      "inline",
      1,
      "inline",
      "home",
      false,
    );

    expectError(
      await createCreative(modalOne.id, { trigger: { type: "scroll", percent: 120 } }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await createCreative(modalOne.id, { action: { type: "offer", offerId: "offer-1" } }),
      400,
      "ENGAGEMENT_ACTION_UNAVAILABLE",
    );
    expectError(
      await createCreative(modalOne.id, { designRevisionId: "missing-design-revision" }),
      404,
      "ENGAGEMENT_DESIGN_REVISION_NOT_FOUND",
    );
    expectError(
      await createCreative(modalOne.id, { trigger: { type: "click", selector: "" } }),
      400,
      "INVALID_REQUEST",
    );
    const draftCreative = engagementCreativeResponseSchema.parse(
      (await createCreative(draftPlacement.id, { name: "Draft creative" })).json,
    ).creative;
    check(
      draftCreative.state === "draft" && draftCreative.schedule === null,
      "draft creative mismatch",
    );
    expectError(
      await req(base, `/api/v1/engagement/creatives/${draftCreative.id}/state`, {
        method: "POST",
        cookie: ownerCookie,
        body: { action: "activate" },
      }),
      409,
      "ENGAGEMENT_PLACEMENT_NOT_ACTIVE",
    );
    const unscheduled = engagementCreativeResponseSchema.parse(
      (await createCreative(bannerPlacement.id, { name: "Unscheduled on active placement" })).json,
    ).creative;
    expectError(
      await req(base, `/api/v1/engagement/creatives/${unscheduled.id}/state`, {
        method: "POST",
        cookie: ownerCookie,
        body: { action: "activate" },
      }),
      409,
      "ENGAGEMENT_INVALID_SCHEDULE",
    );
    expectError(
      await req(base, `/api/v1/engagement/placements/${draftPlacement.id}/schedule`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          creativeId: draftCreative.id,
          window: { start: windowStart, end: windowEnd },
          zone: "UTC",
        },
      }),
      409,
      "ENGAGEMENT_PLACEMENT_NOT_ACTIVE",
    );
    expectError(
      await req(base, `/api/v1/engagement/placements/${modalOne.id}/schedule`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          creativeId: "missing-creative",
          window: { start: windowStart, end: windowEnd },
          zone: "UTC",
        },
      }),
      404,
      "ENGAGEMENT_CREATIVE_NOT_FOUND",
    );

    const creative1Response = await createCreative(modalOne.id, {
      name: "Weekend mobile popup A",
      trigger: { type: "delay", delayMs: 4000 },
      audience: {
        pages: ["landing"],
        devices: ["mobile", "tablet"],
        referrers: ["https://search.example"],
        utm: { utm_source: ["newsletter"] },
        requireConsent: false,
      },
      caps: {
        maxShown: 2,
        window: "day",
        scope: "visitor",
        cooldownMinutes: 0,
        dismissMinutes: 60,
      },
      action: { type: "phone", phone: "+1 (555) 010-0200" },
    });
    check(creative1Response.status === 201, `creative1 create failed: ${creative1Response.text}`);
    const creative1 = engagementCreativeResponseSchema.parse(creative1Response.json).creative;
    expectError(
      await req(base, `/api/v1/engagement/placements/${modalOne.id}/schedule`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          creativeId: creative1.id,
          window: { start: "2027-03-14T02:30", end: "2027-03-14T10:00" },
          zone: "America/New_York",
        },
      }),
      400,
      "ENGAGEMENT_INVALID_SCHEDULE",
    );
    expectError(
      await req(base, `/api/v1/engagement/placements/${modalOne.id}/schedule`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          creativeId: creative1.id,
          window: { start: windowEnd, end: windowStart },
          zone: "UTC",
        },
      }),
      400,
      "ENGAGEMENT_INVALID_SCHEDULE",
    );
    const scheduled1 = await scheduleAndActivate(modalOne.id, creative1.id, {
      start: windowStart,
      end: windowEnd,
    });
    check(
      scheduled1.creative.schedule?.start === windowStart &&
        scheduled1.creative.schedule.end === windowEnd &&
        scheduled1.creative.schedule.zone === "UTC" &&
        scheduled1.creative.schedule.endAt === Date.parse(`${windowEnd}:00Z`),
      `scheduled creative mismatch: ${JSON.stringify(scheduled1.creative.schedule)}`,
    );
    const creative2 = engagementCreativeResponseSchema.parse(
      (
        await createCreative(modalTwo.id, {
          name: "Second popup B",
          trigger: { type: "immediate" },
          audience: { pages: ["landing"], devices: ["mobile", "tablet", "desktop"] },
          caps: {
            maxShown: 1,
            window: "day",
            scope: "session",
            cooldownMinutes: 0,
            dismissMinutes: 60,
          },
          action: { type: "dismiss" },
        })
      ).json,
    ).creative;
    await scheduleAndActivate(modalTwo.id, creative2.id, { start: windowStart, end: windowEnd });
    const persistedCreative = await db.inspector.query<{
      state: string;
      schedule: unknown;
      caps: unknown;
      audience: unknown;
    }>("SELECT state, schedule, caps, audience FROM engagement_creative WHERE id = ?", [
      creative1.id,
    ]);
    const persistedSchedule = parseJson<Record<string, unknown>>(persistedCreative[0]?.schedule);
    const persistedCaps = parseJson<Record<string, unknown>>(persistedCreative[0]?.caps);
    const persistedAudience = parseJson<Record<string, unknown>>(persistedCreative[0]?.audience);
    check(
      persistedCreative.length === 1 &&
        persistedCreative[0]?.state === "active" &&
        persistedSchedule.start === windowStart &&
        persistedSchedule.end === windowEnd &&
        persistedSchedule.startAt === Date.parse(`${windowStart}:00Z`) &&
        persistedCaps.maxShown === 2 &&
        persistedCaps.scope === "visitor" &&
        JSON.stringify(persistedAudience.utm) === JSON.stringify({ utm_source: ["newsletter"] }),
      `creative persistence mismatch: ${JSON.stringify(persistedCreative)}`,
    );
    const previewResponse = await req(
      base,
      `/api/v1/engagement/creatives/${creative1.id}/preview`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: {
          context: {
            pageKey: "landing",
            path: "/landing",
            device: "mobile",
            referrer: "https://search.example/x",
            utm: { utm_source: "newsletter" },
            consent: true,
          },
        },
      },
    );
    check(previewResponse.status === 200, `preview failed: ${previewResponse.text}`);
    const preview = engagementPreviewResponseSchema.parse(previewResponse.json).preview;
    check(
      preview.wouldShow &&
        preview.reasons.length === 0 &&
        preview.actionUrl === "tel:+15550100200" &&
        preview.content.title === "Weekend offer",
      `preview mismatch: ${JSON.stringify(preview)}`,
    );
    const previewBlocked = engagementPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/engagement/creatives/${creative1.id}/preview`, {
          method: "POST",
          cookie: ownerCookie,
          body: {
            context: {
              pageKey: "other",
              path: "/other",
              device: "desktop",
              referrer: "https://other.example",
              utm: { utm_source: "ads" },
              consent: true,
            },
          },
        })
      ).json,
    ).preview;
    const previewDeviceBlocked = engagementPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/engagement/creatives/${creative1.id}/preview`, {
          method: "POST",
          cookie: ownerCookie,
          body: {
            context: {
              pageKey: "landing",
              path: "/landing",
              device: "desktop",
              referrer: "https://search.example/x",
              utm: { utm_source: "newsletter" },
              consent: true,
            },
          },
        })
      ).json,
    ).preview;
    const previewUtmBlocked = engagementPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/engagement/creatives/${creative1.id}/preview`, {
          method: "POST",
          cookie: ownerCookie,
          body: {
            context: {
              pageKey: "landing",
              path: "/landing",
              device: "mobile",
              referrer: "https://search.example/x",
              utm: { utm_source: "ads" },
              consent: true,
            },
          },
        })
      ).json,
    ).preview;
    check(
      !previewBlocked.wouldShow &&
        previewBlocked.reasons.includes("page_not_targeted") &&
        !previewDeviceBlocked.wouldShow &&
        previewDeviceBlocked.reasons.includes("device_not_targeted") &&
        !previewUtmBlocked.wouldShow &&
        previewUtmBlocked.reasons.includes("utm_mismatch"),
      `blocked preview reasons mismatch: ${JSON.stringify({ previewBlocked, previewDeviceBlocked, previewUtmBlocked })}`,
    );
    const countsAfterPreview = await db.inspector.query<{
      exposures: number | string;
      displays: number | string;
      shown: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM engagement_exposure) AS exposures,
        (SELECT COUNT(*) FROM engagement_display) AS displays,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'placement.shown') AS shown`,
    );
    check(
      Number(countsAfterPreview[0]?.exposures) === 0 &&
        Number(countsAfterPreview[0]?.displays) === 0 &&
        Number(countsAfterPreview[0]?.shown) === 0,
      `preview wrote impressions: ${JSON.stringify(countsAfterPreview)}`,
    );
    const placementList = engagementPlacementListResponseSchema.parse(
      (await req(base, "/api/v1/engagement/placements", { cookie: ownerCookie })).json,
    );
    check(
      placementList.placements.length >= 4 &&
        placementList.placements.some(
          (entry) => entry.id === modalOne.id && entry.creatives.length === 1,
        ),
      "placement list mismatch",
    );
    const weekendCreative = engagementCreativeResponseSchema.parse(
      (
        await createCreative(bannerPlacement.id, {
          name: "Weekend mobile banner",
          trigger: { type: "immediate" },
          audience: { pages: ["weekend"], devices: ["mobile"] },
          caps: {
            maxShown: 3,
            window: "day",
            scope: "session",
            cooldownMinutes: 0,
            dismissMinutes: 60,
          },
          action: { type: "dismiss" },
        })
      ).json,
    ).creative;
    await scheduleAndActivate(bannerPlacement.id, weekendCreative.id, {
      start: windowStart,
      end: windowEnd,
    });
    const weekendDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=weekend&device=mobile", {
          headers: { "x-engagement-session": "weekendS1" },
        })
      ).json,
    );
    check(
      weekendDecision.winner?.creativeId === weekendCreative.id &&
        weekendDecision.winner.kind === "banner",
      `weekend mobile banner decision mismatch: ${JSON.stringify(weekendDecision)}`,
    );
    const desktopWeekend = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=weekend&device=desktop", {
          headers: { "x-engagement-session": "weekendS1" },
        })
      ).json,
    );
    check(
      desktopWeekend.winners.length === 0 &&
        desktopWeekend.skipped.some(
          (entry) =>
            entry.creativeId === weekendCreative.id && entry.reason === "device_not_targeted",
        ),
      `weekend desktop should skip: ${JSON.stringify(desktopWeekend)}`,
    );
    pass(
      `M09.A-1 ${dialect}: engagement.manage auth, admin/nav, placement/creative validation, weekend/DST local window parsing, mobile-only banner targeting, schedule persistence, activation and zero-impression preview verified`,
    );

    // M09.A-2 public targeting, action routing, ranking one popup, display/idempotency, dismissal, caps.
    const visitorA = await visitor(base);
    const sessionA = "sessA12345";
    const matchQuery = `pageKey=landing&path=%2Flanding&device=mobile&referrer=${encodeURIComponent("https://search.example/results")}&utm_source=newsletter`;
    const candidatesA = await req(base, `/api/v1/public/engagement/candidates?${matchQuery}`, {
      cookie: visitorA.cookie,
      headers: { "x-engagement-session": sessionA },
    });
    check(candidatesA.status === 200, `candidates A failed: ${candidatesA.text}`);
    const decisionA = engagementCandidatesResponseSchema.parse(candidatesA.json);
    check(
      decisionA.winners.length === 1 &&
        decisionA.winner?.creativeId === creative1.id &&
        decisionA.winner.actionUrl === "tel:+15550100200" &&
        decisionA.winner.trigger.type === "delay" &&
        decisionA.winner.trigger.delayMs === 4000 &&
        decisionA.winner.schedule.endAt === Date.parse(`${windowEnd}:00Z`) &&
        decisionA.skipped.some(
          (entry) => entry.creativeId === creative2.id && entry.reason === "modal_already_selected",
        ),
      `decision A mismatch: ${JSON.stringify(decisionA)}`,
    );
    const wrongDevice = engagementCandidatesResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/public/engagement/candidates?pageKey=landing&path=%2Flanding&device=desktop`,
          {
            cookie: visitorA.cookie,
            headers: { "x-engagement-session": sessionA },
          },
        )
      ).json,
    );
    check(
      wrongDevice.winners.some((entry) => entry.creativeId === creative2.id) &&
        wrongDevice.skipped.some(
          (entry) => entry.creativeId === creative1.id && entry.reason === "device_not_targeted",
        ),
      `wrong device mismatch: ${JSON.stringify(wrongDevice)}`,
    );
    const wrongUtm = engagementCandidatesResponseSchema.parse(
      (
        await req(
          base,
          `/api/v1/public/engagement/candidates?pageKey=landing&device=mobile&referrer=${encodeURIComponent("https://search.example")}&utm_source=ads`,
          { cookie: visitorA.cookie, headers: { "x-engagement-session": sessionA } },
        )
      ).json,
    );
    check(
      wrongUtm.skipped.some(
        (entry) => entry.creativeId === creative1.id && entry.reason === "utm_mismatch",
      ),
      `wrong utm mismatch: ${JSON.stringify(wrongUtm)}`,
    );
    const wrongPage = engagementCandidatesResponseSchema.parse(
      (
        await req(base, `/api/v1/public/engagement/candidates?pageKey=other&device=mobile`, {
          cookie: visitorA.cookie,
          headers: { "x-engagement-session": sessionA },
        })
      ).json,
    );
    check(
      wrongPage.winners.length === 0 &&
        wrongPage.skipped.some(
          (entry) => entry.creativeId === creative1.id && entry.reason === "page_not_targeted",
        ),
      `wrong page mismatch: ${JSON.stringify(wrongPage)}`,
    );

    const hiddenDisplay = await req(
      base,
      `/api/v1/public/engagement/creatives/${creative1.id}/display`,
      {
        method: "POST",
        cookie: visitorA.cookie,
        headers: { "x-engagement-session": sessionA, "idempotency-key": `idem-hidden-${dialect}` },
        body: {
          pageKey: "landing",
          path: "/landing",
          device: "mobile",
          referrer: "https://search.example/results",
          utm: { utm_source: "newsletter" },
          visible: false,
        },
      },
    );
    check(hiddenDisplay.status === 200, `hidden display failed: ${hiddenDisplay.text}`);
    const hiddenParsed = engagementDisplayResponseSchema.parse(hiddenDisplay.json);
    check(
      hiddenParsed.counted === false &&
        hiddenParsed.reason === "hidden_tab" &&
        hiddenParsed.shown === null,
      `hidden display mismatch: ${JSON.stringify(hiddenParsed)}`,
    );
    const countsHidden = await db.inspector.query<{
      exposures: number | string;
      displays: number | string;
      shown: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM engagement_exposure) AS exposures,
        (SELECT COUNT(*) FROM engagement_display) AS displays,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'placement.shown') AS shown`,
    );
    check(
      Number(countsHidden[0]?.exposures) === 0 &&
        Number(countsHidden[0]?.displays) === 0 &&
        Number(countsHidden[0]?.shown) === 0,
      "hidden tab counted a view",
    );
    const displayBody = {
      pageKey: "landing",
      path: "/landing",
      device: "mobile",
      referrer: "https://search.example/results",
      utm: { utm_source: "newsletter" },
      visible: true,
    };
    const display1 = await req(
      base,
      `/api/v1/public/engagement/creatives/${creative1.id}/display`,
      {
        method: "POST",
        cookie: visitorA.cookie,
        headers: { "x-engagement-session": sessionA, "idempotency-key": `idem-c1-${dialect}` },
        body: displayBody,
      },
    );
    check(display1.status === 200, `display1 failed: ${display1.text}`);
    const display1Parsed = engagementDisplayResponseSchema.parse(display1.json);
    check(
      display1Parsed.counted &&
        display1Parsed.replayed === false &&
        display1Parsed.shown === 1 &&
        display1Parsed.exposureId !== null,
      `display1 mismatch: ${JSON.stringify(display1Parsed)}`,
    );
    const replayDisplay = await req(
      base,
      `/api/v1/public/engagement/creatives/${creative1.id}/display`,
      {
        method: "POST",
        cookie: visitorA.cookie,
        headers: { "x-engagement-session": sessionA, "idempotency-key": `idem-c1-${dialect}` },
        body: displayBody,
      },
    );
    check(replayDisplay.status === 200, `display replay failed: ${replayDisplay.text}`);
    const replayParsed = engagementDisplayResponseSchema.parse(replayDisplay.json);
    check(
      replayParsed.replayed === true &&
        replayParsed.exposureId === display1Parsed.exposureId &&
        replayParsed.shown === 1,
      `display replay mismatch: ${JSON.stringify(replayParsed)}`,
    );
    const exposureRows = await db.inspector.query<{
      id: string;
      scope_key: string;
      window_key: string;
      shown: number | string;
    }>("SELECT id, scope_key, window_key, shown FROM engagement_exposure WHERE creative_id = ?", [
      creative1.id,
    ]);
    const displayRows = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM engagement_display WHERE creative_id = ?",
      [creative1.id],
    );
    const shownEvents = await db.inspector.query<{ payload: unknown; trace: string }>(
      "SELECT payload, trace FROM outbox WHERE event_type = 'placement.shown'",
    );
    const shownPayload = parseJson<{ creativeId?: string; exposureId?: string }>(
      shownEvents[0]?.payload,
    );
    const displayAudit = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action = 'engagement.creative_displayed'",
    );
    check(
      exposureRows.length === 1 &&
        exposureRows[0]?.id === display1Parsed.exposureId &&
        exposureRows[0]?.shown === 1 &&
        Number(displayRows[0]?.count) === 1 &&
        shownEvents.length === 1 &&
        shownPayload.creativeId === creative1.id &&
        shownPayload.exposureId === display1Parsed.exposureId &&
        displayAudit.length === 1 &&
        !JSON.stringify(parseJson(displayAudit[0]?.change)).includes("visitor:"),
      `exposure/outbox/replay persistence mismatch: ${JSON.stringify({ exposureRows, displayRows, shownEvents, displayAudit })}`,
    );

    // Session-scoped creative with dismissal: survives navigation (same session) and caps on another session.
    const dismissPlacement = await createPlacement("Dismiss popup", "modal", 30, "dismiss-slot");
    const dismissCreative = engagementCreativeResponseSchema.parse(
      (
        await createCreative(dismissPlacement.id, {
          name: "Dismissible offer",
          audience: { pages: ["dismiss-page"], devices: ["mobile", "tablet", "desktop"] },
          caps: {
            maxShown: 3,
            window: "day",
            scope: "session",
            cooldownMinutes: 0,
            dismissMinutes: 60,
          },
          action: { type: "dismiss" },
        })
      ).json,
    ).creative;
    await scheduleAndActivate(dismissPlacement.id, dismissCreative.id, {
      start: windowStart,
      end: windowEnd,
    });
    const sessionOne = "dismissSess1";
    const dismissDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=dismiss-page&device=mobile", {
          headers: { "x-engagement-session": sessionOne },
        })
      ).json,
    );
    check(
      dismissDecision.winner?.creativeId === dismissCreative.id,
      "dismiss creative not eligible",
    );
    const dismissDisplay = await req(
      base,
      `/api/v1/public/engagement/creatives/${dismissCreative.id}/display`,
      {
        method: "POST",
        headers: {
          "x-engagement-session": sessionOne,
          "idempotency-key": `idem-dismiss-${dialect}`,
        },
        body: { pageKey: "dismiss-page", device: "mobile", visible: true },
      },
    );
    check(dismissDisplay.status === 200, `dismiss display failed: ${dismissDisplay.text}`);
    check(
      engagementDisplayResponseSchema.parse(dismissDisplay.json).shown === 1,
      "dismiss display not counted",
    );
    const dismissed = await req(
      base,
      `/api/v1/public/engagement/creatives/${dismissCreative.id}/dismiss`,
      {
        method: "POST",
        headers: { "x-engagement-session": sessionOne },
        body: { pageKey: "dismiss-page", device: "mobile" },
      },
    );
    check(dismissed.status === 200, `dismiss failed: ${dismissed.text}`);
    const dismissedParsed = engagementDismissResponseSchema.parse(dismissed.json);
    check(
      dismissedParsed.creativeId === dismissCreative.id && dismissedParsed.dismissMinutes === 60,
      "dismiss response mismatch",
    );
    const dismissReplay = await req(
      base,
      `/api/v1/public/engagement/creatives/${dismissCreative.id}/dismiss`,
      {
        method: "POST",
        headers: { "x-engagement-session": sessionOne },
        body: { pageKey: "dismiss-page", device: "mobile" },
      },
    );
    check(dismissReplay.status === 200, "dismiss replay failed");
    const dismissAudit = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'engagement.creative_dismissed'",
    );
    check(Number(dismissAudit[0]?.count) === 1, "dismiss replay duplicated audit");
    const afterDismiss = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=dismiss-page&device=mobile", {
          headers: { "x-engagement-session": sessionOne },
        })
      ).json,
    );
    check(
      afterDismiss.winners.length === 0 &&
        afterDismiss.skipped.some(
          (entry) => entry.creativeId === dismissCreative.id && entry.reason === "dismissed",
        ),
      `dismissal did not survive navigation: ${JSON.stringify(afterDismiss)}`,
    );
    const otherSession = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=dismiss-page&device=mobile", {
          headers: { "x-engagement-session": "dismissSess2" },
        })
      ).json,
    );
    check(
      otherSession.winner?.creativeId === dismissCreative.id,
      "other session should see creative",
    );
    const detail = engagementCreativeDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/engagement/creatives/${dismissCreative.id}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      detail.totals.shown === 1 &&
        detail.totals.dismissed === 1 &&
        detail.exposures.length === 1 &&
        !JSON.stringify(detail).includes("dismissSess1"),
      `creative detail mismatch: ${JSON.stringify(detail)}`,
    );
    pass(
      `M09.A-2 ${dialect}: audience/referrer/UTM/device/page targeting, phone action routing, one-of-two popup winner, hidden-tab and replay-safe exposure accounting, dismissal persistence and key-free detail verified`,
    );

    // M09.A-3 pause/expire/archive lifecycle prevents pending triggers and ended windows; M09.B triggers/UTM/cooldown/caps.
    const delayPlacement = await createPlacement("Delayed popup", "modal", 40, "delay-slot");
    const delayCreative = engagementCreativeResponseSchema.parse(
      (
        await createCreative(delayPlacement.id, {
          name: "Delayed popup",
          trigger: { type: "delay", delayMs: 6000 },
          audience: { pages: ["delay-page"], devices: ["mobile", "tablet", "desktop"] },
          caps: {
            maxShown: 2,
            window: "day",
            scope: "session",
            cooldownMinutes: 0,
            dismissMinutes: 60,
          },
        })
      ).json,
    ).creative;
    await scheduleAndActivate(delayPlacement.id, delayCreative.id, {
      start: windowStart,
      end: windowEnd,
    });
    const beforePause = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=delay-page&device=mobile", {
          headers: { "x-engagement-session": "delaySess1" },
        })
      ).json,
    );
    check(
      beforePause.winner?.creativeId === delayCreative.id &&
        beforePause.winner.trigger.type === "delay" &&
        beforePause.winner.trigger.delayMs === 6000,
      "delayed creative not armed",
    );
    const pause = await req(base, `/api/v1/engagement/creatives/${delayCreative.id}/state`, {
      method: "POST",
      cookie: ownerCookie,
      body: { action: "pause" },
    });
    check(pause.status === 200, `pause failed: ${pause.text}`);
    check(
      engagementCreativeResponseSchema.parse(pause.json).creative.state === "paused",
      "pause state mismatch",
    );
    const afterPause = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=delay-page&device=mobile", {
          headers: { "x-engagement-session": "delaySess1" },
        })
      ).json,
    );
    check(
      afterPause.winners.length === 0 &&
        afterPause.skipped.some(
          (entry) => entry.creativeId === delayCreative.id && entry.reason === "state_paused",
        ),
      `paused creative still eligible: ${JSON.stringify(afterPause)}`,
    );
    expectError(
      await req(base, `/api/v1/public/engagement/creatives/${delayCreative.id}/display`, {
        method: "POST",
        headers: {
          "x-engagement-session": "delaySess1",
          "idempotency-key": `idem-paused-${dialect}`,
        },
        body: { pageKey: "delay-page", device: "mobile", visible: true },
      }),
      409,
      "ENGAGEMENT_NOT_ELIGIBLE",
    );
    const pausedCounts = await db.inspector.query<{
      exposures: number | string;
      shown: number | string;
    }>(
      `SELECT
        (SELECT COUNT(*) FROM engagement_exposure WHERE creative_id = ?) AS exposures,
        (SELECT COUNT(*) FROM outbox WHERE event_type = 'placement.shown' AND CAST(payload AS text) LIKE ?) AS shown`,
      [delayCreative.id, `%${delayCreative.id}%`],
    );
    check(
      Number(pausedCounts[0]?.exposures) === 0 && Number(pausedCounts[0]?.shown) === 0,
      "paused creative display wrote rows",
    );
    const expire = await req(base, `/api/v1/engagement/creatives/${delayCreative.id}/state`, {
      method: "POST",
      cookie: ownerCookie,
      body: { action: "expire" },
    });
    check(expire.status === 200, `expire failed: ${expire.text}`);
    check(
      engagementCreativeResponseSchema.parse(expire.json).creative.state === "expired",
      "expire state mismatch",
    );
    const archive = await req(base, `/api/v1/engagement/creatives/${delayCreative.id}/state`, {
      method: "POST",
      cookie: ownerCookie,
      body: { action: "archive" },
    });
    check(archive.status === 200, `archive failed: ${archive.text}`);
    check(
      engagementCreativeResponseSchema.parse(archive.json).creative.state === "archived",
      "archive state mismatch",
    );
    expectError(
      await req(base, `/api/v1/engagement/creatives/${delayCreative.id}/state`, {
        method: "POST",
        cookie: ownerCookie,
        body: { action: "activate" },
      }),
      409,
      "ENGAGEMENT_INVALID_STATE",
    );

    // Ended window on an active creative is stopped by delivery.
    const endedPlacement = await createPlacement("Ended banner", "banner", 12, "ended-slot");
    const endedCreative = engagementCreativeResponseSchema.parse(
      (
        await createCreative(endedPlacement.id, {
          name: "Ended banner",
          audience: { pages: ["ended-page"], devices: ["mobile", "tablet", "desktop"] },
        })
      ).json,
    ).creative;
    const endedSchedule = await req(
      base,
      `/api/v1/engagement/placements/${endedPlacement.id}/schedule`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: {
          creativeId: endedCreative.id,
          window: { start: pastStart, end: pastEnd },
          zone: "UTC",
        },
      },
    );
    check(endedSchedule.status === 200, `ended schedule failed: ${endedSchedule.text}`);
    expectError(
      await req(base, `/api/v1/engagement/creatives/${endedCreative.id}/state`, {
        method: "POST",
        cookie: ownerCookie,
        body: { action: "activate" },
      }),
      409,
      "ENGAGEMENT_WINDOW_ENDED",
    );
    await db.inspector.run("UPDATE engagement_creative SET state = 'active' WHERE id = ?", [
      endedCreative.id,
    ]);
    const endedDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=ended-page&device=mobile", {
          headers: { "x-engagement-session": "endedSess1" },
        })
      ).json,
    );
    check(
      endedDecision.winners.length === 0 &&
        endedDecision.skipped.some(
          (entry) => entry.creativeId === endedCreative.id && entry.reason === "window_ended",
        ),
      `ended window not stopped: ${JSON.stringify(endedDecision)}`,
    );

    // M09.B trigger variants all validate and arm through public decisions.
    const triggerPlacement = await createPlacement("Trigger showcase", "sidebar", 8, "side-slot");
    const triggerDefs = [
      { page: "trig-load", trigger: { type: "load" } },
      { page: "trig-scroll", trigger: { type: "scroll", percent: 75 } },
      { page: "trig-inactivity", trigger: { type: "inactivity", idleMs: 5000 } },
      { page: "trig-click", trigger: { type: "click", selector: ".hero-cta" } },
      { page: "trig-exit", trigger: { type: "exit" } },
    ];
    for (const def of triggerDefs) {
      const created = await createCreative(triggerPlacement.id, {
        name: def.page,
        trigger: def.trigger,
        audience: { pages: [def.page], devices: ["mobile", "tablet", "desktop"] },
        action: { type: "dismiss" },
      });
      check(created.status === 201, `trigger creative ${def.page} failed: ${created.text}`);
      const creative = engagementCreativeResponseSchema.parse(created.json).creative;
      await scheduleAndActivate(triggerPlacement.id, creative.id, {
        start: windowStart,
        end: windowEnd,
      });
      const decision = engagementCandidatesResponseSchema.parse(
        (
          await req(
            base,
            `/api/v1/public/engagement/candidates?pageKey=${def.page}&device=desktop`,
            { headers: { "x-engagement-session": "trigSess1" } },
          )
        ).json,
      );
      check(
        decision.winner?.creativeId === creative.id &&
          decision.winner.trigger.type === def.trigger.type,
        `trigger ${def.page} mismatch: ${JSON.stringify(decision)}`,
      );
    }

    // UTM, consent, session/visitor caps, cooldown and persistent-rule skipping.
    const consentPlacement = await createPlacement("Consent popup", "floating", 15, "consent-slot");
    const consentCreative = engagementCreativeResponseSchema.parse(
      (
        await createCreative(consentPlacement.id, {
          name: "Consent-required offer",
          audience: { pages: ["consent-page"], requireConsent: true },
          caps: {
            maxShown: 1,
            window: "day",
            scope: "visitor",
            cooldownMinutes: 0,
            dismissMinutes: 60,
          },
          action: { type: "dismiss" },
        })
      ).json,
    ).creative;
    await scheduleAndActivate(consentPlacement.id, consentCreative.id, {
      start: windowStart,
      end: windowEnd,
    });
    const deniedVisitor = await visitor(base);
    const deniedDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=consent-page&device=mobile", {
          cookie: deniedVisitor.cookie,
          headers: { "x-engagement-session": "consentS1" },
        })
      ).json,
    );
    check(
      deniedDecision.winners.length === 0 &&
        deniedDecision.skipped.some(
          (entry) => entry.creativeId === consentCreative.id && entry.reason === "consent_required",
        ),
      `denied consent mismatch: ${JSON.stringify(deniedDecision)}`,
    );
    const grant = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: deniedVisitor.cookie,
      body: { channel: "web", choice: "granted", policyVersion: 1 },
    });
    check(grant.status === 200, `consent grant failed: ${grant.text}`);
    preferenceUpdateResponseSchema.parse(grant.json);
    const grantedDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=consent-page&device=mobile", {
          cookie: deniedVisitor.cookie,
          headers: { "x-engagement-session": "consentS1" },
        })
      ).json,
    );
    check(
      grantedDecision.winner?.creativeId === consentCreative.id &&
        grantedDecision.winner.persistentRulesSkipped === false,
      `granted consent decision mismatch: ${JSON.stringify(grantedDecision)}`,
    );
    const visitorDisplay = await req(
      base,
      `/api/v1/public/engagement/creatives/${consentCreative.id}/display`,
      {
        method: "POST",
        cookie: deniedVisitor.cookie,
        headers: {
          "x-engagement-session": "consentS1",
          "idempotency-key": `idem-consent-${dialect}`,
        },
        body: { pageKey: "consent-page", device: "mobile", visible: true },
      },
    );
    check(visitorDisplay.status === 200, `visitor display failed: ${visitorDisplay.text}`);
    const visitorScopeRow = await db.inspector.query<{ scope_key: string; shown: number | string }>(
      "SELECT scope_key, shown FROM engagement_exposure WHERE creative_id = ?",
      [consentCreative.id],
    );
    check(
      visitorScopeRow.length === 1 &&
        visitorScopeRow[0]?.scope_key.startsWith("visitor:") &&
        Number(visitorScopeRow[0]?.shown) === 1,
      `visitor scope mismatch: ${JSON.stringify(visitorScopeRow)}`,
    );
    const visitorCapped = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=consent-page&device=mobile", {
          cookie: deniedVisitor.cookie,
          headers: { "x-engagement-session": "consentS2" },
        })
      ).json,
    );
    check(
      visitorCapped.winners.length === 0 &&
        visitorCapped.skipped.some(
          (entry) => entry.creativeId === consentCreative.id && entry.reason === "frequency_cap",
        ),
      `visitor cap not enforced: ${JSON.stringify(visitorCapped)}`,
    );

    const noConsentPlacement = await createPlacement(
      "No-consent visitor",
      "floating",
      14,
      "no-consent-slot",
    );
    const noConsentCreative = engagementCreativeResponseSchema.parse(
      (
        await createCreative(noConsentPlacement.id, {
          name: "No-consent cap skip",
          audience: { pages: ["skip-persistent"] },
          caps: {
            maxShown: 1,
            window: "day",
            scope: "visitor",
            cooldownMinutes: 0,
            dismissMinutes: 60,
          },
          action: { type: "dismiss" },
        })
      ).json,
    ).creative;
    await scheduleAndActivate(noConsentPlacement.id, noConsentCreative.id, {
      start: windowStart,
      end: windowEnd,
    });
    const skipDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(
          base,
          "/api/v1/public/engagement/candidates?pageKey=skip-persistent&device=mobile",
          {
            headers: { "x-engagement-session": "skipSess1" },
          },
        )
      ).json,
    );
    check(
      skipDecision.winner?.creativeId === noConsentCreative.id &&
        skipDecision.winner.persistentRulesSkipped === true,
      `persistent skip mismatch: ${JSON.stringify(skipDecision)}`,
    );
    for (const key of ["skip1", "skip2"]) {
      const displayed = await req(
        base,
        `/api/v1/public/engagement/creatives/${noConsentCreative.id}/display`,
        {
          method: "POST",
          headers: {
            "x-engagement-session": "skipSess1",
            "idempotency-key": `idem-skip-${key}-${dialect}`,
          },
          body: { pageKey: "skip-persistent", device: "mobile", visible: true },
        },
      );
      check(displayed.status === 200, `skip display ${key} failed: ${displayed.text}`);
      check(
        engagementDisplayResponseSchema.parse(displayed.json).counted === true,
        "skip display not counted",
      );
    }
    const skipAfter = engagementCandidatesResponseSchema.parse(
      (
        await req(
          base,
          "/api/v1/public/engagement/candidates?pageKey=skip-persistent&device=mobile",
          {
            headers: { "x-engagement-session": "skipSess1" },
          },
        )
      ).json,
    );
    check(
      skipAfter.winner?.creativeId === noConsentCreative.id,
      "persistent identity rules should be skipped without consent",
    );

    const cooldownPlacement = await createPlacement(
      "Cooldown popup",
      "floating",
      13,
      "cooldown-slot",
    );
    const cooldownCreative = engagementCreativeResponseSchema.parse(
      (
        await createCreative(cooldownPlacement.id, {
          name: "Cooldown cap",
          audience: { pages: ["cooldown-page"] },
          caps: {
            maxShown: 10,
            window: "day",
            scope: "session",
            cooldownMinutes: 30,
            dismissMinutes: 60,
          },
          action: { type: "dismiss" },
        })
      ).json,
    ).creative;
    await scheduleAndActivate(cooldownPlacement.id, cooldownCreative.id, {
      start: windowStart,
      end: windowEnd,
    });
    const cooldownDisplay = await req(
      base,
      `/api/v1/public/engagement/creatives/${cooldownCreative.id}/display`,
      {
        method: "POST",
        headers: { "x-engagement-session": "coolSess1", "idempotency-key": `idem-cool-${dialect}` },
        body: { pageKey: "cooldown-page", visible: true },
      },
    );
    check(cooldownDisplay.status === 200, `cooldown display failed: ${cooldownDisplay.text}`);
    const cooldownAfter = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=cooldown-page", {
          headers: { "x-engagement-session": "coolSess1" },
        })
      ).json,
    );
    check(
      cooldownAfter.winners.length === 0 &&
        cooldownAfter.skipped.some(
          (entry) => entry.creativeId === cooldownCreative.id && entry.reason === "cooldown",
        ),
      `cooldown not enforced: ${JSON.stringify(cooldownAfter)}`,
    );

    const linkCreate = await req(base, "/api/v1/links", {
      method: "POST",
      cookie: ownerCookie,
      body: { slug: "promo-link", target: "/catalog" },
    });
    check(linkCreate.status === 201, `promo link create failed: ${linkCreate.text}`);
    shortLinkCreateResponseSchema.parse(linkCreate.json);
    const actionPlacement = await createPlacement("Action routing", "floating", 9, "action-slot");
    const linkCreative = engagementCreativeResponseSchema.parse(
      (
        await createCreative(actionPlacement.id, {
          name: "Link offer",
          audience: { pages: ["link-page"] },
          action: { type: "link", slug: "promo-link" },
          caps: {
            maxShown: 2,
            window: "day",
            scope: "session",
            cooldownMinutes: 0,
            dismissMinutes: 0,
          },
        })
      ).json,
    ).creative;
    const missingActionCreative = engagementCreativeResponseSchema.parse(
      (
        await createCreative(actionPlacement.id, {
          name: "Missing form offer",
          audience: { pages: ["missing-action"] },
          action: { type: "form", formKey: "missing-form" },
          caps: {
            maxShown: 2,
            window: "day",
            scope: "session",
            cooldownMinutes: 0,
            dismissMinutes: 0,
          },
        })
      ).json,
    ).creative;
    for (const creative of [linkCreative, missingActionCreative]) {
      await scheduleAndActivate(actionPlacement.id, creative.id, {
        start: windowStart,
        end: windowEnd,
      });
    }
    const linkDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=link-page", {
          headers: { "x-engagement-session": "actionSess1" },
        })
      ).json,
    );
    check(linkDecision.winner?.actionUrl === "/r/promo-link", "link action URL mismatch");
    const missingActionDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=missing-action", {
          headers: { "x-engagement-session": "actionSess1" },
        })
      ).json,
    );
    check(
      missingActionDecision.winners.length === 0 &&
        missingActionDecision.skipped.some(
          (entry) =>
            entry.creativeId === missingActionCreative.id && entry.reason === "action_unavailable",
        ),
      `missing action not skipped: ${JSON.stringify(missingActionDecision)}`,
    );
    const placementPaused = await req(
      base,
      `/api/v1/engagement/placements/${actionPlacement.id}/state`,
      { method: "POST", cookie: ownerCookie, body: { action: "pause" } },
    );
    check(placementPaused.status === 200, `placement pause failed: ${placementPaused.text}`);
    const pausedPlacementDecision = engagementCandidatesResponseSchema.parse(
      (
        await req(base, "/api/v1/public/engagement/candidates?pageKey=link-page", {
          headers: { "x-engagement-session": "actionSess1" },
        })
      ).json,
    );
    check(
      pausedPlacementDecision.winners.length === 0 &&
        pausedPlacementDecision.skipped.some(
          (entry) => entry.creativeId === linkCreative.id && entry.reason === "placement_paused",
        ),
      `paused placement still delivered: ${JSON.stringify(pausedPlacementDecision)}`,
    );
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 65, "schema 65 mismatch");
    pass(
      `M09.B ${dialect}: load/delay/scroll/inactivity/click/exit triggers, UTM rule mismatch, analytics consent gate, session/visitor caps, cooldown, persistent-rule skip, link/missing action handling and paused placement/creative blocking verified; schema 65 verified`,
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
  process.stdout.write("M09.A/M09.B checks passed\n");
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
