#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  preferenceUpdateResponseSchema,
  shortLinkCreateResponseSchema,
  shortLinkListResponseSchema,
  shortLinkQrResponseSchema,
  shortLinkResponseSchema,
  shortLinkScanTestResponseSchema,
  shortLinkUpdateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M43A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
function parseJson(value: unknown): Record<string, unknown> {
  return typeof value === "string"
    ? (JSON.parse(value) as Record<string, unknown>)
    : ((value ?? {}) as Record<string, unknown>);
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
  const convert = (sqlText: string) => {
    let index = 0;
    return sqlText.replaceAll("?", () => `$${++index}`);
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
    if (child.exitCode !== null) throw new Error(`server exited: ${stderr.slice(0, 400)}`);
    try {
      const probe = await fetch(`${baseUrl}/live`, { signal: AbortSignal.timeout(500) });
      if (probe.status === 200) {
        live = true;
        break;
      }
    } catch {
      // starting
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(live, `server not live: ${stderr.slice(0, 400)}`);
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
async function visitorCookie(
  baseUrl: string,
  dialect: string,
  name: string,
): Promise<{ cookie: string; response: Response }> {
  const prefs = await req(baseUrl, "/api/v1/preferences");
  check(prefs.status === 200, `${dialect} ${name} preferences failed: ${prefs.text}`);
  const cookie = cookieHeader(prefs.response);
  check(cookie.includes("pref_subject="), `${dialect} ${name} pref cookie missing`);
  return { cookie, response: prefs.response };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m43a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m43a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m43a_${process.pid}`;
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
  const claimToken = `m43a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m43a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const ownerEmail = `owner-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const signIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(signIn.response);

    const receptionistSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `reception-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Link Access",
      },
    });
    check(receptionistSignUp.status === 200, "receptionist signup failed");
    const receptionistCookie = cookieHeader(receptionistSignUp.response);

    const linksPage = await req(base, "/admin/links");
    check(
      linksPage.status === 200 && linksPage.text.includes("Tracking links and QR codes"),
      `tracking links admin page missing: ${linksPage.status}`,
    );
    const homePage = await req(base, "/");
    check(homePage.status === 200 && homePage.text.includes("/admin/links"), "link nav missing");
    const ownerRules = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM policy_rule r JOIN policy_role ro ON ro.id = r.role_id WHERE ro.name = 'owner' AND r.ability = 'links.manage'",
    );
    check(Number(ownerRules[0]?.count) === 1, "owner links.manage rule missing");

    // Authorization, target validation, loop/reserved and personal campaign rejection.
    expectError(await req(base, "/api/v1/links"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/links", { cookie: receptionistCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: receptionistCookie,
        body: { slug: "menu", target: "/catalog", utm: {} },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          slug: "bad-personal",
          target: "/catalog",
          utm: { email: "guest@example.test" },
        },
      }),
      400,
      "LINK_INVALID_UTM",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: { slug: "bad-phone", target: "/catalog", utm: { utm_source: "15550100100" } },
      }),
      400,
      "LINK_INVALID_UTM",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: { slug: "bad-email", target: "/catalog", utm: { utm_source: "guest@example.test" } },
      }),
      400,
      "LINK_INVALID_UTM",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: { slug: "bad-loop", target: "/r/menu", utm: {} },
      }),
      400,
      "LINK_REDIRECT_LOOP",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: { slug: "bad-reserved", target: "/admin/site", utm: {} },
      }),
      400,
      "LINK_RESERVED_PATH",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: { slug: "bad-abs", target: "https://evil.example/landing", utm: {} },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: { slug: "Bad/Slug", target: "/catalog", utm: {} },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: { slug: "already-past", target: "/catalog", utm: {}, expiresAt: Date.now() - 1000 },
      }),
      400,
      "INVALID_REQUEST",
    );
    const linksAfterInvalid = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM short_link",
    );
    check(Number(linksAfterInvalid[0]?.count) === 0, "invalid links left rows behind");
    pass(
      `M43.A ${dialect}: links.manage authorization and target/UTM/loop/reserved validation rejected invalid writes`,
    );

    // Create a stable printed link; duplicate slug conflicts.
    const createMenu = await req(base, "/api/v1/links", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        slug: "Menu",
        target: "/catalog",
        utm: { utm_source: "qr", utm_medium: "print", utm_campaign: "winter" },
      },
    });
    check(createMenu.status === 201, `menu link create failed: ${createMenu.text}`);
    const menu = shortLinkCreateResponseSchema.parse(createMenu.json);
    check(
      menu.url === `${base}/r/menu` &&
        menu.link.slug === "menu" &&
        menu.link.target === "/catalog" &&
        menu.link.utm.utm_source === "qr" &&
        menu.link.utm.utm_medium === "print" &&
        menu.link.utm.utm_campaign === "winter" &&
        menu.link.expiresAt === null &&
        menu.link.enabled === true &&
        menu.link.revision === 1 &&
        menu.qr.linkId === menu.linkId &&
        menu.qr.format === "svg" &&
        menu.qr.version === 1,
      `menu link mismatch: ${JSON.stringify(menu)}`,
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: { slug: "menu", target: "/business", utm: {} },
      }),
      409,
      "LINK_SLUG_CONFLICT",
    );
    const linkRows = await inspector.query<{ slug: string; target: string; enabled: unknown }>(
      "SELECT slug, target, enabled FROM short_link",
    );
    check(
      linkRows.length === 1 && linkRows[0]?.slug === "menu" && linkRows[0]?.target === "/catalog",
      "created link not persisted",
    );
    const qrRows = await inspector.query<{ format: string; version: number | string }>(
      "SELECT format, version FROM short_link_qr WHERE link_id = ?",
      [menu.linkId],
    );
    check(
      qrRows.length === 1 && qrRows[0]?.format === "svg" && Number(qrRows[0]?.version) === 1,
      "QR record missing after create",
    );

    const list = shortLinkListResponseSchema.parse(
      (await req(base, "/api/v1/links", { cookie: ownerCookie })).json,
    );
    check(
      list.links.length === 1 &&
        list.links[0]?.link.id === menu.linkId &&
        list.links[0]?.path === "/r/menu" &&
        list.links[0]?.plainText === `${base}/r/menu` &&
        list.links[0]?.destination === "/catalog" &&
        list.links[0]?.finalUrl === "/catalog?utm_source=qr&utm_medium=print&utm_campaign=winter" &&
        list.links[0]?.status === "active" &&
        list.links[0]?.touchCount === 0 &&
        list.links[0]?.printWarning !== null,
      `link view list mismatch: ${JSON.stringify(list)}`,
    );
    const qrJson = shortLinkQrResponseSchema.parse(
      (await req(base, `/api/v1/links/${menu.linkId}/qr`, { cookie: ownerCookie })).json,
    );
    check(
      qrJson.payload === `${base}/r/menu` &&
        qrJson.qr.id === menu.qr.id &&
        qrJson.qr.version === 1 &&
        qrJson.svg.includes("<svg") &&
        qrJson.svg.includes("xmlns"),
      "printable QR payload or SVG mismatch",
    );
    const qrSvg = await req(base, `/api/v1/links/${menu.linkId}/qr.svg`, {
      cookie: ownerCookie,
    });
    check(
      qrSvg.status === 200 &&
        (qrSvg.response.headers.get("content-type") ?? "").startsWith("image/svg+xml") &&
        qrSvg.text.includes("<svg"),
      "QR SVG endpoint mismatch",
    );
    expectError(
      await req(base, `/api/v1/links/${menu.linkId}/qr.svg`, { cookie: receptionistCookie }),
      403,
      "FORBIDDEN",
    );
    const scanTestBefore = shortLinkScanTestResponseSchema.parse(
      (
        await req(base, `/api/v1/links/${menu.linkId}/scan-test`, {
          method: "POST",
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      scanTestBefore.status === "active" &&
        scanTestBefore.redirectable === true &&
        scanTestBefore.destination ===
          "/catalog?utm_source=qr&utm_medium=print&utm_campaign=winter" &&
        scanTestBefore.qrPayload === `${base}/r/menu`,
      "scan test before edit mismatch",
    );
    pass(
      `M43.A ${dialect}: stable short URL, printable SVG QR, plain text link and initial scan test verified`,
    );

    // Consent-gated touch counting: granted visitors record once per day; denied or absent consent stores no touch.
    const visitorA = await visitorCookie(base, dialect, "visitorA");
    const grantA = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: visitorA.cookie,
      body: { channel: "web", choice: "granted", policyVersion: 1 },
    });
    check(grantA.status === 200, `visitorA grant failed: ${grantA.text}`);
    preferenceUpdateResponseSchema.parse(grantA.json);
    const scanA1 = await req(base, "/r/menu", { cookie: visitorA.cookie });
    const expectedMenuFinal = "/catalog?utm_source=qr&utm_medium=print&utm_campaign=winter";
    check(
      scanA1.status === 302 &&
        scanA1.response.headers.get("location") === expectedMenuFinal &&
        scanA1.response.headers.get("cache-control") === "no-store",
      `first scan redirect mismatch: ${scanA1.status} ${JSON.stringify([...scanA1.response.headers])}`,
    );
    const touchesAfterA1 = await inspector.query<{
      id: string;
      link_id: string;
      visit_key: string;
      source_key: string;
      occurred_at: number | string;
    }>("SELECT id, link_id, visit_key, source_key, occurred_at FROM short_link_touch");
    check(
      touchesAfterA1.length === 1 &&
        touchesAfterA1[0]?.link_id === menu.linkId &&
        touchesAfterA1[0]?.visit_key.startsWith("vh_") &&
        !touchesAfterA1[0]?.visit_key.includes("visitor:") &&
        touchesAfterA1[0]?.source_key.startsWith(`${menu.linkId}:vh_`) &&
        Number(touchesAfterA1[0]?.occurred_at) > 0,
      `allowed touch row mismatch: ${JSON.stringify(touchesAfterA1)}`,
    );
    const firstTouchId = touchesAfterA1[0]?.id ?? "";
    const followedRows = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'link.followed' ORDER BY occurred_at, id",
    );
    const parsePayload = (row: { payload: unknown }) => parseJson(row.payload);
    check(
      followedRows.length === 1 &&
        parsePayload(followedRows[0] ?? { payload: null }).linkId === menu.linkId &&
        parsePayload(followedRows[0] ?? { payload: null }).touchId === firstTouchId &&
        followedRows[0]?.trace === scanA1.response.headers.get("x-trace-id") &&
        Number(followedRows[0]?.stream_sequence) === 1,
      `link.followed outbox mismatch: ${JSON.stringify(followedRows)}`,
    );
    const scanAReplay = await req(base, "/r/menu", { cookie: visitorA.cookie });
    check(
      scanAReplay.status === 302 &&
        scanAReplay.response.headers.get("location") === expectedMenuFinal,
      "replay scan did not redirect",
    );
    const touchesAfterReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM short_link_touch",
    );
    const followedAfterReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'link.followed'",
    );
    check(
      Number(touchesAfterReplay[0]?.count) === 1 && Number(followedAfterReplay[0]?.count) === 1,
      "same-day replay duplicated touch or event",
    );
    const scanNoCookie = await req(base, "/r/menu");
    check(
      scanNoCookie.status === 302 &&
        scanNoCookie.response.headers.get("location") === expectedMenuFinal &&
        scanNoCookie.response.headers.get("set-cookie") === null,
      "anonymous scan should redirect without setting tracking cookie",
    );
    const visitorB = await visitorCookie(base, dialect, "visitorB");
    const denyB = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: visitorB.cookie,
      body: { channel: "web", choice: "denied", policyVersion: 1 },
    });
    check(denyB.status === 200, `visitorB deny failed: ${denyB.text}`);
    preferenceUpdateResponseSchema.parse(denyB.json);
    const scanB = await req(base, "/r/menu", { cookie: visitorB.cookie });
    check(
      scanB.status === 302 && scanB.response.headers.get("location") === expectedMenuFinal,
      "denied visitor did not reach destination",
    );
    const touchesAfterDenied = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM short_link_touch",
    );
    const followedAfterDenied = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'link.followed'",
    );
    check(
      Number(touchesAfterDenied[0]?.count) === 1 &&
        Number(followedAfterDenied[0]?.count) === 1 &&
        scanNoCookie.response.headers.get("set-cookie") === null,
      "declined/anonymous visits stored a touch or event",
    );
    pass(
      `M43.A ${dialect}: granted scan stored one deduplicated touch/event with trace, declined and anonymous scans redirected with no stored touch`,
    );

    // Destination edit keeps the same printed QR/short URL and warns about existing print.
    const updateDestination = await req(base, `/api/v1/links/${menu.linkId}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        target: "/business",
        utm: { utm_source: "qr", utm_medium: "menu", utm_campaign: "spring" },
      },
    });
    check(updateDestination.status === 200, `destination update failed: ${updateDestination.text}`);
    const updatedMenu = shortLinkUpdateResponseSchema.parse(updateDestination.json);
    const expectedMenuEdited = "/business?utm_source=qr&utm_medium=menu&utm_campaign=spring";
    check(
      updatedMenu.changed.includes("target") &&
        updatedMenu.changed.includes("utm") &&
        updatedMenu.warning !== null &&
        updatedMenu.warning.includes("printed") &&
        updatedMenu.link.link.target === "/business" &&
        updatedMenu.link.link.revision === 2 &&
        updatedMenu.link.url === `${base}/r/menu` &&
        updatedMenu.link.path === "/r/menu" &&
        updatedMenu.link.destination === "/business" &&
        updatedMenu.link.finalUrl === expectedMenuEdited &&
        updatedMenu.link.status === "active" &&
        updatedMenu.link.qr.id === menu.qr.id &&
        updatedMenu.link.qr.version === 1,
      `updated link destination mismatch: ${JSON.stringify(updatedMenu)}`,
    );
    const updateAudit = await inspector.query<{ change: unknown; trace: string }>(
      "SELECT change, trace FROM audit WHERE action = 'link.updated' ORDER BY at DESC, id DESC LIMIT 1",
    );
    check(
      updateAudit.length === 1 &&
        parseJson(updateAudit[0]?.change).revision === 2 &&
        parseJson(updateAudit[0]?.change).destinationChanged === true &&
        Array.isArray(parseJson(updateAudit[0]?.change).changedFields) &&
        (parseJson(updateAudit[0]?.change).changedFields as unknown[]).includes("target"),
      `link.updated audit mismatch: ${JSON.stringify(updateAudit)}`,
    );
    const scanAAfterEdit = await req(base, "/r/menu", { cookie: visitorA.cookie });
    check(
      scanAAfterEdit.status === 302 &&
        scanAAfterEdit.response.headers.get("location") === expectedMenuEdited,
      "printed link did not resolve edited destination",
    );
    const visitorC = await visitorCookie(base, dialect, "visitorC");
    const grantC = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: visitorC.cookie,
      body: { channel: "web", choice: "granted", policyVersion: 1 },
    });
    check(grantC.status === 200, "visitorC grant failed");
    const scanC = await req(base, "/r/menu", { cookie: visitorC.cookie });
    check(
      scanC.status === 302 && scanC.response.headers.get("location") === expectedMenuEdited,
      "second granted visitor did not reach edited destination",
    );
    const touchRowsAfterC = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM short_link_touch",
    );
    const followedAfterC = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'link.followed'",
    );
    check(
      Number(touchRowsAfterC[0]?.count) === 2 && Number(followedAfterC[0]?.count) === 2,
      "second granted visitor did not add one touch/event",
    );
    const qrAfterEdit = shortLinkQrResponseSchema.parse(
      (await req(base, `/api/v1/links/${menu.linkId}/qr`, { cookie: ownerCookie })).json,
    );
    check(
      qrAfterEdit.qr.version === 1 &&
        qrAfterEdit.qr.id === menu.qr.id &&
        qrAfterEdit.payload === `${base}/r/menu`,
      "destination edit changed printed QR",
    );
    const scanTestAfter = shortLinkScanTestResponseSchema.parse(
      (
        await req(base, `/api/v1/links/${menu.linkId}/scan-test`, {
          method: "POST",
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      scanTestAfter.destination === expectedMenuEdited && scanTestAfter.redirectable === true,
      "scan test after edit mismatch",
    );
    pass(
      `M43.A ${dialect}: destination/UTM edit kept printed QR version 1 and short URL stable, warned about existing prints and updated scans at resolve time`,
    );

    // Disable and re-enable override any cached redirect; no-store keeps public resolution fresh.
    const disable = await req(base, `/api/v1/links/${menu.linkId}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: false },
    });
    check(disable.status === 200, `disable failed: ${disable.text}`);
    const disabledView = shortLinkUpdateResponseSchema.parse(disable.json);
    check(
      disabledView.changed.includes("enabled") &&
        disabledView.warning === null &&
        disabledView.link.status === "disabled" &&
        disabledView.link.link.enabled === false &&
        disabledView.link.link.revision === 3 &&
        disabledView.link.qr.id === menu.qr.id,
      `disable view mismatch: ${JSON.stringify(disabledView)}`,
    );
    const scanDisabled = await req(base, "/r/menu", { cookie: visitorA.cookie });
    check(
      scanDisabled.status === 410 &&
        scanDisabled.text.includes("disabled") &&
        scanDisabled.response.headers.get("cache-control") === "no-store",
      `disabled public response mismatch: ${scanDisabled.status} ${scanDisabled.text}`,
    );
    const touchesAfterDisabled = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM short_link_touch",
    );
    check(Number(touchesAfterDisabled[0]?.count) === 2, "disabled link recorded touch");
    const enable = await req(base, `/api/v1/links/${menu.linkId}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: true },
    });
    check(enable.status === 200, `enable failed: ${enable.text}`);
    const enabledView = shortLinkUpdateResponseSchema.parse(enable.json);
    check(
      enabledView.link.status === "active" &&
        enabledView.link.link.enabled === true &&
        enabledView.link.link.revision === 4 &&
        enabledView.changed.includes("enabled") &&
        enabledView.warning === null,
      `enable view mismatch: ${JSON.stringify(enabledView)}`,
    );
    const scanEnabled = await req(base, "/r/menu", { cookie: visitorA.cookie });
    check(
      scanEnabled.status === 302 &&
        scanEnabled.response.headers.get("location") === expectedMenuEdited,
      "re-enabled link did not redirect",
    );
    expectError(
      await req(base, `/api/v1/links/${menu.linkId}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { target: "/r/loop" },
      }),
      400,
      "LINK_REDIRECT_LOOP",
    );
    expectError(
      await req(base, `/api/v1/links/${menu.linkId}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { target: "/api/v1/private" },
      }),
      400,
      "LINK_RESERVED_PATH",
    );
    expectError(
      await req(base, `/api/v1/links/${menu.linkId}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { expiresAt: Date.now() - 100 },
      }),
      400,
      "INVALID_REQUEST",
    );
    const noOp = shortLinkUpdateResponseSchema.parse(
      (
        await req(base, `/api/v1/links/${menu.linkId}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { target: "/business" },
        })
      ).json,
    );
    check(
      noOp.changed.length === 0 && noOp.warning === null && noOp.link.link.revision === 4,
      "no-op link update changed revision",
    );
    pass(
      `M43.A ${dialect}: disable/re-enable overrode redirects, invalid updates failed atomically and no-op updates left revision unchanged`,
    );

    // Expiry is explicit and updated destination/expiry takes effect at scan time.
    const expiring = await req(base, "/api/v1/links", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        slug: "flyer",
        target: "/catalog",
        utm: { utm_source: "flyer" },
        expiresAt: Date.now() + 1800,
      },
    });
    check(expiring.status === 201, `expiring link create failed: ${expiring.text}`);
    const flyer = shortLinkCreateResponseSchema.parse(expiring.json);
    check(
      flyer.link.expiresAt !== null && flyer.link.expiresAt > Date.now(),
      "flyer expiry not stored",
    );
    const scanFlyerBefore = await req(base, "/r/flyer");
    check(
      scanFlyerBefore.status === 302 &&
        scanFlyerBefore.response.headers.get("location") === "/catalog?utm_source=flyer",
      `flyer before expiry mismatch: ${scanFlyerBefore.status} ${scanFlyerBefore.text}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 2100));
    const scanFlyerExpired = await req(base, "/r/flyer", { cookie: visitorA.cookie });
    check(
      scanFlyerExpired.status === 410 &&
        scanFlyerExpired.text.includes("expired") &&
        scanFlyerExpired.response.headers.get("cache-control") === "no-store",
      `expired flyer response mismatch: ${scanFlyerExpired.status} ${scanFlyerExpired.text}`,
    );
    const flyerTouches = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM short_link_touch WHERE link_id = ?",
      [flyer.linkId],
    );
    check(Number(flyerTouches[0]?.count) === 0, "expired link recorded touch");
    const expiredDetail = shortLinkResponseSchema.parse(
      (await req(base, `/api/v1/links/${flyer.linkId}`, { cookie: ownerCookie })).json,
    );
    check(
      expiredDetail.link.status === "expired" &&
        expiredDetail.link.link.expiresAt === flyer.link.expiresAt &&
        expiredDetail.link.qr.version === 1,
      "expired link listing mismatch",
    );
    const expiredScanTest = shortLinkScanTestResponseSchema.parse(
      (
        await req(base, `/api/v1/links/${flyer.linkId}/scan-test`, {
          method: "POST",
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      expiredScanTest.status === "expired" &&
        expiredScanTest.redirectable === false &&
        expiredScanTest.message.includes("expired"),
      "expired scan test mismatch",
    );
    const extendFlyer = await req(base, `/api/v1/links/${flyer.linkId}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { expiresAt: null },
    });
    check(extendFlyer.status === 200, `flyer expiry extension failed: ${extendFlyer.text}`);
    const extendedFlyer = shortLinkUpdateResponseSchema.parse(extendFlyer.json);
    check(
      extendedFlyer.changed.includes("expiresAt") &&
        extendedFlyer.warning === null &&
        extendedFlyer.link.status === "active" &&
        extendedFlyer.link.link.expiresAt === null &&
        extendedFlyer.link.link.revision === 2 &&
        extendedFlyer.link.qr.version === 1,
      `extended flyer mismatch: ${JSON.stringify(extendedFlyer)}`,
    );
    const scanFlyerAgain = await req(base, "/r/flyer");
    check(
      scanFlyerAgain.status === 302 &&
        scanFlyerAgain.response.headers.get("location") === "/catalog?utm_source=flyer",
      "extended flyer did not redirect",
    );
    expectError(
      await req(base, "/api/v1/links/unknown-link", { cookie: ownerCookie }),
      404,
      "LINK_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/links/unknown-link", {
        method: "PUT",
        cookie: ownerCookie,
        body: { enabled: false },
      }),
      404,
      "LINK_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/links/unknown-link/qr", { cookie: ownerCookie }),
      404,
      "LINK_NOT_FOUND",
    );
    const missingPublic = await req(base, "/r/missing-link");
    check(
      missingPublic.status === 404 &&
        missingPublic.text.includes("Short link not found") &&
        missingPublic.response.headers.get("cache-control") === "no-store",
      `missing public link mismatch: ${missingPublic.status}`,
    );
    pass(
      `M43.A ${dialect}: expired short links show explicit 410/status, expiry extension restores redirects and missing links stay 404`,
    );

    // DB/audit/outbox invariants, redaction and schema level 40.
    const totals = await inspector.query<{
      links: number | string;
      qrs: number | string;
      touches: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM short_link) AS links, (SELECT COUNT(*) FROM short_link_qr) AS qrs, (SELECT COUNT(*) FROM short_link_touch) AS touches",
    );
    check(
      Number(totals[0]?.links) === 2 &&
        Number(totals[0]?.qrs) === 2 &&
        Number(totals[0]?.touches) === 2,
      `short link totals mismatch: ${JSON.stringify(totals)}`,
    );
    const auditCounts = await inspector.query<{ action: string; count: number | string }>(
      "SELECT action, COUNT(*) AS count FROM audit WHERE action LIKE 'link.%' GROUP BY action ORDER BY action",
    );
    const auditMap = new Map(auditCounts.map((row) => [row.action, Number(row.count)]));
    check(
      auditMap.get("link.created") === 2 &&
        auditMap.get("link.updated") === 4 &&
        auditMap.get("link.followed") === 2,
      `link audit counts mismatch: ${JSON.stringify(auditCounts)}`,
    );
    const followedCount = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'link.followed'",
    );
    check(Number(followedCount[0]?.count) === 2, "link.followed outbox count mismatch");
    const linkAudits = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'link.%'",
    );
    const outboxRows = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'link.followed'",
    );
    const auditText = linkAudits
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    const outboxText = outboxRows.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    check(
      !auditText.includes("visitor:") &&
        !auditText.includes("pref_subject") &&
        !auditText.includes("15550100100") &&
        !auditText.includes("guest@example.test") &&
        !auditText.includes("winter") &&
        !auditText.includes("spring") &&
        !outboxText.includes("visitor:") &&
        !outboxText.includes("vh_"),
      `link audit/outbox leaked personal or visit data: ${auditText} ${outboxText}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 55, "schema level 55 not recorded");
    pass(
      `M43.A ${dialect}: links/QRs/touches/audit/outbox counts, redaction and schema 55 verified`,
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedMenu = await req(base, "/r/menu", { cookie: visitorA.cookie });
    const reloadedFlyer = await req(base, "/r/flyer");
    const reloadedLinks = shortLinkListResponseSchema.parse(
      (await req(base, "/api/v1/links", { cookie: ownerCookie })).json,
    );
    const reloadedQr = shortLinkQrResponseSchema.parse(
      (await req(base, `/api/v1/links/${menu.linkId}/qr`, { cookie: ownerCookie })).json,
    );
    const reloadedTouches = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM short_link_touch",
    );
    check(
      reloadedMenu.status === 302 &&
        reloadedMenu.response.headers.get("location") === expectedMenuEdited &&
        reloadedFlyer.status === 302 &&
        reloadedFlyer.response.headers.get("location") === "/catalog?utm_source=flyer" &&
        reloadedLinks.links.length === 2 &&
        reloadedLinks.links.find((view) => view.link.id === menu.linkId)?.touchCount === 2 &&
        reloadedLinks.links.find((view) => view.link.id === menu.linkId)?.link.target ===
          "/business" &&
        reloadedQr.qr.version === 1 &&
        reloadedQr.payload === `http://127.0.0.1:${port}/r/menu` &&
        Number(reloadedTouches[0]?.count) === 2,
      "short link state did not persist after restart",
    );
    pass(
      `M43.A ${dialect}: edited destination, expiry extension, QR version and touch count persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M43.A checks passed\n");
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
