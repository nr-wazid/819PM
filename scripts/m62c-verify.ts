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
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  siteDiagnosticsResponseSchema,
  siteManualCheckResponseSchema,
  siteReleaseCreateResponseSchema,
  translationSaveResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M62C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
  result: { status: number; json: unknown; response: Response; text: string },
  status: number,
  code: string,
) {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status}: ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
  check(result.response.headers.get("x-trace-id") === parsed.data.traceId, "trace mismatch");
  return parsed.data;
}
function messyTree() {
  const texts = Array.from({ length: 30 }, (_, index) => ({
    id: `text-${index + 1}`,
    type: "text",
    props: { text: `Copy ${index + 1}` },
    children: [],
  }));
  return {
    schemaVersion: 1,
    root: {
      id: "root",
      type: "page",
      props: { title: "Home Page" },
      children: [
        {
          id: "sec-1",
          type: "section",
          props: { title: "Hero" },
          children: [
            ...texts,
            { id: "hero-image", type: "image", props: { alt: "" }, children: [] },
            { id: "promo-image", type: "image", props: { alt: "   " }, children: [] },
            {
              id: "decorative-image",
              type: "image",
              props: { decorative: true },
              children: [],
            },
            { id: "named-image", type: "image", props: { alt: "Tea cup" }, children: [] },
            { id: "unlabeled-button", type: "button", props: { tabIndex: 2 }, children: [] },
            {
              id: "book-button",
              type: "button",
              props: { label: "Book now", tabIndex: 1 },
              children: [],
            },
          ],
        },
      ],
    },
  };
}
const BAD_TOKENS = {
  "color.accent": { type: "color", value: "#dddddd" },
  "color.background": { type: "color", value: "#dddddd" },
  "color.text": { type: "color", value: "#ffffff" },
  "color.onAccent": { type: "color", value: "#ffffff" },
  "font.body": { type: "font", value: "sans-serif" },
  "font.heading": { type: "font", value: "sans-serif" },
  "button.background": { type: "alias", ref: "color.accent" },
  "button.border": { type: "alias", ref: "color.accent" },
  "card.background": { type: "alias", ref: "color.accent" },
};

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m62c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector!: Inspector;
  let server: Server | null = null;
  try {
    if (dialect === "sqlite") {
      const path = join(workDir, "m62c.sqlite");
      cleanupPaths.push(path);
      const setup = openSqliteDatabase(path);
      await setup.migrate();
      await bootstrapInstallation(setup);
      await setup.close();
      env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
      inspector = sqliteInspector(path);
    } else {
      const name = `svc_m62c_${process.pid}`;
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
    const claimToken = `m62c-claim-token-${dialect}-${process.pid}`;
    const serverEnv = {
      ...env,
      BETTER_AUTH_SECRET: `m62c-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    };
    server = await startServer(serverEnv, port);
    let base = server.baseUrl;
    const sitePage = await req(base, "/admin/site");
    check(
      sitePage.status === 200 &&
        sitePage.text.includes("Website releases") &&
        sitePage.text.includes("Automated and manual diagnostics") &&
        sitePage.text.includes("Manual keyboard checks"),
      "site admin diagnostics panel missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/site"),
      "home site link missing",
    );
    const ownerEmail = `owner-m62c-${dialect}@example.test`;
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
    const ownerCookie = cookieHeader(ownerSignIn.response);
    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-m62c-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/site/diagnostics"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/site/diagnostics", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/site/diagnostics", { method: "POST", body: {} }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/site/diagnostics", {
        method: "POST",
        cookie: staffCookie,
        body: {},
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/site/diagnostics/manual/keyboard-navigation", {
        method: "PUT",
        body: { status: "passed" },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, "/api/v1/site/diagnostics/manual/keyboard-navigation", {
        method: "PUT",
        cookie: staffCookie,
        body: { status: "passed" },
      }),
      403,
      "FORBIDDEN",
    );

    // Fixture: localized home page with messy tree + low-contrast published brand.
    const sourceSave = await req(base, "/api/v1/translation-sources/home", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "home" }, requiredFields: [] },
    });
    check(sourceSave.status === 200, `source failed: ${sourceSave.text}`);
    const translationSave = await req(base, "/api/v1/translations/home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: { heading: "Home" }, path: "/home" },
    });
    check(translationSave.status === 200, `translation failed: ${translationSave.text}`);
    translationSaveResponseSchema.parse(translationSave.json);
    const designSave = await req(base, "/api/v1/designs", {
      method: "POST",
      cookie: ownerCookie,
      body: { pageKey: "home", locale: "en" },
    });
    check(designSave.status === 201, `design failed: ${designSave.text}`);
    const designId = designResponseSchema.parse(designSave.json).design.id;
    const revisionSave = await req(base, `/api/v1/designs/${designId}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: messyTree() },
    });
    check(revisionSave.status === 201, `revision failed: ${revisionSave.text}`);
    const revisionId = designRevisionCreateResponseSchema.parse(revisionSave.json).revisionId;
    const released = await req(
      base,
      `/api/v1/designs/${designId}/revisions/${revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(released.status === 200, `design release failed: ${released.text}`);
    designReleaseResponseSchema.parse(released.json);
    const brandSave = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: { parent: null, tokens: BAD_TOKENS },
    });
    check(brandSave.status === 201, `brand revision failed: ${brandSave.text}`);
    const brandRevisionId = brandRevisionCreateResponseSchema.parse(brandSave.json).revisionId;
    const brandPublish = await req(base, `/api/v1/brand/revisions/${brandRevisionId}/publish`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(brandPublish.status === 200, `brand publish failed: ${brandPublish.text}`);
    brandRevisionResponseSchema.parse(brandPublish.json);
    const releaseSave = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 0, revisionIds: [revisionId] },
    });
    check(releaseSave.status === 201, `site release failed: ${releaseSave.text}`);
    const release = siteReleaseCreateResponseSchema.parse(releaseSave.json);
    check(release.state === "active", "site release not active");

    const before = siteDiagnosticsResponseSchema.parse(
      (await req(base, "/api/v1/site/diagnostics", { cookie: ownerCookie })).json,
    );
    check(
      before.releaseId === release.releaseId &&
        before.generation === 1 &&
        before.latestRun === null &&
        before.findings.length === 0 &&
        before.manualChecks.length === 0 &&
        before.manualPending === 0 &&
        before.manualComplete === false,
      `pre-run diagnostics mismatch: ${JSON.stringify(before)}`,
    );

    const run1 = siteDiagnosticsResponseSchema.parse(
      (
        await req(base, "/api/v1/site/diagnostics", {
          method: "POST",
          cookie: ownerCookie,
          body: {},
        })
      ).json,
    );
    const contrastFindings = run1.findings.filter((finding) => finding.category === "contrast");
    const altFindings = run1.findings.filter((finding) => finding.category === "alt_text");
    const focusFindings = run1.findings.filter((finding) => finding.category === "focus");
    const performanceFindings = run1.findings.filter(
      (finding) => finding.category === "performance",
    );
    check(
      run1.releaseId === release.releaseId &&
        run1.latestRun !== null &&
        run1.latestRun.summary.total === run1.findings.length &&
        run1.latestRun.summary.errors ===
          run1.findings.filter((finding) => finding.severity === "error").length &&
        run1.latestRun.summary.warnings ===
          run1.findings.filter((finding) => finding.severity === "warning").length &&
        run1.latestRun.summary.byCategory.contrast === contrastFindings.length &&
        run1.latestRun.summary.byCategory.alt_text === altFindings.length &&
        run1.latestRun.summary.byCategory.focus === focusFindings.length &&
        run1.latestRun.summary.byCategory.performance === performanceFindings.length &&
        contrastFindings.some(
          (finding) =>
            finding.rule === "contrast_low" && finding.subject === "brand.components.button",
        ) &&
        contrastFindings.some(
          (finding) =>
            finding.rule === "contrast_low" && finding.subject === "brand.components.body",
        ) &&
        altFindings.filter((finding) => finding.rule === "image_alt_missing").length === 2 &&
        altFindings.some((finding) => finding.nodeId === "hero-image") &&
        altFindings.some((finding) => finding.nodeId === "promo-image") &&
        !altFindings.some((finding) => finding.nodeId === "decorative-image") &&
        !altFindings.some((finding) => finding.nodeId === "named-image") &&
        focusFindings.some(
          (finding) =>
            finding.rule === "interactive_name_missing" && finding.nodeId === "unlabeled-button",
        ) &&
        focusFindings.filter((finding) => finding.rule === "positive_tabindex").length === 2 &&
        performanceFindings.some(
          (finding) => finding.rule === "large_page_tree" && finding.subject === "page:home:en",
        ) &&
        run1.manualChecks.length === 3 &&
        run1.manualChecks.every((check) => check.status === "pending") &&
        run1.manualPending === 3 &&
        run1.manualFailed === 0 &&
        run1.manualPassed === 0 &&
        run1.manualComplete === false,
      `first diagnostics run mismatch: ${JSON.stringify(run1)}`,
    );
    const fetched1 = siteDiagnosticsResponseSchema.parse(
      (await req(base, "/api/v1/site/diagnostics", { cookie: ownerCookie })).json,
    );
    check(
      fetched1.latestRun?.id === run1.latestRun?.id &&
        fetched1.findings.length === run1.findings.length &&
        fetched1.manualPending === 3,
      "GET diagnostics differs from POST run response",
    );
    pass(
      `M62.C ${dialect}: automated diagnostics produced contrast, alt text, focus and performance findings plus three required pending manual keyboard checks; reads matched run output`,
    );

    // Manual checks: validation, fail/pass transitions and completion only when all pass.
    expectError(
      await req(base, "/api/v1/site/diagnostics/manual/missing-check", {
        method: "PUT",
        cookie: ownerCookie,
        body: { status: "passed" },
      }),
      404,
      "SITE_DIAGNOSTIC_CHECK_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/site/diagnostics/manual/keyboard-navigation", {
        method: "PUT",
        cookie: ownerCookie,
        body: { status: "skipped" },
      }),
      400,
      "INVALID_REQUEST",
    );
    const keyboardPass = siteManualCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/site/diagnostics/manual/keyboard-navigation", {
          method: "PUT",
          cookie: ownerCookie,
          body: { status: "passed", note: "Tabbed through menu" },
        })
      ).json,
    ).manualCheck;
    check(
      keyboardPass.status === "passed" && keyboardPass.note === "Tabbed through menu",
      "keyboard manual check update mismatch",
    );
    const afterKeyboard = siteDiagnosticsResponseSchema.parse(
      (await req(base, "/api/v1/site/diagnostics", { cookie: ownerCookie })).json,
    );
    check(
      afterKeyboard.manualPassed === 1 &&
        afterKeyboard.manualPending === 2 &&
        afterKeyboard.manualFailed === 0 &&
        afterKeyboard.manualComplete === false,
      "keyboard manual check summary mismatch",
    );
    const focusFail = siteManualCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/site/diagnostics/manual/focus-visible-and-return", {
          method: "PUT",
          cookie: ownerCookie,
          body: { status: "failed", note: "focus ring missing in drawer" },
        })
      ).json,
    ).manualCheck;
    check(focusFail.status === "failed", "focus fail update mismatch");
    const screenPass = siteManualCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/site/diagnostics/manual/screen-reader-structure", {
          method: "PUT",
          cookie: ownerCookie,
          body: { status: "passed" },
        })
      ).json,
    ).manualCheck;
    check(screenPass.status === "passed", "screen reader update mismatch");
    const beforeFocusRetry = siteDiagnosticsResponseSchema.parse(
      (await req(base, "/api/v1/site/diagnostics", { cookie: ownerCookie })).json,
    );
    check(
      beforeFocusRetry.manualPassed === 2 &&
        beforeFocusRetry.manualFailed === 1 &&
        beforeFocusRetry.manualPending === 0 &&
        beforeFocusRetry.manualComplete === false,
      "failed manual check should keep diagnostics incomplete",
    );
    const focusPass = siteManualCheckResponseSchema.parse(
      (
        await req(base, "/api/v1/site/diagnostics/manual/focus-visible-and-return", {
          method: "PUT",
          cookie: ownerCookie,
          body: { status: "passed" },
        })
      ).json,
    ).manualCheck;
    const afterAllPass = siteDiagnosticsResponseSchema.parse(
      (await req(base, "/api/v1/site/diagnostics", { cookie: ownerCookie })).json,
    );
    check(
      focusPass.status === "passed" &&
        focusPass.note === "focus ring missing in drawer" &&
        afterAllPass.manualPassed === 3 &&
        afterAllPass.manualFailed === 0 &&
        afterAllPass.manualPending === 0 &&
        afterAllPass.manualComplete === true,
      "manual completion mismatch",
    );
    pass(
      `M62.C ${dialect}: manual keyboard checks required explicit pass/fail updates, preserved note on retry, rejected invalid/unknown checks, and stayed incomplete until all three passed`,
    );

    // Rerun preserves manual checks and appends a new diagnostic run.
    const run2 = siteDiagnosticsResponseSchema.parse(
      (
        await req(base, "/api/v1/site/diagnostics", {
          method: "POST",
          cookie: ownerCookie,
          body: {},
        })
      ).json,
    );
    check(
      run2.latestRun !== null &&
        run2.latestRun.id !== run1.latestRun?.id &&
        run2.findings.length === run1.findings.length &&
        run2.manualChecks.length === 3 &&
        run2.manualChecks.every((checkItem) => checkItem.status === "passed") &&
        run2.manualPassed === 3 &&
        run2.manualPending === 0 &&
        run2.manualComplete === true,
      `second diagnostics run mismatch: ${JSON.stringify(run2)}`,
    );

    // DB/audit/outbox invariants and redaction.
    const runRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM site_diagnostic_run",
    );
    const findingRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM site_diagnostic_finding",
    );
    const manualRows = await inspector.query<{ key: string; status: string; note: string | null }>(
      "SELECT key, status, note FROM site_manual_check ORDER BY key",
    );
    check(
      Number(runRows[0]?.count) === 2 &&
        Number(findingRows[0]?.count) === run1.findings.length * 2 &&
        manualRows.length === 3 &&
        manualRows.every((row) => row.status === "passed") &&
        manualRows.some(
          (row) => row.key === "keyboard-navigation" && row.note === "Tabbed through menu",
        ) &&
        manualRows.some(
          (row) =>
            row.key === "focus-visible-and-return" && row.note === "focus ring missing in drawer",
        ),
      `diagnostics DB counts mismatch: runs=${JSON.stringify(runRows)} findings=${JSON.stringify(findingRows)} manual=${JSON.stringify(manualRows)}`,
    );
    const diagAudits = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action = 'site.diagnostics.completed' ORDER BY id",
    );
    const manualAudits = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action = 'site.manual_check.updated' ORDER BY id",
    );
    const auditText = [...diagAudits, ...manualAudits]
      .map((row) => JSON.stringify(parseJson(row.change)))
      .join(" ");
    check(
      diagAudits.length === 2 &&
        manualAudits.length === 4 &&
        auditText.includes("byCategory") &&
        !auditText.includes("hero-image") &&
        !auditText.includes("Tabbed through menu") &&
        !auditText.includes("focus ring missing"),
      `diagnostics audit mismatch: ${auditText}`,
    );
    const diagOutbox = await inspector.query<{
      aggregate_type: string;
      aggregate_id: string;
      stream_sequence: number | string;
      event_version: number | string;
      payload: unknown;
    }>(
      "SELECT aggregate_type, aggregate_id, stream_sequence, event_version, payload FROM outbox WHERE event_type = 'site.diagnostics.completed' ORDER BY stream_sequence",
    );
    const manualOutbox = await inspector.query<{
      aggregate_id: string;
      stream_sequence: number | string;
      payload: unknown;
    }>(
      "SELECT aggregate_id, stream_sequence, payload FROM outbox WHERE event_type = 'site.manual_check.updated' ORDER BY occurred_at, id",
    );
    const outboxText = [...diagOutbox, ...manualOutbox]
      .map((row) => JSON.stringify(parseJson(row.payload)))
      .join(" ");
    check(
      diagOutbox.length === 2 &&
        diagOutbox.every(
          (row, index) =>
            row.aggregate_type === "site_diagnostics" &&
            row.aggregate_id === release.releaseId &&
            Number(row.stream_sequence) === index + 1 &&
            Number(row.event_version) === 1,
        ) &&
        manualOutbox.length === 4 &&
        manualOutbox.filter(
          (row) => row.aggregate_id === `${release.releaseId}:focus-visible-and-return`,
        ).length === 2 &&
        !outboxText.includes("hero-image") &&
        !outboxText.includes("Tabbed through menu") &&
        !outboxText.includes("focus ring missing") &&
        !outboxText.includes("Image node"),
      `diagnostics outbox mismatch: ${outboxText}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 85, "schema level 85 not recorded");
    pass(
      `M62.C ${dialect}: run/finding/manual DB rows, redacted diagnostics/manual audit and outbox sequence/payloads and schema 85 verified`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const signInAgain = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signInAgain.status === 200, "restart sign-in failed");
    const ownerCookie2 = cookieHeader(signInAgain.response);
    const reloaded = siteDiagnosticsResponseSchema.parse(
      (await req(base, "/api/v1/site/diagnostics", { cookie: ownerCookie2 })).json,
    );
    check(
      reloaded.latestRun?.id === run2.latestRun?.id &&
        reloaded.findings.length === run1.findings.length &&
        reloaded.manualComplete === true &&
        reloaded.manualChecks.every(
          (checkItem) =>
            checkItem.status === "passed" &&
            (checkItem.key !== "screen-reader-structure" || checkItem.note === null),
        ),
      "diagnostics did not persist after restart",
    );
    pass(
      `M62.C ${dialect}: latest diagnostic run, findings and all passed manual keyboard checks persisted after restart`,
    );
  } finally {
    if (server) await server.stop();
    await inspector?.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M62.C checks passed\n");
} catch (error) {
  const message =
    error instanceof Error
      ? `${error.stack ?? error.message} ${JSON.stringify((error as { issues?: unknown }).issues ?? null)}`
      : String(error);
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
