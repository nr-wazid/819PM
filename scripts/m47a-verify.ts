#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  brandRevisionCreateResponseSchema,
  brandRevisionResponseSchema,
  claimOwnerResponseSchema,
  designDetailResponseSchema,
  designListResponseSchema,
  designReleaseResponseSchema,
  presetApplyResponseSchema,
  setupCheckResponseSchema,
  setupDomainChallengeSchema,
  setupDomainsResponseSchema,
  setupDomainVerifyResponseSchema,
  setupOverviewResponseSchema,
  sitePublicPageResponseSchema,
  siteReleaseCreateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M47A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
interface Inspector {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path, { readonly: true });
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return db.query(s).all(...p) as T[];
    },
    async close() {
      db.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  return {
    async query<T>(s: string, p: unknown[] = []) {
      let index = 0;
      const converted = s.replaceAll("?", () => `$${++index}`);
      return (await pool.query(converted, p)).rows as T[];
    },
    async close() {
      await pool.end();
    },
  };
}
function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const values =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  return values
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => value.length > 0)
    .join("; ");
}
function parseJson(value: unknown): unknown {
  if (
    typeof value === "string" &&
    (value.startsWith("{") || value.startsWith("[") || value.startsWith('"'))
  ) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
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
async function _runWorker(env: Record<string, string>): Promise<void> {
  const args = [WORKER_ENTRY, "--once", `--worker-id=verify-worker-${process.pid}`];
  if (env.DB_DIALECT === "postgres") {
    args.push("--dialect=postgres", `--database-url=${env.DATABASE_URL ?? ""}`);
  } else {
    args.push("--dialect=sqlite", `--path=${env.SQLITE_PATH ?? ""}`);
  }
  const child = spawn(process.execPath, args, {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      TMPDIR: process.env.TMPDIR ?? "/tmp",
      NODE_ENV: "production",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const exitCode = await new Promise<number>((resolve) => {
    child.once("exit", (code) => resolve(code ?? 1));
  });
  check(
    exitCode === 0,
    `worker failed (${exitCode}): ${stderr.slice(0, 500)} ${stdout.slice(-400)}`,
  );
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
  result: { status: number; json: unknown; text: string },
  status: number,
  code: string,
): void {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
}
function _pageTree(title: string) {
  return {
    schemaVersion: 1,
    root: {
      id: "root",
      type: "page",
      props: { title },
      children: [
        {
          id: "sec-1",
          type: "section",
          props: { title: "Section" },
          children: [{ id: "card-1", type: "card", props: { title }, children: [] }],
        },
      ],
    },
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m47a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m47a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m47a_${process.pid}`;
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
    env = { DB_DIALECT: "postgres", DATABASE_URL: target };
    inspector = pgInspector(target);
  }
  const port = await freePort();
  const claimToken = `m47a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m47a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const setupPage = await req(base, "/admin/setup");
    check(
      setupPage.status === 200 &&
        setupPage.text.includes("Setup and readiness") &&
        setupPage.text.includes("live badge") &&
        setupPage.text.includes("Unverified hostnames cannot be associated"),
      "setup onboarding page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/setup"),
      "home setup link missing",
    );
    const ownerEmail = `owner-m47a-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    let ownerCookie = cookieHeader(ownerSignIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m47a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/setup/overview"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/setup/overview", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/setup/checks", {
        method: "POST",
        cookie: staffCookie,
        body: { target: "publish" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/setup/domains", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/setup/domains/challenge", {
        method: "POST",
        cookie: staffCookie,
        body: { hostname: "shop.example.test" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/setup/skip", {
        method: "POST",
        cookie: ownerCookie,
        body: { step: "not-a-step" },
      }),
      400,
      "INVALID_REQUEST",
    );

    const initial = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    const initialStep = (key: string) => initial.steps.find((step) => step.key === key);
    check(
      initial.setup.presetKey === null &&
        initial.setup.completed === false &&
        initial.setup.completedAt === null &&
        initial.setup.version === 1 &&
        initial.setup.step === "preset" &&
        initial.next?.key === "preset" &&
        initialStep("identity")?.status === "complete" &&
        initialStep("preset")?.status === "pending" &&
        initialStep("profile")?.status === "pending" &&
        initialStep("brand")?.status === "pending" &&
        initialStep("pages")?.status === "pending" &&
        initialStep("preview")?.status === "pending" &&
        initialStep("release")?.status === "pending" &&
        initialStep("connections")?.required === false &&
        initial.blocking.map((issue) => issue.step).join(",") ===
          "preset,profile,brand,pages,preview,release" &&
        initial.warnings.some((issue) => issue.step === "connections") &&
        initial.domains.length === 0 &&
        initial.siteAddress === base &&
        initial.live.active === false &&
        initial.live.generation === 0,
      `initial setup overview mismatch: ${JSON.stringify(initial)}`,
    );

    // M47-1 partial: apply cafe preset, skip optional connections, leave and resume on another device.
    const presetApply = await req(base, "/api/v1/presets/cafe/apply", {
      method: "POST",
      cookie: ownerCookie,
      body: { version: 1 },
    });
    check(presetApply.status === 201, `cafe preset failed: ${presetApply.text}`);
    presetApplyResponseSchema.parse(presetApply.json);
    const afterPreset = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    check(
      afterPreset.setup.presetKey === "cafe" &&
        afterPreset.setup.presetNumber === 1 &&
        afterPreset.next?.key === "profile" &&
        afterPreset.steps.find((step) => step.key === "preset")?.status === "complete" &&
        afterPreset.steps.find((step) => step.key === "pages")?.status === "complete" &&
        afterPreset.steps.find((step) => step.key === "services")?.status === "complete" &&
        afterPreset.warnings.some((issue) => issue.step === "connections") &&
        afterPreset.live.active === false,
      `overview after preset mismatch: ${JSON.stringify(afterPreset)}`,
    );
    expectError(
      await req(base, "/api/v1/setup/skip", {
        method: "POST",
        cookie: ownerCookie,
        body: { step: "profile" },
      }),
      409,
      "SETUP_STEP_REQUIRED",
    );
    const skipConnections = await req(base, "/api/v1/setup/skip", {
      method: "POST",
      cookie: ownerCookie,
      body: { step: "connections" },
    });
    check(skipConnections.status === 200, `skip optional failed: ${skipConnections.text}`);
    const afterSkip = setupOverviewResponseSchema.parse(skipConnections.json);
    check(
      afterSkip.steps.find((step) => step.key === "connections")?.status === "skipped" &&
        afterSkip.warnings.length === 0 &&
        afterSkip.next?.key === "profile",
      "optional skip did not mark connections skipped",
    );

    // Leave and resume on another device: restart server and sign in again.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const resumeSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(resumeSignIn.status === 200, `resume sign-in failed: ${resumeSignIn.text}`);
    ownerCookie = cookieHeader(resumeSignIn.response);
    const resumed = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    check(
      resumed.setup.presetKey === "cafe" &&
        resumed.next?.key === "profile" &&
        resumed.steps.find((step) => step.key === "connections")?.status === "skipped" &&
        resumed.steps.find((step) => step.key === "preset")?.status === "complete",
      "setup progress did not resume after restart/device change",
    );

    // Complete profile + brand.
    const businessSave = await req(base, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: "Cafe M47",
        locale: "en",
        currency: "USD",
        contact: { phone: "+15550100", email: "cafe-m47@example.test" },
      },
    });
    check(businessSave.status === 200, `business profile failed: ${businessSave.text}`);
    const baseTokens = {
      "color.accent": { type: "color", value: "#0f766e" },
      "color.background": { type: "color", value: "#ffffff" },
      "color.text": { type: "color", value: "#111111" },
      "color.onAccent": { type: "color", value: "#ffffff" },
      "font.body": { type: "font", value: "sans-serif" },
      "font.heading": { type: "font", value: "sans-serif" },
      "button.background": { type: "alias", ref: "color.accent" },
      "button.border": { type: "alias", ref: "color.accent" },
      "card.background": { type: "alias", ref: "color.accent" },
    };
    const brandCreate = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: { parent: null, tokens: baseTokens, logo: null },
    });
    check(brandCreate.status === 201, `brand create failed: ${brandCreate.text}`);
    const brandRevId = brandRevisionCreateResponseSchema.parse(brandCreate.json).revisionId;
    const brandPublish = await req(base, `/api/v1/brand/revisions/${brandRevId}/publish`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(brandPublish.status === 200, `brand publish failed: ${brandPublish.text}`);
    brandRevisionResponseSchema.parse(brandPublish.json);
    const afterBrand = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    check(
      afterBrand.steps.find((step) => step.key === "profile")?.status === "complete" &&
        afterBrand.steps.find((step) => step.key === "brand")?.status === "complete" &&
        afterBrand.next?.key === "preview" &&
        afterBrand.blocking.some((issue) => issue.step === "preview") &&
        afterBrand.live.active === false,
      `overview after profile/brand mismatch: ${JSON.stringify(afterBrand.steps)}`,
    );

    // Preview check fails before localized paths exist.
    const previewBlocked = setupCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/setup/checks", {
          method: "POST",
          cookie: ownerCookie,
          body: { target: "preview" },
        })
      ).json,
    );
    check(
      previewBlocked.blocking.length >= 1 &&
        previewBlocked.blocking[0]?.step === "preview" &&
        previewBlocked.blocking[0]?.why.includes("Preview failed") &&
        previewBlocked.next?.key === "preview",
      `blocked preview check mismatch: ${JSON.stringify(previewBlocked)}`,
    );
    for (const page of [
      { key: "home", title: "Cafe home", path: "/home" },
      { key: "menu", title: "Menu", path: "/menu" },
    ]) {
      const sourceSave = await req(base, `/api/v1/translation-sources/${page.key}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields: { heading: page.key }, requiredFields: [] },
      });
      check(sourceSave.status === 200, `source ${page.key} failed: ${sourceSave.text}`);
      const translationSave = await req(base, `/api/v1/translations/${page.key}/en`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: { heading: page.title }, path: page.path },
      });
      check(
        translationSave.status === 200,
        `translation ${page.key} failed: ${translationSave.text}`,
      );
    }
    const previewPassed = setupCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/setup/checks", {
          method: "POST",
          cookie: ownerCookie,
          body: { target: "preview" },
        })
      ).json,
    );
    check(
      previewPassed.blocking.length === 0 &&
        previewPassed.warnings.length === 0 &&
        previewPassed.next?.key === "release",
      `passed preview check mismatch: ${JSON.stringify(previewPassed)}`,
    );
    const afterPreview = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    check(
      afterPreview.steps.find((step) => step.key === "preview")?.status === "complete" &&
        afterPreview.next?.key === "release" &&
        afterPreview.blocking.map((issue) => issue.step).join(",") === "release" &&
        afterPreview.live.active === false,
      "preview completion state mismatch",
    );

    // Publish release with no provider; two publish clicks create one setup completion.
    const designs = designListResponseSchema.parse(
      (await req(base, "/api/v1/designs", { cookie: ownerCookie })).json,
    );
    const revisionIds: string[] = [];
    for (const pageKey of ["home", "menu"]) {
      const design = designs.designs.find((entry) => entry.pageKey === pageKey);
      check(design !== undefined, `design ${pageKey} missing`);
      const detail = designDetailResponseSchema.parse(
        (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
      );
      check(detail.headRevision !== null, `design ${pageKey} has no head revision`);
      revisionIds.push(detail.headRevision.id);
      const studioRelease = await req(
        base,
        `/api/v1/designs/${design.id}/revisions/${detail.headRevision.id}/release`,
        { method: "POST", cookie: ownerCookie, body: {} },
      );
      check(
        studioRelease.status === 200,
        `studio revision release failed for ${pageKey}: ${studioRelease.text}`,
      );
      designReleaseResponseSchema.parse(studioRelease.json);
    }
    const publishTrace = `m47a-publish-${dialect}`;
    const publish1 = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": publishTrace },
      body: { baseGeneration: 0, revisionIds },
    });
    check(publish1.status === 201, `first publish failed: ${publish1.text}`);
    const release1 = siteReleaseCreateResponseSchema.parse(publish1.json);
    check(release1.state === "active", "first release not active");
    const release1Id = release1.releaseId;
    const publicPage = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const publicTree = JSON.stringify(publicPage.tree);
    check(
      publicPage.releaseId === release1Id &&
        publicPage.generation === 1 &&
        publicTree.includes("Fresh coffee") &&
        publicTree.includes("Today's menu") &&
        publicTree.includes("Espresso") &&
        !/book/i.test(publicTree),
      `released cafe page mismatch: ${publicTree.slice(0, 300)}`,
    );
    const connections = (await req(base, "/api/v1/connections", { cookie: ownerCookie })).json as {
      connections?: unknown[];
    };
    check(
      Array.isArray(connections.connections) && connections.connections.length === 0,
      "publish required or created an external provider connection",
    );
    const completedOverview = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    check(
      completedOverview.setup.completed === true &&
        typeof completedOverview.setup.completedAt === "number" &&
        completedOverview.setup.version === 2 &&
        completedOverview.setup.step === "complete" &&
        completedOverview.next === null &&
        completedOverview.blocking.length === 0 &&
        completedOverview.warnings.length === 0 &&
        completedOverview.live.active === true &&
        completedOverview.live.releaseId === release1Id &&
        completedOverview.live.generation === 1 &&
        completedOverview.siteAddress === base,
      `completed setup overview mismatch: ${JSON.stringify(completedOverview)}`,
    );
    const publishCheckAfter = setupCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/setup/checks", {
          method: "POST",
          cookie: ownerCookie,
          body: { target: "publish" },
        })
      ).json,
    );
    check(
      publishCheckAfter.blocking.length === 0 &&
        publishCheckAfter.warnings.length === 0 &&
        publishCheckAfter.next === null,
      `post-completion publish check mismatch: ${JSON.stringify(publishCheckAfter)}`,
    );
    // Second click on stale base gets 409; another click at next generation publishes release2 without duplicate completion.
    expectError(
      await req(base, "/api/v1/site/releases", {
        method: "POST",
        cookie: ownerCookie,
        body: { baseGeneration: 0, revisionIds },
      }),
      409,
      "STALE_GENERATION",
    );
    const publish2 = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 1, revisionIds },
    });
    check(publish2.status === 201, `second active publish failed: ${publish2.text}`);
    const release2 = siteReleaseCreateResponseSchema.parse(publish2.json);
    const release2Id = release2.releaseId;
    const afterSecondPublish = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    check(
      afterSecondPublish.setup.version === 2 &&
        afterSecondPublish.live.releaseId === release2Id &&
        afterSecondPublish.live.generation === 2,
      "second publish duplicated setup completion or wrong live generation",
    );
    pass(
      `M47-1/3 ${dialect}: setup resumed across restart/device after preset/profile/brand/paths; preview blocked then passed; released real cafe page with no provider; stale + second publish clicks kept one setup completion at version 2`,
    );

    // M47-2: unverified hostname cannot be associated; verified hostname becomes site address.
    const hostname = `shop-${dialect}.example.test`;
    const challenge = setupDomainChallengeSchema.parse(
      (
        await req(base, "/api/v1/setup/domains/challenge", {
          method: "POST",
          cookie: ownerCookie,
          body: { hostname },
        })
      ).json,
    );
    check(
      challenge.hostname === hostname &&
        challenge.recordName === `_sbp-challenge.${hostname}` &&
        challenge.recordValue.startsWith("sbp-domain-verify="),
      `domain challenge mismatch: ${JSON.stringify(challenge)}`,
    );
    expectError(
      await req(base, "/api/v1/setup/domains/verify", {
        method: "POST",
        cookie: ownerCookie,
        body: { hostname, recordValue: `${challenge.recordValue}-wrong` },
      }),
      400,
      "DOMAIN_UNVERIFIED",
    );
    expectError(
      await req(base, "/api/v1/setup/domains/challenge", {
        method: "POST",
        cookie: ownerCookie,
        body: { hostname: "https://bad host/path" },
      }),
      400,
      "INVALID_REQUEST",
    );
    const domainsBefore = setupDomainsResponseSchema.parse(
      (await req(base, "/api/v1/setup/domains", { cookie: ownerCookie })).json,
    );
    const overviewBeforeDomain = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    const installationBefore = await inspector.query<{ domain_mappings: unknown }>(
      "SELECT domain_mappings FROM installation LIMIT 1",
    );
    check(
      domainsBefore.domains.length === 0 &&
        domainsBefore.siteAddress === base &&
        overviewBeforeDomain.siteAddress === base &&
        overviewBeforeDomain.domains.length === 0 &&
        Array.isArray(parseJson(installationBefore[0]?.domain_mappings)) &&
        (parseJson(installationBefore[0]?.domain_mappings) as unknown[]).length === 0,
      "unverified domain was associated with installation",
    );
    const verifyDomain = setupDomainVerifyResponseSchema.parse(
      (
        await req(base, "/api/v1/setup/domains/verify", {
          method: "POST",
          cookie: ownerCookie,
          body: { hostname, recordValue: challenge.recordValue },
        })
      ).json,
    );
    check(
      verifyDomain.domain.hostname === hostname &&
        verifyDomain.domain.verifiedAt > 0 &&
        verifyDomain.address === `https://${hostname}`,
      `domain verify response mismatch: ${JSON.stringify(verifyDomain)}`,
    );
    const domainsAfter = setupDomainsResponseSchema.parse(
      (await req(base, "/api/v1/setup/domains", { cookie: ownerCookie })).json,
    );
    const overviewAfterDomain = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    const installationAfter = await inspector.query<{ domain_mappings: unknown }>(
      "SELECT domain_mappings FROM installation LIMIT 1",
    );
    const storedDomains = parseJson(installationAfter[0]?.domain_mappings) as Array<
      Record<string, unknown>
    >;
    check(
      domainsAfter.domains.length === 1 &&
        domainsAfter.domains[0]?.hostname === hostname &&
        domainsAfter.siteAddress === `https://${hostname}` &&
        overviewAfterDomain.siteAddress === `https://${hostname}` &&
        overviewAfterDomain.domains.length === 1 &&
        storedDomains.length === 1 &&
        storedDomains[0]?.hostname === hostname &&
        typeof storedDomains[0]?.verifiedAt === "number",
      "verified domain was not associated or site address mismatch",
    );
    pass(
      `M47-2 ${dialect}: wrong/missing proof rejected DOMAIN_UNVERIFIED with installation unchanged; verified proof associated ${hostname} and updated site address`,
    );

    // Audit/outbox/DB checks.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'setup.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const completedAudit = auditRows.filter((row) => row.action === "setup.completed");
    const domainAudit = auditRows.filter((row) => row.action === "setup.domain.verified");
    check(
      completedAudit.length === 1 &&
        completedAudit[0]?.trace === publishTrace &&
        (parseJson(completedAudit[0]?.change) as Record<string, unknown>).releaseId ===
          release1Id &&
        domainAudit.length === 1 &&
        (parseJson(domainAudit[0]?.change) as Record<string, unknown>).hostname === hostname &&
        !auditText.includes("cafe-m47@example.test") &&
        !auditText.includes("+15550100") &&
        !auditText.includes("Fresh coffee"),
      `setup audit mismatch: ${auditText}`,
    );
    const outboxRows = await inspector.query<{
      event_version: number | string;
      aggregate_id: string;
      stream_sequence: number | string;
      trace: string;
      payload: unknown;
    }>(
      "SELECT event_version, aggregate_id, stream_sequence, trace, payload FROM outbox WHERE event_type = 'setup.completed' AND aggregate_type = 'setup'",
    );
    check(
      outboxRows.length === 1 &&
        Number(outboxRows[0]?.event_version) === 1 &&
        outboxRows[0]?.aggregate_id === "singleton" &&
        Number(outboxRows[0]?.stream_sequence) === 2 &&
        outboxRows[0]?.trace === publishTrace &&
        (parseJson(outboxRows[0]?.payload) as Record<string, unknown>).releaseId === release1Id,
      `setup.completed outbox mismatch: ${JSON.stringify(outboxRows)}`,
    );
    const setupRow = await inspector.query<{
      preset_key: string;
      preset_number: number | string;
      step: string;
      completed: unknown;
      version: number | string;
    }>("SELECT preset_key, preset_number, step, completed, version FROM setup LIMIT 1");
    const completedJson = parseJson(setupRow[0]?.completed) as Record<string, unknown>;
    check(
      setupRow[0]?.preset_key === "cafe" &&
        Number(setupRow[0]?.preset_number) === 1 &&
        setupRow[0]?.step === "complete" &&
        Number(setupRow[0]?.version) === 2 &&
        typeof completedJson.completedAt === "number" &&
        completedJson.releaseId === release1Id &&
        Array.isArray(completedJson.skipped) &&
        completedJson.skipped.includes("connections"),
      `setup DB row mismatch: ${JSON.stringify(setupRow[0])}`,
    );
    const checks = await inspector.query<{ key: string; status: string; target: string }>(
      "SELECT key, status, target FROM setup_check ORDER BY key",
    );
    const checkMap = new Map(checks.map((row) => [row.key, row.status]));
    check(
      checkMap.get("preview") === "passed" && checkMap.get("publish") === "passed",
      `setup_check rows mismatch: ${JSON.stringify(checks)}`,
    );
    pass(
      `M47.A ${dialect}: setup row/checks, redacted audit and single setup.completed outbox v1 stream seq 2 verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedOverview = setupOverviewResponseSchema.parse(
      (await req(base, "/api/v1/setup/overview", { cookie: ownerCookie })).json,
    );
    const publishCheck = setupCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/setup/checks", {
          method: "POST",
          cookie: ownerCookie,
          body: { target: "publish" },
        })
      ).json,
    );
    const reloadedPublic = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const finalOutbox = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'setup.completed'",
    );
    check(
      reloadedOverview.setup.completed === true &&
        reloadedOverview.setup.version === 2 &&
        reloadedOverview.next === null &&
        reloadedOverview.live.active === true &&
        reloadedOverview.live.releaseId === release2Id &&
        reloadedOverview.live.generation === 2 &&
        reloadedOverview.siteAddress === `https://${hostname}` &&
        reloadedOverview.domains.length === 1 &&
        publishCheck.blocking.length === 0 &&
        publishCheck.warnings.length === 0 &&
        publishCheck.next === null &&
        reloadedPublic.releaseId === release2Id &&
        reloadedPublic.generation === 2 &&
        Number(finalOutbox[0]?.count) === 1,
      "setup completion/live/domain state did not persist after restart",
    );
    pass(
      `M47.A ${dialect}: completed setup, verified domain, live release2 and single completion event persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M47.A checks passed\n");
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`FAIL: ${message}\n`);
  process.exitCode = 1;
} finally {
  for (const name of createdDatabases) {
    try {
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } catch {
      // best effort
    }
  }
  await adminPool.end().catch(() => undefined);
  rmSync(workDir, { recursive: true, force: true });
  for (const path of cleanupPaths) {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(`${path}${suffix}`, { force: true });
  }
}
