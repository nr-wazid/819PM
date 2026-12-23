#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  crmContactDetailResponseSchema,
  crmContactListResponseSchema,
  crmIntakeResponseSchema,
  crmMergeResponseSchema,
  crmMergeReverseResponseSchema,
  crmNoteResponseSchema,
  crmPipelineResponseSchema,
  crmPublicEnquiryResponseSchema,
  crmReviewListResponseSchema,
  crmReviewResponseSchema,
  grantChangeResponseSchema,
  preferencesListResponseSchema,
  preferenceUpdateResponseSchema,
  roleUpsertResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M16A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m16a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m16a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m16a_${process.pid}`;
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
  const claimToken = `m16a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m16a-auth-secret-${dialect}-0123456789abcdef0123456789`,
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
    const ownerId = claimOwnerResponseSchema.parse(claim.json).userId;
    const signIn = await req(base, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signIn.status === 200, "owner sign-in failed");
    const ownerCookie = cookieHeader(signIn.response);

    const staffSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: { email: `staff-${dialect}@example.test`, password: PASSWORD, name: "Staff Two" },
    });
    check(staffSignUp.status === 200, `staff signup failed: ${staffSignUp.text}`);
    const staffUser = (staffSignUp.json as { user?: { id?: string } }).user;
    check(typeof staffUser?.id === "string", "staff userId missing");
    const staffId = staffUser.id;
    const staffCookie = cookieHeader(staffSignUp.response);

    const receptionistSignUp = await req(base, "/api/auth/sign-up/email", {
      method: "POST",
      body: {
        email: `reception-${dialect}@example.test`,
        password: PASSWORD,
        name: "No CRM Access",
      },
    });
    check(receptionistSignUp.status === 200, "receptionist signup failed");
    const receptionistCookie = cookieHeader(receptionistSignUp.response);

    const role = await req(base, "/api/v1/roles", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        name: "crm_staff",
        rules: [{ ability: "crm.manage", scope: "installation" }],
      },
    });
    check(role.status === 200, `crm role create failed: ${role.text}`);
    roleUpsertResponseSchema.parse(role.json);
    const grant = await req(base, "/api/v1/roles/crm_staff/grants", {
      method: "PUT",
      cookie: ownerCookie,
      body: { userId: staffId, scopeKey: "installation", enabled: true },
    });
    check(grant.status === 200, `crm role grant failed: ${grant.text}`);
    grantChangeResponseSchema.parse(grant.json);

    const initialList = await req(base, "/api/v1/contacts", { cookie: ownerCookie });
    check(initialList.status === 200, `initial contacts list failed: ${initialList.text}`);
    check(
      crmContactListResponseSchema.parse(initialList.json).contacts.length === 0,
      "initial contacts should be empty",
    );
    const initialPipeline = crmPipelineResponseSchema.parse(
      (await req(base, "/api/v1/crm/pipeline", { cookie: ownerCookie })).json,
    );
    check(
      initialPipeline.stages.length === 1 &&
        initialPipeline.stages[0]?.stage.label === "New" &&
        initialPipeline.stages[0]?.stage.pipeline === "default" &&
        initialPipeline.stages[0]?.stage.position === 1 &&
        initialPipeline.stages[0]?.leads.length === 0,
      "default CRM stage missing",
    );

    const crmPage = await req(base, "/admin/crm");
    check(
      crmPage.status === 200 && crmPage.text.includes("CRM contacts and enquiries"),
      `CRM admin page missing: ${crmPage.status}`,
    );
    const homePage = await req(base, "/");
    check(homePage.status === 200 && homePage.text.includes("/admin/crm"), "CRM nav link missing");

    // Authorization and validation fail closed.
    expectError(await req(base, "/api/v1/contacts"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/contacts", { cookie: receptionistCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/crm/reviews", { cookie: receptionistCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/crm/pipeline", { cookie: receptionistCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: receptionistCookie,
        body: {
          display: "Blocked",
          activity: { sourceKey: "blocked-1" },
        },
      }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/contacts/intake", {
        method: "POST",
        cookie: ownerCookie,
        body: { activity: { sourceKey: "missing-identity" } },
      }),
      400,
      "INVALID_REQUEST",
    );
    // Receptionist can still submit a public enquiry without disclosing CRM data.
    const publicReception = await req(base, "/api/v1/public/enquiries", {
      method: "POST",
      body: {
        display: "Walk In Public",
        channels: [{ kind: "phone", value: "+44 7700 900123" }],
        activity: { sourceKey: "public-reception-1" },
      },
    });
    check(publicReception.status === 201, `public reception failed: ${publicReception.text}`);
    const publicReceptionBody = crmPublicEnquiryResponseSchema.parse(publicReception.json);
    check(
      publicReceptionBody.status === "recorded" &&
        publicReceptionBody.replayed === false &&
        publicReceptionBody.reviewQueued === false,
      "public new enquiry mismatch",
    );
    check(
      Object.keys(publicReception.json as Record<string, unknown>)
        .sort()
        .join(",") === "replayed,reviewQueued,status",
      "public enquiry leaked extra fields",
    );
    pass(
      `M16.A ${dialect}: crm.manage authorization, validation and public intake field isolation verified`,
    );

    // M16-1: verified subject links both visits to one contact.
    const claraFirst = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Clara Verified",
        verifiedSubject: "clara.verified@example.test",
        channels: [{ kind: "email", value: "Clara.Verified@Example.Test" }],
        source: "reception",
        activity: {
          sourceKey: `clara-visit-1-${dialect}`,
          kind: "phone_enquiry",
          summary: { topic: "facial" },
        },
      },
    });
    check(claraFirst.status === 201, `clara first intake failed: ${claraFirst.text}`);
    const claraFirstBody = crmIntakeResponseSchema.parse(claraFirst.json);
    const claraContact = claraFirstBody.contact;
    check(
      claraFirstBody.resolution === "created" &&
        claraFirstBody.replayed === false &&
        claraContact.state === "active" &&
        claraFirstBody.channels.length === 2 &&
        claraFirstBody.channels.some(
          (channel) => channel.kind === "subject" && channel.verifiedAt !== null,
        ) &&
        claraFirstBody.activity.contactId === claraContact.id &&
        claraFirstBody.leads.length === 1 &&
        claraFirstBody.leads[0]?.stageId === initialPipeline.stages[0]?.stage.id &&
        claraFirstBody.reviewId === null &&
        claraFirstBody.candidateCount === 0,
      `clara first outcome mismatch: ${JSON.stringify(claraFirstBody)}`,
    );
    const claraSecond = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: staffCookie,
      body: {
        display: "Clara V.",
        verifiedSubject: "clara.verified@example.test",
        channels: [{ kind: "email", value: "clara.verified@example.test" }],
        source: "call",
        activity: { sourceKey: `clara-visit-2-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(claraSecond.status === 200, `clara second intake failed: ${claraSecond.text}`);
    const claraSecondBody = crmIntakeResponseSchema.parse(claraSecond.json);
    check(
      claraSecondBody.resolution === "verified" &&
        claraSecondBody.contact.id === claraContact.id &&
        claraSecondBody.channels.length === 2 &&
        claraSecondBody.leads.length === 1 &&
        claraSecondBody.activity.contactId === claraContact.id &&
        claraSecondBody.activity.sourceKey === `clara-visit-2-${dialect}`,
      `clara second outcome mismatch: ${JSON.stringify(claraSecondBody)}`,
    );
    const claraReplay = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        verifiedSubject: "clara.verified@example.test",
        activity: { sourceKey: `clara-visit-2-${dialect}`, kind: "phone_enquiry" },
      },
    });
    check(claraReplay.status === 200, `clara replay failed: ${claraReplay.text}`);
    const claraReplayBody = crmIntakeResponseSchema.parse(claraReplay.json);
    check(
      claraReplayBody.resolution === "replayed" &&
        claraReplayBody.replayed === true &&
        claraReplayBody.contact.id === claraContact.id &&
        claraReplayBody.activity.id === claraSecondBody.activity.id,
      "clara replay created duplicate attribution",
    );
    const claraDetail = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${claraContact.id}`, { cookie: ownerCookie })).json,
    );
    check(
      claraDetail.activities.length === 2 &&
        claraDetail.activities
          .map((activity) => activity.sourceKey)
          .sort()
          .join(",") === [`clara-visit-1-${dialect}`, `clara-visit-2-${dialect}`].sort().join(","),
      `clara detail timeline mismatch: ${JSON.stringify(claraDetail.activities)}`,
    );
    const claraSearch = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts?q=clara.verified%40example.test", { cookie: staffCookie }))
        .json,
    );
    check(
      claraSearch.contacts.length === 1 && claraSearch.contacts[0]?.contact.id === claraContact.id,
      "searchable contact by normalized channel failed",
    );
    pass(
      `M16.A ${dialect}: verified subject attached two visits to one contact, deduplicated replay and searchable by channel`,
    );

    // M16-2: shared phone creates a candidate contact + staff review, no automatic merge.
    const annaIntake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Anna Family",
        channels: [
          { kind: "phone", value: "+1 (555) 010-0100" },
          { kind: "email", value: "anna@example.test" },
        ],
        source: "reception",
        activity: { sourceKey: `anna-walkin-${dialect}`, kind: "walk_in" },
      },
    });
    check(annaIntake.status === 201, `anna intake failed: ${annaIntake.text}`);
    const anna = crmIntakeResponseSchema.parse(annaIntake.json);
    check(
      anna.resolution === "created" &&
        anna.contact.state === "active" &&
        anna.channels.find((channel) => channel.kind === "phone")?.normalized === "+15550100100",
      "anna contact or phone normalization mismatch",
    );
    const benIntake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Ben Family",
        channels: [
          { kind: "phone", value: "+1-555-010-0100" },
          { kind: "email", value: "ben@example.test" },
        ],
        source: "reception",
        activity: { sourceKey: `ben-walkin-${dialect}`, kind: "walk_in" },
      },
    });
    check(benIntake.status === 201, `ben intake failed: ${benIntake.text}`);
    const ben = crmIntakeResponseSchema.parse(benIntake.json);
    check(
      ben.resolution === "candidate" &&
        ben.replayed === false &&
        ben.contact.state === "candidate" &&
        ben.contact.id !== anna.contact.id &&
        ben.reviewId !== null &&
        ben.candidateCount === 1 &&
        ben.channels.length === 2,
      `ben candidate outcome mismatch: ${JSON.stringify(ben)}`,
    );
    const annaDetailAfterBen = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${anna.contact.id}`, { cookie: ownerCookie })).json,
    );
    check(
      annaDetailAfterBen.contact.state === "active" &&
        annaDetailAfterBen.contact.mergedIntoId === null &&
        annaDetailAfterBen.activities.length === 1 &&
        annaDetailAfterBen.channels.length === 2,
      "shared phone auto-merged or altered original contact",
    );
    const benReviewRow = await inspector.query<{
      kind: string;
      status: string;
      candidate_contact_ids: unknown;
      new_contact_id: string;
      source_key: string;
    }>(
      "SELECT kind, status, candidate_contact_ids, new_contact_id, source_key FROM crm_review WHERE id = ?",
      [ben.reviewId],
    );
    check(
      benReviewRow.length === 1 &&
        benReviewRow[0]?.kind === "duplicate_candidate" &&
        benReviewRow[0]?.status === "open" &&
        JSON.stringify(parseJson(benReviewRow[0]?.candidate_contact_ids)) ===
          JSON.stringify([anna.contact.id]) &&
        benReviewRow[0]?.new_contact_id === ben.contact.id &&
        benReviewRow[0]?.source_key === `ben-walkin-${dialect}`,
      `shared phone review row mismatch: ${JSON.stringify(benReviewRow)}`,
    );
    const openReviews = crmReviewListResponseSchema.parse(
      (await req(base, "/api/v1/crm/reviews?status=open", { cookie: ownerCookie })).json,
    );
    check(
      openReviews.reviews.length === 1 && openReviews.reviews[0]?.id === ben.reviewId,
      "open review list mismatch",
    );
    const dismissed = crmReviewResponseSchema.parse(
      (
        await req(base, `/api/v1/crm/reviews/${ben.reviewId}/resolve`, {
          method: "POST",
          cookie: ownerCookie,
          body: { status: "dismissed" },
        })
      ).json,
    );
    check(
      dismissed.review.status === "dismissed" && dismissed.review.resolvedAt !== null,
      "review dismiss mismatch",
    );
    const dismissedAgain = await req(base, `/api/v1/crm/reviews/${ben.reviewId}/resolve`, {
      method: "POST",
      cookie: ownerCookie,
      body: { status: "dismissed" },
    });
    check(dismissedAgain.status === 200, "idempotent review resolution failed");
    expectError(
      await req(base, `/api/v1/crm/reviews/${ben.reviewId}/resolve`, {
        method: "POST",
        cookie: ownerCookie,
        body: { status: "resolved" },
      }),
      409,
      "CRM_REVIEW_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/crm/reviews/missing-review/resolve", {
        method: "POST",
        cookie: ownerCookie,
        body: { status: "dismissed" },
      }),
      404,
      "CRM_REVIEW_NOT_FOUND",
    );

    // Public enquiry matching an already-ambiguous phone keeps details private and queues an ambiguous review.
    const publicAmbiguous = await req(base, "/api/v1/public/enquiries", {
      method: "POST",
      body: {
        display: "Public Caller",
        channels: [{ kind: "phone", value: "+15550100100" }],
        source: "web",
        activity: {
          sourceKey: `public-ambiguous-${dialect}`,
          summary: { message: "please call me" },
        },
      },
    });
    check(publicAmbiguous.status === 201, `public ambiguous failed: ${publicAmbiguous.text}`);
    const publicAmbiguousBody = crmPublicEnquiryResponseSchema.parse(publicAmbiguous.json);
    check(
      publicAmbiguousBody.status === "candidate" &&
        publicAmbiguousBody.replayed === false &&
        publicAmbiguousBody.reviewQueued === true,
      `public ambiguous response mismatch: ${JSON.stringify(publicAmbiguousBody)}`,
    );
    const publicAmbiguousText = JSON.stringify(publicAmbiguous.json);
    check(
      !publicAmbiguousText.includes("Anna") &&
        !publicAmbiguousText.includes("Ben") &&
        !publicAmbiguousText.includes("+15550100100") &&
        !publicAmbiguousText.includes("example.test") &&
        Object.keys(publicAmbiguous.json as Record<string, unknown>)
          .sort()
          .join(",") === "replayed,reviewQueued,status",
      `public enquiry disclosed private details: ${publicAmbiguousText}`,
    );
    const publicReviewRows = await inspector.query<{
      kind: string;
      status: string;
      candidate_contact_ids: unknown;
    }>("SELECT kind, status, candidate_contact_ids FROM crm_review WHERE source_key = ?", [
      `public-ambiguous-${dialect}`,
    ]);
    check(
      publicReviewRows.length === 1 &&
        publicReviewRows[0]?.kind === "ambiguous_channel" &&
        publicReviewRows[0]?.status === "open" &&
        (parseJsonArray(publicReviewRows[0]?.candidate_contact_ids) as string[]).length === 2,
      `ambiguous review mismatch: ${JSON.stringify(publicReviewRows)}`,
    );
    const publicReplay = await req(base, "/api/v1/public/enquiries", {
      method: "POST",
      body: {
        channels: [{ kind: "phone", value: "+15550100100" }],
        activity: { sourceKey: `public-ambiguous-${dialect}` },
      },
    });
    check(publicReplay.status === 200, `public replay failed: ${publicReplay.text}`);
    const publicReplayBody = crmPublicEnquiryResponseSchema.parse(publicReplay.json);
    check(
      publicReplayBody.replayed === true &&
        publicReplayBody.status === "recorded" &&
        publicReplayBody.reviewQueued === false,
      "public replay mismatch",
    );
    expectError(
      await req(base, "/api/v1/public/enquiries", {
        method: "POST",
        body: {
          display: "Impersonator",
          channels: [{ kind: "subject", value: `user:${ownerId}` }],
          activity: { sourceKey: `public-subject-${dialect}` },
        },
      }),
      400,
      "INVALID_REQUEST",
    );
    pass(
      `M16.A ${dialect}: shared phone quarantined with review task, no auto-merge, ambiguous review and public non-disclosure verified`,
    );

    // Merge preserves aliases, activities, leads, notes and the most restrictive consent.
    const ownerGrant = await req(base, "/api/v1/preferences/marketing_email", {
      method: "PUT",
      cookie: ownerCookie,
      body: { channel: "email", choice: "granted", policyVersion: 1 },
    });
    check(ownerGrant.status === 200, `owner consent grant failed: ${ownerGrant.text}`);
    preferenceUpdateResponseSchema.parse(ownerGrant.json);
    const staffDeny = await req(base, "/api/v1/preferences/marketing_email", {
      method: "PUT",
      cookie: staffCookie,
      body: { channel: "email", choice: "denied", policyVersion: 1 },
    });
    check(staffDeny.status === 200, `staff consent deny failed: ${staffDeny.text}`);
    preferenceUpdateResponseSchema.parse(staffDeny.json);

    const ownerContactIntake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Owner Canonical",
        verifiedSubject: `user:${ownerId}`,
        channels: [
          { kind: "email", value: "owner-contact@example.test" },
          { kind: "phone", value: "+44 20 7946 0001" },
        ],
        source: "reception",
        activity: { sourceKey: `merge-canonical-${dialect}`, kind: "enquiry" },
      },
    });
    check(
      ownerContactIntake.status === 201,
      `owner contact intake failed: ${ownerContactIntake.text}`,
    );
    const ownerContact = crmIntakeResponseSchema.parse(ownerContactIntake.json).contact;
    const staffContactIntake = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        display: "Staff Source",
        verifiedSubject: `user:${staffId}`,
        channels: [
          { kind: "email", value: "staff-contact@example.test" },
          { kind: "phone", value: "+44 20 7946 0002" },
        ],
        source: "reception",
        activity: { sourceKey: `merge-source-${dialect}`, kind: "enquiry" },
      },
    });
    check(
      staffContactIntake.status === 201,
      `staff contact intake failed: ${staffContactIntake.text}`,
    );
    const staffContact = crmIntakeResponseSchema.parse(staffContactIntake.json).contact;

    const privateNote = crmNoteResponseSchema.parse(
      (
        await req(base, `/api/v1/contacts/${staffContact.id}/notes`, {
          method: "POST",
          cookie: ownerCookie,
          body: { body: "Owner private note text", visibility: "private" },
        })
      ).json,
    ).note;
    const teamNote = crmNoteResponseSchema.parse(
      (
        await req(base, `/api/v1/contacts/${staffContact.id}/notes`, {
          method: "POST",
          cookie: ownerCookie,
          body: { body: "Shared team note text", visibility: "team" },
        })
      ).json,
    ).note;
    const staffBeforeMerge = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${staffContact.id}`, { cookie: staffCookie })).json,
    );
    check(
      staffBeforeMerge.notes.length === 1 &&
        staffBeforeMerge.notes[0]?.id === teamNote.id &&
        staffBeforeMerge.notes.every((note) => note.id !== privateNote.id),
      "private note leaked to another staff member",
    );
    const ownerBeforeMerge = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${staffContact.id}`, { cookie: ownerCookie })).json,
    );
    check(ownerBeforeMerge.notes.length === 2, "note author cannot see own private note");

    expectError(
      await req(base, `/api/v1/contacts/${ownerContact.id}/merge`, {
        method: "POST",
        cookie: ownerCookie,
        body: {
          sourceId: staffContact.id,
          sourceVersion: staffContact.revision + 5,
          choices: {},
        },
      }),
      409,
      "CRM_MERGE_CONFLICT",
    );
    expectError(
      await req(base, `/api/v1/contacts/${ownerContact.id}/merge`, {
        method: "POST",
        cookie: ownerCookie,
        body: { sourceId: "missing-contact", sourceVersion: 1, choices: {} },
      }),
      404,
      "CRM_CONTACT_NOT_FOUND",
    );
    const mergeResult = await req(base, `/api/v1/contacts/${ownerContact.id}/merge`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceId: staffContact.id,
        sourceVersion: staffContact.revision,
        choices: { display: "canonical" },
      },
    });
    check(mergeResult.status === 200, `merge failed: ${mergeResult.text}`);
    const merge = crmMergeResponseSchema.parse(mergeResult.json);
    check(
      merge.canonicalId === ownerContact.id &&
        merge.sourceId === staffContact.id &&
        merge.canonical.state === "active" &&
        merge.source.state === "merged" &&
        merge.source.mergedIntoId === ownerContact.id &&
        merge.moved.channels === 3 &&
        merge.moved.activities === 1 &&
        merge.moved.leads === 1 &&
        merge.moved.notes === 2 &&
        merge.consentAdjusted === 1,
      `merge response mismatch: ${JSON.stringify(merge)}`,
    );
    const ownerPreferencesAfterMerge = preferencesListResponseSchema.parse(
      (await req(base, "/api/v1/preferences", { cookie: ownerCookie })).json,
    );
    check(
      ownerPreferencesAfterMerge.preferences.some(
        (preference) =>
          preference.purpose === "marketing_email" &&
          preference.channel === "email" &&
          preference.effective === "denied",
      ),
      "merge did not preserve most restrictive consent",
    );
    const mergedSourceDetail = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${staffContact.id}`, { cookie: ownerCookie })).json,
    );
    check(
      mergedSourceDetail.contact.id === ownerContact.id &&
        mergedSourceDetail.channels.length === 6 &&
        mergedSourceDetail.activities.length === 2 &&
        mergedSourceDetail.leads.length === 2 &&
        mergedSourceDetail.notes.length === 2,
      `merged alias detail mismatch: ${JSON.stringify(mergedSourceDetail)}`,
    );
    const mergedSourceForStaff = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${staffContact.id}`, { cookie: staffCookie })).json,
    );
    check(
      mergedSourceForStaff.contact.id === ownerContact.id &&
        mergedSourceForStaff.notes.length === 1 &&
        mergedSourceForStaff.notes[0]?.id === teamNote.id,
      "private note visibility after merge mismatch",
    );
    const channelCountsAfterMerge = await inspector.query<{
      contact_id: string;
      count: number | string;
    }>(
      "SELECT contact_id, COUNT(*) AS count FROM crm_channel WHERE contact_id IN (?, ?) GROUP BY contact_id ORDER BY contact_id",
      [ownerContact.id, staffContact.id],
    );
    const channelCountMap = new Map(
      channelCountsAfterMerge.map((row) => [row.contact_id, Number(row.count)]),
    );
    check(
      channelCountMap.get(ownerContact.id) === 6 &&
        (channelCountMap.get(staffContact.id) ?? 0) === 0,
      `channel rows not reassigned: ${JSON.stringify(channelCountsAfterMerge)}`,
    );
    const activityCountsAfterMerge = await inspector.query<{
      contact_id: string;
      count: number | string;
    }>(
      "SELECT contact_id, COUNT(*) AS count FROM crm_activity WHERE contact_id IN (?, ?) GROUP BY contact_id ORDER BY contact_id",
      [ownerContact.id, staffContact.id],
    );
    const activityCountMap = new Map(
      activityCountsAfterMerge.map((row) => [row.contact_id, Number(row.count)]),
    );
    check(
      activityCountMap.get(ownerContact.id) === 2 &&
        (activityCountMap.get(staffContact.id) ?? 0) === 0,
      "activities not reassigned",
    );
    const mergeAudit = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'crm.contact_merged' ORDER BY at DESC LIMIT 1",
    );
    check(
      mergeAudit.length === 1 &&
        parseJson(mergeAudit[0]?.change).consentAdjusted === 1 &&
        parseJson(mergeAudit[0]?.change).channelCount === 3,
      "merge audit summary mismatch",
    );
    const mergeOutbox = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'contact.merged' ORDER BY occurred_at DESC LIMIT 1",
    );
    check(
      mergeOutbox.length === 1 &&
        parseJson(mergeOutbox[0]?.payload).sourceId === staffContact.id &&
        parseJson(mergeOutbox[0]?.payload).canonicalId === ownerContact.id &&
        parseJson(mergeOutbox[0]?.payload).mergeId === merge.mergeId,
      "contact.merged outbox event mismatch",
    );
    const consentChangedEvents = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'consent.changed'",
    );
    check(
      Number(consentChangedEvents[0]?.count) === 3,
      `consent.changed outbox count mismatch: ${JSON.stringify(consentChangedEvents)}`,
    );
    const consentAudits = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM audit WHERE action = 'consent.changed'",
    );
    check(Number(consentAudits[0]?.count) === 3, "consent.changed audit count mismatch");
    const repeatMerge = await req(base, `/api/v1/contacts/${ownerContact.id}/merge`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        sourceId: staffContact.id,
        sourceVersion: merge.source.revision,
        choices: {},
      },
    });
    expectError(repeatMerge, 409, "CRM_MERGE_CONFLICT");

    // M16-3: replaying the merged source activity attributes once and keeps opt-out.
    const replayAfterMerge = await req(base, "/api/v1/contacts/intake", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        verifiedSubject: `user:${staffId}`,
        activity: { sourceKey: `merge-source-${dialect}`, kind: "enquiry" },
      },
    });
    check(replayAfterMerge.status === 200, `replay after merge failed: ${replayAfterMerge.text}`);
    const replayAfterMergeBody = crmIntakeResponseSchema.parse(replayAfterMerge.json);
    check(
      replayAfterMergeBody.resolution === "replayed" &&
        replayAfterMergeBody.replayed === true &&
        replayAfterMergeBody.contact.id === ownerContact.id &&
        replayAfterMergeBody.activity.contactId === ownerContact.id &&
        replayAfterMergeBody.activity.sourceKey === `merge-source-${dialect}`,
      `replay after merge outcome mismatch: ${JSON.stringify(replayAfterMergeBody)}`,
    );
    const activityTotal = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_activity WHERE source_key = ?",
      [`merge-source-${dialect}`],
    );
    check(Number(activityTotal[0]?.count) === 1, "replay duplicated attribution");
    const ownerPreferencesAfterReplay = preferencesListResponseSchema.parse(
      (await req(base, "/api/v1/preferences", { cookie: ownerCookie })).json,
    );
    check(
      ownerPreferencesAfterReplay.preferences.some(
        (preference) =>
          preference.purpose === "marketing_email" &&
          preference.channel === "email" &&
          preference.effective === "denied",
      ),
      "replay revived withdrawn consent",
    );
    pass(
      `M16.A ${dialect}: merge moved aliases/activities/leads/notes, preserved explicit opt-out, scoped private notes and replay attributed once`,
    );

    // Reversible mapping restores aliases and attribution while consent stays restrictive.
    const reverseResult = await req(base, `/api/v1/contacts/merges/${merge.mergeId}/reverse`, {
      method: "POST",
      cookie: ownerCookie,
    });
    check(reverseResult.status === 200, `reverse merge failed: ${reverseResult.text}`);
    const reversed = crmMergeReverseResponseSchema.parse(reverseResult.json);
    check(
      reversed.canonical.id === ownerContact.id &&
        reversed.canonical.state === "active" &&
        reversed.source.id === staffContact.id &&
        reversed.source.state === "active" &&
        reversed.source.mergedIntoId === null &&
        reversed.source.display === "Staff Source" &&
        reversed.restored.channels === 3 &&
        reversed.restored.activities === 1 &&
        reversed.restored.leads === 1 &&
        reversed.restored.notes === 2,
      `reverse merge mismatch: ${JSON.stringify(reversed)}`,
    );
    const staffDetailAfterReverse = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${staffContact.id}`, { cookie: ownerCookie })).json,
    );
    const ownerDetailAfterReverse = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${ownerContact.id}`, { cookie: ownerCookie })).json,
    );
    check(
      staffDetailAfterReverse.contact.id === staffContact.id &&
        staffDetailAfterReverse.contact.display === "Staff Source" &&
        staffDetailAfterReverse.channels.length === 3 &&
        staffDetailAfterReverse.activities.length === 1 &&
        staffDetailAfterReverse.leads.length === 1 &&
        staffDetailAfterReverse.notes.length === 2 &&
        ownerDetailAfterReverse.channels.length === 3 &&
        ownerDetailAfterReverse.activities.length === 1 &&
        ownerDetailAfterReverse.leads.length === 1 &&
        ownerDetailAfterReverse.notes.length === 0,
      "reverse merge attribution mismatch",
    );
    expectError(
      await req(base, `/api/v1/contacts/merges/${merge.mergeId}/reverse`, {
        method: "POST",
        cookie: ownerCookie,
      }),
      409,
      "CRM_MERGE_CONFLICT",
    );
    expectError(
      await req(base, "/api/v1/contacts/merges/missing-merge/reverse", {
        method: "POST",
        cookie: ownerCookie,
      }),
      404,
      "CRM_MERGE_NOT_FOUND",
    );
    const reverseOutbox = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'contact.merge_reversed'",
    );
    check(Number(reverseOutbox[0]?.count) === 1, "merge reversed event missing");
    const ownerPrefsFinal = preferencesListResponseSchema.parse(
      (await req(base, "/api/v1/preferences", { cookie: ownerCookie })).json,
    );
    check(
      ownerPrefsFinal.preferences.some(
        (preference) =>
          preference.purpose === "marketing_email" &&
          preference.channel === "email" &&
          preference.effective === "denied",
      ),
      "reverse merge should not revive withdrawn consent",
    );
    pass(
      `M16.A ${dialect}: merge mapping reversed aliases, attribution, leads and notes while keeping consent restrictive`,
    );

    // Pipeline, search, DB invariants, audit redaction and persistence after restart.
    const pipeline = crmPipelineResponseSchema.parse(
      (await req(base, "/api/v1/crm/pipeline", { cookie: ownerCookie })).json,
    );
    check(
      pipeline.stages.length === 1 &&
        pipeline.stages[0]?.leads.length === 7 &&
        pipeline.stages[0]?.leads.every((lead) => lead.stageId === pipeline.stages[0]?.stage.id),
      `pipeline leads mismatch: ${JSON.stringify(pipeline)}`,
    );
    const stateRows = await inspector.query<{ state: string; count: number | string }>(
      "SELECT state, COUNT(*) AS count FROM crm_contact GROUP BY state ORDER BY state",
    );
    const stateMap = new Map(stateRows.map((row) => [row.state, Number(row.count)]));
    check(
      stateMap.get("active") === 5 &&
        stateMap.get("candidate") === 2 &&
        (stateMap.get("merged") ?? 0) === 0,
      `final contact state counts mismatch: ${JSON.stringify(stateRows)}`,
    );
    const channelTotal = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_channel",
    );
    check(Number(channelTotal[0]?.count) === 14, "final channel count mismatch");
    const activityTotalFinal = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_activity",
    );
    check(Number(activityTotalFinal[0]?.count) === 8, "final activity count mismatch");
    const leadTotalFinal = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_lead",
    );
    check(Number(leadTotalFinal[0]?.count) === 7, "final lead count mismatch");
    const noteTotalFinal = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_note",
    );
    check(Number(noteTotalFinal[0]?.count) === 2, "final note count mismatch");
    const reviewStates = await inspector.query<{
      status: string;
      kind: string;
      count: number | string;
    }>(
      "SELECT status, kind, COUNT(*) AS count FROM crm_review GROUP BY status, kind ORDER BY status, kind",
    );
    check(
      reviewStates.length === 2 &&
        reviewStates.some(
          (row) =>
            row.status === "dismissed" &&
            row.kind === "duplicate_candidate" &&
            Number(row.count) === 1,
        ) &&
        reviewStates.some(
          (row) =>
            row.status === "open" && row.kind === "ambiguous_channel" && Number(row.count) === 1,
        ),
      `final review states mismatch: ${JSON.stringify(reviewStates)}`,
    );
    const mergeRows = await inspector.query<{ reversed_at: unknown }>(
      "SELECT reversed_at FROM crm_merge WHERE id = ?",
      [merge.mergeId],
    );
    check(
      mergeRows.length === 1 && mergeRows[0]?.reversed_at !== null,
      "merge reversal not persisted",
    );
    const auditActions = await inspector.query<{ action: string; count: number | string }>(
      "SELECT action, COUNT(*) AS count FROM audit WHERE action LIKE 'crm.%' OR action = 'consent.changed' GROUP BY action ORDER BY action",
    );
    const auditMap = new Map(auditActions.map((row) => [row.action, Number(row.count)]));
    check(
      auditMap.get("crm.contact_created") === 5 &&
        auditMap.get("crm.activity_recorded") === 8 &&
        auditMap.get("crm.review_opened") === 2 &&
        auditMap.get("crm.review_resolved") === 1 &&
        auditMap.get("crm.contact_merged") === 1 &&
        auditMap.get("crm.contact_merge_reversed") === 1 &&
        auditMap.get("crm.note_created") === 2 &&
        auditMap.get("consent.changed") === 3,
      `CRM audit action counts mismatch: ${JSON.stringify(auditActions)}`,
    );
    const crmAuditRows = await inspector.query<{ action: string; change: unknown }>(
      "SELECT action, change FROM audit WHERE action LIKE 'crm.%' OR action = 'consent.changed'",
    );
    const auditText = crmAuditRows
      .map((row) => `${row.action}:${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      !auditText.includes("Clara") &&
        !auditText.includes("Anna Family") &&
        !auditText.includes("Ben Family") &&
        !auditText.includes("Owner private note text") &&
        !auditText.includes("Shared team note text") &&
        !auditText.includes("owner-contact@example.test") &&
        !auditText.includes("staff-contact@example.test") &&
        !auditText.includes("+15550100100") &&
        !auditText.includes("please call me"),
      `CRM audit leaked sensitive values: ${auditText}`,
    );
    const schemaRow = await inspector.query<{ schema_level: number | string }>(
      "SELECT schema_level FROM installation LIMIT 1",
    );
    check(Number(schemaRow[0]?.schema_level) === 65, "schema level 65 not recorded");
    pass(
      `M16.A ${dialect}: pipeline, counts, reviews, reversal, audit redaction and schema 65 invariants verified`,
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedStaff = crmContactDetailResponseSchema.parse(
      (await req(base, `/api/v1/contacts/${staffContact.id}`, { cookie: ownerCookie })).json,
    );
    const reloadedPrefs = preferencesListResponseSchema.parse(
      (await req(base, "/api/v1/preferences", { cookie: ownerCookie })).json,
    );
    const reloadedSearch = crmContactListResponseSchema.parse(
      (await req(base, "/api/v1/contacts?q=staff-contact", { cookie: ownerCookie })).json,
    );
    const reloadedActivities = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM crm_activity WHERE contact_id = ?",
      [staffContact.id],
    );
    check(
      reloadedStaff.contact.display === "Staff Source" &&
        reloadedStaff.contact.state === "active" &&
        reloadedStaff.channels.length === 3 &&
        reloadedStaff.activities.length === 1 &&
        reloadedStaff.notes.length === 2 &&
        reloadedSearch.contacts.length === 1 &&
        reloadedSearch.contacts[0]?.contact.id === staffContact.id &&
        Number(reloadedActivities[0]?.count) === 1 &&
        reloadedPrefs.preferences.some(
          (preference) =>
            preference.purpose === "marketing_email" &&
            preference.channel === "email" &&
            preference.effective === "denied",
        ),
      "M16.A state did not persist after restart",
    );
    pass(
      `M16.A ${dialect}: contacts, channels, notes, reversal and consent persisted after restart`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

function parseJsonArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  }
  return [];
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M16.A checks passed\n");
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
