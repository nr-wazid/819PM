#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  collectionResponseSchema,
  designDetailResponseSchema,
  designListResponseSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M02A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
const workDir = mkdtempSync(join(WORK_DIR, "m02a-"));
const cleanupPaths: string[] = [];

function makeTree(options: {
  cardOrder: "ab" | "ba";
  bindingFieldId?: string;
  missingNode?: boolean;
}) {
  const cardA = {
    id: "card-a",
    type: "card",
    props: { title: "Card A", text: "First" },
    overrides: { mobile: { props: { title: "Mobile A" } } },
    ...(options.bindingFieldId && !options.missingNode
      ? { bindings: [{ prop: "title", fieldId: options.bindingFieldId, sourceKey: "treatments" }] }
      : {}),
    children: [],
  };
  const cardB = {
    id: "card-b",
    type: "card",
    props: { title: "Card B", text: "Second" },
    children: [],
  };
  const children: Array<Record<string, unknown>> =
    options.cardOrder === "ab" ? [cardA, cardB] : [cardB, cardA];
  if (options.missingNode) {
    children.push({
      id: "card-missing",
      type: "card",
      props: { title: "Missing binding" },
      bindings: [
        {
          prop: "title",
          fieldId: options.bindingFieldId ?? "missing-field",
          sourceKey: "treatments",
        },
      ],
      children: [],
    });
  }
  return {
    schemaVersion: 1,
    root: {
      id: "root",
      type: "page",
      props: { title: "Home" },
      children: [
        {
          id: "sec-1",
          type: "section",
          props: { title: "Hero" },
          children,
        },
      ],
    },
  };
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m02a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m02a_${process.pid}`;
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
  const claimToken = `m02a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m02a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const studioPage = await req(base, "/admin/studio");
    check(
      studioPage.status === 200 && studioPage.text.includes("Studio designs"),
      "Studio admin page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/studio"),
      "home page Studio link missing",
    );
    const ownerEmail = `owner-m02a-${dialect}@example.test`;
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
      body: { email: `staff-m02a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/designs"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/designs", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/designs", {
        method: "POST",
        cookie: staffCookie,
        body: { pageKey: "home" },
      }),
      403,
      "FORBIDDEN",
    );

    // CMS collection provides real bound fields for Studio binding validation.
    const collection = collectionResponseSchema.parse(
      (
        await req(base, "/api/v1/collections", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            key: "treatments",
            fields: [
              { key: "title", type: "text", required: true },
              { key: "price", type: "number", required: true },
            ],
          },
        })
      ).json,
    ).collection;
    const titleField = collection.activeSchema?.fields.find((field) => field.key === "title");
    check(titleField !== undefined, "CMS title field missing");
    const designsInitial = designListResponseSchema.parse(
      (await req(base, "/api/v1/designs", { cookie: ownerCookie })).json,
    );
    check(designsInitial.designs.length === 0, "initial designs should be empty");

    const designCreate = await req(base, "/api/v1/designs", {
      method: "POST",
      cookie: ownerCookie,
      body: { pageKey: "home", locale: "en" },
    });
    check(designCreate.status === 201, `design create failed: ${designCreate.text}`);
    const design = designResponseSchema.parse(designCreate.json).design;
    const designAgain = await req(base, "/api/v1/designs", {
      method: "POST",
      cookie: ownerCookie,
      body: { pageKey: "home", locale: "en" },
    });
    check(
      designAgain.status === 200 &&
        designResponseSchema.parse(designAgain.json).design.id === design.id,
      "design get-or-create was not idempotent",
    );
    expectError(
      await req(base, "/api/v1/designs", {
        method: "POST",
        cookie: ownerCookie,
        body: { pageKey: "home", locale: "zz" },
      }),
      404,
      "LOCALE_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/designs/missing", { cookie: ownerCookie }),
      404,
      "DESIGN_NOT_FOUND",
    );

    // M02-1 save, reorder move, reload IDs/overrides/bindings, Puck adapter round-trip.
    const firstSaveTrace = `m02a-save-1-${dialect}`;
    const rev1Response = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": firstSaveTrace },
      body: { base: null, tree: makeTree({ cardOrder: "ab", bindingFieldId: titleField.id }) },
    });
    check(rev1Response.status === 201, `rev1 save failed: ${rev1Response.text}`);
    const rev1 = designRevisionCreateResponseSchema.parse(rev1Response.json);
    check(rev1.issues.length === 0, `rev1 unexpected issues: ${rev1Response.text}`);
    const detail1 = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    const head1 = detail1.headRevision;
    check(head1 !== null, "rev1 head revision missing");
    const root1 = head1.tree.root as Record<string, unknown>;
    const section1 = (root1.children as Array<Record<string, unknown>>)[0];
    const cards1 = (section1?.children ?? []) as Array<Record<string, unknown>>;
    const card1Overrides = (cards1[0]?.overrides ?? {}) as {
      mobile?: { props?: { title?: string } };
    };
    check(
      detail1.design.headRevisionId === rev1.revisionId &&
        head1.id === rev1.revisionId &&
        head1.baseRevisionId === null &&
        head1.tree.schemaVersion === 1 &&
        cards1.map((card) => card.id).join(",") === "card-a,card-b" &&
        card1Overrides.mobile?.props?.title === "Mobile A" &&
        head1.status === "draft",
      "rev1 persistence mismatch",
    );
    const bindingRows1 = await inspector.query<{
      node_id: string;
      prop: string;
      field_id: string;
      source_key: string;
    }>("SELECT node_id, prop, field_id, source_key FROM design_binding WHERE revision_id = ?", [
      rev1.revisionId,
    ]);
    check(
      bindingRows1.length === 1 &&
        bindingRows1[0]?.node_id === "card-a" &&
        bindingRows1[0]?.field_id === titleField.id &&
        bindingRows1[0]?.source_key === "treatments",
      "valid binding row missing",
    );

    const movedRev = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: rev1.revisionId,
        tree: makeTree({ cardOrder: "ba", bindingFieldId: titleField.id }),
      },
    });
    check(movedRev.status === 201, `moved revision save failed: ${movedRev.text}`);
    const rev2 = designRevisionCreateResponseSchema.parse(movedRev.json);
    const detailMoved = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    const movedHead = detailMoved.headRevision;
    check(movedHead !== null, "moved head missing");
    const movedSection = (movedHead.tree.root.children as Array<Record<string, unknown>>)[0];
    const movedCards = (movedSection?.children ?? []) as Array<Record<string, unknown>>;
    const movedOverrides = (movedCards[1]?.overrides ?? {}) as {
      mobile?: { props?: { title?: string } };
    };
    check(
      detailMoved.design.headRevisionId === rev2.revisionId &&
        movedCards.map((card) => card.id).join(",") === "card-b,card-a" &&
        movedOverrides.mobile?.props?.title === "Mobile A",
      "moved tree did not persist order/id/mobile override",
    );

    const puckRev = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: rev2.revisionId,
        tree: {
          root: { props: { title: "Landing" } },
          content: [
            {
              type: "Card",
              props: {
                id: "puck-card",
                title: "Puck Card",
                customKeep: "kept",
                breakpointOverrides: { mobile: { title: "Puck Mobile" } },
              },
            },
          ],
        },
      },
    });
    check(puckRev.status === 201, `puck revision save failed: ${puckRev.text}`);
    const rev3 = designRevisionCreateResponseSchema.parse(puckRev.json);
    const detailPuck = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    const puckHead = detailPuck.headRevision;
    check(puckHead !== null, "Puck head revision missing");
    const puckRoot = puckHead.tree.root as Record<string, unknown>;
    const puckSection = (puckRoot.children as Array<Record<string, unknown>>)[0];
    const puckCard = ((puckSection?.children ?? []) as Array<Record<string, unknown>>)[0];
    const puckOverrides = (puckCard?.overrides ?? {}) as {
      mobile?: { props?: { title?: string } };
    };
    check(
      detailPuck.design.headRevisionId === rev3.revisionId &&
        puckCard !== undefined &&
        (puckRoot.props as Record<string, unknown>).title === "Landing" &&
        puckCard.id === "puck-card" &&
        (puckCard.props as Record<string, unknown>).customKeep === "kept" &&
        puckOverrides.mobile?.props?.title === "Puck Mobile",
      "Puck adapter round-trip persistence mismatch",
    );
    pass(
      `M02-1 ${dialect}: responsive section saved, card reorder/mobile override/ids persisted after reload and Puck input round-tripped`,
    );

    // M02-2 old base save returns recoverable conflict without overwriting head.
    const revisionsBeforeConflict = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
      [design.id],
    );
    const outboxBeforeConflict = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
      [design.id],
    );
    const conflictSave = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: rev2.revisionId,
        tree: makeTree({ cardOrder: "ab", bindingFieldId: titleField.id }),
      },
    });
    expectError(conflictSave, 409, "REVISION_CONFLICT");
    check(
      conflictSave.text.includes(rev3.revisionId),
      `conflict message did not include current head: ${conflictSave.text}`,
    );
    const revisionsAfterConflict = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
      [design.id],
    );
    const outboxAfterConflict = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
      [design.id],
    );
    const headAfterConflict = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    check(
      Number(revisionsAfterConflict[0]?.count) === Number(revisionsBeforeConflict[0]?.count) &&
        Number(outboxAfterConflict[0]?.count) === Number(outboxBeforeConflict[0]?.count) &&
        headAfterConflict.design.headRevisionId === rev3.revisionId,
      "conflicting save overwrote head or wrote revision/outbox",
    );
    const rebasedSave = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: rev3.revisionId,
        tree: makeTree({ cardOrder: "ab", bindingFieldId: titleField.id }),
      },
    });
    check(rebasedSave.status === 201, `rebased save failed: ${rebasedSave.text}`);
    const rev4 = designRevisionCreateResponseSchema.parse(rebasedSave.json);
    check(rev4.issues.length === 0, "rebased save issues unexpected");
    pass(
      `M02-2 ${dialect}: saving from old base returned recoverable 409 REVISION_CONFLICT with current head and preserved head/revision counts`,
    );

    // M02-3 missing field issue names exact node and blocks release until fixed.
    const missingSave = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: rev4.revisionId,
        tree: makeTree({
          cardOrder: "ab",
          bindingFieldId: "missing-field",
          missingNode: true,
        }),
      },
    });
    check(missingSave.status === 201, `missing binding save failed: ${missingSave.text}`);
    const revMissing = designRevisionCreateResponseSchema.parse(missingSave.json);
    const missingIssue = revMissing.issues.find(
      (issue) => issue.code === "missing_field" && issue.nodeId === "card-missing",
    );
    check(
      missingIssue?.severity === "error" &&
        missingIssue.fieldId === "missing-field" &&
        missingIssue.sourceKey === "treatments" &&
        missingIssue.message.includes("card-missing"),
      "missing field issue did not name exact node/field",
    );
    const blockedRelease = await req(
      base,
      `/api/v1/designs/${design.id}/revisions/${revMissing.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    expectError(blockedRelease, 409, "DESIGN_ISSUES_BLOCK_RELEASE");
    check(
      blockedRelease.text.includes("card-missing") &&
        blockedRelease.text.includes("missing-field") &&
        blockedRelease.text.includes("treatments"),
      `blocked release message missing detail: ${blockedRelease.text}`,
    );
    const detailBlocked = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    check(
      detailBlocked.design.headRevisionId === revMissing.revisionId &&
        detailBlocked.headRevision?.status === "draft" &&
        detailBlocked.headRevision.releasedAt === null &&
        detailBlocked.headRevision.issues.length === 1,
      "missing field revision should remain draft/head after blocked release",
    );
    const missingBindings = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM design_binding WHERE revision_id = ?",
      [revMissing.revisionId],
    );
    check(
      Number(missingBindings[0]?.count) === 0,
      "missing field binding should not be persisted as valid binding",
    );
    const fixedSave = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: revMissing.revisionId,
        tree: makeTree({
          cardOrder: "ba",
          bindingFieldId: titleField.id,
          missingNode: true,
        }),
      },
    });
    check(fixedSave.status === 201, `fixed binding save failed: ${fixedSave.text}`);
    const revFixed = designRevisionCreateResponseSchema.parse(fixedSave.json);
    check(revFixed.issues.length === 0, "fixed binding revision still has issues");
    const releaseFixed = await req(
      base,
      `/api/v1/designs/${design.id}/revisions/${revFixed.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(releaseFixed.status === 200, `release failed: ${releaseFixed.text}`);
    const released = designReleaseResponseSchema.parse(releaseFixed.json).revision;
    check(
      released.id === revFixed.revisionId &&
        released.status === "released" &&
        released.releasedAt !== null,
      "released revision mismatch",
    );
    expectError(
      await req(base, `/api/v1/designs/${design.id}/revisions/${rev1.revisionId}/release`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "REVISION_CONFLICT",
    );
    expectError(
      await req(base, `/api/v1/designs/${design.id}/revisions/missing-rev/release`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      404,
      "REVISION_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/designs/missing/revisions/missing-rev/release", {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      404,
      "DESIGN_NOT_FOUND",
    );
    pass(
      `M02-3 ${dialect}: missing field showed node card-missing and blocked release until valid binding was saved and released`,
    );

    // Structural/responsive validation rejects without moving head.
    const headBeforeInvalid = revFixed.revisionId;
    const revisionsBeforeInvalid = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
      [design.id],
    );
    const cardUnderPage = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "Home" },
        children: [{ id: "card-root", type: "card", props: { title: "Bad" }, children: [] }],
      },
    };
    const slotError = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: headBeforeInvalid, tree: cardUnderPage },
    });
    expectError(slotError, 400, "INVALID_REQUEST");
    check(slotError.text.includes("invalid_child_slot"), "slot error missing code");
    const duplicateId = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: headBeforeInvalid,
        tree: {
          schemaVersion: 1,
          root: {
            id: "root",
            type: "page",
            props: { title: "Home" },
            children: [
              {
                id: "sec-1",
                type: "section",
                props: { title: "S" },
                children: [
                  { id: "card-a", type: "card", props: { title: "A" }, children: [] },
                  { id: "card-a", type: "card", props: { title: "B" }, children: [] },
                ],
              },
            ],
          },
        },
      },
    });
    expectError(duplicateId, 400, "INVALID_REQUEST");
    check(duplicateId.text.includes("duplicate_node_id"), "duplicate id error missing code");
    // Construct a tree with an invalid mobile override type and unsupported breakpoint.
    const invalidOverrideTree = makeTree({ cardOrder: "ab", bindingFieldId: titleField.id });
    const invalidCards = (invalidOverrideTree.root.children[0]?.children ?? []) as Array<
      Record<string, unknown>
    >;
    invalidCards[0] = {
      ...invalidCards[0],
      overrides: { mobile: { props: { title: 123 } }, desktop: { props: { title: "x" } } },
    };
    // Use a fresh request because previous one should have succeeded? Check below.
    const invalidOverride = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: headBeforeInvalid, tree: invalidOverrideTree },
    });
    expectError(invalidOverride, 400, "INVALID_REQUEST");
    check(
      invalidOverride.text.includes("invalid_override_type") ||
        invalidOverride.text.includes("invalid_breakpoint"),
      "override validation error missing code",
    );
    expectError(
      await req(base, `/api/v1/designs/${design.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: headBeforeInvalid, tree: { schemaVersion: 99, root: {} } },
      }),
      400,
      "INVALID_REQUEST",
    );
    const detailAfterInvalid = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    const revisionsAfterInvalid = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
      [design.id],
    );
    check(
      detailAfterInvalid.design.headRevisionId === headBeforeInvalid &&
        Number(revisionsAfterInvalid[0]?.count) === Number(revisionsBeforeInvalid[0]?.count),
      "invalid tree save moved head or wrote revision",
    );

    // Audit/outbox privacy and traces.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'design.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      auditRows.some((row) => row.action === "design.created") &&
        auditRows.some((row) => row.action === "design.saved" && row.trace === firstSaveTrace) &&
        auditRows.some((row) => row.action === "design.released"),
      "Studio audit rows/traces missing",
    );
    for (const marker of ["Card A", "Mobile A", "Puck Card", "kept", "card-missing"]) {
      check(!auditText.includes(marker), `Studio audit leaked design content ${marker}`);
    }
    const outboxRows = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ? ORDER BY stream_sequence",
      [design.id],
    );
    check(
      outboxRows.length >= 5 &&
        Number(outboxRows[0]?.stream_sequence) === 1 &&
        outboxRows[0]?.trace === firstSaveTrace &&
        (parseJson(outboxRows[0]?.payload) as Record<string, unknown>).designId === design.id &&
        (parseJson(outboxRows[0]?.payload) as Record<string, unknown>).revisionId ===
          rev1.revisionId,
      "design.saved outbox stream mismatch",
    );
    const releaseOutbox = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'design.released' AND aggregate_id = ?",
      [design.id],
    );
    check(
      releaseOutbox.length === 1 &&
        (parseJson(releaseOutbox[0]?.payload) as Record<string, unknown>).revisionId ===
          revFixed.revisionId,
      "design.released outbox mismatch",
    );
    const dbDesign = await inspector.query<{ head_revision_id: string }>(
      "SELECT head_revision_id FROM design WHERE id = ?",
      [design.id],
    );
    const dbStatuses = await inspector.query<{ status: string; count: number | string }>(
      "SELECT status, COUNT(*) AS count FROM design_revision WHERE design_id = ? GROUP BY status ORDER BY status",
      [design.id],
    );
    const statusMap = new Map(dbStatuses.map((row) => [row.status, Number(row.count)]));
    check(
      dbDesign[0]?.head_revision_id === revFixed.revisionId &&
        (statusMap.get("released") ?? 0) === 1 &&
        (statusMap.get("draft") ?? 0) >= 5,
      "persisted design head/revision statuses mismatch",
    );
    pass(
      `M02.A ${dialect}: Studio audit/outbox traces match and redact tree content; bindings and revision status persisted`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloaded = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    check(
      reloaded.design.headRevisionId === revFixed.revisionId &&
        reloaded.headRevision?.status === "released" &&
        reloaded.headRevision.issues.length === 0 &&
        reloaded.revisions.length >= 6 &&
        reloaded.revisions.some((revision) => revision.id === rev3.revisionId),
      "Studio design/history did not persist after reload",
    );
    pass(
      `M02.A ${dialect}: saved design head, released revision and history with adaptive tree persisted after reload`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M02.A checks passed\n");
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
