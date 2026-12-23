#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  localeListResponseSchema,
  localeResponseSchema,
  localizationResolveResponseSchema,
  publicLocaleListResponseSchema,
  translationApproveResponseSchema,
  translationQueueResponseSchema,
  translationSaveResponseSchema,
  translationSourceResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M08A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m08a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m08a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m08a_${process.pid}`;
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
  const claimToken = `m08a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m08a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const adminPage = await req(base, "/admin/localization");
    check(
      adminPage.status === 200 && adminPage.text.includes("Localization and translations"),
      "localization admin page missing",
    );
    const localizedPage = await req(base, "/localized");
    check(
      localizedPage.status === 200 && localizedPage.text.includes("Localized content"),
      "localized public page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 &&
        homePage.text.includes("/admin/localization") &&
        homePage.text.includes("/localized"),
      "home page links missing",
    );
    const ownerEmail = `owner-m08a-${dialect}@example.test`;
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
      body: { email: `staff-m08a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/locales"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/locales", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/translation-sources", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/translations/queue", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/translation-sources/home", {
        method: "PUT",
        cookie: staffCookie,
        body: { fields: { heading: "Nope" } },
      }),
      403,
      "FORBIDDEN",
    );
    const initialLocales = localeListResponseSchema.parse(
      (await req(base, "/api/v1/locales", { cookie: ownerCookie })).json,
    );
    check(
      initialLocales.defaultLocale === "en" &&
        initialLocales.locales.length === 1 &&
        initialLocales.locales[0]?.tag === "en" &&
        initialLocales.locales[0]?.default === true &&
        initialLocales.locales[0]?.fallback === null,
      "seeded default locale mismatch",
    );
    const publicLocalesInitial = publicLocaleListResponseSchema.parse(
      (await req(base, "/api/v1/public/locales")).json,
    );
    check(
      publicLocalesInitial.defaultLocale === "en" &&
        publicLocalesInitial.locales.length === 1 &&
        publicLocalesInitial.locales[0]?.tag === "en",
      "public locale list mismatch",
    );

    // Locale configuration, fallback cycles and default constraints.
    const frCreate = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(frCreate.status === 200, `fr locale create failed: ${frCreate.text}`);
    const frLocale = localeResponseSchema.parse(frCreate.json).locale;
    check(
      frLocale.tag === "fr" &&
        frLocale.fallback === "en" &&
        frLocale.enabled &&
        !frLocale.default &&
        frLocale.revision === 1,
      "fr locale response mismatch",
    );
    const deCreate = await req(base, "/api/v1/locales/de", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(deCreate.status === 200, `de locale create failed: ${deCreate.text}`);
    expectError(
      await req(base, "/api/v1/locales/fr", {
        method: "PUT",
        cookie: ownerCookie,
        body: { fallback: "fr" },
      }),
      409,
      "FALLBACK_CYCLE",
    );
    const deToFr = await req(base, "/api/v1/locales/de", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "fr" },
    });
    check(deToFr.status === 200, `de fallback to fr failed: ${deToFr.text}`);
    const cycleAttempt = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "de" },
    });
    expectError(cycleAttempt, 409, "FALLBACK_CYCLE");
    check(
      cycleAttempt.text.includes("fr -> de -> fr"),
      `cycle path missing from error: ${cycleAttempt.text}`,
    );
    const afterCycle = localeListResponseSchema.parse(
      (await req(base, "/api/v1/locales", { cookie: ownerCookie })).json,
    );
    check(
      afterCycle.locales.find((locale) => locale.tag === "fr")?.fallback === "en" &&
        afterCycle.locales.find((locale) => locale.tag === "de")?.fallback === "fr",
      "rejected fallback cycle changed saved locale config",
    );
    const resetDe = await req(base, "/api/v1/locales/de", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en" },
    });
    check(resetDe.status === 200, "de fallback reset failed");
    expectError(
      await req(base, "/api/v1/locales/fr", {
        method: "PUT",
        cookie: ownerCookie,
        body: { fallback: "zz" },
      }),
      409,
      "FALLBACK_MISSING",
    );
    expectError(
      await req(base, "/api/v1/locales/en", {
        method: "PUT",
        cookie: ownerCookie,
        body: { enabled: false },
      }),
      409,
      "DEFAULT_LOCALE_REQUIRED",
    );
    const deDefault = await req(base, "/api/v1/locales/de", {
      method: "PUT",
      cookie: ownerCookie,
      body: { default: true },
    });
    check(
      deDefault.status === 200 && localeResponseSchema.parse(deDefault.json).locale.default,
      "de default failed",
    );
    const defaultNowDe = localeListResponseSchema.parse(
      (await req(base, "/api/v1/locales", { cookie: ownerCookie })).json,
    );
    check(
      defaultNowDe.defaultLocale === "de" &&
        defaultNowDe.locales.filter((locale) => locale.default).length === 1,
      "default locale switch mismatch",
    );
    const enDefault = await req(base, "/api/v1/locales/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { default: true },
    });
    check(enDefault.status === 200, "en default restore failed");
    expectError(
      await req(base, "/api/v1/locales/FR", {
        method: "PUT",
        cookie: ownerCookie,
        body: { enabled: true },
      }),
      400,
      "INVALID_REQUEST",
    );
    const disableFr = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: false },
    });
    check(
      disableFr.status === 200 && !localeResponseSchema.parse(disableFr.json).locale.enabled,
      "disable fr failed",
    );
    const publicWhileDisabled = publicLocaleListResponseSchema.parse(
      (await req(base, "/api/v1/public/locales")).json,
    );
    check(
      publicWhileDisabled.locales.every((locale) => locale.tag !== "fr"),
      "disabled locale still listed publicly",
    );
    const reenableFr = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: true },
    });
    check(reenableFr.status === 200, "re-enable fr failed");
    pass(
      `M08.A ${dialect}: locale fallback cycle/missing/default constraints enforced and rejected changes preserve saved config`,
    );

    // Source content and independent localized slugs.
    const homeSourceSave = await req(base, "/api/v1/translation-sources/home", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        fields: {
          heading: "Welcome",
          legalNotice: "Terms apply",
          tagline: "Local services",
        },
        requiredFields: ["legalNotice"],
      },
    });
    check(homeSourceSave.status === 200, `home source save failed: ${homeSourceSave.text}`);
    const homeSource = translationSourceResponseSchema.parse(homeSourceSave.json).source;
    check(
      homeSource.subject === "home" &&
        homeSource.version === 1 &&
        homeSource.requiredFields.join(",") === "legalNotice",
      "home source response mismatch",
    );
    expectError(
      await req(base, "/api/v1/translation-sources/home", {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields: { heading: "Bad" }, requiredFields: ["missingField"] },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/translation-sources/about", {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields: {} },
      }),
      400,
      "INVALID_REQUEST",
    );
    for (const [subject, fields, required] of [
      ["about", { heading: "About us" }, []],
      ["policy", { legalNotice: "Required policy" }, ["legalNotice"]],
    ] as const) {
      const saved = await req(base, `/api/v1/translation-sources/${subject}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields, requiredFields: required },
      });
      check(saved.status === 200, `source ${subject} save failed: ${saved.text}`);
      translationSourceResponseSchema.parse(saved.json);
    }

    const enPathSave = await req(base, "/api/v1/translations/home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/Home/" },
    });
    check(enPathSave.status === 200, `en path save failed: ${enPathSave.text}`);
    const enPathSaved = translationSaveResponseSchema.parse(enPathSave.json);
    check(
      enPathSaved.path === "/home" &&
        enPathSaved.currentSourceVersion === 1 &&
        !enPathSaved.conflict,
      "en default path save mismatch",
    );
    const firstFrTrace = `m08a-save-fr-${dialect}`;
    const frSave = await req(base, "/api/v1/translations/home/fr", {
      method: "PUT",
      cookie: ownerCookie,
      headers: { "x-trace-id": firstFrTrace },
      body: {
        sourceVersion: 1,
        fields: { heading: "Bienvenue", legalNotice: "Conditions applicables" },
        path: "/accueil/",
      },
    });
    check(frSave.status === 200, `fr draft save failed: ${frSave.text}`);
    check(
      frSave.response.headers.get("x-trace-id") === firstFrTrace,
      "translation trace header mismatch",
    );
    const frSaved = translationSaveResponseSchema.parse(frSave.json);
    check(
      frSaved.state === "draft" &&
        !frSaved.conflict &&
        frSaved.path === "/accueil" &&
        frSaved.currentSourceVersion === 1,
      "fr draft save response mismatch",
    );

    // Path collisions after normalization fail before saving anything.
    const collisionEn = await req(base, "/api/v1/translations/about/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: { heading: "About EN" }, path: "/home/" },
    });
    expectError(collisionEn, 409, "PATH_CONFLICT");
    const collisionFr = await req(base, "/api/v1/translations/about/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: { heading: "À propos" }, path: "//ACCUEIL/" },
    });
    expectError(collisionFr, 409, "PATH_CONFLICT");
    const aboutRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM translation WHERE subject_key = 'about'",
    );
    const aboutPaths = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM local_path WHERE subject_key = 'about'",
    );
    const aboutAudit = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'translation.saved' AND target_key LIKE 'translation:about:%'",
    );
    check(
      Number(aboutRows[0]?.count) === 0 &&
        Number(aboutPaths[0]?.count) === 0 &&
        Number(aboutAudit[0]?.count) === 0,
      "path collision wrote partial translation/path/audit rows",
    );
    expectError(
      await req(base, "/api/v1/translations/about/en", {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: { heading: "About" }, path: "/bad?x=1" },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/translations/about/en", {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: {} },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/translations/missing/en", {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: { heading: "Nope" } },
      }),
      404,
      "SUBJECT_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/translations/about/es", {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: { heading: "Hola" } },
      }),
      404,
      "LOCALE_NOT_FOUND",
    );
    pass(
      `M08.A ${dialect}: normalized path collisions rejected without partial translation, path or audit rows`,
    );

    // Draft queue counts and required legal copy publication rules.
    const policyDraft = await req(base, "/api/v1/translations/policy/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: { heading: "Politique" } },
    });
    check(policyDraft.status === 200, `policy draft save failed: ${policyDraft.text}`);
    expectError(
      await req(base, "/api/v1/translations/policy/fr/approve", {
        method: "POST",
        cookie: ownerCookie,
        body: { sourceVersion: 1 },
      }),
      409,
      "REQUIRED_TRANSLATION_MISSING",
    );
    expectError(
      await req(base, "/api/v1/public/localization/resolve?locale=fr&subject=policy"),
      409,
      "REQUIRED_TRANSLATION_MISSING",
    );
    const queueDraft = translationQueueResponseSchema.parse(
      (await req(base, "/api/v1/translations/queue", { cookie: ownerCookie })).json,
    );
    const homeQueueDraft = queueDraft.subjects.find((subject) => subject.subject === "home");
    const frQueueDraft = homeQueueDraft?.locales.find((locale) => locale.locale === "fr");
    const enQueueDraft = homeQueueDraft?.locales.find((locale) => locale.locale === "en");
    check(
      frQueueDraft?.state === "draft" &&
        frQueueDraft.counts.missing === 1 &&
        frQueueDraft.counts.draft === 2 &&
        frQueueDraft.counts.stale === 0 &&
        frQueueDraft.counts.approved === 0 &&
        frQueueDraft.path === "/accueil" &&
        frQueueDraft.missingRequired.length === 0 &&
        frQueueDraft.values.heading === "Bienvenue" &&
        enQueueDraft?.state === "approved" &&
        enQueueDraft.path === "/home" &&
        enQueueDraft.counts.approved === 3,
      "translation queue draft counts/path mismatch",
    );
    expectError(
      await req(base, "/api/v1/public/localization/resolve?locale=fr&path=/accueil"),
      409,
      "REQUIRED_TRANSLATION_MISSING",
    );
    const approveHomeFr = await req(base, "/api/v1/translations/home/fr/approve", {
      method: "POST",
      cookie: ownerCookie,
      body: { sourceVersion: 1 },
    });
    check(approveHomeFr.status === 200, `approve home fr failed: ${approveHomeFr.text}`);
    const approvedHomeFr = translationApproveResponseSchema.parse(approveHomeFr.json);
    check(
      approvedHomeFr.state === "approved" &&
        approvedHomeFr.sourceVersion === 1 &&
        approvedHomeFr.fieldCount === 2,
      "approve home fr response mismatch",
    );
    const queueApproved = translationQueueResponseSchema.parse(
      (await req(base, "/api/v1/translations/queue", { cookie: ownerCookie })).json,
    );
    const frQueueApproved = queueApproved.subjects
      .find((subject) => subject.subject === "home")
      ?.locales.find((locale) => locale.locale === "fr");
    check(
      frQueueApproved?.state === "approved" &&
        frQueueApproved.counts.approved === 2 &&
        frQueueApproved.counts.missing === 1,
      "queue approved counts mismatch",
    );
    const policyLegalSave = await req(base, "/api/v1/translations/policy/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: { legalNotice: "Politique légale" } },
    });
    check(policyLegalSave.status === 200, "policy legal save failed");
    const approvePolicyFr = await req(base, "/api/v1/translations/policy/fr/approve", {
      method: "POST",
      cookie: ownerCookie,
      body: { sourceVersion: 1 },
    });
    check(approvePolicyFr.status === 200, "approve policy fr failed");
    const publicPolicy = localizationResolveResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/resolve?locale=fr&subject=policy")).json,
    );
    check(
      publicPolicy.subject === "policy" &&
        publicPolicy.fields.legalNotice === "Politique légale" &&
        !publicPolicy.usedFallback,
      "policy localized resolution mismatch",
    );
    pass(
      `M08.A ${dialect}: required legal copy blocked approval and publication without fallback; queue reported missing/draft/approved counts`,
    );

    // M08-1 independent slugs resolve to the same subject with explicit descriptive fallback.
    const resolveEn = localizationResolveResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/resolve?locale=en&path=/HOME/")).json,
    );
    const resolveFr = localizationResolveResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/resolve?locale=fr&path=/accueil")).json,
    );
    check(
      resolveEn.subject === "home" &&
        resolveFr.subject === "home" &&
        resolveEn.locale === "en" &&
        resolveFr.locale === "fr" &&
        resolveEn.path === "/home" &&
        resolveFr.path === "/accueil" &&
        resolveEn.fields.heading === "Welcome" &&
        resolveFr.fields.heading === "Bienvenue" &&
        resolveFr.fields.legalNotice === "Conditions applicables" &&
        resolveFr.fields.tagline === "Local services" &&
        resolveFr.usedFallback === true &&
        resolveFr.fallbackFields.some(
          (entry) => entry.field === "tagline" && entry.fromLocale === "en",
        ) &&
        resolveEn.usedFallback === false,
      "independent slug/explicit fallback resolution mismatch",
    );
    expectError(
      await req(base, "/api/v1/public/localization/resolve?locale=fr&path=/home"),
      404,
      "SUBJECT_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/public/localization/resolve?locale=de&subject=home"),
      409,
      "REQUIRED_TRANSLATION_MISSING",
    );
    expectError(
      await req(base, "/api/v1/public/localization/resolve?locale=xx&subject=home"),
      404,
      "LOCALE_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/public/localization/resolve?locale=en&subject=nope"),
      404,
      "SUBJECT_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/public/localization/resolve?locale=en"),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/public/localization/resolve?locale=en&path=/a?b=1"),
      400,
      "INVALID_REQUEST",
    );
    pass(
      `M08-1 ${dialect}: /home and /accueil resolve to the same subject with selected locale and explicit descriptive fallback`,
    );

    // M08-3 source update preserves draft, flags stale conflict, then re-save and approve at v2.
    const draftBeforeUpdate = await req(base, "/api/v1/translations/home/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        sourceVersion: 1,
        fields: { heading: "Brouillon", legalNotice: "Conditions brouillon" },
      },
    });
    check(draftBeforeUpdate.status === 200, "draft before update failed");
    check(
      translationSaveResponseSchema.parse(draftBeforeUpdate.json).state === "draft",
      "expected draft",
    );
    const sourceV2 = await req(base, "/api/v1/translation-sources/home", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        fields: {
          heading: "Welcome v2",
          legalNotice: "Terms v2",
          tagline: "Local services v2",
        },
        requiredFields: ["legalNotice"],
      },
    });
    check(sourceV2.status === 200, `source v2 save failed: ${sourceV2.text}`);
    check(
      translationSourceResponseSchema.parse(sourceV2.json).source.version === 2,
      "source version not 2",
    );
    const staleRows = await inspector.query<{
      field_key: string;
      value: unknown;
      state: string;
      source_version: number | string;
    }>(
      "SELECT field_key, value, state, source_version FROM translation WHERE subject_key = 'home' AND locale = 'fr' ORDER BY field_key",
    );
    const staleByField = new Map(
      staleRows.map((row) => [
        row.field_key,
        { value: parseJson(row.value), state: row.state, version: Number(row.source_version) },
      ]),
    );
    check(
      staleRows.every((row) => row.state === "stale") &&
        staleByField.get("heading")?.value === "Brouillon" &&
        staleByField.get("legalNotice")?.value === "Conditions brouillon" &&
        staleByField.get("heading")?.version === 1,
      "source update did not mark translations stale while preserving draft values",
    );
    const queueStale = translationQueueResponseSchema.parse(
      (await req(base, "/api/v1/translations/queue", { cookie: ownerCookie })).json,
    );
    const frQueueStale = queueStale.subjects
      .find((subject) => subject.subject === "home")
      ?.locales.find((locale) => locale.locale === "fr");
    check(
      frQueueStale?.state === "stale" &&
        frQueueStale.conflict === true &&
        frQueueStale.counts.stale >= 2 &&
        frQueueStale.values.heading === "Brouillon" &&
        frQueueStale.staleFields.includes("heading") &&
        frQueueStale.staleFields.includes("legalNotice"),
      "queue did not flag stale conflict with preserved draft",
    );
    expectError(
      await req(base, "/api/v1/public/localization/resolve?locale=fr&path=/accueil"),
      409,
      "REQUIRED_TRANSLATION_MISSING",
    );
    const staleSaveTrace = `m08a-stale-save-${dialect}`;
    const staleSave = await req(base, "/api/v1/translations/home/fr", {
      method: "PUT",
      cookie: ownerCookie,
      headers: { "x-trace-id": staleSaveTrace },
      body: {
        sourceVersion: 1,
        fields: { heading: "Brouillon conservé", legalNotice: "Conditions" },
      },
    });
    check(staleSave.status === 200, `stale draft save failed: ${staleSave.text}`);
    const staleSaveBody = translationSaveResponseSchema.parse(staleSave.json);
    check(
      staleSaveBody.state === "stale" &&
        staleSaveBody.conflict === true &&
        staleSaveBody.currentSourceVersion === 2,
      "stale draft save response mismatch",
    );
    const staleDraftRow = await inspector.query<{
      value: unknown;
      state: string;
      source_version: number | string;
    }>(
      "SELECT value, state, source_version FROM translation WHERE subject_key = 'home' AND locale = 'fr' AND field_key = 'heading'",
    );
    check(
      parseJson(staleDraftRow[0]?.value) === "Brouillon conservé" &&
        staleDraftRow[0]?.state === "stale" &&
        Number(staleDraftRow[0]?.source_version) === 1,
      "stale draft value was not preserved",
    );
    expectError(
      await req(base, "/api/v1/translations/home/fr/approve", {
        method: "POST",
        cookie: ownerCookie,
        body: { sourceVersion: 1 },
      }),
      409,
      "SOURCE_CONFLICT",
    );
    const saveV2 = await req(base, "/api/v1/translations/home/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        sourceVersion: 2,
        fields: {
          heading: "Bienvenue v2",
          legalNotice: "Conditions v2",
          tagline: "Services locaux",
        },
      },
    });
    check(saveV2.status === 200, `v2 draft save failed: ${saveV2.text}`);
    const saveV2Body = translationSaveResponseSchema.parse(saveV2.json);
    check(saveV2Body.state === "draft" && !saveV2Body.conflict, "v2 draft response mismatch");
    const approveV2 = await req(base, "/api/v1/translations/home/fr/approve", {
      method: "POST",
      cookie: ownerCookie,
      body: { sourceVersion: 2 },
    });
    check(approveV2.status === 200, `v2 approve failed: ${approveV2.text}`);
    check(
      translationApproveResponseSchema.parse(approveV2.json).fieldCount === 3,
      "v2 approve count mismatch",
    );
    const resolveFrV2 = localizationResolveResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/resolve?locale=fr&path=/accueil")).json,
    );
    check(
      resolveFrV2.sourceVersion === 2 &&
        resolveFrV2.fields.heading === "Bienvenue v2" &&
        resolveFrV2.fields.legalNotice === "Conditions v2" &&
        resolveFrV2.fields.tagline === "Services locaux" &&
        resolveFrV2.usedFallback === false,
      "v2 approved localized resolution mismatch",
    );
    // Intermediate explicit fallback chain: de -> fr -> en uses approved fr descriptive fields.
    const deFallbackFr = await req(base, "/api/v1/locales/de", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "fr" },
    });
    check(deFallbackFr.status === 200, "de->fr fallback failed");
    const deDraft = await req(base, "/api/v1/translations/home/de", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 2, fields: { legalNotice: "Bedingungen" } },
    });
    check(deDraft.status === 200, "de draft failed");
    const deApprove = await req(base, "/api/v1/translations/home/de/approve", {
      method: "POST",
      cookie: ownerCookie,
      body: { sourceVersion: 2 },
    });
    check(deApprove.status === 200, `de approve failed: ${deApprove.text}`);
    const resolveDe = localizationResolveResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/resolve?locale=de&subject=home")).json,
    );
    check(
      resolveDe.fields.legalNotice === "Bedingungen" &&
        resolveDe.fields.heading === "Bienvenue v2" &&
        resolveDe.fields.tagline === "Services locaux" &&
        resolveDe.usedFallback === true &&
        resolveDe.fallbackFields.every((entry) => entry.fromLocale === "fr") &&
        resolveDe.fallbackFields.length === 2,
      "explicit intermediate fallback chain mismatch",
    );
    pass(
      `M08-3 ${dialect}: source update marked translations stale and preserved editor draft conflict until resaved at v2; intermediate fallback chain resolved correctly`,
    );

    // Audit privacy and outbox event contract.
    const auditRows = await inspector.query<{
      action: string;
      target_key: string;
      trace: string;
      change: unknown;
    }>(
      "SELECT action, target_key, trace, change FROM audit WHERE action IN ('locale.updated','translation.source_updated','translation.saved','translation.approved')",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change)) ?? "").join(" ");
    for (const marker of [
      "Bienvenue",
      "Brouillon",
      "Conditions applicables",
      "Services locaux",
      "Welcome",
      "Terms apply",
      "Local services",
      "Politique légale",
      "Bedingungen",
    ]) {
      check(!auditText.includes(marker), `localization audit leaked field value ${marker}`);
    }
    check(
      auditRows.some(
        (row) =>
          row.action === "translation.saved" &&
          row.target_key === "translation:home:fr" &&
          row.trace === firstFrTrace,
      ) &&
        auditRows.some(
          (row) => row.action === "translation.saved" && row.trace === staleSaveTrace,
        ) &&
        auditRows.some((row) => row.action === "translation.source_updated") &&
        auditRows.some((row) => row.action === "translation.approved") &&
        auditRows.some((row) => row.action === "locale.updated"),
      "localization audit rows/traces missing",
    );
    const outboxRows = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'translation.saved' AND aggregate_type = 'translation' AND aggregate_id = 'home:fr' ORDER BY stream_sequence ASC",
    );
    const firstOutbox = outboxRows[0];
    const firstPayload = parseJson(firstOutbox?.payload) as Record<string, unknown> | undefined;
    check(
      outboxRows.length >= 4 &&
        firstOutbox?.trace === firstFrTrace &&
        Number(firstOutbox?.stream_sequence) === 1 &&
        firstPayload?.subject === "home" &&
        firstPayload?.locale === "fr" &&
        firstPayload?.sourceVersion === 1 &&
        outboxRows.some((row) => {
          const payload = parseJson(row.payload) as Record<string, unknown>;
          return payload.sourceVersion === 2 && payload.state === "draft";
        }),
      "translation.saved outbox events/payloads mismatch",
    );
    pass(
      `M08.A ${dialect}: audit redacts localized values and translation.saved outbox preserves subject/locale/sourceVersion with request trace`,
    );

    // Persistence after server restart and direct DB state checks.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedLocales = localeListResponseSchema.parse(
      (await req(base, "/api/v1/locales", { cookie: ownerCookie })).json,
    );
    const reloadedResolve = localizationResolveResponseSchema.parse(
      (await req(base, "/api/v1/public/localization/resolve?locale=fr&path=/accueil")).json,
    );
    check(
      reloadedLocales.defaultLocale === "en" &&
        reloadedLocales.locales.filter((locale) => locale.default).length === 1 &&
        reloadedLocales.locales.filter((locale) => locale.tag === "fr").length === 1 &&
        reloadedResolve.subject === "home" &&
        reloadedResolve.sourceVersion === 2 &&
        reloadedResolve.fields.heading === "Bienvenue v2" &&
        reloadedResolve.path === "/accueil",
      "localization state did not persist after server restart",
    );
    const dbDefaults = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM locale_config WHERE is_default = ?",
      [dialect === "sqlite" ? 1 : true],
    );
    const dbLocales = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM locale_config",
    );
    const dbPaths = await inspector.query<{ locale: string; path: string; subject_key: string }>(
      "SELECT locale, path, subject_key FROM local_path ORDER BY locale, path",
    );
    const dbTranslations = await inspector.query<{
      state: string;
      source_version: number | string;
    }>(
      "SELECT state, source_version FROM translation WHERE subject_key = 'home' AND locale = 'fr'",
    );
    check(
      Number(dbDefaults[0]?.count) === 1 &&
        Number(dbLocales[0]?.count) === 3 &&
        dbPaths.some(
          (row) => row.locale === "en" && row.path === "/home" && row.subject_key === "home",
        ) &&
        dbPaths.some(
          (row) => row.locale === "fr" && row.path === "/accueil" && row.subject_key === "home",
        ) &&
        dbTranslations.length === 3 &&
        dbTranslations.every((row) => row.state === "approved" && Number(row.source_version) === 2),
      "persisted localization rows mismatch",
    );
    // Disabled locale write rejection.
    const disableForWrite = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: false },
    });
    check(disableForWrite.status === 200, "disable fr for write test failed");
    expectError(
      await req(base, "/api/v1/translations/home/fr", {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 2, fields: { heading: "Blocked" } },
      }),
      409,
      "LOCALE_DISABLED",
    );
    pass(
      `M08.A ${dialect}: locale configs, approved translations, paths and single default persisted after reload; disabled locale write rejected`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M08.A checks passed\n");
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
