#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  preferenceUpdateResponseSchema,
  setupDomainChallengeSchema,
  setupDomainVerifyResponseSchema,
  shortLinkCreateResponseSchema,
  shortLinkDomainListResponseSchema,
  shortLinkListResponseSchema,
  shortLinkQrResponseSchema,
  shortLinkScanTestResponseSchema,
  shortLinkUpdateResponseSchema,
  shortLinkUtmPresetDeleteResponseSchema,
  shortLinkUtmPresetListResponseSchema,
  shortLinkUtmPresetResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M43B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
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
async function binaryReq(
  baseUrl: string,
  path: string,
  options: { cookie?: string; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { origin: baseUrl, ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}${path}`, { headers, redirect: "manual" });
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { status: response.status, response, bytes };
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
function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
  check(bytes.length > 24, "PNG export too short");
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (const [index, expected] of signature.entries()) {
    check(bytes[index] === expected, `PNG signature mismatch at ${index}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  check(width > 0 && height > 0, "PNG dimensions missing");
  return { width, height };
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
async function verifyBrandedDomain(
  baseUrl: string,
  cookie: string,
  hostname: string,
): Promise<void> {
  const challengeResponse = await req(baseUrl, "/api/v1/setup/domains/challenge", {
    method: "POST",
    cookie,
    body: { hostname },
  });
  check(challengeResponse.status === 200, `domain challenge failed: ${challengeResponse.text}`);
  const challenge = setupDomainChallengeSchema.parse(challengeResponse.json);
  check(
    challenge.hostname === hostname && challenge.recordValue.startsWith("sbp-domain-verify="),
    `domain challenge mismatch: ${JSON.stringify(challenge)}`,
  );
  const verifyResponse = await req(baseUrl, "/api/v1/setup/domains/verify", {
    method: "POST",
    cookie,
    body: { hostname, recordValue: challenge.recordValue },
  });
  check(verifyResponse.status === 200, `domain verify failed: ${verifyResponse.text}`);
  const verified = setupDomainVerifyResponseSchema.parse(verifyResponse.json);
  check(
    verified.domain.hostname === hostname && verified.address === `https://${hostname}`,
    `domain verify response mismatch: ${JSON.stringify(verified)}`,
  );
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m43b-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m43b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m43b_${process.pid}`;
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
  const claimToken = `m43b-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m43b-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const linksPage = await req(base, "/admin/links");
    check(
      linksPage.status === 200 &&
        linksPage.text.includes("Tracking links and QR codes") &&
        linksPage.text.includes("UTM presets") &&
        linksPage.text.includes("lossless QR export"),
      `tracking links admin page missing new sections: ${linksPage.status}`,
    );
    const ownerEmail = `owner-m43b-${dialect}@example.test`;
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
    const receptionistSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `reception-m43b-${dialect}@example.test`,
        password: PASSWORD,
        name: "No Link Access",
      },
    });
    check(receptionistSignUp.status === 200, "receptionist signup failed");
    const receptionistCookie = cookieHeader(receptionistSignUp.response);

    const qrHost = `qr-${dialect}.cafe.test`;
    const menuHost = `menu-${dialect}.cafe.test`;
    const unverifiedHost = `unverified-${dialect}.cafe.test`;
    await verifyBrandedDomain(base, ownerCookie, qrHost);
    await verifyBrandedDomain(base, ownerCookie, menuHost);

    // Branded domains and UTM preset authorization/CRUD.
    expectError(await req(base, "/api/v1/links/domains"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/links/domains", { cookie: receptionistCookie }),
      403,
      "FORBIDDEN",
    );
    const domainsList = shortLinkDomainListResponseSchema.parse(
      (await req(base, "/api/v1/links/domains", { cookie: ownerCookie })).json,
    );
    check(
      domainsList.domains.length === 2 &&
        domainsList.domains[0] === menuHost &&
        domainsList.domains[1] === qrHost,
      `verified domains list mismatch: ${JSON.stringify(domainsList)}`,
    );
    expectError(await req(base, "/api/v1/links/utm-presets"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/links/utm-presets", { cookie: receptionistCookie }),
      403,
      "FORBIDDEN",
    );
    const initialPresets = shortLinkUtmPresetListResponseSchema.parse(
      (await req(base, "/api/v1/links/utm-presets", { cookie: ownerCookie })).json,
    );
    check(initialPresets.presets.length === 0, "presets should start empty");
    expectError(
      await req(base, "/api/v1/links/utm-presets", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "Empty", utm: {} },
      }),
      400,
      "LINK_INVALID_UTM",
    );
    expectError(
      await req(base, "/api/v1/links/utm-presets", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "Bad key", utm: { email: "guest@example.test" } },
      }),
      400,
      "LINK_INVALID_UTM",
    );
    expectError(
      await req(base, "/api/v1/links/utm-presets", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "Phone", utm: { utm_source: "15550100100" } },
      }),
      400,
      "LINK_INVALID_UTM",
    );
    expectError(
      await req(base, "/api/v1/links/utm-presets", {
        method: "POST",
        cookie: ownerCookie,
        body: { utm: { utm_source: "qr" } },
      }),
      400,
      "INVALID_REQUEST",
    );
    const winterResponse = await req(base, "/api/v1/links/utm-presets", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        label: "Winter print",
        utm: { utm_campaign: "winter", utm_medium: "print", utm_source: "qr" },
      },
    });
    check(winterResponse.status === 201, `winter preset create failed: ${winterResponse.text}`);
    const winter = shortLinkUtmPresetResponseSchema.parse(winterResponse.json).preset;
    check(
      winter.id.length > 0 &&
        winter.label === "Winter print" &&
        winter.utm.utm_source === "qr" &&
        winter.utm.utm_medium === "print" &&
        winter.utm.utm_campaign === "winter" &&
        Object.keys(winter.utm).length === 3 &&
        winter.revision === 1,
      `winter preset mismatch: ${JSON.stringify(winter)}`,
    );
    expectError(
      await req(base, "/api/v1/links/utm-presets", {
        method: "POST",
        cookie: ownerCookie,
        body: { label: "winter print", utm: { utm_source: "qr" } },
      }),
      409,
      "LINK_UTM_PRESET_CONFLICT",
    );
    const spring = shortLinkUtmPresetResponseSchema.parse(
      (
        await req(base, "/api/v1/links/utm-presets", {
          method: "POST",
          cookie: ownerCookie,
          body: { label: "Spring menu", utm: { utm_source: "menu", utm_medium: "print" } },
        })
      ).json,
    ).preset;
    const springUpdated = shortLinkUtmPresetResponseSchema.parse(
      (
        await req(base, `/api/v1/links/utm-presets/${spring.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: {
            label: "Spring board",
            utm: { utm_source: "menu", utm_medium: "print", utm_content: "board" },
          },
        })
      ).json,
    ).preset;
    check(
      springUpdated.label === "Spring board" &&
        springUpdated.utm.utm_content === "board" &&
        springUpdated.revision === 2,
      `spring preset update mismatch: ${JSON.stringify(springUpdated)}`,
    );
    const springNoop = shortLinkUtmPresetResponseSchema.parse(
      (
        await req(base, `/api/v1/links/utm-presets/${spring.id}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: {
            label: "Spring board",
            utm: { utm_source: "menu", utm_medium: "print", utm_content: "board" },
          },
        })
      ).json,
    ).preset;
    check(springNoop.revision === 2, "no-op preset update bumped revision");
    expectError(
      await req(base, `/api/v1/links/utm-presets/${spring.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { label: "Winter print" },
      }),
      409,
      "LINK_UTM_PRESET_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/links/utm-presets/missing-preset", {
        method: "PUT",
        cookie: ownerCookie,
        body: { label: "Nope" },
      }),
      404,
      "LINK_UTM_PRESET_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/links/utm-presets/${spring.id}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { utm: { utm_source: "15550100100" } },
      }),
      400,
      "LINK_INVALID_UTM",
    );
    const springDelete = await req(base, `/api/v1/links/utm-presets/${spring.id}`, {
      method: "DELETE",
      cookie: ownerCookie,
    });
    check(
      springDelete.status === 200 &&
        shortLinkUtmPresetDeleteResponseSchema.parse(springDelete.json).deleted === true,
      `spring preset delete failed: ${springDelete.text}`,
    );
    expectError(
      await req(base, `/api/v1/links/utm-presets/${spring.id}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      404,
      "LINK_UTM_PRESET_NOT_FOUND",
    );
    const finalPresets = shortLinkUtmPresetListResponseSchema.parse(
      (await req(base, "/api/v1/links/utm-presets", { cookie: ownerCookie })).json,
    );
    check(
      finalPresets.presets.length === 1 && finalPresets.presets[0]?.id === winter.id,
      "preset list after delete mismatch",
    );
    pass(
      `M43.B ${dialect}: verified branded domains listed and UTM presets validated, scoped, created, updated, conflict-checked and deleted`,
    );

    // Branded link creation with preset application and default link.
    expectError(await req(base, "/api/v1/links"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: receptionistCookie,
        body: { slug: "blocked", target: "/catalog" },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          slug: "both-utm",
          target: "/catalog",
          utm: { utm_source: "qr" },
          utmPresetId: winter.id,
        },
      }),
      400,
      "LINK_INVALID_UTM",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          slug: "unverified-domain",
          target: "/catalog",
          domain: unverifiedHost,
        },
      }),
      400,
      "LINK_DOMAIN_UNVERIFIED",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          slug: "malformed-domain",
          target: "/catalog",
          domain: `https://${qrHost}/path`,
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/links", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          slug: "missing-preset",
          target: "/catalog",
          utmPresetId: "missing-preset",
        },
      }),
      404,
      "LINK_UTM_PRESET_NOT_FOUND",
    );
    const brandedResponse = await req(base, "/api/v1/links", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        slug: "branded-menu",
        domain: qrHost.toUpperCase(),
        target: "/catalog",
        utmPresetId: winter.id,
      },
    });
    check(brandedResponse.status === 201, `branded link create failed: ${brandedResponse.text}`);
    const branded = shortLinkCreateResponseSchema.parse(brandedResponse.json);
    const brandedUrl = `https://${qrHost}/r/branded-menu`;
    check(
      branded.url === brandedUrl &&
        branded.link.domain === qrHost &&
        branded.link.utm.utm_source === "qr" &&
        branded.link.utm.utm_medium === "print" &&
        branded.link.utm.utm_campaign === "winter" &&
        branded.link.revision === 1 &&
        branded.qr.version === 1 &&
        branded.qr.format === "svg",
      `branded link mismatch: ${JSON.stringify(branded)}`,
    );
    const plainResponse = await req(base, "/api/v1/links", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        slug: "plain-menu",
        target: "/catalog",
        utm: { utm_source: "plain", utm_medium: "print" },
      },
    });
    check(plainResponse.status === 201, `plain link create failed: ${plainResponse.text}`);
    const plain = shortLinkCreateResponseSchema.parse(plainResponse.json);
    const plainUrl = `${base}/r/plain-menu`;
    check(
      plain.url === plainUrl &&
        plain.link.domain === null &&
        plain.link.utm.utm_source === "plain" &&
        plain.link.utm.utm_medium === "print" &&
        plain.link.revision === 1,
      `plain link mismatch: ${JSON.stringify(plain)}`,
    );
    const linkRowsAfterCreate = await inspector.query<{
      slug: string;
      domain: string | null;
      utm: unknown;
    }>("SELECT slug, domain, utm FROM short_link ORDER BY slug");
    check(
      linkRowsAfterCreate.length === 2 &&
        linkRowsAfterCreate.find((row) => row.slug === "branded-menu")?.domain === qrHost &&
        linkRowsAfterCreate.find((row) => row.slug === "plain-menu")?.domain === null &&
        parseJson(linkRowsAfterCreate.find((row) => row.slug === "branded-menu")?.utm)
          .utm_campaign === "winter",
      `link rows after create mismatch: ${JSON.stringify(linkRowsAfterCreate)}`,
    );
    const list = shortLinkListResponseSchema.parse(
      (await req(base, "/api/v1/links", { cookie: ownerCookie })).json,
    );
    const brandedView = list.links.find((view) => view.link.id === branded.linkId);
    const plainView = list.links.find((view) => view.link.id === plain.linkId);
    check(
      list.links.length === 2 &&
        brandedView?.url === brandedUrl &&
        brandedView?.plainText === brandedUrl &&
        brandedView?.path === "/r/branded-menu" &&
        brandedView?.finalUrl === "/catalog?utm_source=qr&utm_medium=print&utm_campaign=winter" &&
        plainView?.url === plainUrl &&
        plainView?.finalUrl === "/catalog?utm_source=plain&utm_medium=print",
      `list view mismatch: ${JSON.stringify(list)}`,
    );
    const brandedQr = shortLinkQrResponseSchema.parse(
      (await req(base, `/api/v1/links/${branded.linkId}/qr`, { cookie: ownerCookie })).json,
    );
    check(
      brandedQr.payload === brandedUrl &&
        brandedQr.qr.id === branded.qr.id &&
        brandedQr.qr.version === 1 &&
        brandedQr.svg.includes("<svg"),
      "branded QR payload mismatch",
    );
    const brandedQrSvg = await req(base, `/api/v1/links/${branded.linkId}/qr.svg`, {
      cookie: ownerCookie,
    });
    check(
      brandedQrSvg.status === 200 &&
        (brandedQrSvg.response.headers.get("content-type") ?? "").startsWith("image/svg+xml") &&
        brandedQrSvg.text.includes("<svg"),
      "branded QR SVG endpoint mismatch",
    );
    const brandedScan = shortLinkScanTestResponseSchema.parse(
      (
        await req(base, `/api/v1/links/${branded.linkId}/scan-test`, {
          method: "POST",
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      brandedScan.status === "active" &&
        brandedScan.redirectable === true &&
        brandedScan.path === "/r/branded-menu" &&
        brandedScan.qrPayload === brandedUrl &&
        brandedScan.destination === "/catalog?utm_source=qr&utm_medium=print&utm_campaign=winter",
      `branded scan test mismatch: ${JSON.stringify(brandedScan)}`,
    );
    const scanBranded = await req(base, "/r/branded-menu", { headers: { host: qrHost } });
    const scanPlain = await req(base, "/r/plain-menu");
    check(
      scanBranded.status === 302 &&
        scanBranded.response.headers.get("location") ===
          "/catalog?utm_source=qr&utm_medium=print&utm_campaign=winter" &&
        scanBranded.response.headers.get("cache-control") === "no-store" &&
        scanPlain.status === 302 &&
        scanPlain.response.headers.get("location") === "/catalog?utm_source=plain&utm_medium=print",
      `public branded/default redirects mismatch: ${scanBranded.status} ${scanPlain.status}`,
    );
    pass(
      `M43.B ${dialect}: branded-domain links copied preset UTM, default links kept app URL, QR payloads/scans matched and public scans redirected without cookies`,
    );

    // Consent-gated touches remain scoped to the branded link.
    const visitorA = await visitorCookie(base, dialect, "visitorA");
    const grantA = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: visitorA.cookie,
      body: { channel: "web", choice: "granted", policyVersion: 1 },
    });
    check(grantA.status === 200, `visitorA grant failed: ${grantA.text}`);
    preferenceUpdateResponseSchema.parse(grantA.json);
    const brandedScanWithConsent = await req(base, "/r/branded-menu", {
      cookie: visitorA.cookie,
      headers: { host: qrHost },
    });
    check(
      brandedScanWithConsent.status === 302 &&
        brandedScanWithConsent.response.headers.get("location") ===
          "/catalog?utm_source=qr&utm_medium=print&utm_campaign=winter",
      "consented branded scan did not redirect",
    );
    const touchesAfterGrant = await inspector.query<{
      link_id: string;
      visit_key: string;
      source_key: string;
    }>("SELECT link_id, visit_key, source_key FROM short_link_touch");
    check(
      touchesAfterGrant.length === 1 &&
        touchesAfterGrant[0]?.link_id === branded.linkId &&
        touchesAfterGrant[0]?.visit_key.startsWith("vh_") &&
        !touchesAfterGrant[0]?.visit_key.includes("visitor:") &&
        touchesAfterGrant[0]?.source_key.startsWith(`${branded.linkId}:vh_`),
      `branded touch mismatch: ${JSON.stringify(touchesAfterGrant)}`,
    );
    const replayBranded = await req(base, "/r/branded-menu", {
      cookie: visitorA.cookie,
      headers: { host: qrHost },
    });
    const declinedVisitor = await visitorCookie(base, dialect, "visitorDeclined");
    const declinedScan = await req(base, "/r/plain-menu", {
      cookie: declinedVisitor.cookie,
    });
    const touchesAfterReplay = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM short_link_touch",
    );
    const followedEvents = await inspector.query<{
      aggregate_id: string;
      payload: unknown;
    }>("SELECT aggregate_id, payload FROM outbox WHERE event_type = 'link.followed' ORDER BY id");
    check(
      replayBranded.status === 302 &&
        declinedScan.status === 302 &&
        Number(touchesAfterReplay[0]?.count) === 1 &&
        followedEvents.length === 1 &&
        followedEvents[0]?.aggregate_id === branded.linkId &&
        parseJson(followedEvents[0]?.payload).linkId === branded.linkId &&
        typeof parseJson(followedEvents[0]?.payload).touchId === "string",
      `consent replay/decline mismatch: touches ${JSON.stringify(touchesAfterReplay)} events ${JSON.stringify(followedEvents)}`,
    );
    pass(
      `M43.B ${dialect}: consent-gated branded scan recorded one hashed same-day touch and one link.followed event; repeat and declined scans stored nothing while still redirecting`,
    );

    // Domain and preset updates preserve QR identity; invalid updates fail closed.
    const updateDomainPreset = shortLinkUpdateResponseSchema.parse(
      (
        await req(base, `/api/v1/links/${plain.linkId}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { domain: menuHost, utmPresetId: winter.id },
        })
      ).json,
    );
    check(
      updateDomainPreset.changed.length === 2 &&
        updateDomainPreset.changed.includes("domain") &&
        updateDomainPreset.changed.includes("utm") &&
        updateDomainPreset.warning !== null &&
        updateDomainPreset.warning.includes("Branded domain changed") &&
        updateDomainPreset.link.link.domain === menuHost &&
        updateDomainPreset.link.link.utm.utm_campaign === "winter" &&
        updateDomainPreset.link.url === `https://${menuHost}/r/plain-menu` &&
        updateDomainPreset.link.link.revision === 2 &&
        updateDomainPreset.link.qr.id === plain.qr.id &&
        updateDomainPreset.link.qr.version === 1,
      `domain/preset update mismatch: ${JSON.stringify(updateDomainPreset)}`,
    );
    const updatedQr = shortLinkQrResponseSchema.parse(
      (await req(base, `/api/v1/links/${plain.linkId}/qr`, { cookie: ownerCookie })).json,
    );
    check(
      updatedQr.payload === `https://${menuHost}/r/plain-menu` &&
        updatedQr.qr.id === plain.qr.id &&
        updatedQr.qr.version === 1,
      "QR row or payload after domain update mismatch",
    );
    const scanPlainMoved = await req(base, "/r/plain-menu", { headers: { host: menuHost } });
    check(
      scanPlainMoved.status === 302 &&
        scanPlainMoved.response.headers.get("location") ===
          "/catalog?utm_source=qr&utm_medium=print&utm_campaign=winter",
      "scan after domain/preset update did not resolve new destination",
    );
    const clearDomain = shortLinkUpdateResponseSchema.parse(
      (
        await req(base, `/api/v1/links/${plain.linkId}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { domain: null, utmPresetId: winter.id },
        })
      ).json,
    );
    check(
      clearDomain.changed.length === 1 &&
        clearDomain.changed[0] === "domain" &&
        clearDomain.warning !== null &&
        clearDomain.warning.includes("Branded domain changed") &&
        clearDomain.link.link.domain === null &&
        clearDomain.link.url === plainUrl &&
        clearDomain.link.link.revision === 3 &&
        clearDomain.link.qr.id === plain.qr.id,
      `clear domain update mismatch: ${JSON.stringify(clearDomain)}`,
    );
    const noOpUpdate = shortLinkUpdateResponseSchema.parse(
      (
        await req(base, `/api/v1/links/${plain.linkId}`, {
          method: "PUT",
          cookie: ownerCookie,
          body: { domain: null, utmPresetId: winter.id },
        })
      ).json,
    );
    check(
      noOpUpdate.changed.length === 0 &&
        noOpUpdate.warning === null &&
        noOpUpdate.link.link.revision === 3,
      "no-op link update changed state",
    );
    expectError(
      await req(base, `/api/v1/links/${plain.linkId}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { domain: unverifiedHost },
      }),
      400,
      "LINK_DOMAIN_UNVERIFIED",
    );
    expectError(
      await req(base, `/api/v1/links/${plain.linkId}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { domain: `https://${menuHost}/path` },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/links/${plain.linkId}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { utmPresetId: "missing-preset" },
      }),
      404,
      "LINK_UTM_PRESET_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/links/${plain.linkId}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { utm: { utm_source: "x" }, utmPresetId: winter.id },
      }),
      400,
      "LINK_INVALID_UTM",
    );
    expectError(
      await req(base, "/api/v1/links/missing-link", {
        method: "PUT",
        cookie: ownerCookie,
        body: { domain: menuHost },
      }),
      404,
      "LINK_NOT_FOUND",
    );
    const afterFailedUpdates = await inspector.query<{
      domain: string | null;
      revision: number | string;
    }>("SELECT domain, revision FROM short_link WHERE id = ?", [plain.linkId]);
    check(
      afterFailedUpdates[0]?.domain === null && Number(afterFailedUpdates[0]?.revision) === 3,
      "failed updates changed link state",
    );
    pass(
      `M43.B ${dialect}: domain/preset edits warned, kept QR rows stable, cleared domain back to app URL and rejected invalid/conflicting/missing updates`,
    );

    // Lossless QR exports at mobile and print widths.
    const brandedPayload = brandedUrl;
    const payloadHash = sha256(brandedPayload);
    const svg1024 = await binaryReq(
      base,
      `/api/v1/links/${branded.linkId}/qr/export?format=svg&size=1024`,
      { cookie: ownerCookie },
    );
    const svg1024Repeat = await binaryReq(
      base,
      `/api/v1/links/${branded.linkId}/qr/export?format=svg&size=1024`,
      { cookie: ownerCookie },
    );
    const svg256 = await binaryReq(
      base,
      `/api/v1/links/${branded.linkId}/qr/export?format=svg&size=256`,
      { cookie: ownerCookie },
    );
    const png256 = await binaryReq(
      base,
      `/api/v1/links/${branded.linkId}/qr/export?format=png&size=256`,
      { cookie: ownerCookie },
    );
    const png256Repeat = await binaryReq(
      base,
      `/api/v1/links/${branded.linkId}/qr/export?format=png&size=256`,
      { cookie: ownerCookie },
    );
    const png1024 = await binaryReq(
      base,
      `/api/v1/links/${branded.linkId}/qr/export?format=png&size=1024`,
      { cookie: ownerCookie },
    );
    const svgText = new TextDecoder().decode(svg1024.bytes);
    const svgText256 = new TextDecoder().decode(svg256.bytes);
    const png256Info = pngDimensions(png256.bytes);
    const png1024Info = pngDimensions(png1024.bytes);
    check(
      svg1024.status === 200 &&
        (svg1024.response.headers.get("content-type") ?? "").startsWith("image/svg+xml") &&
        svg1024.response.headers.get("content-disposition") ===
          'attachment; filename="short-link-branded-menu-1024.svg"' &&
        svg1024.response.headers.get("cache-control") === "no-store" &&
        svg1024.response.headers.get("x-qr-format") === "svg" &&
        svg1024.response.headers.get("x-qr-size") === "1024" &&
        svg1024.response.headers.get("x-qr-payload-sha256") === payloadHash &&
        svgText.includes("<svg") &&
        svgText.includes("viewBox") &&
        svgText256.includes("<svg") &&
        JSON.stringify(svg1024.bytes) === JSON.stringify(svg1024Repeat.bytes) &&
        svg1024.bytes.length !== svg256.bytes.length,
      `SVG lossless export mismatch: ${svg1024.status} ${svg1024.response.headers.get("content-type")} ${svgText.slice(0, 120)}`,
    );
    check(
      png256.status === 200 &&
        png256.response.headers.get("content-type") === "image/png" &&
        png256.response.headers.get("content-disposition") ===
          'attachment; filename="short-link-branded-menu-256.png"' &&
        png256.response.headers.get("cache-control") === "no-store" &&
        png256.response.headers.get("x-qr-format") === "png" &&
        png256.response.headers.get("x-qr-size") === "256" &&
        png256.response.headers.get("x-qr-payload-sha256") === payloadHash &&
        png1024.status === 200 &&
        png1024.response.headers.get("x-qr-size") === "1024" &&
        png1024.response.headers.get("x-qr-payload-sha256") === payloadHash &&
        png256Info.width === 256 &&
        png256Info.height === 256 &&
        png1024Info.width === 1024 &&
        png1024Info.height === 1024 &&
        JSON.stringify(png256.bytes) === JSON.stringify(png256Repeat.bytes) &&
        JSON.stringify(png256.bytes) !== JSON.stringify(png1024.bytes),
      `PNG lossless export mismatch: 256=${JSON.stringify(png256Info)} 1024=${JSON.stringify(png1024Info)} statuses ${png256.status}/${png1024.status}`,
    );
    expectError(
      await req(base, `/api/v1/links/${branded.linkId}/qr/export?format=gif&size=256`, {
        cookie: ownerCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/links/${branded.linkId}/qr/export?format=png&size=4096`, {
        cookie: ownerCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, `/api/v1/links/${branded.linkId}/qr/export?format=png&size=abc`, {
        cookie: ownerCookie,
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/links/missing-link/qr/export?format=svg&size=256", {
        cookie: ownerCookie,
      }),
      404,
      "LINK_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/links/${branded.linkId}/qr/export?format=svg&size=256`),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, `/api/v1/links/${branded.linkId}/qr/export?format=svg&size=256`, {
        cookie: receptionistCookie,
      }),
      403,
      "FORBIDDEN",
    );
    const qrRowsAfterExport = await inspector.query<{ count: number | string; version: number }>(
      "SELECT COUNT(*) AS count, MIN(version) AS version FROM short_link_qr",
    );
    check(
      Number(qrRowsAfterExport[0]?.count) === 2 && Number(qrRowsAfterExport[0]?.version) === 1,
      "QR exports mutated QR rows",
    );
    pass(
      `M43.B ${dialect}: SVG and lossless PNG exports matched the branded payload at 256 mobile and 1024 print widths, stayed deterministic/scoped and created no QR rows`,
    );

    // Final DB invariants, audit/outbox counts and redaction.
    const finalLinks = await inspector.query<{
      slug: string;
      domain: string | null;
      target: string;
      enabled: unknown;
      revision: number | string;
    }>("SELECT slug, domain, target, enabled, revision FROM short_link ORDER BY slug");
    check(
      finalLinks.length === 2 &&
        finalLinks.find((row) => row.slug === "branded-menu")?.domain === qrHost &&
        Number(finalLinks.find((row) => row.slug === "branded-menu")?.revision) === 1 &&
        finalLinks.find((row) => row.slug === "plain-menu")?.domain === null &&
        Number(finalLinks.find((row) => row.slug === "plain-menu")?.revision) === 3 &&
        finalLinks.every((row) => row.target === "/catalog" && Boolean(row.enabled)),
      `final links mismatch: ${JSON.stringify(finalLinks)}`,
    );
    const presetRows = await inspector.query<{
      id: string;
      label: string;
      revision: number | string;
    }>("SELECT id, label, revision FROM short_link_utm_preset");
    check(
      presetRows.length === 1 &&
        presetRows[0]?.id === winter.id &&
        presetRows[0]?.label === "Winter print" &&
        Number(presetRows[0]?.revision) === 1,
      `final presets mismatch: ${JSON.stringify(presetRows)}`,
    );
    const finalTouches = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM short_link_touch",
    );
    check(Number(finalTouches[0]?.count) === 1, "final touch count mismatch");
    const finalFollowed = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'link.followed'",
    );
    check(Number(finalFollowed[0]?.count) === 1, "final link.followed outbox count mismatch");
    const auditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'link.%' OR action = 'setup.domain.verified'",
    );
    const auditMap = new Map<string, number>();
    for (const row of auditRows) {
      auditMap.set(row.action, (auditMap.get(row.action) ?? 0) + 1);
    }
    check(
      auditMap.get("setup.domain.verified") === 2 &&
        auditMap.get("link.utm_preset_created") === 2 &&
        auditMap.get("link.utm_preset_updated") === 1 &&
        auditMap.get("link.utm_preset_deleted") === 1 &&
        auditMap.get("link.created") === 2 &&
        auditMap.get("link.updated") === 2 &&
        auditMap.get("link.followed") === 1,
      `audit counts mismatch: ${JSON.stringify([...auditMap])}`,
    );
    const auditText = auditRows
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    const outboxRows = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'link.followed'",
    );
    const outboxText = outboxRows.map((row) => JSON.stringify(parseJson(row.payload))).join(" ");
    check(
      !auditText.includes("owner-m43b") &&
        !auditText.includes("reception-m43b") &&
        !auditText.includes("winter") &&
        !auditText.includes("Spring") &&
        !auditText.includes("board") &&
        !auditText.includes("15550100100") &&
        !auditText.includes("vh_") &&
        !auditText.includes("pref_subject") &&
        !outboxText.includes("visitor:") &&
        !outboxText.includes("vh_") &&
        !outboxText.includes("pref_subject"),
      `link audit/outbox leaked values or visit data: ${auditText} ${outboxText}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 74, "schema level 74 not recorded");
    pass(
      `M43.B ${dialect}: link/preset/QR/touch/outbox/audit counts, domain/preset rows, redaction and schema 74 verified`,
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedLinks = shortLinkListResponseSchema.parse(
      (await req(base, "/api/v1/links", { cookie: ownerCookie })).json,
    );
    const reloadedPresets = shortLinkUtmPresetListResponseSchema.parse(
      (await req(base, "/api/v1/links/utm-presets", { cookie: ownerCookie })).json,
    );
    const reloadedDomains = shortLinkDomainListResponseSchema.parse(
      (await req(base, "/api/v1/links/domains", { cookie: ownerCookie })).json,
    );
    const reloadedBranded = reloadedLinks.links.find((view) => view.link.id === branded.linkId);
    const reloadedScan = await req(base, "/r/branded-menu", { headers: { host: qrHost } });
    const reloadedPng = await binaryReq(
      base,
      `/api/v1/links/${branded.linkId}/qr/export?format=png&size=256`,
      { cookie: ownerCookie },
    );
    check(
      reloadedLinks.links.length === 2 &&
        reloadedBranded?.link.domain === qrHost &&
        reloadedBranded?.url === brandedUrl &&
        reloadedBranded?.touchCount === 1 &&
        reloadedPresets.presets.length === 1 &&
        reloadedPresets.presets[0]?.id === winter.id &&
        reloadedDomains.domains.length === 2 &&
        reloadedDomains.domains.includes(qrHost) &&
        reloadedDomains.domains.includes(menuHost) &&
        reloadedScan.status === 302 &&
        reloadedScan.response.headers.get("location") ===
          "/catalog?utm_source=qr&utm_medium=print&utm_campaign=winter" &&
        reloadedPng.status === 200 &&
        reloadedPng.response.headers.get("x-qr-payload-sha256") === payloadHash,
      "M43.B branded domain/preset/export/touch state did not persist after restart",
    );
    pass(
      `M43.B ${dialect}: verified domains, UTM preset, branded/default links, QR payload/export hash and touch state persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M43.B checks passed\n");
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
