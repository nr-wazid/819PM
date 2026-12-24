#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  crmIntakeResponseSchema,
  documentChecklistCreateResponseSchema,
  documentChecklistResponseSchema,
  documentSignatureCreateResponseSchema,
  documentSignatureListResponseSchema,
  documentVersionReviewResponseSchema,
  portalDocumentsResponseSchema,
  portalDocumentUploadResponseSchema,
  portalInviteCreateResponseSchema,
  portalLinkClaimResponseSchema,
} from "@sbp/contracts";
import { sha256HexBytes } from "@sbp/core";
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
  process.env.M38C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m38c-"));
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
    const path = join(workDir, `m38c-${databaseCounter}.sqlite`);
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
  const name = `svc_m38c_${process.pid}_${databaseCounter}`;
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
  const runWorker = () => {
    const args =
      dialect === "sqlite"
        ? ["--dialect=sqlite", `--path=${db.env.SQLITE_PATH ?? ""}`, "--worker-id=w-m38c", "--once"]
        : ["--dialect=postgres", "--worker-id=w-m38c", "--once"];
    const result = spawnSync(process.execPath, [WORKER_CLI, ...args], {
      env: { ...process.env, ...db.env, ...STORAGE_ENV },
      encoding: "utf8",
      timeout: 60_000,
    });
    check(result.status === 0, `worker failed: ${result.stderr || result.stdout}`);
  };
  const sha256Text = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
  const port = await freePort();
  const env = {
    ...db.env,
    ...STORAGE_ENV,
    BETTER_AUTH_SECRET: `m38c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: `m38c-claim-${dialect}-${process.pid}`,
    ERASURE_LEDGER_PATH: join(workDir, `ledger-${dialect}.jsonl`),
  };
  const server = await startServer(env, port);
  const base = server.baseUrl;
  let regulatedServer: Server | null = null;
  try {
    const ownerEmail = `owner-m38c-${dialect}@example.test`;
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
    const ownerCookie = cookieHeader(ownerSignIn.response);
    async function makeUser(label: string) {
      const email = `${label}-m38c-${dialect}@example.test`;
      const response = await req(base, "/api/auth/sign-up/email", {
        method: "POST",
        body: { email, password: PASSWORD, name: `M38C ${label}` },
      });
      check(response.status === 200, `${label} signup failed: ${response.text}`);
      const user = (response.json as { user?: { id?: string } }).user;
      check(typeof user?.id === "string", `${label} id missing`);
      const portalGrant = await req(base, "/api/v1/roles/portal/grants", {
        method: "PUT",
        cookie: ownerCookie,
        body: { userId: user.id, scopeKey: "self", enabled: true },
      });
      check(portalGrant.status === 200, `${label} portal grant failed: ${portalGrant.text}`);
      return { id: user.id, email, cookie: cookieHeader(response.response) };
    }
    const customerA = await makeUser("signer");
    const customerB = await makeUser("outsider");
    async function intake(label: string, user: { email: string }) {
      const response = await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: {
          display: `Document Signer ${label} ${dialect}`,
          verifiedSubject: user.email,
          channels: [{ kind: "email", value: user.email }],
          source: "reception",
          activity: { sourceKey: `m38c-contact-${label}-${dialect}`, kind: "phone_enquiry" },
        },
      });
      check(response.status === 201, `contact ${label} failed: ${response.text}`);
      return crmIntakeResponseSchema.parse(response.json).contact;
    }
    const contactA = await intake("A", customerA);
    const contactB = await intake("B", customerB);
    async function linkPortal(contactId: string, customer: { cookie: string }) {
      const inviteRes = await req(base, "/api/v1/portal/links/invites", {
        method: "POST",
        cookie: ownerCookie,
        body: { contactId, expiresInMinutes: 60 },
      });
      check(inviteRes.status === 201, `portal invite failed: ${inviteRes.text}`);
      const invite = portalInviteCreateResponseSchema.parse(inviteRes.json);
      const claimRes = await req(base, "/api/v1/portal/links/claim", {
        method: "POST",
        cookie: customer.cookie,
        body: { actionToken: invite.actionToken },
      });
      check(claimRes.status === 201, `portal claim failed: ${claimRes.text}`);
      portalLinkClaimResponseSchema.parse(claimRes.json);
    }
    await linkPortal(contactA.id, customerA);
    await linkPortal(contactB.id, customerB);

    const checklistRes = await req(base, "/api/v1/document-checklists", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        contactId: contactA.id,
        ownerUserId: ownerId,
        items: [{ label: "Service agreement", required: true, allowedTypes: ["application/pdf"] }],
      },
    });
    check(checklistRes.status === 201, `checklist failed: ${checklistRes.text}`);
    const checklist = documentChecklistCreateResponseSchema.parse(checklistRes.json).checklist;
    const item = checklist.items[0];
    check(
      checklist.state === "open" &&
        checklist.signatures.length === 0 &&
        item !== undefined &&
        item.state === "requested",
      `initial checklist mismatch: ${JSON.stringify(checklist)}`,
    );
    const adminPage = await req(base, "/admin/documents");
    const portalPage = await req(base, "/portal/documents");
    check(
      adminPage.status === 200 &&
        adminPage.text.includes("Documents and checklists") &&
        portalPage.status === 200 &&
        portalPage.text.includes("Document checklist"),
      "document pages missing",
    );
    const emptySignatureList = await req(
      base,
      `/api/v1/document-versions/${"00000000-0000-4000-8000-000000000000"}/signatures`,
      { cookie: ownerCookie },
    );
    expectError(emptySignatureList, 404, "DOCUMENT_VERSION_NOT_FOUND");

    const pdfV1 = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Dialect (${dialect}-m38c-v1) >>\nendobj\n%%EOF\n`,
    );
    const pdfV2 = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Dialect (${dialect}-m38c-v2) >>\nendobj\n%%EOF\n`,
    );
    const pdfV3 = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Dialect (${dialect}-m38c-v3) >>\nendobj\n%%EOF\n`,
    );
    const expectedDigest1 = sha256HexBytes(pdfV1);
    const expectedDigest2 = sha256HexBytes(pdfV2);
    const expectedDigest3 = sha256HexBytes(pdfV3);
    const uploadUrl = `/api/v1/portal/document-items/${item.id}/versions`;
    async function uploadVersion(bytes: Uint8Array, filename: string) {
      const uploadRes = await rawReq(base, uploadUrl, {
        method: "PUT",
        cookie: customerA.cookie,
        headers: {
          "content-type": "application/pdf",
          "x-document-filename": encodeURIComponent(filename),
        },
        bytes,
      });
      check(uploadRes.status === 201, `upload ${filename} failed: ${uploadRes.text}`);
      return portalDocumentUploadResponseSchema.parse(uploadRes.json).version;
    }
    const version1 = await uploadVersion(pdfV1, "agreement-v1.pdf");
    const statement1 = "I have reviewed and intend to sign version one.";
    const signUrl = (versionId: string) =>
      `/api/v1/portal/document-versions/${encodeURIComponent(versionId)}/signatures`;
    const quarantineSign = await req(base, signUrl(version1.id), {
      method: "POST",
      cookie: customerA.cookie,
      body: {
        versionNumber: 1,
        digest: expectedDigest1,
        intent: "sign_document",
        statement: statement1,
      },
    });
    expectError(quarantineSign, 409, "DOCUMENT_VERSION_QUARANTINED");
    const portalQuarantined = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    const quarantinedVersionView = portalQuarantined.checklists[0]?.items[0]?.versions[0];
    check(
      quarantinedVersionView?.canSign === false && quarantinedVersionView?.signature === null,
      `quarantined portal view mismatch: ${JSON.stringify(quarantinedVersionView)}`,
    );
    runWorker();
    const portalReady1 = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    const ready1 = portalReady1.checklists[0]?.items[0]?.versions[0];
    check(
      ready1?.state === "ready_for_review" &&
        ready1.digest === expectedDigest1 &&
        ready1.canSign === true &&
        ready1.signature === null &&
        ready1.canDownload === false,
      `post-scan portal view mismatch: ${JSON.stringify(ready1)}`,
    );

    const signaturePayload1 = {
      versionNumber: version1.number,
      digest: expectedDigest1,
      intent: "sign_document",
      statement: statement1,
    };
    expectError(
      await req(base, signUrl(version1.id), { method: "POST", body: signaturePayload1 }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, signUrl(version1.id), {
        method: "POST",
        cookie: ownerCookie,
        body: signaturePayload1,
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, signUrl(version1.id), {
        method: "POST",
        cookie: customerB.cookie,
        body: signaturePayload1,
      }),
      404,
      "DOCUMENT_VERSION_NOT_FOUND",
    );
    expectError(
      await req(base, signUrl(version1.id), {
        method: "POST",
        cookie: customerA.cookie,
        body: {
          versionNumber: 1,
          digest: expectedDigest1,
          intent: "sign_document",
          statement: "  ",
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, signUrl(version1.id), {
        method: "POST",
        cookie: customerA.cookie,
        body: { ...signaturePayload1, intent: "acknowledge" },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, signUrl(version1.id), {
        method: "POST",
        cookie: customerA.cookie,
        body: { ...signaturePayload1, versionNumber: 2 },
      }),
      409,
      "DOCUMENT_SIGNATURE_VERSION_MISMATCH",
    );
    expectError(
      await req(base, signUrl(version1.id), {
        method: "POST",
        cookie: customerA.cookie,
        body: { ...signaturePayload1, digest: expectedDigest2 },
      }),
      409,
      "DOCUMENT_SIGNATURE_DIGEST_MISMATCH",
    );
    expectError(
      await req(base, signUrl(version1.id), {
        method: "POST",
        cookie: customerA.cookie,
        body: { ...signaturePayload1, regulated: true },
      }),
      409,
      "DOCUMENT_SIGNATURE_REGULATED_UNAVAILABLE",
    );
    expectError(
      await req(base, `/api/v1/document-versions/${version1.id}/signatures`),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, `/api/v1/document-versions/${version1.id}/signatures`, {
        cookie: customerA.cookie,
      }),
      403,
      "FORBIDDEN",
    );
    const emptyStaffList = documentSignatureListResponseSchema.parse(
      (
        await req(base, `/api/v1/document-versions/${version1.id}/signatures`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const reviewNeeds = await req(base, `/api/v1/document-versions/${version1.id}/review`, {
      method: "POST",
      cookie: ownerCookie,
      body: { decision: "needs_changes", reason: "Replace with the updated agreement" },
    });
    check(reviewNeeds.status === 200, `needs_changes review failed: ${reviewNeeds.text}`);
    expectError(
      await req(base, signUrl(version1.id), {
        method: "POST",
        cookie: customerA.cookie,
        body: signaturePayload1,
      }),
      409,
      "DOCUMENT_VERSION_NOT_SIGNABLE",
    );
    const signaturesAfterRejected = await db.inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM document_signature",
    );
    check(
      emptyStaffList.signatures.length === 0 && Number(signaturesAfterRejected[0]?.count) === 0,
      "rejected/invalid signature attempts created rows",
    );
    pass(
      `M38.C-1 ${dialect}: quarantined, rejected, unauthenticated, non-portal, unrelated-contact, malformed, wrong-version, and unapproved regulated signature attempts were refused without creating signature rows`,
    );

    const version2 = await uploadVersion(pdfV2, "agreement-v2.pdf");
    check(
      version2.number === 2 && version2.state === "quarantined",
      `version2 upload mismatch: ${JSON.stringify(version2)}`,
    );
    runWorker();
    const portalReady2 = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    const ready2Versions = portalReady2.checklists[0]?.items[0]?.versions ?? [];
    const ready2 = ready2Versions.find((candidate) => candidate.id === version2.id);
    const old1 = ready2Versions.find((candidate) => candidate.id === version1.id);
    check(
      ready2?.number === 2 &&
        ready2.state === "ready_for_review" &&
        ready2.canSign === true &&
        ready2.signature === null &&
        old1?.signature === null &&
        old1.canSign === false,
      `v2 fresh review view mismatch: ${JSON.stringify(ready2Versions)}`,
    );
    const statement2 = "I explicitly sign version two of the service agreement.";
    const beforeSign2 = Date.now();
    const sign2Res = await req(base, signUrl(version2.id), {
      method: "POST",
      cookie: customerA.cookie,
      body: {
        versionNumber: version2.number,
        digest: expectedDigest2,
        intent: "sign_document",
        statement: `  ${statement2}  `,
      },
    });
    check(sign2Res.status === 201, `sign v2 failed: ${sign2Res.text}`);
    const signed2 = documentSignatureCreateResponseSchema.parse(sign2Res.json);
    const signature2 = signed2.signature;
    const evidence2 = signature2.evidence as Record<string, unknown>;
    check(
      signed2.replayed === false &&
        signature2.versionId === version2.id &&
        signature2.signerSubject === `contact:${contactA.id}` &&
        signature2.signerUserId === customerA.id &&
        signature2.digest === expectedDigest2 &&
        version2.digest === expectedDigest2 &&
        signature2.statement === statement2 &&
        signature2.signedAt >= beforeSign2 &&
        signature2.signedAt <= Date.now() &&
        evidence2.method === "portal_explicit_intent" &&
        evidence2.assurance === "standard" &&
        evidence2.versionId === version2.id &&
        evidence2.versionNumber === 2 &&
        evidence2.versionDigest === expectedDigest2 &&
        evidence2.intent === "sign_document" &&
        evidence2.signerSubject === `contact:${contactA.id}` &&
        evidence2.signerUserId === customerA.id &&
        evidence2.statementDigest === sha256Text(statement2) &&
        typeof evidence2.evidenceDigest === "string" &&
        /^[0-9a-f]{64}$/.test(evidence2.evidenceDigest) &&
        evidence2.evidenceDigest !== evidence2.statementDigest &&
        evidence2.regulatedReviewRef === undefined,
      `v2 signature evidence mismatch: ${JSON.stringify(signed2)}`,
    );
    const sign2ReplayRes = await req(base, signUrl(version2.id), {
      method: "POST",
      cookie: customerA.cookie,
      body: {
        versionNumber: version2.number,
        digest: expectedDigest2,
        intent: "sign_document",
        statement: statement2,
      },
    });
    check(sign2ReplayRes.status === 200, `sign v2 replay failed: ${sign2ReplayRes.text}`);
    const signed2Replay = documentSignatureCreateResponseSchema.parse(sign2ReplayRes.json);
    expectError(
      await req(base, signUrl(version2.id), {
        method: "POST",
        cookie: customerA.cookie,
        body: {
          versionNumber: version2.number,
          digest: expectedDigest2,
          intent: "sign_document",
          statement: "A different statement for the same version.",
        },
      }),
      409,
      "DOCUMENT_SIGNATURE_CONFLICT",
    );
    check(
      signed2Replay.replayed === true &&
        signed2Replay.signature.id === signature2.id &&
        signed2Replay.signature.signedAt === signature2.signedAt,
      `v2 signature replay mismatch: ${JSON.stringify(signed2Replay)}`,
    );
    const portalSigned2 = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    const portalSigned2Version = portalSigned2.checklists[0]?.items[0]?.versions.find(
      (candidate) => candidate.id === version2.id,
    );
    const staffList2 = documentSignatureListResponseSchema.parse(
      (
        await req(base, `/api/v1/document-versions/${version2.id}/signatures`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    const checklistSigned2 = documentChecklistResponseSchema.parse(
      (await req(base, `/api/v1/document-checklists/${checklist.id}`, { cookie: ownerCookie }))
        .json,
    ).checklist;
    check(
      portalSigned2Version?.signature?.id === signature2.id &&
        portalSigned2Version.canSign === false &&
        staffList2.signatures.length === 1 &&
        staffList2.signatures[0]?.id === signature2.id &&
        checklistSigned2.signatures.length === 1 &&
        checklistSigned2.signatures[0]?.versionId === version2.id,
      `v2 signed views mismatch: ${JSON.stringify({ portalSigned2Version, staffList2, checklistSigned2 })}`,
    );

    const version3 = await uploadVersion(pdfV3, "agreement-v3.pdf");
    check(
      version3.number === 3 && version3.state === "quarantined",
      `version3 upload mismatch: ${JSON.stringify(version3)}`,
    );
    runWorker();
    const portalReady3 = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    const ready3Versions = portalReady3.checklists[0]?.items[0]?.versions ?? [];
    const ready3 = ready3Versions.find((candidate) => candidate.id === version3.id);
    const retained2 = ready3Versions.find((candidate) => candidate.id === version2.id);
    check(
      ready3?.number === 3 &&
        ready3.state === "ready_for_review" &&
        ready3.canSign === true &&
        ready3.signature === null &&
        retained2?.signature?.id === signature2.id &&
        retained2.signature.digest === expectedDigest2 &&
        retained2.canSign === false,
      `v3 did not require fresh signature/review: ${JSON.stringify(ready3Versions)}`,
    );
    const regulatedRef = "legal-review-2026-12";
    const port2 = await freePort();
    regulatedServer = await startServer(
      { ...env, DOCUMENT_SIGNATURE_REGULATED_REVIEW_REF: regulatedRef },
      port2,
    );
    const base2 = regulatedServer.baseUrl;
    const statement3 = "I explicitly sign version three under the reviewed process.";
    const sign3Res = await req(base2, signUrl(version3.id), {
      method: "POST",
      cookie: customerA.cookie,
      body: {
        versionNumber: version3.number,
        digest: expectedDigest3,
        intent: "sign_document",
        statement: statement3,
        regulated: true,
      },
    });
    check(sign3Res.status === 201, `regulated sign v3 failed: ${sign3Res.text}`);
    const signed3 = documentSignatureCreateResponseSchema.parse(sign3Res.json);
    const signature3 = signed3.signature;
    const evidence3 = signature3.evidence as Record<string, unknown>;
    check(
      signed3.replayed === false &&
        signature3.id !== signature2.id &&
        signature3.versionId === version3.id &&
        signature3.signerSubject === `contact:${contactA.id}` &&
        signature3.signerUserId === customerA.id &&
        signature3.digest === expectedDigest3 &&
        signature3.statement === statement3 &&
        evidence3.assurance === "regulated" &&
        evidence3.regulatedReviewRef === regulatedRef &&
        evidence3.versionNumber === 3 &&
        evidence3.versionDigest === expectedDigest3 &&
        evidence3.statementDigest === sha256Text(statement3) &&
        typeof evidence3.evidenceDigest === "string" &&
        /^[0-9a-f]{64}$/.test(evidence3.evidenceDigest),
      `regulated v3 signature mismatch: ${JSON.stringify(signed3)}`,
    );
    await regulatedServer.stop();
    regulatedServer = null;

    const reviewAccept = await req(base, `/api/v1/document-versions/${version3.id}/review`, {
      method: "POST",
      cookie: ownerCookie,
      body: { decision: "accept" },
    });
    check(reviewAccept.status === 200, `accept review failed: ${reviewAccept.text}`);
    const accepted = documentVersionReviewResponseSchema.parse(reviewAccept.json);
    const portalFinal = portalDocumentsResponseSchema.parse(
      (await req(base, "/api/v1/portal/documents", { cookie: customerA.cookie })).json,
    );
    const finalItem = portalFinal.checklists[0]?.items[0];
    const finalVersions = finalItem?.versions ?? [];
    const final3 = finalVersions.find((candidate) => candidate.id === version3.id);
    const final2 = finalVersions.find((candidate) => candidate.id === version2.id);
    const final1 = finalVersions.find((candidate) => candidate.id === version1.id);
    const replay3 = documentSignatureCreateResponseSchema.parse(
      (
        await req(base, signUrl(version3.id), {
          method: "POST",
          cookie: customerA.cookie,
          body: {
            versionNumber: version3.number,
            digest: expectedDigest3,
            intent: "sign_document",
            statement: statement3,
            regulated: true,
          },
        })
      ).json,
    );
    check(
      accepted.version.state === "accepted" &&
        accepted.checklistState === "completed" &&
        portalFinal.checklists[0]?.state === "completed" &&
        finalItem?.state === "accepted" &&
        final3?.signature?.id === signature3.id &&
        final3.canSign === false &&
        final2?.signature?.id === signature2.id &&
        final1?.signature === null &&
        replay3.replayed === true &&
        replay3.signature.id === signature3.id,
      `final signed checklist mismatch: ${JSON.stringify({ accepted, finalItem, replay3 })}`,
    );
    pass(
      `M38.C-2 ${dialect}: standard signature bound signer/time/version/digest with replay and conflict handling; replacement uploads required fresh scan/review and never inherited signatures; regulated mode was rejected without a review reference and recorded regulated evidence when configured`,
    );

    const signatureRows = await db.inspector.query<{
      id: string;
      version_id: string;
      signer_subject: string;
      signer_user_id: string;
      digest: string;
      statement: string;
      evidence: unknown;
      signed_at: number | string;
      version_digest: string;
      version_number: number | string;
    }>(
      "SELECT s.id, s.version_id, s.signer_subject, s.signer_user_id, s.digest, s.statement, s.evidence, s.signed_at, v.digest AS version_digest, v.number AS version_number FROM document_signature s JOIN document_version v ON v.id = s.version_id ORDER BY v.number ASC",
    );
    const storedEvidence2 = parseJson<Record<string, unknown>>(signatureRows[0]?.evidence);
    const storedEvidence3 = parseJson<Record<string, unknown>>(signatureRows[1]?.evidence);
    const signedAudits = await db.inspector.query<{ target_key: string; change: unknown }>(
      "SELECT target_key, change FROM audit WHERE action = 'document.signed' ORDER BY at ASC, id ASC",
    );
    const signedOutbox = await db.inspector.query<{
      aggregate_type: string;
      aggregate_id: string;
      stream_sequence: number | string;
      event_type: string;
      event_version: number | string;
      payload: unknown;
    }>(
      "SELECT aggregate_type, aggregate_id, stream_sequence, event_type, event_version, payload FROM outbox WHERE event_type = 'document.signed' ORDER BY occurred_at ASC, id ASC",
    );
    const finalCounts = await db.inspector.query<{
      checklists: number | string;
      items: number | string;
      versions: number | string;
      signatures: number | string;
      reviewed: number | string;
      scanned: number | string;
      schema_level: number | string;
    }>(
      "SELECT (SELECT COUNT(*) FROM document_checklist) AS checklists, (SELECT COUNT(*) FROM document_item) AS items, (SELECT COUNT(*) FROM document_version) AS versions, (SELECT COUNT(*) FROM document_signature) AS signatures, (SELECT COUNT(*) FROM audit WHERE action = 'document.reviewed') AS reviewed, (SELECT COUNT(*) FROM job WHERE kind = 'document.scan' AND state = 'completed') AS scanned, (SELECT schema_level FROM installation LIMIT 1) AS schema_level",
    );
    const auditText = JSON.stringify(signedAudits);
    const outboxText = JSON.stringify(signedOutbox);
    const auditChanges = signedAudits.map((row) => parseJson<Record<string, unknown>>(row.change));
    check(
      signatureRows.length === 2 &&
        signatureRows[0]?.version_id === version2.id &&
        Number(signatureRows[0]?.version_number) === 2 &&
        signatureRows[0]?.digest === expectedDigest2 &&
        signatureRows[0]?.version_digest === expectedDigest2 &&
        signatureRows[0]?.signer_subject === `contact:${contactA.id}` &&
        signatureRows[0]?.signer_user_id === customerA.id &&
        signatureRows[0]?.statement === statement2 &&
        storedEvidence2.assurance === "standard" &&
        storedEvidence2.regulatedReviewRef === undefined &&
        signatureRows[1]?.version_id === version3.id &&
        Number(signatureRows[1]?.version_number) === 3 &&
        signatureRows[1]?.digest === expectedDigest3 &&
        signatureRows[1]?.version_digest === expectedDigest3 &&
        signatureRows[1]?.signer_subject === `contact:${contactA.id}` &&
        signatureRows[1]?.signer_user_id === customerA.id &&
        signatureRows[1]?.statement === statement3 &&
        storedEvidence3.assurance === "regulated" &&
        storedEvidence3.regulatedReviewRef === regulatedRef &&
        signedAudits.length === 2 &&
        auditChanges.some(
          (change) => change.versionId === version2.id && change.assurance === "standard",
        ) &&
        auditChanges.some(
          (change) =>
            change.versionId === version3.id &&
            change.assurance === "regulated" &&
            change.regulatedUse === true &&
            change.regulatedReviewProvided === true,
        ) &&
        signedAudits.every((row) => row.target_key.startsWith("document_signature:")) &&
        !auditText.includes(statement2) &&
        !auditText.includes(statement3) &&
        !auditText.includes("agreement-v3.pdf") &&
        !auditText.includes(customerA.email) &&
        !auditText.includes(customerB.email) &&
        signedOutbox.length === 2 &&
        signedOutbox.every(
          (row) =>
            row.aggregate_type === "document_version" &&
            Number(row.stream_sequence) === 1 &&
            Number(row.event_version) === 1,
        ) &&
        signedOutbox.some(
          (row) =>
            row.aggregate_id === version2.id &&
            parseJson<{ assurance?: unknown }>(row.payload).assurance === "standard" &&
            parseJson<{ signingId?: unknown }>(row.payload).signingId === signature2.id,
        ) &&
        signedOutbox.some(
          (row) =>
            row.aggregate_id === version3.id &&
            parseJson<{ assurance?: unknown }>(row.payload).assurance === "regulated" &&
            parseJson<{ signingId?: unknown }>(row.payload).signingId === signature3.id,
        ) &&
        !outboxText.includes(statement2) &&
        !outboxText.includes(statement3) &&
        !outboxText.includes("agreement-v3.pdf") &&
        !outboxText.includes(customerA.email) &&
        !outboxText.includes(regulatedRef) &&
        Number(finalCounts[0]?.checklists) === 1 &&
        Number(finalCounts[0]?.items) === 1 &&
        Number(finalCounts[0]?.versions) === 3 &&
        Number(finalCounts[0]?.signatures) === 2 &&
        Number(finalCounts[0]?.reviewed) === 2 &&
        Number(finalCounts[0]?.scanned) === 3 &&
        Number(finalCounts[0]?.schema_level) === 89,
      `M38.C persistence/evidence mismatch: ${JSON.stringify({
        signatureRows,
        signedAudits,
        signedOutbox,
        finalCounts,
      })}`,
    );
    pass(
      `M38.C-3 ${dialect}: 2 signatures persisted on distinct versions (3 versions total) with matching digests, signer/time/evidence, redacted signed audit/outbox (stream sequence 1 each), reviewed/scanned counts, and schema level 89`,
    );
  } finally {
    if (regulatedServer) await regulatedServer.stop();
    await server.stop();
    await db.handle.close();
    await db.inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M38.C checks passed\n");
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
