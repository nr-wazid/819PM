#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  crmIntakeResponseSchema,
  documentChecklistCreateResponseSchema,
  documentChecklistListResponseSchema,
  documentChecklistResponseSchema,
  documentGrantCreateResponseSchema,
  documentGrantRevokeResponseSchema,
  documentVersionReviewResponseSchema,
  portalDocumentsResponseSchema,
  portalDocumentUploadResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
  portalLinkRevokeResponseSchema,
} from "@sbp/contracts";
import { createObjectStorage, sha256HexBytes } from "@sbp/core";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const WORKER_CLI = fileURLToPath(new URL("../apps/worker/src/cli.ts", import.meta.url));
const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};
const PG_ADMIN_URL =
  process.env.M38A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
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
    method: options.method ?? "GET",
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
const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m38a-"));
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
    const path = join(workDir, `m38a-${databaseCounter}.sqlite`);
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
  const name = `svc_m38a_${process.pid}_${databaseCounter}`;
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
  const runWorker = (extraEnv: Record<string, string> = {}) => {
    const args =
      dialect === "sqlite"
        ? ["--dialect=sqlite", `--path=${db.env.SQLITE_PATH ?? ""}`, "--worker-id=w-m38a", "--once"]
        : ["--dialect=postgres", "--worker-id=w-m38a", "--once"];
    const result = spawnSync(process.execPath, [WORKER_CLI, ...args], {
      env: { ...process.env, ...db.env, ...STORAGE_ENV, ...extraEnv },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const storage = createObjectStorage({
    endpoint: STORAGE_ENV.S3_ENDPOINT,
    region: STORAGE_ENV.S3_REGION,
    accessKeyId: STORAGE_ENV.S3_ACCESS_KEY,
    secretAccessKey: STORAGE_ENV.S3_SECRET_KEY,
    bucket: STORAGE_ENV.S3_BUCKET,
  });
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m38a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m38a-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  try {
    const ownerEmail = `owner-m38a-${dialect}@example.test`;
    const claim = await req(base, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: env.INSTALL_CLAIM_TOKEN },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const ownerSignIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(ownerSignIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(ownerSignIn.response);

    async function makeUser(label: string) {
      const email = `${label}-m38a-${dialect}@example.test`;
      const signUp = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `User ${label}` },
      });
      check(signUp.status === 200, `${label} signup failed: ${signUp.text}`);
      const user = (signUp.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} user id missing`);
      return { id: user.id, email, cookie: cookieHeader(signUp.response) };
    }
    const staff = await makeUser("staff");
    const customerA = await makeUser("customer-a");
    const customerB = await makeUser("customer-b");

    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "doc_reviewer",
        rules: [{ ability: "documents.review", scope: "installation" }],
      },
    });
    check(role.status === 200, `documents role failed: ${role.text}`);
    const grantRole = await req(base, "/api/v1/roles/doc_reviewer/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staff.id, scopeKey: "installation", enabled: true },
    });
    check(grantRole.status === 200, `documents grant failed: ${grantRole.text}`);
    for (const customer of [customerA, customerB]) {
      const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: customer.id, scopeKey: "self", enabled: true },
      });
      check(portalGrant.status === 200, `portal grant failed: ${portalGrant.text}`);
    }

    // Authorization + SSR pages.
    expectError(await req(base, "/api/v1/document-checklists"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/document-checklists", { cookie: customerB.cookie }),
      403,
      "FORBIDDEN",
    );
    const emptyStaff = documentChecklistListResponseSchema.parse(
      (await req(base, "/api/v1/document-checklists", { cookie: staff.cookie })).json,
    );
    check(emptyStaff.checklists.length === 0, "new checklist list not empty");
    const adminPage = await req(base, "/admin/documents");
    check(
      adminPage.status === 200 && adminPage.text.includes("Documents and checklists"),
      `admin documents page missing: ${adminPage.status}`,
    );
    const portalDocsPage = await req(base, "/portal/documents");
    check(
      portalDocsPage.status === 200 && portalDocsPage.text.includes("Document checklist"),
      `portal documents page missing: ${portalDocsPage.status}`,
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/documents"),
      "documents nav link missing from home",
    );
    const portalPage = await req(base, "/portal");
    check(
      portalPage.status === 200 && portalPage.text.includes("/portal/documents"),
      "portal documents link missing from portal page",
    );

    async function intake(label: string, email: string) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Document Client ${label}`,
          verifiedSubject: email,
          channels: [{ kind: "email", value: email }],
          source: "reception",
          activity: { sourceKey: `m38a-contact-${label}-${dialect}`, kind: "phone_enquiry" },
        },
      });
      check(response.status === 201, `contact ${label} failed: ${response.text}`);
      return crmIntakeResponseSchema.parse(response.json).contact;
    }
    const contactA = await intake("A", customerA.email);
    const contactB = await intake("B", customerB.email);

    async function claimPortal(contactId: string, customer: { cookie: string }) {
      const inviteResponse = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
      });
      check(inviteResponse.status === 201, `invite failed: ${inviteResponse.text}`);
      const invite = portalInviteCreateResponseSchema.parse(inviteResponse.json);
      const claimResponse = await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie: customer.cookie,
        body: { actionToken: invite.actionToken },
      });
      check(claimResponse.status === 201, `portal claim failed: ${claimResponse.text}`);
      return portalLinkClaimResponseSchema.parse(claimResponse.json).link;
    }
    const linkA = await claimPortal(contactA.id, customerA);
    const linkB = await claimPortal(contactB.id, customerB);
    check(
      linkA.contactId === contactA.id && linkB.contactId === contactB.id,
      "portal links mismatch",
    );

    // Create checklist and inspect portal isolation.
    const checklistResponse = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: staff.cookie,
      body: {
        contactId: contactA.id,
        ownerUserId: ownerId,
        dueAt: Date.now() + 24 * 60 * 60_000,
        items: [
          {
            label: "Passport copy",
            required: true,
            allowedTypes: ["application/pdf", "image/png"],
          },
          { label: "Optional headshot", required: false, allowedTypes: ["image/jpeg"] },
        ],
      },
    });
    check(checklistResponse.status === 201, `checklist create failed: ${checklistResponse.text}`);
    const checklist = documentChecklistCreateResponseSchema.parse(checklistResponse.json).checklist;
    const item1 = checklist.items.find((item) => item.label === "Passport copy");
    const item2 = checklist.items.find((item) => item.label === "Optional headshot");
    check(
      checklist.state === "open" &&
        checklist.contactId === contactA.id &&
        checklist.contactDisplay === "Document Client A" &&
        checklist.items.length === 2 &&
        item1?.required === true &&
        item1.allowedTypes.join(",") === "application/pdf,image/png" &&
        item1.state === "requested" &&
        item1.versions.length === 0 &&
        item2?.required === false &&
        item2.state === "requested",
      `checklist mismatch: ${JSON.stringify(checklist)}`,
    );
    const checklistDetail = documentChecklistResponseSchema.parse(
      (
        await req(base, `/api/v1/document-checklists/${checklist.id}`, {
          cookie: staff.cookie,
        })
      ).json,
    ).checklist;
    check(checklistDetail.id === checklist.id, "checklist detail mismatch");
    const portalBEmpty = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerB.cookie })).json,
    );
    const portalARequested = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    check(
      portalBEmpty.checklists.length === 0 &&
        portalARequested.checklists.length === 1 &&
        portalARequested.checklists[0]?.id === checklist.id &&
        portalARequested.checklists[0]?.items[0]?.allowedTypes.join(",") ===
          "application/pdf,image/png" &&
        portalARequested.checklists[0]?.items[0]?.canUpload === true &&
        !JSON.stringify(portalARequested).includes(ownerId) &&
        !JSON.stringify(portalARequested).includes("digest"),
      `portal isolation mismatch: ${JSON.stringify({ portalARequested, portalBEmpty })}`,
    );
    const checklistAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'document.checklist_created'",
    );
    check(checklistAudit.length === 1, "checklist audit missing");
    pass(
      `M38.A-1 ${dialect}: staff created a scoped checklist, portal exposed only the linked customer's requested items/allowed types and staff routes rejected unauthenticated/no-role callers`,
    );

    // Invalid uploads leave no rows.
    if (!item1) throw new Error("Missing required item");
    const pdfV1 = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Dialect (${dialect}-v1) >>\nendobj\n%%EOF\n`,
    );
    const pdfV2 = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Dialect (${dialect}-v2) >>\nendobj\n%%EOF\n`,
    );
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const uploadUrl = `/api/v1/portal/document-items/${item1.id}/versions`;
    const missingFilename = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: { "content-type": "application/pdf" },
      bytes: pdfV1,
    });
    expectError(missingFilename, 400, "INVALID_REQUEST");
    const wrongType = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "image/jpeg",
        "x-document-filename": encodeURIComponent("wrong.jpg"),
      },
      bytes: jpegBytes,
    });
    expectError(wrongType, 400, "DOCUMENT_TYPE_NOT_ALLOWED");
    const badContent = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("wrong.pdf"),
      },
      bytes: jpegBytes,
    });
    expectError(badContent, 400, "INVALID_DOCUMENT");
    const badName = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("../escape.pdf"),
      },
      bytes: pdfV1,
    });
    expectError(badName, 400, "INVALID_REQUEST");
    const versionsAfterInvalid = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM document_version",
    );
    check(Number(versionsAfterInvalid[0]?.count) === 0, "invalid upload created a version");

    const uploadV1 = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("passport-scan.pdf"),
      },
      bytes: pdfV1,
    });
    check(uploadV1.status === 201, `upload v1 failed: ${uploadV1.text}`);
    const parsedV1 = portalDocumentUploadResponseSchema.parse(uploadV1.json);
    const version1 = parsedV1.version;
    const v1Digest = sha256HexBytes(pdfV1);
    const versionRowsV1 = await db.inspector.query<{
      state: string;
      number: number | string;
      blob_key: string;
      digest: string;
      item_id: string;
    }>("SELECT state, number, blob_key, digest, item_id FROM document_version WHERE id = ?", [
      version1.id,
    ]);
    const scanJobsV1 = await db.inspector.query<{ state: string; dedupe_key: string }>(
      "SELECT state, dedupe_key FROM job WHERE kind = 'document.scan'",
    );
    const auditUpload = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'document.version_uploaded'",
    );
    const storedV1 = await storage.getObject(versionRowsV1[0]?.blob_key ?? "");
    check(
      parsedV1.itemState === "quarantined" &&
        version1.number === 1 &&
        version1.state === "quarantined" &&
        version1.filename === "passport-scan.pdf" &&
        version1.digest === v1Digest &&
        versionRowsV1.length === 1 &&
        Number(versionRowsV1[0]?.number) === 1 &&
        versionRowsV1[0]?.blob_key === `documents/${version1.id}/${v1Digest}` &&
        scanJobsV1.length === 1 &&
        scanJobsV1[0]?.state === "pending" &&
        scanJobsV1[0]?.dedupe_key === `document.scan:${version1.id}` &&
        bytesEqual(storedV1, pdfV1) &&
        auditUpload.length === 1 &&
        !JSON.stringify(parseJson(auditUpload[0]?.change)).includes("passport-scan.pdf"),
      `v1 upload persistence mismatch: ${JSON.stringify({ parsedV1, versionRowsV1, scanJobsV1, auditUpload })}`,
    );
    const quarantinedStaffDownload = await rawReq(
      base,
      `/api/v1/document-versions/${version1.id}/download`,
      { cookie: staff.cookie },
    );
    expectError(quarantinedStaffDownload, 409, "DOCUMENT_VERSION_QUARANTINED");
    const quarantinedPortalDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${version1.id}/download`,
      { cookie: customerA.cookie },
    );
    expectError(quarantinedPortalDownload, 409, "DOCUMENT_VERSION_QUARANTINED");

    // M38-3: scanner outage keeps file quarantined until successful recheck.
    runWorker({ DOCUMENT_SCANNER_UNAVAILABLE: "1" });
    const afterOutage = await db.inspector.query<{
      version_state: string;
      item_state: string;
      job_state: string;
    }>(
      "SELECT v.state AS version_state, i.state AS item_state, (SELECT state FROM job WHERE dedupe_key = ?) AS job_state FROM document_version v JOIN document_item i ON i.id = v.item_id WHERE v.id = ?",
      [`document.scan:${version1.id}`, version1.id],
    );
    const outageAudit = await db.inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'document.scan_failed'",
    );
    check(
      afterOutage[0]?.version_state === "quarantined" &&
        afterOutage[0]?.item_state === "quarantined" &&
        afterOutage[0]?.job_state !== "completed" &&
        outageAudit.length === 1 &&
        (parseJson(outageAudit[0]?.change) as { errorCode?: string }).errorCode ===
          "scanner_unavailable",
      `scanner outage mismatch: ${JSON.stringify({ afterOutage, outageAudit })}`,
    );
    await db.inspector.run("UPDATE job SET due_at = ? WHERE dedupe_key = ?", [
      Date.now() - 1000,
      `document.scan:${version1.id}`,
    ]);
    runWorker();
    const afterScan = await db.inspector.query<{
      version_state: string;
      item_state: string;
      job_state: string;
    }>(
      "SELECT v.state AS version_state, i.state AS item_state, (SELECT state FROM job WHERE dedupe_key = ?) AS job_state FROM document_version v JOIN document_item i ON i.id = v.item_id WHERE v.id = ?",
      [`document.scan:${version1.id}`, version1.id],
    );
    const scanCompleted = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'document.scan_completed'",
    );
    check(
      afterScan[0]?.version_state === "ready_for_review" &&
        afterScan[0]?.item_state === "ready_for_review" &&
        afterScan[0]?.job_state === "completed" &&
        Number(scanCompleted[0]?.count) === 1,
      `scanner recheck mismatch: ${JSON.stringify({ afterScan, scanCompleted })}`,
    );
    const portalAfterScan = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    check(
      portalAfterScan.checklists[0]?.items[0]?.state === "ready_for_review" &&
        portalAfterScan.checklists[0]?.items[0]?.versions[0]?.state === "ready_for_review" &&
        portalAfterScan.checklists[0]?.items[0]?.versions[0]?.canDownload === false,
      `portal after scan mismatch: ${JSON.stringify(portalAfterScan)}`,
    );
    pass(
      `M38.A-2 ${dialect}: invalid uploads created nothing; scanner outage left version/item quarantined with failed scan audit; recheck moved it to ready_for_review and stored bytes matched digest`,
    );

    // M38-1: reject, replace, accept only accepted version completes required item.
    expectError(
      await req(base, `/api/v1/document-versions/${version1.id}/review`, {
        method: "POST",
        cookie: staff.cookie,
        body: { decision: "needs_changes" },
      }),
      400,
      "INVALID_REQUEST",
    );
    const reviewNeeds = await req(base, `/api/v1/document-versions/${version1.id}/review`, {
      method: "POST",
      cookie: staff.cookie,
      body: { decision: "needs_changes", reason: "Please provide a clearer scan of page 2" },
    });
    check(reviewNeeds.status === 200, `needs_changes review failed: ${reviewNeeds.text}`);
    const needsParsed = documentVersionReviewResponseSchema.parse(reviewNeeds.json);
    check(
      needsParsed.version.state === "needs_changes" &&
        needsParsed.version.reviewReason === "Please provide a clearer scan of page 2" &&
        needsParsed.version.reviewedByUserId === staff.id &&
        needsParsed.itemState === "needs_changes" &&
        needsParsed.checklistState === "open",
      `needs_changes response mismatch: ${JSON.stringify(needsParsed)}`,
    );
    const replayNeeds = await req(base, `/api/v1/document-versions/${version1.id}/review`, {
      method: "POST",
      cookie: staff.cookie,
      body: { decision: "needs_changes", reason: "different reason ignored" },
    });
    check(replayNeeds.status === 200, `replay needs_changes failed: ${replayNeeds.text}`);
    const reviewedAuditAfterReplay = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'document.reviewed'",
    );
    const reviewedOutboxAfterReplay = await db.inspector.query<{
      count: number | string;
    }>("SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'document.reviewed'");
    check(
      Number(reviewedAuditAfterReplay[0]?.count) === 1 &&
        Number(reviewedOutboxAfterReplay[0]?.count) === 1,
      "needs_changes replay duplicated review evidence",
    );
    expectError(
      await req(base, `/api/v1/document-versions/${version1.id}/review`, {
        method: "POST",
        cookie: staff.cookie,
        body: { decision: "accept" },
      }),
      409,
      "DOCUMENT_VERSION_ALREADY_REVIEWED",
    );
    const portalAfterNeeds = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    check(
      portalAfterNeeds.checklists[0]?.items[0]?.state === "needs_changes" &&
        portalAfterNeeds.checklists[0]?.items[0]?.canUpload === true &&
        portalAfterNeeds.checklists[0]?.items[0]?.versions[0]?.reviewReason ===
          "Please provide a clearer scan of page 2",
      `portal correction mismatch: ${JSON.stringify(portalAfterNeeds)}`,
    );

    const uploadV2 = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("passport-scan-v2.pdf"),
      },
      bytes: pdfV2,
    });
    check(uploadV2.status === 201, `upload v2 failed: ${uploadV2.text}`);
    const parsedV2 = portalDocumentUploadResponseSchema.parse(uploadV2.json);
    const version2 = parsedV2.version;
    check(
      version2.number === 2 &&
        version2.state === "quarantined" &&
        parsedV2.itemState === "quarantined",
      `v2 upload mismatch: ${JSON.stringify(parsedV2)}`,
    );
    runWorker();
    const downloadV1BeforeAccept = await rawReq(
      base,
      `/api/v1/document-versions/${version1.id}/download`,
      { cookie: staff.cookie },
    );
    check(
      downloadV1BeforeAccept.status === 200,
      `staff review download v1 failed: ${downloadV1BeforeAccept.text}`,
    );
    const reviewAccept = await req(base, `/api/v1/document-versions/${version2.id}/review`, {
      method: "POST",
      cookie: staff.cookie,
      body: { decision: "accept" },
    });
    check(reviewAccept.status === 200, `accept review failed: ${reviewAccept.text}`);
    const acceptParsed = documentVersionReviewResponseSchema.parse(reviewAccept.json);
    check(
      acceptParsed.version.state === "accepted" &&
        acceptParsed.version.reviewReason === null &&
        acceptParsed.itemState === "accepted" &&
        acceptParsed.checklistState === "completed",
      `accept response mismatch: ${JSON.stringify(acceptParsed)}`,
    );
    const replayAccept = await req(base, `/api/v1/document-versions/${version2.id}/review`, {
      method: "POST",
      cookie: staff.cookie,
      body: { decision: "accept" },
    });
    check(replayAccept.status === 200, `accept replay failed: ${replayAccept.text}`);
    const reviewedOutbox = await db.inspector.query<{
      stream_sequence: number | string;
      aggregate_id: string;
      payload: unknown;
    }>(
      "SELECT stream_sequence, aggregate_id, payload FROM outbox WHERE event_type = 'document.reviewed' ORDER BY stream_sequence",
    );
    const acceptAfterCompletion = await rawReq(base, uploadUrl, {
      method: "PUT",
      cookie: customerA.cookie,
      headers: {
        "content-type": "application/pdf",
        "x-document-filename": encodeURIComponent("again.pdf"),
      },
      bytes: pdfV1,
    });
    expectError(acceptAfterCompletion, 409, "DOCUMENT_ITEM_ACCEPTED");
    const versionRows = await db.inspector.query<{ state: string; number: number | string }>(
      "SELECT state, number FROM document_version WHERE item_id = ? ORDER BY number ASC",
      [item1.id],
    );
    const itemState = await db.inspector.query<{ state: string }>(
      "SELECT state FROM document_item WHERE id = ?",
      [item1.id],
    );
    check(
      reviewedOutbox.length === 2 &&
        reviewedOutbox.every((row, index) => Number(row.stream_sequence) === index + 1) &&
        reviewedOutbox.every((row) => row.aggregate_id === item1.id) &&
        (parseJson(reviewedOutbox[0]?.payload) as { state?: string; versionId?: string }).state ===
          "needs_changes" &&
        (parseJson(reviewedOutbox[0]?.payload) as { versionId?: string }).versionId ===
          version1.id &&
        (parseJson(reviewedOutbox[1]?.payload) as { state?: string; versionId?: string }).state ===
          "accepted" &&
        (parseJson(reviewedOutbox[1]?.payload) as { versionId?: string }).versionId ===
          version2.id &&
        versionRows.length === 2 &&
        versionRows[0]?.state === "needs_changes" &&
        versionRows[1]?.state === "accepted" &&
        itemState[0]?.state === "accepted",
      `review completion mismatch: ${JSON.stringify({ reviewedOutbox, versionRows, itemState })}`,
    );
    pass(
      `M38.A-3 ${dialect}: rejected v1 stayed needs_changes while replacement v2 was inspected; only accepted v2 completed the required item and checklist with two replay-safe document.reviewed outbox events`,
    );

    // M38-2: grants, staff/portal downloads, other client isolation, expiry/revocation and link revocation.
    const grant1Response = await req(base, `/api/v1/document-versions/${version2.id}/grants`, {
      method: "POST",
      cookie: staff.cookie,
      body: { subject: `contact:${contactA.id}`, expiresAt: Date.now() + 60 * 60_000 },
    });
    check(grant1Response.status === 201, `grant1 failed: ${grant1Response.text}`);
    const grant1 = documentGrantCreateResponseSchema.parse(grant1Response.json).grant;
    const portalWithGrant = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    const portalV2 = portalWithGrant.checklists[0]?.items[0]?.versions.find(
      (version) => version.id === version2.id,
    );
    check(
      portalV2?.canDownload === true &&
        portalWithGrant.checklists[0]?.items[0]?.versions.find(
          (version) => version.id === version1.id,
        )?.canDownload === false,
      `portal grant visibility mismatch: ${JSON.stringify(portalWithGrant)}`,
    );
    const staffDownload = await rawReq(base, `/api/v1/document-versions/${version2.id}/download`, {
      cookie: staff.cookie,
    });
    check(
      staffDownload.status === 200 &&
        bytesEqual(staffDownload.bytes, pdfV2) &&
        staffDownload.response.headers.get("content-type") === "application/pdf" &&
        (staffDownload.response.headers.get("cache-control") ?? "").includes("private") &&
        (staffDownload.response.headers.get("content-disposition") ?? "").includes("attachment") &&
        staffDownload.response.headers.get("x-content-type-options") === "nosniff",
      `staff download mismatch: ${staffDownload.status} ${staffDownload.text}`,
    );
    expectError(
      await rawReq(base, `/api/v1/document-versions/${version2.id}/download`, {
        cookie: customerB.cookie,
      }),
      403,
      "FORBIDDEN",
    );
    const portalDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${version2.id}/download`,
      { cookie: customerA.cookie },
    );
    check(
      portalDownload.status === 200 &&
        bytesEqual(portalDownload.bytes, pdfV2) &&
        portalDownload.response.headers.get("content-type") === "application/pdf" &&
        (portalDownload.response.headers.get("cache-control") ?? "").includes("private") &&
        (portalDownload.response.headers.get("content-disposition") ?? "").includes("attachment"),
      `portal download mismatch: ${portalDownload.status} ${portalDownload.text}`,
    );
    const otherClientDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${version2.id}/download`,
      { cookie: customerB.cookie },
    );
    expectError(otherClientDownload, 404, "DOCUMENT_VERSION_NOT_FOUND");

    const revokeGrant1 = await req(base, `/api/v1/document-grants/${grant1.id}/revoke`, {
      method: "POST",
      cookie: staff.cookie,
      body: {},
    });
    check(revokeGrant1.status === 200, `grant revoke failed: ${revokeGrant1.text}`);
    const revokedGrant = documentGrantRevokeResponseSchema.parse(revokeGrant1.json).grant;
    const revokeGrantReplay = await req(base, `/api/v1/document-grants/${grant1.id}/revoke`, {
      method: "POST",
      cookie: staff.cookie,
      body: {},
    });
    const revokedReplay = documentGrantRevokeResponseSchema.parse(revokeGrantReplay.json).grant;
    const revokedDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${version2.id}/download`,
      { cookie: customerA.cookie },
    );
    expectError(revokedDownload, 403, "DOCUMENT_GRANT_REVOKED");

    const grant2Response = await req(base, `/api/v1/document-versions/${version2.id}/grants`, {
      method: "POST",
      cookie: staff.cookie,
      body: { subject: `contact:${contactA.id}`, expiresAt: Date.now() + 60_000 },
    });
    check(grant2Response.status === 201, `grant2 failed: ${grant2Response.text}`);
    const grant2 = documentGrantCreateResponseSchema.parse(grant2Response.json).grant;
    await db.inspector.run("UPDATE document_file_grant SET expires_at = ? WHERE id = ?", [
      Date.now() - 1000,
      grant2.id,
    ]);
    const expiredDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${version2.id}/download`,
      { cookie: customerA.cookie },
    );
    expectError(expiredDownload, 403, "DOCUMENT_GRANT_EXPIRED");
    const ungrantedDownload = await rawReq(
      base,
      `/api/v1/portal/document-versions/${version1.id}/download`,
      { cookie: customerA.cookie },
    );
    expectError(ungrantedDownload, 403, "DOCUMENT_GRANT_REQUIRED");

    const grant3Response = await req(base, `/api/v1/document-versions/${version2.id}/grants`, {
      method: "POST",
      cookie: staff.cookie,
      body: { subject: `contact:${contactA.id}`, expiresAt: Date.now() + 60 * 60_000 },
    });
    check(grant3Response.status === 201, `grant3 failed: ${grant3Response.text}`);
    documentGrantCreateResponseSchema.parse(grant3Response.json);
    const activeBeforeRevoke = await rawReq(
      base,
      `/api/v1/portal/document-versions/${version2.id}/download`,
      { cookie: customerA.cookie },
    );
    check(
      activeBeforeRevoke.status === 200,
      `active grant download failed: ${activeBeforeRevoke.text}`,
    );
    const revokeLink = await req(base, `/api/v1/portal/links/${linkA.id}/revoke`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(revokeLink.status === 200, `revoke portal link failed: ${revokeLink.text}`);
    portalLinkRevokeResponseSchema.parse(revokeLink.json);
    expectError(
      await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie }),
      401,
      "PORTAL_LINK_REVOKED",
    );
    expectError(
      await rawReq(base, `/api/v1/portal/document-versions/${version2.id}/download`, {
        cookie: customerA.cookie,
      }),
      401,
      "PORTAL_LINK_REVOKED",
    );
    pass(
      `M38.A-4 ${dialect}: staff and granted customer downloaded verified bytes with private attachment headers; other clients got 404; revoked, expired and missing grants plus revoked portal link blocked later reads`,
    );

    // Independent DB invariants and redaction.
    const auditRows = await db.inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'document.%' ORDER BY action ASC",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    const outboxText = JSON.stringify(reviewedOutbox.map((row) => parseJson(row.payload)));
    const counts = await db.inspector.query<{
      checklists: number | string;
      items: number | string;
      versions: number | string;
      grants: number | string;
      scanned: number | string;
      job_exhausted: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM document_checklist) AS checklists, (SELECT COUNT(*) FROM document_item) AS items, (SELECT COUNT(*) FROM document_version) AS versions, (SELECT COUNT(*) FROM document_file_grant) AS grants, (SELECT COUNT(*) FROM job WHERE kind = 'document.scan' AND state = 'completed') AS scanned, (SELECT COUNT(*) FROM outbox WHERE event_type = 'job.exhausted') AS job_exhausted",
    );
    const grantCreatedAudit = auditRows.filter((row) => row.action === "document.grant_created");
    const grantRevokedAudit = auditRows.filter((row) => row.action === "document.grant_revoked");
    const downloadAudit = auditRows.filter((row) => row.action === "document.version_downloaded");
    const schemaRow = await db.inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(
      Number(counts[0]?.checklists) === 1 &&
        Number(counts[0]?.items) === 2 &&
        Number(counts[0]?.versions) === 2 &&
        Number(counts[0]?.grants) === 3 &&
        Number(counts[0]?.scanned) === 2 &&
        Number(counts[0]?.job_exhausted) === 0 &&
        grantCreatedAudit.length === 3 &&
        grantRevokedAudit.length === 1 &&
        downloadAudit.length >= 4 &&
        downloadAudit.some(
          (row) => (parseJson(row.change) as { channel?: string }).channel === "portal",
        ) &&
        downloadAudit.some(
          (row) => (parseJson(row.change) as { channel?: string }).channel === "staff",
        ) &&
        reviewedGrantAudit(revokedGrant, revokedReplay) &&
        !auditText.includes("passport-scan.pdf") &&
        !auditText.includes("passport-scan-v2.pdf") &&
        !auditText.includes("clearer scan") &&
        !auditText.includes(`passport-scan`) &&
        !outboxText.includes("passport-scan") &&
        Number(schemaRow[0]?.schema_level) === 77,
      `document DB invariants mismatch: ${JSON.stringify({ counts, auditRows, schemaRow })}`,
    );
    pass(
      `M38.A-5 ${dialect}: DB rows/audit/outbox counts stayed exact (2 versions, 3 grants, 2 reviewed events, no job exhaustion), audit/outbox redaction held, grant revoke replay was idempotent, and schema level 77 verified`,
    );
  } finally {
    await server.stop();
    await db.handle.close();
    await db.inspector.close();
  }
}

function reviewedGrantAudit(
  first: { revokedAt: number | null },
  replay: { revokedAt: number | null },
): boolean {
  return first.revokedAt !== null && replay.revokedAt === first.revokedAt;
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M38.A checks passed\n");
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
