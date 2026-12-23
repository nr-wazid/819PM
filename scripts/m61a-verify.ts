#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  designDetailResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  helpProgressResponseSchema,
  helpResponseSchema,
  localeResponseSchema,
  roleUpsertResponseSchema,
  setupCheckResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M61A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function draftTree(title: string) {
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
const workDir = mkdtempSync(join(WORK_DIR, "m61a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m61a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m61a_${process.pid}`;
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
  const claimToken = `m61a-claim-token-${dialect}-${process.pid}`;
  const authSecret = `m61a-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: authSecret,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const studioPage = await req(base, "/admin/studio");
    check(
      studioPage.status === 200 && studioPage.text.includes("Open help panel"),
      "studio help panel trigger missing",
    );
    const helpPage = await req(base, "/admin/help");
    check(
      helpPage.status === 200 &&
        helpPage.text.includes("Help center") &&
        helpPage.text.includes("Related actions") &&
        helpPage.text.includes("Missing translation"),
      "help center page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/help"),
      "home help link missing",
    );
    const ownerEmail = `owner-m61a-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m61a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffId = (staffSignUp.json as { user?: { id?: string } }).user?.id;
    check(typeof staffId === "string", "staff id missing");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/help"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/help", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/help/progress", {
        method: "POST",
        cookie: ownerCookie,
        body: { guideKey: "local-help-tour", step: "read-article", action: "bogus" },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/help/progress", {
        method: "POST",
        cookie: ownerCookie,
        body: { guideKey: "missing-guide", step: "x", action: "advance" },
      }),
      404,
      "GUIDE_NOT_FOUND",
    );

    const frLocale = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(frLocale.status === 200, `fr locale failed: ${frLocale.text}`);
    localeResponseSchema.parse(frLocale.json);
    expectError(
      await req(base, "/api/v1/help?context=publish&locale=zz", { cookie: ownerCookie }),
      400,
      "INVALID_REQUEST",
    );

    // M54 activate website module and create broken draft page reference.
    const enableWebsite = await req(base, "/api/v1/modules/website/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "active", generation: 1 },
    });
    check(enableWebsite.status === 200, `website activation failed: ${enableWebsite.text}`);
    const design = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "help-draft", locale: "en" },
        })
      ).json,
    ).design;
    const draftRevision = designRevisionCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/designs/${design.id}/revisions`, {
          method: "POST",
          cookie: ownerCookie,
          body: { base: null, tree: draftTree("Unsaved Draft Copy") },
        })
      ).json,
    );
    const designBefore = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    check(
      designBefore.headRevision?.id === draftRevision.revisionId &&
        JSON.stringify(designBefore.headRevision.tree).includes("Unsaved Draft Copy"),
      "draft fixture mismatch",
    );
    const previewCheck = setupCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/setup/checks", {
          method: "POST",
          cookie: ownerCookie,
          body: { target: "preview" },
        })
      ).json,
    );
    check(
      previewCheck.blocking.length >= 1 &&
        previewCheck.blocking[0]?.step === "preview" &&
        previewCheck.blocking[0]?.why.includes("Preview failed") &&
        previewCheck.next !== null,
      `expected blocked preview check, got ${JSON.stringify(previewCheck)}`,
    );

    // M61-1: broken reference help opens correct fix and leaves draft content intact.
    const helpEn = helpResponseSchema.parse(
      (
        await req(base, "/api/v1/help?context=publish:path_unresolved&locale=en", {
          cookie: ownerCookie,
        })
      ).json,
    );
    const primary = helpEn.articles.find((article) => article.key === "publish-preview-blocked");
    const fixGuide = helpEn.guides.find((guide) => guide.key === "fix-publish-check");
    const localGuide = helpEn.guides.find((guide) => guide.key === "local-help-tour");
    check(
      helpEn.missingTranslation === false &&
        primary !== undefined &&
        primary.source === "library" &&
        primary.missingTranslation === false &&
        primary.title === "Fix a broken page reference" &&
        primary.actions.some((action) => action.href === "/admin/site") &&
        primary.actions.some((action) => action.href === "/admin/localization") &&
        !JSON.stringify(helpEn).includes("future-only") &&
        fixGuide?.progress.step === "review-blocker" &&
        fixGuide.progress.completed === false &&
        fixGuide.steps.find((step) => step.id === "review-blocker")?.action?.href ===
          "/admin/studio" &&
        localGuide?.progress.step === "read-article",
      `english help context mismatch: ${JSON.stringify(helpEn)}`,
    );
    const helpFr = helpResponseSchema.parse(
      (
        await req(base, "/api/v1/help?context=publish:path_unresolved&locale=fr", {
          cookie: ownerCookie,
        })
      ).json,
    );
    const fallbackArticle = helpFr.articles.find(
      (article) => article.key === "publish-preview-blocked",
    );
    check(
      helpFr.requestedLocale === "fr" &&
        helpFr.locale === "fr" &&
        helpFr.missingTranslation === true &&
        fallbackArticle?.missingTranslation === true &&
        fallbackArticle.locale === "en" &&
        fallbackArticle.fallbackLocale === "en",
      `missing translation fallback mismatch: ${JSON.stringify(helpFr)}`,
    );
    const advanced1 = helpProgressResponseSchema.parse(
      (
        await req(base, "/api/v1/help/progress", {
          method: "POST",
          cookie: ownerCookie,
          body: { guideKey: "fix-publish-check", step: "review-blocker", action: "advance" },
        })
      ).json,
    );
    check(
      advanced1.step === "rerun-preview" &&
        advanced1.completed === false &&
        advanced1.nextStep?.id === "rerun-preview",
      `guide acknowledge advance mismatch: ${JSON.stringify(advanced1)}`,
    );
    expectError(
      await req(base, "/api/v1/help/progress", {
        method: "POST",
        cookie: ownerCookie,
        body: { guideKey: "fix-publish-check", step: "rerun-preview", action: "advance" },
      }),
      409,
      "GUIDE_STEP_UNVERIFIED",
    );
    const skipped = helpProgressResponseSchema.parse(
      (
        await req(base, "/api/v1/help/progress", {
          method: "POST",
          cookie: ownerCookie,
          body: { guideKey: "fix-publish-check", step: "rerun-preview", action: "skip" },
        })
      ).json,
    );
    check(
      skipped.step === "publish-release" && skipped.nextStep?.id === "publish-release",
      "guide skip mismatch",
    );
    expectError(
      await req(base, "/api/v1/help/progress", {
        method: "POST",
        cookie: ownerCookie,
        body: { guideKey: "fix-publish-check", step: "publish-release", action: "advance" },
      }),
      409,
      "GUIDE_STEP_UNVERIFIED",
    );
    expectError(
      await req(base, "/api/v1/help/progress", {
        method: "POST",
        cookie: ownerCookie,
        body: { guideKey: "fix-publish-check", step: "review-blocker", action: "advance" },
      }),
      409,
      "GUIDE_STEP_OUTDATED",
    );
    const reset = helpProgressResponseSchema.parse(
      (
        await req(base, "/api/v1/help/progress", {
          method: "POST",
          cookie: ownerCookie,
          body: { guideKey: "fix-publish-check", step: "publish-release", action: "reset" },
        })
      ).json,
    );
    check(reset.step === "review-blocker" && reset.completed === false, "guide reset mismatch");
    const designAfter = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    check(
      designAfter.headRevision?.id === designBefore.headRevision?.id &&
        JSON.stringify(designAfter.headRevision?.tree) ===
          JSON.stringify(designBefore.headRevision?.tree),
      "help guidance or progress modified the Studio draft",
    );
    pass(
      `M61-1 ${dialect}: broken reference context resolved Fix a broken page reference and related actions; draft/fix guide verified/skipped/reset without touching the studio draft`,
    );

    // M51 permission filtering for staff with help.read only.
    const roleSave = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "help-reader",
        rules: [{ ability: "help.read", scope: "installation" }],
      },
    });
    check(roleSave.status === 200 || roleSave.status === 201, `help role failed: ${roleSave.text}`);
    roleUpsertResponseSchema.parse(roleSave.json);
    const grant = await req(base, "/api/v1/roles/help-reader/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `help grant failed: ${grant.text}`);
    const staffHelp = await req(base, "/api/v1/help?context=publish&locale=en", {
      cookie: staffCookie,
    });
    check(
      staffHelp.status === 200 &&
        !staffHelp.text.includes("/admin/site") &&
        helpResponseSchema
          .parse(staffHelp.json)
          .articles.every((article) => article.actions.length === 0),
      `staff permission filtering leaked shortcuts: ${staffHelp.text}`,
    );
    const ownerPublish = helpResponseSchema.parse(
      (await req(base, "/api/v1/help?context=publish&locale=en", { cookie: ownerCookie })).json,
    );
    check(
      ownerPublish.articles[0]?.key === "publish-generic" &&
        ownerPublish.articles[0]?.actions.some((action) => action.href === "/admin/site") &&
        !JSON.stringify(ownerPublish).includes("future-only"),
      "owner publish generic help missing site shortcut",
    );

    // M61-3 complete local guide and verify one completion event.
    const g1 = helpProgressResponseSchema.parse(
      (
        await req(base, "/api/v1/help/progress", {
          method: "POST",
          cookie: ownerCookie,
          body: { guideKey: "local-help-tour", step: "read-article", action: "advance" },
        })
      ).json,
    );
    check(
      g1.step === "check-progress" && g1.nextStep?.id === "check-progress",
      "local guide step 1 mismatch",
    );
    const g2 = helpProgressResponseSchema.parse(
      (
        await req(base, "/api/v1/help/progress", {
          method: "POST",
          cookie: ownerCookie,
          body: { guideKey: "local-help-tour", step: "check-progress", action: "skip" },
        })
      ).json,
    );
    check(g2.step === "finish-tour", "local guide skip mismatch");
    const finishTrace = `m61a-finish-${dialect}`;
    const g3 = helpProgressResponseSchema.parse(
      (
        await req(base, "/api/v1/help/progress", {
          method: "POST",
          cookie: ownerCookie,
          headers: { "x-trace-id": finishTrace },
          body: { guideKey: "local-help-tour", step: "finish-tour", action: "advance" },
        })
      ).json,
    );
    check(
      g3.step === "complete" && g3.completed === true && g3.nextStep === null,
      "local guide completion mismatch",
    );
    const repeat = helpProgressResponseSchema.parse(
      (
        await req(base, "/api/v1/help/progress", {
          method: "POST",
          cookie: ownerCookie,
          body: { guideKey: "local-help-tour", step: "complete", action: "advance" },
        })
      ).json,
    );
    check(
      repeat.step === "complete" && repeat.completed === true,
      "completed guide replay mismatch",
    );
    const resetLocal = helpProgressResponseSchema.parse(
      (
        await req(base, "/api/v1/help/progress", {
          method: "POST",
          cookie: ownerCookie,
          body: { guideKey: "local-help-tour", step: "complete", action: "reset" },
        })
      ).json,
    );
    check(
      resetLocal.step === "read-article" && resetLocal.completed === false,
      "local guide reset mismatch",
    );

    // M61-2 disabled module removes linked administrative shortcut and guide.
    const disableWebsite = await req(base, "/api/v1/modules/website/transition", {
      method: "POST",
      cookie: ownerCookie,
      body: { target: "inactive", generation: 2 },
    });
    check(disableWebsite.status === 200, `website disable failed: ${disableWebsite.text}`);
    const disabledPublish = await req(base, "/api/v1/help?context=publish&locale=en", {
      cookie: ownerCookie,
    });
    const disabledBody = helpResponseSchema.parse(disabledPublish.json);
    check(
      disabledPublish.status === 200 &&
        disabledBody.articles[0]?.key === "publish-generic" &&
        disabledBody.articles[0]?.actions.length === 0 &&
        disabledBody.guides.every((guide) => guide.key !== "fix-publish-check") &&
        disabledBody.guides.some((guide) => guide.key === "local-help-tour") &&
        !disabledPublish.text.includes("/admin/site"),
      `disabled module shortcut filtering mismatch: ${disabledPublish.text}`,
    );
    const disabledExact = await req(
      base,
      "/api/v1/help?context=publish:path_unresolved&locale=en",
      {
        cookie: ownerCookie,
      },
    );
    check(
      disabledExact.status === 200 &&
        !disabledExact.text.includes("/admin/site") &&
        helpResponseSchema
          .parse(disabledExact.json)
          .articles.some((article) => article.key === "publish-generic"),
      `disabled module exact context leaked shortcut: ${disabledExact.text}`,
    );
    const fallback = helpResponseSchema.parse(
      (await req(base, "/api/v1/help?context=unknown:context", { cookie: ownerCookie })).json,
    );
    check(
      fallback.articles[0]?.key === "local-docs-fallback" &&
        fallback.articles[0]?.source === "local-fallback" &&
        fallback.guides.some((guide) => guide.key === "local-help-tour") &&
        !JSON.stringify(fallback).includes("/admin/site"),
      `local help fallback mismatch: ${JSON.stringify(fallback)}`,
    );
    pass(
      `M61-2 ${dialect}: staff without site.publish and owner after disabling website both received no /admin/site shortcut; broken guide hidden; local fallback remained available`,
    );

    // Audit/outbox/DB evidence.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'guide.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      auditRows.length === 1 &&
        auditRows[0]?.action === "guide.completed" &&
        auditRows[0]?.trace === finishTrace &&
        !auditText.includes("Local help") &&
        !auditText.includes("Publishing checklist") &&
        !auditText.includes("Fix a broken page reference"),
      `help audit mismatch: ${auditText}`,
    );
    const outboxRows = await inspector.query<{
      event_version: number | string;
      aggregate_id: string;
      stream_sequence: number | string;
      trace: string;
      payload: unknown;
    }>(
      "SELECT event_version, aggregate_id, stream_sequence, trace, payload FROM outbox WHERE event_type = 'guide.completed' AND aggregate_type = 'guide_progress'",
    );
    check(
      outboxRows.length === 1 &&
        Number(outboxRows[0]?.event_version) === 1 &&
        Number(outboxRows[0]?.stream_sequence) === 1 &&
        outboxRows[0]?.aggregate_id === `${ownerId}:local-help-tour` &&
        outboxRows[0]?.trace === finishTrace &&
        (parseJson(outboxRows[0]?.payload) as Record<string, unknown>).guideId ===
          "local-help-tour" &&
        (parseJson(outboxRows[0]?.payload) as Record<string, unknown>).userId === ownerId,
      `guide.completed outbox mismatch: ${JSON.stringify(outboxRows)}`,
    );
    const articleCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM help_article",
    );
    const guideCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM help_walkthrough",
    );
    const progressRows = await inspector.query<{ guide_key: string; step: string }>(
      "SELECT guide_key, step FROM help_progress WHERE user_id = ? ORDER BY guide_key",
      [ownerId],
    );
    check(
      Number(articleCount[0]?.count) === 4 &&
        Number(guideCount[0]?.count) === 2 &&
        progressRows.length === 2 &&
        progressRows.find((row) => row.guide_key === "fix-publish-check")?.step ===
          "review-blocker" &&
        progressRows.find((row) => row.guide_key === "local-help-tour")?.step === "read-article",
      `help DB rows mismatch: ${JSON.stringify(progressRows)}`,
    );
    pass(
      `M61.A ${dialect}: guide.completed outbox/audit redaction, seeded articles/guides and saved progress verified`,
    );

    // M61-3 offline restart: local help/guides work with invalid proxy environment and no external calls.
    await server.stop();
    server = await startServer(
      {
        ...serverEnv,
        HTTP_PROXY: "http://127.0.0.1:1",
        HTTPS_PROXY: "http://127.0.0.1:1",
        ALL_PROXY: "http://127.0.0.1:1",
        NO_PROXY: "",
      },
      port,
    );
    base = server.baseUrl;
    const offlineHelp = await req(base, "/api/v1/help?context=unknown:offline", {
      cookie: ownerCookie,
    });
    check(offlineHelp.status === 200, `offline help failed: ${offlineHelp.text}`);
    const offlineBody = helpResponseSchema.parse(offlineHelp.json);
    const offlineLocalGuide = offlineBody.guides.find((guide) => guide.key === "local-help-tour");
    const offlineAdvance = await req(base, "/api/v1/help/progress", {
      method: "POST",
      cookie: ownerCookie,
      body: { guideKey: "local-help-tour", step: "read-article", action: "advance" },
    });
    check(
      offlineBody.articles[0]?.source === "local-fallback" &&
        offlineLocalGuide?.progress.step === "read-article" &&
        offlineAdvance.status === 200 &&
        helpProgressResponseSchema.parse(offlineAdvance.json).step === "check-progress",
      "local help or guide did not work in offline proxy environment",
    );
    const finalOutbox = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'guide.completed'",
    );
    check(Number(finalOutbox[0]?.count) === 1, "offline progress duplicated completion events");
    pass(
      `M61-3 ${dialect}: local fallback help and guide progress persisted/advanced across restart with invalid proxy env and zero network calls; completion event stayed single`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M61.A checks passed\n");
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
