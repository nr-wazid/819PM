#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  assetDetailResponseSchema,
  assetFinalizeResponseSchema,
  assetResponseSchema,
  brandPreviewResponseSchema,
  brandRevisionCreateResponseSchema,
  brandRevisionListResponseSchema,
  brandRevisionResponseSchema,
  claimOwnerResponseSchema,
  uploadResponseSchema,
} from "@sbp/contracts";
import { createObjectStorage } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_ENTRY = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M44A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};
const LOGO_PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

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
async function rawReq(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    bytes?: Uint8Array;
    headers?: Record<string, string>;
    cookie?: string;
  } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "PUT",
    headers,
    body: options.bytes as unknown as BodyInit | undefined,
    redirect: "manual",
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, response, bytes, text };
}
async function runWorkerOnce(env: Record<string, string>): Promise<void> {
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
    `worker failed (${exitCode}): ${stderr.slice(0, 500)} ${stdout.slice(-300)}`,
  );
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
const workDir = mkdtempSync(join(WORK_DIR, "m44a-"));
const cleanupPaths: string[] = [];
const storage = createObjectStorage({
  endpoint: STORAGE_ENV.S3_ENDPOINT,
  region: STORAGE_ENV.S3_REGION,
  accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
  secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
  bucket: STORAGE_ENV.S3_BUCKET,
});

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m44a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m44a_${process.pid}`;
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
  const claimToken = `m44a-claim-token-${dialect}-${process.pid}`;
  const authSecret = `m44a-auth-secret-${dialect}-0123456789abcdef0123456789`;
  const serverEnv = {
    ...env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: authSecret,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  const workerEnv = { ...env, ...STORAGE_ENV, BETTER_AUTH_SECRET: authSecret };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const adminPage = await req(base, "/admin/brand");
    check(
      adminPage.status === 200 && adminPage.text.includes("Brand management"),
      "brand admin page missing",
    );
    const publicPage = await req(base, "/brand");
    check(
      publicPage.status === 200 && publicPage.text.includes("Brand preview"),
      "public brand page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 &&
        homePage.text.includes("/admin/brand") &&
        homePage.text.includes("/brand"),
      "home page brand links missing",
    );
    const ownerEmail = `owner-m44a-${dialect}@example.test`;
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
      body: { email: `staff-m44a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/brand"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/brand", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/brand/revisions", {
        method: "POST",
        cookie: staffCookie,
        body: { parent: null, tokens: {} },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(await req(base, "/api/v1/public/brand"), 404, "REVISION_NOT_FOUND");

    // Prepare a real ready logo asset version through the M04.A media flow + worker.
    const logoAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Brand logo", alt: "Acme logo", visibility: "public" },
        })
      ).json,
    ).asset;
    const logoUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${logoAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: {
            filename: "logo.png",
            contentType: "image/png",
            size: LOGO_PNG.length,
          },
        })
      ).json,
    ).upload;
    const logoPut = await rawReq(base, `/api/v1/uploads/${logoUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: LOGO_PNG,
      headers: { "content-type": "image/png" },
    });
    check(logoPut.status === 200, "logo content upload failed");
    const logoFinalize = await req(base, `/api/v1/assets/${logoAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: logoUpload.id, alt: "Acme logo" },
    });
    check(logoFinalize.status === 202, "logo finalize failed");
    const logoVersionId = assetFinalizeResponseSchema.parse(logoFinalize.json).versionId;
    await runWorkerOnce(workerEnv);
    const logoDetail = assetDetailResponseSchema.parse(
      (await req(base, `/api/v1/assets/${logoAsset.id}`, { cookie: ownerCookie })).json,
    );
    check(
      logoDetail.asset.state === "ready" && logoDetail.asset.currentVersionId === logoVersionId,
      "logo asset did not become ready",
    );

    const baseTokens = {
      "color.accent": { type: "color", value: "#2563eb" },
      "color.background": { type: "color", value: "#ffffff" },
      "color.text": { type: "color", value: "#111111" },
      "color.onAccent": { type: "color", value: "#ffffff" },
      "font.body": { type: "font", value: "sans-serif" },
      "font.heading": { type: "font", value: "sans-serif" },
      "button.background": { type: "alias", ref: "color.accent" },
      "button.border": { type: "alias", ref: "color.accent" },
      "card.background": { type: "alias", ref: "color.accent" },
    };
    const rev1Trace = `m44a-rev1-${dialect}`;
    const createRev1 = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": rev1Trace },
      body: { parent: null, tokens: baseTokens, logo: logoVersionId },
    });
    check(createRev1.status === 201, `brand rev1 create failed: ${createRev1.text}`);
    const rev1Body = brandRevisionCreateResponseSchema.parse(createRev1.json);
    const rev1Id = rev1Body.revisionId;
    check(rev1Body.issues.length === 0, `unexpected base issues: ${createRev1.text}`);
    const previewRev1 = brandPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/brand/revisions/${rev1Id}/preview`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      previewRev1.revision.parentId === null &&
        previewRev1.revision.state === "draft" &&
        previewRev1.revision.resolvedTokens["button.background"] === "#2563eb" &&
        previewRev1.revision.resolvedTokens["button.border"] === "#2563eb" &&
        previewRev1.revision.resolvedTokens["card.background"] === "#2563eb" &&
        previewRev1.revision.components.button.background === "#2563eb" &&
        previewRev1.revision.components.button.color === "#ffffff" &&
        previewRev1.revision.components.heading.font === "sans-serif" &&
        previewRev1.revision.logoVersionId === logoVersionId &&
        previewRev1.logo?.versionId === logoVersionId &&
        previewRev1.logo?.assetId === logoAsset.id &&
        previewRev1.logo?.title === "Brand logo" &&
        previewRev1.logo?.recipe === "thumb:256:webp:80",
      "brand revision 1 preview/logo mismatch",
    );

    // M44-1: change accent inherits to buttons while explicit component override is preserved.
    const rev2 = brandRevisionCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/brand/revisions", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            parent: rev1Id,
            tokens: { "color.accent": { type: "color", value: "#dc2626" } },
          },
        })
      ).json,
    );
    const previewRev2 = brandPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/brand/revisions/${rev2.revisionId}/preview`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      previewRev2.revision.parentId === rev1Id &&
        previewRev2.revision.resolvedTokens["button.background"] === "#dc2626" &&
        previewRev2.revision.resolvedTokens["card.background"] === "#dc2626" &&
        previewRev2.revision.resolvedTokens["button.border"] === "#dc2626" &&
        previewRev2.revision.components.button.background === "#dc2626" &&
        previewRev2.revision.logoVersionId === logoVersionId &&
        previewRev2.logo?.versionId === logoVersionId,
      "accent change did not flow to inherited button token",
    );
    const rev3 = brandRevisionCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/brand/revisions", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            parent: rev2.revisionId,
            tokens: {
              "button.background": { type: "color", value: "#16a34a" },
              "card.background": { type: "color", value: "#0f172a" },
            },
          },
        })
      ).json,
    );
    const previewRev3 = brandPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/brand/revisions/${rev3.revisionId}/preview`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      previewRev3.revision.resolvedTokens["button.background"] === "#16a34a" &&
        previewRev3.revision.resolvedTokens["card.background"] === "#0f172a" &&
        previewRev3.revision.resolvedTokens["button.border"] === "#dc2626",
      "explicit component override revision mismatch",
    );
    const rev4 = brandRevisionCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/brand/revisions", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            parent: rev3.revisionId,
            tokens: { "color.accent": { type: "color", value: "#7c3aed" } },
          },
        })
      ).json,
    );
    const previewRev4 = brandPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/brand/revisions/${rev4.revisionId}/preview`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      previewRev4.revision.resolvedTokens["color.accent"] === "#7c3aed" &&
        previewRev4.revision.resolvedTokens["button.border"] === "#7c3aed" &&
        previewRev4.revision.resolvedTokens["button.background"] === "#16a34a" &&
        previewRev4.revision.components.button.background === "#16a34a" &&
        previewRev4.revision.resolvedTokens["card.background"] === "#0f172a",
      "explicit button override was not preserved on accent change",
    );
    const frozenRev1 = brandPreviewResponseSchema.parse(
      (await req(base, `/api/v1/brand/revisions/${rev1Id}/preview`, { cookie: ownerCookie })).json,
    );
    check(
      frozenRev1.revision.resolvedTokens["button.background"] === "#2563eb" &&
        frozenRev1.revision.resolvedTokens["color.accent"] === "#2563eb",
      "historical brand revision resolved tokens were not frozen",
    );
    pass(
      `M44-1 ${dialect}: changing accent updated inherited button tokens while preserving explicit component overrides and frozen revisions`,
    );

    // M44-2: reject circular alias with complete chain before save.
    const revisionsBeforeCycle = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM brand_revision",
    );
    const auditsBeforeCycle = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'brand.revised'",
    );
    const cycleAttempt = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        parent: rev1Id,
        tokens: {
          "color.a": { type: "alias", ref: "color.b" },
          "color.b": { type: "alias", ref: "color.c" },
          "color.c": { type: "alias", ref: "color.a" },
        },
      },
    });
    expectError(cycleAttempt, 409, "TOKEN_CYCLE");
    check(
      cycleAttempt.text.includes("color.a -> color.b -> color.c -> color.a"),
      `cycle chain missing from error: ${cycleAttempt.text}`,
    );
    expectError(
      await req(base, "/api/v1/brand/revisions", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          parent: rev1Id,
          tokens: { "color.self": { type: "alias", ref: "color.self" } },
        },
      }),
      409,
      "TOKEN_CYCLE",
    );
    expectError(
      await req(base, "/api/v1/brand/revisions", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          parent: rev1Id,
          tokens: { "color.x": { type: "alias", ref: "color.missing" } },
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/brand/revisions", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          parent: rev1Id,
          tokens: { "color.bad": { type: "color", value: "red" } },
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/brand/revisions", {
        method: "POST",
        cookie: ownerCookie,
        body: { parent: "missing-revision", tokens: baseTokens },
      }),
      404,
      "REVISION_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/brand/revisions", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          parent: rev1Id,
          tokens: { "color.bad": { type: "unknown", value: "#fff" } },
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    const revisionsAfterCycle = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM brand_revision",
    );
    const auditsAfterCycle = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'brand.revised'",
    );
    check(
      Number(revisionsAfterCycle[0]?.count) === Number(revisionsBeforeCycle[0]?.count) &&
        Number(auditsAfterCycle[0]?.count) === Number(auditsBeforeCycle[0]?.count),
      "rejected brand token cycle wrote revision/audit rows",
    );
    pass(
      `M44-2 ${dialect}: circular alias rejected with complete chain before save, invalid tokens rejected and rows unchanged`,
    );

    // M44-3: missing font falls back safely and is flagged; contrast issue links sources.
    const rev5 = await req(base, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        parent: rev1Id,
        tokens: {
          "font.heading": { type: "font", value: "Missing Display" },
          "font.body": { type: "font", value: "sans-serif" },
          "color.accent": { type: "color", value: "#dddddd" },
          "color.onAccent": { type: "color", value: "#ffffff" },
          "button.background": { type: "alias", ref: "color.accent" },
          "button.textColor": { type: "color", value: "#ffffff" },
          "card.background": { type: "alias", ref: "color.accent" },
        },
      },
    });
    check(rev5.status === 201, `rev5 create failed: ${rev5.text}`);
    const rev5Body = brandRevisionCreateResponseSchema.parse(rev5.json);
    const fontIssue = rev5Body.issues.find((issue) => issue.code === "missing_font");
    const contrastIssue = rev5Body.issues.find((issue) => issue.code === "contrast_low");
    check(
      fontIssue?.severity === "warning" &&
        fontIssue.token === "font.heading" &&
        fontIssue.fallback === "sans-serif" &&
        contrastIssue?.severity === "warning" &&
        contrastIssue.token === "button.textColor" &&
        contrastIssue.relatedToken === "button.background" &&
        contrastIssue.source.includes("button.background") &&
        contrastIssue.source.includes("button.textColor") &&
        (contrastIssue.ratio ?? 0) < 4.5,
      "missing font or contrast issues not flagged correctly",
    );
    const previewRev5 = brandPreviewResponseSchema.parse(
      (
        await req(base, `/api/v1/brand/revisions/${rev5Body.revisionId}/preview`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      previewRev5.revision.resolvedTokens["font.heading"] === "sans-serif" &&
        previewRev5.revision.components.heading.font === "sans-serif" &&
        previewRev5.revision.components.button.background === "#dddddd" &&
        previewRev5.revision.components.button.color === "#ffffff" &&
        previewRev5.revision.issues.length >= 2,
      "font fallback/contrast preview mismatch",
    );

    // Logo validation: unknown version and non-ready version rejected.
    expectError(
      await req(base, "/api/v1/brand/revisions", {
        method: "POST",
        cookie: ownerCookie,
        body: { parent: rev1Id, tokens: {}, logo: "missing-version" },
      }),
      404,
      "ASSET_NOT_FOUND",
    );
    const pendingAsset = assetResponseSchema.parse(
      (
        await req(base, "/api/v1/assets", {
          method: "POST",
          cookie: ownerCookie,
          body: { title: "Pending logo" },
        })
      ).json,
    ).asset;
    const pendingUpload = uploadResponseSchema.parse(
      (
        await req(base, `/api/v1/assets/${pendingAsset.id}/uploads`, {
          method: "POST",
          cookie: ownerCookie,
          body: { filename: "pending.png", contentType: "image/png", size: LOGO_PNG.length },
        })
      ).json,
    ).upload;
    await rawReq(base, `/api/v1/uploads/${pendingUpload.id}/content`, {
      method: "PUT",
      cookie: ownerCookie,
      bytes: LOGO_PNG,
      headers: { "content-type": "image/png" },
    });
    const pendingFinalize = await req(base, `/api/v1/assets/${pendingAsset.id}/finalize`, {
      method: "POST",
      cookie: ownerCookie,
      body: { uploadId: pendingUpload.id, alt: "Pending logo" },
    });
    const pendingVersionId = assetFinalizeResponseSchema.parse(pendingFinalize.json).versionId;
    expectError(
      await req(base, "/api/v1/brand/revisions", {
        method: "POST",
        cookie: ownerCookie,
        body: { parent: rev1Id, tokens: {}, logo: pendingVersionId },
      }),
      409,
      "ASSET_NOT_READY",
    );

    // Publish with warnings, public brand shows fallback/flags, superseding another revision.
    const publishTrace = `m44a-publish-${dialect}`;
    const publishRev5 = await req(base, `/api/v1/brand/revisions/${rev5Body.revisionId}/publish`, {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": publishTrace },
      body: {},
    });
    check(publishRev5.status === 200, `publish rev5 failed: ${publishRev5.text}`);
    const publishedRev5 = brandRevisionResponseSchema.parse(publishRev5.json).revision;
    check(
      publishedRev5.state === "published" &&
        publishedRev5.publishedAt !== null &&
        publishedRev5.issues.some((issue) => issue.code === "missing_font"),
      "publish rev5 response mismatch",
    );
    const publicBrand5 = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    check(
      publicBrand5.revision.id === rev5Body.revisionId &&
        publicBrand5.revision.state === "published" &&
        publicBrand5.revision.resolvedTokens["font.heading"] === "sans-serif" &&
        publicBrand5.revision.issues.some((issue) => issue.code === "contrast_low") &&
        publicBrand5.logo?.versionId === logoVersionId,
      "public brand projection mismatch for rev5",
    );
    const publishRev2 = await req(base, `/api/v1/brand/revisions/${rev2.revisionId}/publish`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(publishRev2.status === 200, `publish rev2 failed: ${publishRev2.text}`);
    const brandList = brandRevisionListResponseSchema.parse(
      (await req(base, "/api/v1/brand", { cookie: ownerCookie })).json,
    );
    check(
      brandList.published?.id === rev2.revisionId &&
        brandList.revisions.find((revision) => revision.id === rev5Body.revisionId)?.state ===
          "superseded" &&
        brandList.revisions.find((revision) => revision.id === rev2.revisionId)?.state ===
          "published",
      "publishing rev2 did not supersede rev5 / update published pointer",
    );
    const publicBrand2 = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    check(
      publicBrand2.revision.id === rev2.revisionId &&
        publicBrand2.revision.resolvedTokens["color.accent"] === "#dc2626",
      "public brand did not follow newly published revision",
    );
    // Publishing an already published revision is idempotent.
    const publishAgain = await req(base, `/api/v1/brand/revisions/${rev2.revisionId}/publish`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(publishAgain.status === 200, "idempotent publish failed");
    const publishedEventsRev2 = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'brand.published' AND aggregate_id = ?",
      [rev2.revisionId],
    );
    check(
      Number(publishedEventsRev2[0]?.count) === 1,
      "idempotent publish emitted duplicate brand.published event",
    );
    pass(
      `M44-3 ${dialect}: missing font safely fell back to sans-serif with pre-release issue flags and contrast source links`,
    );

    // Audit privacy, outbox event contract and frozen revision DB rows.
    const auditRows = await inspector.query<{
      action: string;
      target_key: string;
      trace: string;
      change: unknown;
    }>("SELECT action, target_key, trace, change FROM audit WHERE action LIKE 'brand.%'");
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      auditRows.some(
        (row) =>
          row.action === "brand.revised" &&
          row.target_key === `brand_revision:${rev1Id}` &&
          row.trace === rev1Trace,
      ) &&
        auditRows.some(
          (row) =>
            row.action === "brand.published" &&
            row.target_key === `brand_revision:${rev5Body.revisionId}` &&
            row.trace === publishTrace,
        ),
      "brand audit/traces missing",
    );
    for (const marker of [
      "#2563eb",
      "#dc2626",
      "#16a34a",
      "#7c3aed",
      "Missing Display",
      "sans-serif",
    ]) {
      check(!auditText.includes(marker), `brand audit leaked token value ${marker}`);
    }
    const outboxRev1 = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'brand.revised' AND aggregate_id = ? ORDER BY stream_sequence",
      [rev1Id],
    );
    check(
      outboxRev1.length === 1 &&
        outboxRev1[0]?.trace === rev1Trace &&
        Number(outboxRev1[0]?.stream_sequence) === 1 &&
        (parseJson(outboxRev1[0]?.payload) as Record<string, unknown>).revisionId === rev1Id,
      "brand.revised outbox mismatch",
    );
    const outboxPublish = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'brand.published' AND aggregate_id = ? ORDER BY stream_sequence",
      [rev5Body.revisionId],
    );
    check(
      outboxPublish.length === 1 &&
        outboxPublish[0]?.trace === publishTrace &&
        Number(outboxPublish[0]?.stream_sequence) === 2 &&
        (parseJson(outboxPublish[0]?.payload) as Record<string, unknown>).revisionId ===
          rev5Body.revisionId,
      "brand.published outbox mismatch",
    );
    const dbRows = await inspector.query<{
      id: string;
      state: string;
      resolved_tokens: unknown;
      issues: unknown;
    }>(
      "SELECT id, state, resolved_tokens, issues FROM brand_revision ORDER BY created_at ASC, id ASC",
    );
    const rowRev1 = dbRows.find((row) => row.id === rev1Id);
    const rowRev4 = dbRows.find((row) => row.id === rev4.revisionId);
    const rowRev5 = dbRows.find((row) => row.id === rev5Body.revisionId);
    check(
      dbRows.length === 5 &&
        rowRev1?.state === "draft" &&
        (parseJson(rowRev1.resolved_tokens) as Record<string, unknown>)["button.background"] ===
          "#2563eb" &&
        rowRev4?.state === "draft" &&
        (parseJson(rowRev4.resolved_tokens) as Record<string, unknown>)["button.background"] ===
          "#16a34a" &&
        rowRev5?.state === "superseded" &&
        Array.isArray(parseJson(rowRev5.issues)) &&
        (parseJson(rowRev5.issues) as Array<{ code: string }>).some(
          (issue) => issue.code === "missing_font",
        ),
      "persisted brand revision DB rows mismatch",
    );
    const fontIcons = await inspector.query<{ fonts: number | string; icons: number | string }>(
      "SELECT (SELECT COUNT(*) FROM font_face) AS fonts, (SELECT COUNT(*) FROM icon) AS icons",
    );
    check(
      Number(fontIcons[0]?.fonts) === 0 && Number(fontIcons[0]?.icons) === 0,
      "font/icon tables should be empty before M44.B",
    );
    pass(
      `M44.A ${dialect}: brand audit/outbox traces match and sanitize token values; frozen revision rows persisted`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedBrand = brandRevisionListResponseSchema.parse(
      (await req(base, "/api/v1/brand", { cookie: ownerCookie })).json,
    );
    const reloadedPublic = brandPreviewResponseSchema.parse(
      (await req(base, "/api/v1/public/brand")).json,
    );
    const reloadedRev1 = brandPreviewResponseSchema.parse(
      (await req(base, `/api/v1/brand/revisions/${rev1Id}/preview`, { cookie: ownerCookie })).json,
    );
    check(
      reloadedBrand.published?.id === rev2.revisionId &&
        reloadedBrand.latest?.id === rev5Body.revisionId &&
        reloadedPublic.revision.id === rev2.revisionId &&
        reloadedPublic.logo?.versionId === logoVersionId &&
        reloadedRev1.revision.resolvedTokens["color.accent"] === "#2563eb",
      "brand revisions/public projection did not persist after server restart",
    );
    pass(
      `M44.A ${dialect}: brand revisions, published pointer, frozen history and logo reference persisted after reload`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

await storage.ensureBucket();
try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M44.A checks passed\n");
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
