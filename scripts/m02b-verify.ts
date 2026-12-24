#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  claimOwnerResponseSchema,
  cmsEntryCreateResponseSchema,
  cmsEntryPublishResponseSchema,
  collectionResponseSchema,
  designDetailResponseSchema,
  designListResponseSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  presetDefaultCollectionSchema,
  sitePreviewResponseSchema,
  sitePublicPageResponseSchema,
  studioSharedSectionListResponseSchema,
} from "@sbp/contracts";
import { resolveStudioTreeForBreakpoint, type StudioTree } from "@sbp/core";
import { bootstrapInstallation, type DatabaseHandle, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M02B_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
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
const workDir = mkdtempSync(join(WORK_DIR, "m02b-"));
const cleanupPaths: string[] = [];

interface FixtureIds {
  titleFieldId: string;
  repeaterFieldId: string;
  nameSubfield: string;
  descriptionSubfield: string;
  priceSubfield: string;
}

function makeSharedTree(input: {
  fixture: FixtureIds;
  title?: string;
  mobileTitle?: string;
  sharedKey?: string | null;
  sharedId?: string;
  layout?: Record<string, unknown>;
  mobileLayout?: Record<string, unknown>;
  referenceOnly?: boolean;
}): Record<string, unknown> {
  const sharedKey = input.sharedKey === undefined ? "promo" : input.sharedKey;
  const sharedId = input.sharedId ?? "sec-shared-a";
  const sharedNode: Record<string, unknown> = {
    id: sharedId,
    type: "section",
    ...(sharedKey !== null ? { sharedKey } : {}),
    ...(input.referenceOnly
      ? { props: {}, children: [] }
      : {
          props: { title: input.title ?? "Promo", theme: "light" },
          layout: input.layout ?? { direction: "row", columns: 2, gap: "md" },
          overrides: {
            mobile: {
              props: { title: input.mobileTitle ?? "Promo Mobile" },
              layout: input.mobileLayout ?? { direction: "column" },
            },
          },
          children: [
            {
              id: "card-items",
              type: "card",
              props: { title: "Items" },
              bindings: [
                {
                  prop: "items",
                  fieldId: input.fixture.repeaterFieldId,
                  sourceKey: "treatments",
                },
              ],
              children: [
                {
                  id: "item-title",
                  type: "heading",
                  props: { text: "" },
                  bindings: [
                    {
                      prop: "text",
                      fieldId: input.fixture.repeaterFieldId,
                      sourceKey: "treatments",
                      subfield: input.fixture.nameSubfield,
                    },
                  ],
                  children: [],
                },
                {
                  id: "item-desc",
                  type: "text",
                  props: { text: "" },
                  bindings: [
                    {
                      prop: "text",
                      fieldId: input.fixture.repeaterFieldId,
                      sourceKey: "treatments",
                      subfield: input.fixture.descriptionSubfield,
                    },
                  ],
                  children: [],
                },
              ],
            },
          ],
        }),
  };
  return {
    schemaVersion: 1,
    root: {
      id: "root",
      type: "page",
      props: { title: "Home" },
      children: [sharedNode],
    },
  };
}

function sharedSectionOf(tree: Record<string, unknown>): Record<string, unknown> {
  const root = tree.root as Record<string, unknown>;
  const children = (root.children ?? []) as Array<Record<string, unknown>>;
  const found = children.find((child) => typeof child.sharedKey === "string");
  check(found !== undefined, "shared section node missing from tree");
  return found;
}

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  const contractPreset = presetDefaultCollectionSchema.safeParse({
    key: "treatments",
    fields: [
      { key: "title", type: "text", required: true },
      { key: "summary", type: "rich_text" },
      {
        key: "items",
        type: "repeater",
        subfields: [
          { key: "name", type: "text", required: true },
          { key: "price", type: "number", min: 0 },
        ],
      },
    ],
  });
  check(contractPreset.success, "G1-02 preset default collection rejected repeater/rich_text");
  check(
    !presetDefaultCollectionSchema.safeParse({
      key: "broken",
      fields: [{ key: "items", type: "repeater" }],
    }).success,
    "G1-02 preset default collection accepted invalid repeater",
  );
  let env: Record<string, string>;
  let inspector: Inspector;
  let openWriteHandle: () => DatabaseHandle;
  if (dialect === "sqlite") {
    const path = join(workDir, "m02b.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
    openWriteHandle = () => openSqliteDatabase(path);
  } else {
    const name = `svc_m02b_${process.pid}`;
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
    openWriteHandle = () => openPostgresDatabase(target);
  }
  const affectedOrder = (pages: readonly { locale: string; pageKey: string }[]): string =>
    pages.map((page) => `${page.locale}:${page.pageKey}`).join(",");
  const port = await freePort();
  const claimToken = `m02b-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m02b-auth-secret-${dialect}-0123456789abcdef0123456789`,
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
    const cmsPage = await req(base, "/admin/cms");
    check(cmsPage.status === 200, "CMS admin page missing");
    const ownerEmail = `owner-m02b-${dialect}@example.test`;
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
      body: { email: `staff-m02b-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/designs"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/designs", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/studio/shared-sections", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    expectError(
      await req(base, "/api/v1/designs", {
        method: "POST",
        cookie: staffCookie,
        body: { pageKey: "home" },
      }),
      403,
      "FORBIDDEN",
    );

    const collection = collectionResponseSchema.parse(
      (
        await req(base, "/api/v1/collections", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            key: "treatments",
            fields: [
              { key: "title", type: "text", required: true, unique: false },
              {
                key: "items",
                type: "repeater",
                subfields: [
                  { key: "name", type: "text", required: true },
                  { key: "description", type: "text" },
                  { key: "price", type: "number", min: 0, max: 1000 },
                ],
              },
            ],
          },
        })
      ).json,
    ).collection;
    const schema = collection.activeSchema;
    check(schema !== null, "collections schema missing");
    const titleField = schema.fields.find((field) => field.key === "title");
    const repeaterField = schema.fields.find((field) => field.key === "items");
    check(titleField !== undefined && repeaterField !== undefined, "CMS fields missing");
    check(
      repeaterField.type === "repeater" && repeaterField.subfields?.length === 3,
      "repeater field metadata missing",
    );
    const fixture: FixtureIds = {
      titleFieldId: titleField.id,
      repeaterFieldId: repeaterField.id,
      nameSubfield: "name",
      descriptionSubfield: "description",
      priceSubfield: "price",
    };
    const entry = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            schemaId: schema.id,
            locale: "en",
            values: {
              title: "Massage Menu",
              items: [
                { name: "Deep Tissue", description: "Firm pressure", price: 80 },
                { name: "Facial", description: "Glow", price: 65 },
              ],
            },
          },
        })
      ).json,
    );
    check(entry.entryId.length > 0, "CMS repeater entry did not save");

    const designListBefore = designListResponseSchema.parse(
      (await req(base, "/api/v1/designs", { cookie: ownerCookie })).json,
    );
    check(designListBefore.designs.length === 0, "initial designs should be empty");
    const designA = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "home", locale: "en" },
        })
      ).json,
    ).design;
    const designB = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "about", locale: "en" },
        })
      ).json,
    ).design;
    const aboutSource = await req(base, "/api/v1/translation-sources/about", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "about" }, requiredFields: [] },
    });
    check(aboutSource.status === 200, `about source failed: ${aboutSource.text}`);
    const aboutPath = await req(base, "/api/v1/translations/about/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/about" },
    });
    check(aboutPath.status === 200, `about path failed: ${aboutPath.text}`);

    // Nested repeating list binding + mobile layout override.
    const firstSaveTrace = `m02b-save-1-${dialect}`;
    const cleanTree = makeSharedTree({ fixture });
    const rev1Response = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": firstSaveTrace },
      body: { base: null, tree: cleanTree },
    });
    check(rev1Response.status === 201, `rev1 save failed: ${rev1Response.text}`);
    const rev1 = designRevisionCreateResponseSchema.parse(rev1Response.json);
    check(rev1.issues.length === 0, `rev1 unexpected issues: ${rev1Response.text}`);
    check(
      rev1.affectedPages.length === 1 &&
        rev1.affectedPages[0]?.designId === designA.id &&
        rev1.affectedPages[0]?.sharedKeys.includes("promo") === true &&
        affectedOrder(rev1.affectedPages) === "en:home",
      `rev1 affected pages mismatch: ${rev1Response.text}`,
    );
    const detailA1 = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designA.id}`, { cookie: ownerCookie })).json,
    );
    const headA1 = detailA1.headRevision;
    check(headA1 !== null, "rev1 head missing");
    const sectionA1 = sharedSectionOf(headA1.tree as unknown as Record<string, unknown>);
    const sectionA1Props = sectionA1.props as Record<string, unknown>;
    const sectionA1Layout = sectionA1.layout as Record<string, unknown>;
    const sectionA1Overrides = sectionA1.overrides as {
      mobile?: { props?: Record<string, unknown>; layout?: Record<string, unknown> };
    };
    const sectionA1Children = sectionA1.children as Array<Record<string, unknown>>;
    const cardItems = sectionA1Children[0];
    check(
      sectionA1Props.title === "Promo" &&
        sectionA1Layout.direction === "row" &&
        sectionA1Layout.columns === 2 &&
        sectionA1Layout.gap === "md" &&
        sectionA1Overrides.mobile?.props?.title === "Promo Mobile" &&
        sectionA1Overrides.mobile?.layout?.direction === "column",
      "saved desktop/mobile base mismatch",
    );
    check(
      cardItems?.id === "card-items" &&
        Array.isArray(cardItems.bindings) &&
        (cardItems.children as Array<Record<string, unknown>>).length === 2,
      "nested repeating list node missing",
    );
    const baseSnapshot = JSON.stringify(headA1.tree);
    const mobileResolved = resolveStudioTreeForBreakpoint(
      headA1.tree as unknown as StudioTree,
      "mobile",
    );
    const desktopResolved = resolveStudioTreeForBreakpoint(
      headA1.tree as unknown as StudioTree,
      "desktop",
    );
    const mobileSection = mobileResolved.root.children[0];
    const desktopSection = desktopResolved.root.children[0];
    check(
      mobileSection?.props.title === "Promo Mobile" &&
        mobileSection?.layout?.direction === "column" &&
        desktopSection?.props.title === "Promo" &&
        desktopSection?.layout?.direction === "row" &&
        JSON.stringify(headA1.tree) === baseSnapshot,
      "mobile override did not resolve without mutating desktop base",
    );
    const bindingRows = await inspector.query<{
      node_id: string;
      prop: string;
      field_id: string;
      source_key: string;
      subfield: string | null;
    }>(
      "SELECT node_id, prop, field_id, source_key, subfield FROM design_binding WHERE revision_id = ? ORDER BY node_id, prop",
      [rev1.revisionId],
    );
    check(
      bindingRows.length === 3 &&
        bindingRows.some(
          (row) =>
            row.node_id === "card-items" &&
            row.field_id === fixture.repeaterFieldId &&
            row.subfield === null,
        ) &&
        bindingRows.some(
          (row) =>
            row.node_id === "item-title" &&
            row.subfield === fixture.nameSubfield &&
            row.source_key === "treatments",
        ) &&
        bindingRows.some(
          (row) => row.node_id === "item-desc" && row.subfield === fixture.descriptionSubfield,
        ),
      `nested repeating binding rows mismatch: ${JSON.stringify(bindingRows)}`,
    );
    const sharedRows1 = await inspector.query<{ content: unknown; revision: number | string }>(
      "SELECT content, revision FROM design_shared_section WHERE key = ?",
      ["promo"],
    );
    check(
      sharedRows1.length === 1 && Number(sharedRows1[0]?.revision) === 1,
      "shared section canonical row missing",
    );
    pass(
      `M02.B-bindings ${dialect}: nested repeating list bindings (repeat + subfields) persisted and mobile layout override resolved without changing desktop base layout`,
    );

    // Structural/responsive validation and binding validation do not move head.
    const countRevisions = async () =>
      Number(
        (
          await inspector.query<{ count: number | string }>(
            "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
            [designA.id],
          )
        )[0]?.count,
      );
    const countOutboxA = async () =>
      Number(
        (
          await inspector.query<{ count: number | string }>(
            "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
            [designA.id],
          )
        )[0]?.count,
      );
    const revisionsBeforeInvalid = await countRevisions();
    const sharedKeyOnCard = makeSharedTree({ fixture });
    (sharedKeyOnCard.root as { children: unknown[] }).children = [
      {
        id: "sec-card",
        type: "section",
        props: {},
        children: [
          {
            id: "card-shared",
            type: "card",
            sharedKey: "promo",
            props: { title: "Bad" },
            children: [],
          },
        ],
      },
    ];
    const nonSectionShared = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: rev1.revisionId, tree: sharedKeyOnCard },
    });
    expectError(nonSectionShared, 400, "INVALID_REQUEST");
    check(nonSectionShared.text.includes("shared_section_type"), "shared section type missing");
    const duplicateShared = makeSharedTree({ fixture });
    (duplicateShared.root as { children: unknown[] }).children.push({
      id: "sec-shared-dup",
      type: "section",
      sharedKey: "promo",
      props: { title: "Dup" },
      children: [],
    });
    const duplicateResult = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: rev1.revisionId, tree: duplicateShared },
    });
    expectError(duplicateResult, 400, "INVALID_REQUEST");
    check(
      duplicateResult.text.includes("duplicate_shared_section"),
      "duplicate shared key missing",
    );
    const badLayout = makeSharedTree({ fixture, layout: { direction: "grid" } });
    const badLayoutResult = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: rev1.revisionId, tree: badLayout },
    });
    expectError(badLayoutResult, 400, "INVALID_REQUEST");
    check(
      badLayoutResult.text.includes("invalid_layout_token_type"),
      "invalid layout token type missing",
    );
    const badOverride = makeSharedTree({
      fixture,
      layout: { direction: "row", columns: 2 },
      mobileLayout: { columns: "two" },
    });
    const badOverrideResult = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: rev1.revisionId, tree: badOverride },
    });
    expectError(badOverrideResult, 400, "INVALID_REQUEST");
    check(badOverrideResult.text.includes("invalid_override_type"), "override type error missing");
    const badUnknownToken = makeSharedTree({
      fixture,
      layout: { direction: "row", rotate: 45 },
    });
    const badUnknownTokenResult = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: rev1.revisionId, tree: badUnknownToken },
    });
    expectError(badUnknownTokenResult, 400, "INVALID_REQUEST");
    check(
      badUnknownTokenResult.text.includes("invalid_layout_token"),
      "unknown layout token error missing",
    );
    const badMissingBaseLayout = makeSharedTree({
      fixture,
      layout: { direction: "row" },
      mobileLayout: { columns: 2 },
    });
    const badMissingBaseLayoutResult = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: rev1.revisionId, tree: badMissingBaseLayout },
    });
    expectError(badMissingBaseLayoutResult, 400, "INVALID_REQUEST");
    check(
      badMissingBaseLayoutResult.text.includes("invalid_override_prop"),
      "missing base layout override error missing",
    );
    const nestedSharedTree = makeSharedTree({ fixture });
    const nestedSharedSection = sharedSectionOf(nestedSharedTree);
    (nestedSharedSection.children as Array<Record<string, unknown>>).push({
      id: "nested-shared",
      type: "section",
      sharedKey: "inner-promo",
      props: { title: "Nested" },
      children: [],
    });
    const nestedSharedResult = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: rev1.revisionId, tree: nestedSharedTree },
    });
    expectError(nestedSharedResult, 400, "INVALID_REQUEST");
    check(
      nestedSharedResult.text.includes("nested_shared_section"),
      "nested shared section HTTP error missing",
    );
    const detailAfterInvalidStructure = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designA.id}`, { cookie: ownerCookie })).json,
    );
    check(
      detailAfterInvalidStructure.design.headRevisionId === rev1.revisionId &&
        (await countRevisions()) === revisionsBeforeInvalid,
      "invalid structural save moved head or wrote revision",
    );
    const outboxBeforeBinding = await countOutboxA();
    const invalidBindingTree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "Home" },
        children: [
          {
            id: "sec-bind",
            type: "section",
            props: { title: "Bindings" },
            children: [
              {
                id: "orphan",
                type: "heading",
                props: { text: "" },
                bindings: [
                  {
                    prop: "text",
                    fieldId: fixture.repeaterFieldId,
                    sourceKey: "treatments",
                    subfield: fixture.nameSubfield,
                  },
                ],
                children: [],
              },
              {
                id: "card-bad",
                type: "card",
                props: { title: "" },
                bindings: [
                  { prop: "items", fieldId: fixture.repeaterFieldId, sourceKey: "treatments" },
                ],
                children: [
                  {
                    id: "item-missing",
                    type: "heading",
                    props: { text: "" },
                    bindings: [
                      {
                        prop: "text",
                        fieldId: fixture.repeaterFieldId,
                        sourceKey: "treatments",
                        subfield: "missing",
                      },
                    ],
                    children: [],
                  },
                  {
                    id: "item-nested",
                    type: "heading",
                    props: { text: "" },
                    bindings: [
                      {
                        prop: "items",
                        fieldId: fixture.repeaterFieldId,
                        sourceKey: "treatments",
                      },
                    ],
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    const invalidBindingSave = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: rev1.revisionId, tree: invalidBindingTree },
    });
    check(
      invalidBindingSave.status === 201,
      `invalid binding save failed: ${invalidBindingSave.text}`,
    );
    const revInvalid = designRevisionCreateResponseSchema.parse(invalidBindingSave.json);
    const issueByCode = (code: string) => revInvalid.issues.find((issue) => issue.code === code);
    const missingSubfield = issueByCode("missing_subfield");
    const scopeIssue = issueByCode("binding_scope_missing");
    const nestedIssue = issueByCode("nested_repeater");
    check(
      missingSubfield?.severity === "error" &&
        missingSubfield.nodeId === "item-missing" &&
        missingSubfield.fieldId === fixture.repeaterFieldId &&
        missingSubfield.sourceKey === "treatments" &&
        missingSubfield.subfield === "missing" &&
        scopeIssue?.nodeId === "orphan" &&
        scopeIssue.subfield === fixture.nameSubfield &&
        nestedIssue?.nodeId === "item-nested" &&
        nestedIssue.severity === "error",
      `binding issues mismatch: ${invalidBindingSave.text}`,
    );
    const blockedRelease = await req(
      base,
      `/api/v1/designs/${designA.id}/revisions/${revInvalid.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    expectError(blockedRelease, 409, "DESIGN_ISSUES_BLOCK_RELEASE");
    check(
      blockedRelease.text.includes("item-missing") &&
        blockedRelease.text.includes("missing") &&
        blockedRelease.text.includes("treatments") &&
        blockedRelease.text.includes("subfield"),
      `blocked release missing subfield detail: ${blockedRelease.text}`,
    );
    const invalidBindings = await inspector.query<{
      node_id: string;
      subfield: string | null;
    }>("SELECT node_id, subfield FROM design_binding WHERE revision_id = ? ORDER BY node_id", [
      revInvalid.revisionId,
    ]);
    check(
      invalidBindings.length === 1 &&
        invalidBindings[0]?.node_id === "card-bad" &&
        invalidBindings[0]?.subfield === null,
      `invalid binding rows persisted: ${JSON.stringify(invalidBindings)}`,
    );
    const cleanAgainSave = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revInvalid.revisionId, tree: cleanTree },
    });
    check(cleanAgainSave.status === 201, `clean resave failed: ${cleanAgainSave.text}`);
    const revClean = designRevisionCreateResponseSchema.parse(cleanAgainSave.json);
    check(
      revClean.issues.length === 0 && (await countOutboxA()) > outboxBeforeBinding,
      "clean resave after invalid binding did not clear issues",
    );
    const detailClean = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designA.id}`, { cookie: ownerCookie })).json,
    );
    check(detailClean.design.headRevisionId === revClean.revisionId, "clean resave head mismatch");
    pass(
      `M02.B-validation ${dialect}: structural shared/layout validation rejected 400 without moving head; invalid repeat bindings reported exact node/subfield issues and blocked release`,
    );

    // Share section to design B by reference; resolve canonical content and affected pages.
    const sharedRefTree = makeSharedTree({
      fixture,
      referenceOnly: true,
      sharedId: "b-shared-ref",
    });
    const designBSave = await req(base, `/api/v1/designs/${designB.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: sharedRefTree },
    });
    check(designBSave.status === 201, `design B shared ref save failed: ${designBSave.text}`);
    const revB1 = designRevisionCreateResponseSchema.parse(designBSave.json);
    check(revB1.issues.length === 0, `design B issues unexpected: ${designBSave.text}`);
    check(
      revB1.affectedPages.length === 2 &&
        revB1.affectedPages.some((page) => page.designId === designA.id) &&
        revB1.affectedPages.some((page) => page.designId === designB.id) &&
        revB1.affectedPages.every((page) => page.sharedKeys.includes("promo")) &&
        affectedOrder(revB1.affectedPages) === "en:about,en:home",
      `design B affected pages mismatch: ${designBSave.text}`,
    );
    const detailB1 = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designB.id}`, { cookie: ownerCookie })).json,
    );
    const headB1 = detailB1.headRevision;
    check(headB1 !== null, "design B head missing");
    const resolvedB1Section = sharedSectionOf(headB1.tree as unknown as Record<string, unknown>);
    check(
      resolvedB1Section.id === "b-shared-ref" &&
        (resolvedB1Section.props as Record<string, unknown>).title === "Promo" &&
        resolvedB1Section.sharedRevision === 1 &&
        (resolvedB1Section.layout as Record<string, unknown>).direction === "row" &&
        (resolvedB1Section.children as Array<Record<string, unknown>>)[0]?.id === "card-items" &&
        detailB1.affectedPages.length === 2 &&
        affectedOrder(detailB1.affectedPages) === "en:about,en:home",
      `design B resolved shared section mismatch: ${JSON.stringify(headB1.tree)}`,
    );
    const storedB = await inspector.query<{ tree: unknown }>(
      "SELECT tree FROM design_revision WHERE id = ?",
      [revB1.revisionId],
    );
    const storedBTree = parseJson(storedB[0]?.tree) as Record<string, unknown>;
    const storedBSection = sharedSectionOf(storedBTree);
    check(
      (storedBSection.props as Record<string, unknown>).title === "Promo" &&
        (storedBSection.children as Array<Record<string, unknown>>).length === 1,
      "reference-only save did not store canonical content snapshot",
    );
    const revBBindings = await inspector.query<{
      node_id: string;
      prop: string;
      subfield: string | null;
      field_id: string;
      source_key: string;
    }>(
      "SELECT node_id, prop, subfield, field_id, source_key FROM design_binding WHERE revision_id = ? ORDER BY node_id, prop",
      [revB1.revisionId],
    );
    check(
      revBBindings.length === 3 &&
        revBBindings.some(
          (row) =>
            row.node_id === "card-items" &&
            row.field_id === fixture.repeaterFieldId &&
            row.source_key === "treatments" &&
            row.subfield === null,
        ) &&
        revBBindings.some(
          (row) =>
            row.node_id === "item-title" &&
            row.source_key === "treatments" &&
            row.subfield === fixture.nameSubfield,
        ) &&
        revBBindings.some(
          (row) =>
            row.node_id === "item-desc" &&
            row.source_key === "treatments" &&
            row.subfield === fixture.descriptionSubfield,
        ),
      `reference-only revision bindings mismatch: ${JSON.stringify(revBBindings)}`,
    );
    const revBAuditRows = await inspector.query<{ change: unknown }>(
      "SELECT change FROM audit WHERE action = 'design.saved' AND target_key = ?",
      [`design:${designB.id}`],
    );
    const revBAudit = revBAuditRows
      .map((row) => parseJson(row.change) as Record<string, unknown>)
      .find((change) => change.revisionId === revB1.revisionId);
    check(
      revBAudit?.bindingCount === 3 &&
        revBAudit.subfieldBindingCount === 2 &&
        revBAudit.repeatNodeCount === 1,
      `reference-only audit binding counts mismatch: ${JSON.stringify(revBAudit)}`,
    );
    const sharedRowsAfterB = await inspector.query<{ revision: number | string }>(
      "SELECT revision FROM design_shared_section WHERE key = ?",
      ["promo"],
    );
    check(
      sharedRowsAfterB.length === 1 && Number(sharedRowsAfterB[0]?.revision) === 1,
      "shared section revision changed for reference-only save",
    );
    pass(
      `M02.B-shared ${dialect}: reference-only section preserved node id, resolved canonical shared content and listed design A + B as affected pages`,
    );

    // Editing shared section in A propagates to B; stale B save conflicts; rebased edit updates all.
    const detailAEditBase = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designA.id}`, { cookie: ownerCookie })).json,
    );
    check(detailAEditBase.headRevision !== null, "design A clean head missing");
    const editTreeA = clone(detailAEditBase.headRevision.tree) as unknown as Record<
      string,
      unknown
    >;
    const editSectionA = sharedSectionOf(editTreeA);
    (editSectionA.props as Record<string, unknown>).title = "Promo Updated";
    (editSectionA.overrides as { mobile?: { props?: Record<string, unknown> } }).mobile!
      .props!.title = "Promo Mobile Updated";
    const editAResponse = await req(base, `/api/v1/designs/${designA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: detailAEditBase.design.headRevisionId, tree: editTreeA },
    });
    check(editAResponse.status === 201, `shared edit A failed: ${editAResponse.text}`);
    const revAEdited = designRevisionCreateResponseSchema.parse(editAResponse.json);
    check(
      revAEdited.issues.length === 0 &&
        revAEdited.affectedPages.length === 2 &&
        revAEdited.affectedPages.some((page) => page.designId === designB.id) &&
        affectedOrder(revAEdited.affectedPages) === "en:about,en:home",
      `shared edit A affected pages mismatch: ${editAResponse.text}`,
    );
    const canonicalAfterA = await inspector.query<{ content: unknown; revision: number | string }>(
      "SELECT content, revision FROM design_shared_section WHERE key = ?",
      ["promo"],
    );
    const canonicalContentAfterA = parseJson(canonicalAfterA[0]?.content) as Record<
      string,
      unknown
    >;
    check(
      Number(canonicalAfterA[0]?.revision) === 2 &&
        (canonicalContentAfterA.props as Record<string, unknown>).title === "Promo Updated",
      "shared section canonical update in A missing",
    );
    const detailBAfterA = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designB.id}`, { cookie: ownerCookie })).json,
    );
    const resolvedBAfterASection = detailBAfterA.headRevision
      ? sharedSectionOf(detailBAfterA.headRevision.tree as unknown as Record<string, unknown>)
      : null;
    check(
      detailBAfterA.design.headRevisionId === revB1.revisionId &&
        detailBAfterA.headRevision !== null &&
        resolvedBAfterASection !== null &&
        (resolvedBAfterASection.props as Record<string, unknown>).title === "Promo Updated" &&
        resolvedBAfterASection.sharedRevision === 2 &&
        affectedOrder(detailBAfterA.affectedPages) === "en:about,en:home",
      "design B did not resolve updated shared section while keeping its head",
    );
    // Stale tab: B loaded shared content at sharedRevision 1 ("Promo"), then A
    // advanced canonical to revision 2, and B saves real content edits.
    const staleBTree = clone(headB1.tree) as unknown as Record<string, unknown>;
    const staleSection = sharedSectionOf(staleBTree);
    (staleSection.props as Record<string, unknown>).title = "B Stale Edit";
    (staleSection.overrides as { mobile?: { props?: Record<string, unknown> } }).mobile!
      .props!.title = "B Stale Mobile";
    const staleCard = (staleSection.children as Array<Record<string, unknown>>)[0];
    (staleCard!.props as Record<string, unknown>).title = "B Stale Items";
    const staleDesc = (staleCard!.children as Array<Record<string, unknown>>).find(
      (child) => child.id === "item-desc",
    );
    (staleDesc!.props as Record<string, unknown>).text = "B Stale Body";
    const outboxBBefore = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
          [designB.id],
        )
      )[0]?.count,
    );
    const revisionsBBefore = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
          [designB.id],
        )
      )[0]?.count,
    );
    const staleSave = await req(base, `/api/v1/designs/${designB.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revB1.revisionId, tree: staleBTree },
    });
    expectError(staleSave, 409, "SHARED_SECTION_CONFLICT");
    check(
      staleSave.text.includes("promo") && staleSave.text.includes("revision 2"),
      `shared conflict message missing detail: ${staleSave.text}`,
    );
    const canonicalAfterStale = await inspector.query<{
      content: unknown;
      revision: number | string;
    }>("SELECT content, revision FROM design_shared_section WHERE key = ?", ["promo"]);
    const revisionsBAfterStale = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
          [designB.id],
        )
      )[0]?.count,
    );
    const outboxBAfterStale = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
          [designB.id],
        )
      )[0]?.count,
    );
    const canonicalStaleContent = parseJson(canonicalAfterStale[0]?.content) as Record<
      string,
      unknown
    >;
    const canonicalStaleSection = canonicalStaleContent as unknown as {
      props: Record<string, unknown>;
      children: Array<{
        props: Record<string, unknown>;
        children: Array<{ props: Record<string, unknown> }>;
      }>;
    };
    check(
      Number(canonicalAfterStale[0]?.revision) === 2 &&
        canonicalStaleSection.props.title === "Promo Updated" &&
        canonicalStaleSection.children[0]?.props.title === "Items" &&
        canonicalStaleSection.children[0]?.children[1]?.props.text === "" &&
        revisionsBAfterStale === revisionsBBefore &&
        outboxBAfterStale === outboxBBefore,
      "stale shared edit overwrote canonical content or wrote revisions/outbox",
    );
    const staleNoMarkerTree = clone(headB1.tree) as unknown as Record<string, unknown>;
    const staleNoMarkerSection = sharedSectionOf(staleNoMarkerTree);
    delete staleNoMarkerSection.sharedRevision;
    (staleNoMarkerSection.props as Record<string, unknown>).title = "B Stale No Marker";
    const staleNoMarkerSave = await req(base, `/api/v1/designs/${designB.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revB1.revisionId, tree: staleNoMarkerTree },
    });
    expectError(staleNoMarkerSave, 409, "SHARED_SECTION_CONFLICT");
    const detailBRebased = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designB.id}`, { cookie: ownerCookie })).json,
    );
    const rebasedSection = detailBRebased.headRevision
      ? sharedSectionOf(detailBRebased.headRevision.tree as unknown as Record<string, unknown>)
      : null;
    check(
      rebasedSection !== null &&
        rebasedSection.sharedRevision === 2 &&
        (rebasedSection.props as Record<string, unknown>).title === "Promo Updated",
      "rebased view did not expose current sharedRevision",
    );
    const rebasedTree = clone(detailBRebased.headRevision!.tree) as unknown as Record<
      string,
      unknown
    >;
    (sharedSectionOf(rebasedTree).props as Record<string, unknown>).title = "Promo Updated by B";
    const rebasedSave = await req(base, `/api/v1/designs/${designB.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revB1.revisionId, tree: rebasedTree },
    });
    check(rebasedSave.status === 201, `rebased B edit failed: ${rebasedSave.text}`);
    const revBRebased = designRevisionCreateResponseSchema.parse(rebasedSave.json);
    check(
      revBRebased.issues.length === 0 &&
        revBRebased.affectedPages.length === 2 &&
        revBRebased.affectedPages.some((page) => page.designId === designA.id) &&
        revBRebased.affectedPages.some((page) => page.designId === designB.id) &&
        affectedOrder(revBRebased.affectedPages) === "en:about,en:home",
      `rebased B affected pages mismatch: ${rebasedSave.text}`,
    );
    const canonicalAfterB = await inspector.query<{ content: unknown; revision: number | string }>(
      "SELECT content, revision FROM design_shared_section WHERE key = ?",
      ["promo"],
    );
    check(
      Number(canonicalAfterB[0]?.revision) === 3 &&
        (parseJson(canonicalAfterB[0]?.content) as Record<string, unknown>).props !== undefined &&
        (
          (parseJson(canonicalAfterB[0]?.content) as Record<string, unknown>).props as Record<
            string,
            unknown
          >
        ).title === "Promo Updated by B",
      "rebased shared section canonical mismatch",
    );
    const detailAAfterB = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designA.id}`, { cookie: ownerCookie })).json,
    );
    const resolvedAAfterBSection = detailAAfterB.headRevision
      ? sharedSectionOf(detailAAfterB.headRevision.tree as unknown as Record<string, unknown>)
      : null;
    check(
      detailAAfterB.design.headRevisionId === revAEdited.revisionId &&
        detailAAfterB.headRevision !== null &&
        resolvedAAfterBSection !== null &&
        (resolvedAAfterBSection.props as Record<string, unknown>).title === "Promo Updated by B" &&
        resolvedAAfterBSection.sharedRevision === 3 &&
        affectedOrder(detailAAfterB.affectedPages) === "en:about,en:home",
      "design A did not resolve B's shared section update",
    );
    const previewResponse = await req(base, "/api/v1/site/preview", {
      method: "POST",
      cookie: ownerCookie,
      body: { revisionId: revB1.revisionId },
    });
    check(previewResponse.status === 200, `site preview failed: ${previewResponse.text}`);
    const preview = sitePreviewResponseSchema.parse(previewResponse.json);
    check(
      preview.valid &&
        preview.page !== null &&
        preview.page.path === "/about" &&
        preview.dependencies.some(
          (dependency) => dependency.sourceKey === "local_path:en:/about",
        ) &&
        (
          sharedSectionOf(preview.page.tree as unknown as Record<string, unknown>).props as Record<
            string,
            unknown
          >
        ).title === "Promo Updated by B" &&
        (storedBSection.props as Record<string, unknown>).title === "Promo",
      `site candidate preview did not resolve canonical shared section for older revision: ${previewResponse.text}`,
    );
    pass(
      `M02.B-edit ${dialect}: stale B edit conflicted without overwriting canonical/A edit, fallback without marker conflicted, rebased edit updated affected pages, and site preview resolved shared content for an older revision`,
    );

    // Concurrent shared edits from two pages: exactly one succeeds, one conflicts.
    const [detailAConc, detailBConc] = await Promise.all([
      req(base, `/api/v1/designs/${designA.id}`, { cookie: ownerCookie }),
      req(base, `/api/v1/designs/${designB.id}`, { cookie: ownerCookie }),
    ]);
    const detailAForConc = designDetailResponseSchema.parse(detailAConc.json);
    const detailBForConc = designDetailResponseSchema.parse(detailBConc.json);
    check(
      detailAForConc.headRevision !== null && detailBForConc.headRevision !== null,
      "concurrent preconditions missing heads",
    );
    const countRevisionsFor = async (designId: string) =>
      Number(
        (
          await inspector.query<{ count: number | string }>(
            "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
            [designId],
          )
        )[0]?.count,
      );
    const countOutboxFor = async (designId: string) =>
      Number(
        (
          await inspector.query<{ count: number | string }>(
            "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
            [designId],
          )
        )[0]?.count,
      );
    const revisionsAConcBefore = await countRevisionsFor(designA.id);
    const revisionsBConcBefore = await countRevisionsFor(designB.id);
    const outboxAConcBefore = await countOutboxFor(designA.id);
    const outboxBConcBefore = await countOutboxFor(designB.id);
    const concurrentTreeA = clone(detailAForConc.headRevision!.tree) as unknown as Record<
      string,
      unknown
    >;
    (sharedSectionOf(concurrentTreeA).props as Record<string, unknown>).title = "Concurrent A";
    const concurrentTreeB = clone(detailBForConc.headRevision!.tree) as unknown as Record<
      string,
      unknown
    >;
    (sharedSectionOf(concurrentTreeB).props as Record<string, unknown>).title = "Concurrent B";
    check(
      sharedSectionOf(concurrentTreeA).sharedRevision === 3 &&
        sharedSectionOf(concurrentTreeB).sharedRevision === 3,
      "concurrent bases did not start at canonical revision 3",
    );
    const [concurrentA, concurrentB] = await Promise.all([
      req(base, `/api/v1/designs/${designA.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: detailAForConc.design.headRevisionId, tree: concurrentTreeA },
      }),
      req(base, `/api/v1/designs/${designB.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: detailBForConc.design.headRevisionId, tree: concurrentTreeB },
      }),
    ]);
    const concurrentStatuses = [concurrentA.status, concurrentB.status].sort();
    check(
      concurrentStatuses[0] === 201 && concurrentStatuses[1] === 409,
      `concurrent shared edits expected one 201 and one 409, got ${concurrentA.status}/${concurrentB.status}: ${concurrentA.text} | ${concurrentB.text}`,
    );
    const concurrentWinner =
      concurrentA.status === 201
        ? { response: concurrentA, design: designA, title: "Concurrent A", other: designB }
        : { response: concurrentB, design: designB, title: "Concurrent B", other: designA };
    const concurrentLoserResponse = concurrentA.status === 409 ? concurrentA : concurrentB;
    const concurrentConflict = apiErrorResponseSchema.parse(concurrentLoserResponse.json);
    check(
      concurrentConflict.code === "SHARED_SECTION_CONFLICT" &&
        concurrentLoserResponse.text.includes("promo"),
      `concurrent conflict response mismatch: ${concurrentLoserResponse.text}`,
    );
    const concurrentWinnerBody = designRevisionCreateResponseSchema.parse(
      concurrentWinner.response.json,
    );
    check(
      concurrentWinnerBody.issues.length === 0 &&
        affectedOrder(concurrentWinnerBody.affectedPages) === "en:about,en:home",
      "concurrent winner affected pages mismatch",
    );
    const canonicalAfterConcurrent = await inspector.query<{
      content: unknown;
      revision: number | string;
    }>("SELECT content, revision FROM design_shared_section WHERE key = ?", ["promo"]);
    const concurrentContent = parseJson(canonicalAfterConcurrent[0]?.content) as {
      props?: Record<string, unknown>;
    };
    check(
      Number(canonicalAfterConcurrent[0]?.revision) === 4 &&
        concurrentContent.props?.title === concurrentWinner.title,
      `concurrent canonical state mismatch: ${JSON.stringify(canonicalAfterConcurrent)}`,
    );
    const loserDetailResponse = await req(base, `/api/v1/designs/${concurrentWinner.other.id}`, {
      cookie: ownerCookie,
    });
    const loserDetail = designDetailResponseSchema.parse(loserDetailResponse.json);
    const loserHeadExpected =
      concurrentWinner.other.id === designA.id
        ? detailAForConc.design.headRevisionId
        : detailBForConc.design.headRevisionId;
    check(
      loserDetail.design.headRevisionId === loserHeadExpected &&
        loserDetail.headRevision !== null &&
        (
          sharedSectionOf(loserDetail.headRevision.tree as unknown as Record<string, unknown>)
            .props as Record<string, unknown>
        ).title === concurrentWinner.title &&
        (loserHeadExpected === detailAForConc.design.headRevisionId
          ? (await countRevisionsFor(designA.id)) === revisionsAConcBefore &&
            (await countOutboxFor(designA.id)) === outboxAConcBefore
          : (await countRevisionsFor(designB.id)) === revisionsBConcBefore &&
            (await countOutboxFor(designB.id)) === outboxBConcBefore) &&
        affectedOrder(loserDetail.affectedPages) === "en:about,en:home",
      "concurrent loser overwrote head/revision/outbox or did not resolve winner content",
    );
    const directHandle = openWriteHandle();
    try {
      await directHandle.transaction(async (tx) => {
        const current = await tx.studio.getSharedSection("promo");
        check(
          current !== null && current.revision === 4,
          "direct shared section guard precondition failed",
        );
        const staleContent = clone(current.content) as Record<string, unknown>;
        staleContent.props = {
          ...(staleContent.props as Record<string, unknown>),
          title: "Stale Guard Should Not Apply",
        };
        const staleUpdate = await tx.studio.updateSharedSection({
          key: "promo",
          content: staleContent,
          userId: "m02b-verifier",
          at: Date.now(),
          expectedRevision: 3,
        });
        check(staleUpdate === null, "updateSharedSection accepted stale expectedRevision");
        const afterGuard = await tx.studio.getSharedSection("promo");
        check(
          afterGuard !== null &&
            afterGuard.revision === 4 &&
            (afterGuard.content.props as Record<string, unknown>).title === concurrentWinner.title,
          "stale guarded shared update changed canonical content",
        );
      });
    } finally {
      await directHandle.close();
    }
    pass(
      `M02.B-concurrency ${dialect}: parallel shared edits produced one 201 and one 409 SHARED_SECTION_CONFLICT, canonical advanced once to revision 4, and guarded updateSharedSection rejected stale expectedRevision`,
    );

    // Missing shared reference blocks release without creating canonical row.
    const designC = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "contact", locale: "en" },
        })
      ).json,
    ).design;
    const missingSharedTree = makeSharedTree({
      fixture,
      sharedKey: "missing-shared",
      referenceOnly: true,
      sharedId: "c-missing-ref",
    });
    const missingSharedSave = await req(base, `/api/v1/designs/${designC.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: missingSharedTree },
    });
    check(
      missingSharedSave.status === 201,
      `missing shared save failed: ${missingSharedSave.text}`,
    );
    const revC = designRevisionCreateResponseSchema.parse(missingSharedSave.json);
    const missingSharedIssue = revC.issues.find((issue) => issue.code === "shared_section_missing");
    check(
      missingSharedIssue?.severity === "error" &&
        missingSharedIssue.nodeId === "c-missing-ref" &&
        missingSharedIssue.message.includes("missing-shared"),
      "missing shared section issue missing",
    );
    const missingSharedRelease = await req(
      base,
      `/api/v1/designs/${designC.id}/revisions/${revC.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    expectError(missingSharedRelease, 409, "DESIGN_ISSUES_BLOCK_RELEASE");
    check(missingSharedRelease.text.includes("missing-shared"), "missing shared release detail");
    const missingSharedRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM design_shared_section WHERE key = ?",
      ["missing-shared"],
    );
    check(Number(missingSharedRows[0]?.count) === 0, "missing shared section row was created");

    // Release, audit/outbox redaction, shared list and restart persistence.
    const detailAFinal = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designA.id}`, { cookie: ownerCookie })).json,
    );
    const releasedHeadId = detailAFinal.design.headRevisionId;
    check(releasedHeadId !== null, "design A head missing before release");
    const releaseResponse = await req(
      base,
      `/api/v1/designs/${designA.id}/revisions/${releasedHeadId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(releaseResponse.status === 200, `release failed: ${releaseResponse.text}`);
    const released = designReleaseResponseSchema.parse(releaseResponse.json).revision;
    const releasedSection = sharedSectionOf(released.tree as unknown as Record<string, unknown>);
    check(
      released.id === releasedHeadId &&
        released.status === "released" &&
        released.releasedAt !== null &&
        (releasedSection.props as Record<string, unknown>).title === concurrentWinner.title &&
        releasedSection.sharedRevision === 4,
      "released revision mismatch",
    );
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'design.%'",
    );
    const auditText = auditRows
      .map((row) => `${row.action} ${row.trace} ${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    check(
      auditRows.some((row) => row.action === "design.created") &&
        auditRows.some(
          (row) =>
            row.action === "design.saved" &&
            row.trace === firstSaveTrace &&
            (parseJson(row.change) as Record<string, unknown>).revisionId === rev1.revisionId,
        ) &&
        auditRows.some((row) => row.action === "design.released"),
      "design audit rows/traces missing",
    );
    for (const marker of [
      "Promo",
      "Mobile Updated",
      "Deep Tissue",
      "card-items",
      "promo",
      "items",
      "Concurrent",
      "Stale",
    ]) {
      check(!auditText.includes(marker), `Studio audit leaked design content ${marker}`);
    }
    const outboxA = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ? ORDER BY stream_sequence",
      [designA.id],
    );
    const designARevisionIds = new Set(
      (
        await inspector.query<{ id: string }>(
          "SELECT id FROM design_revision WHERE design_id = ? ORDER BY created_at, id",
          [designA.id],
        )
      ).map((row) => row.id),
    );
    const outboxAPayloadRevisionIds = outboxA.map((row) => {
      const payload = parseJson(row.payload) as Record<string, unknown>;
      return typeof payload.revisionId === "string" ? payload.revisionId : "";
    });
    check(
      outboxA.length >= 4 &&
        outboxA.every(
          (row, index) =>
            Number(row.stream_sequence) === index + 1 &&
            row.trace.length > 0 &&
            (parseJson(row.payload) as Record<string, unknown>).designId === designA.id &&
            designARevisionIds.has(outboxAPayloadRevisionIds[index] ?? ""),
        ) &&
        new Set(outboxAPayloadRevisionIds).size === outboxA.length &&
        outboxA[0]?.trace === firstSaveTrace &&
        outboxAPayloadRevisionIds[0] === rev1.revisionId,
      "design.saved outbox stream/payloads/trace mismatch",
    );
    const releaseOutbox = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'design.released' AND aggregate_id = ?",
      [designA.id],
    );
    check(
      releaseOutbox.length === 1 &&
        (parseJson(releaseOutbox[0]?.payload) as Record<string, unknown>).revisionId ===
          releasedHeadId,
      "design.released outbox mismatch",
    );
    const sharedList = studioSharedSectionListResponseSchema.parse(
      (await req(base, "/api/v1/studio/shared-sections", { cookie: ownerCookie })).json,
    );
    check(
      sharedList.sharedSections.length === 1 &&
        sharedList.sharedSections[0]?.key === "promo" &&
        sharedList.sharedSections[0]?.revision === 4 &&
        (sharedList.sharedSections[0]?.content.props as Record<string, unknown> | undefined)
          ?.title === concurrentWinner.title,
      "shared section list mismatch",
    );
    const dbHeadA = await inspector.query<{ head_revision_id: string }>(
      "SELECT head_revision_id FROM design WHERE id = ?",
      [designA.id],
    );
    const dbStatusA = await inspector.query<{ status: string; released_at: number | null }>(
      "SELECT status, released_at FROM design_revision WHERE id = ?",
      [releasedHeadId],
    );
    check(
      dbHeadA[0]?.head_revision_id === releasedHeadId &&
        dbStatusA[0]?.status === "released" &&
        dbStatusA[0]?.released_at !== null,
      "persisted release state mismatch",
    );

    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedA = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designA.id}`, { cookie: ownerCookie })).json,
    );
    const reloadedSection = reloadedA.headRevision
      ? sharedSectionOf(reloadedA.headRevision.tree as unknown as Record<string, unknown>)
      : null;
    const reloadedCard = reloadedSection
      ? ((reloadedSection.children as Array<Record<string, unknown>>)[0] ?? null)
      : null;
    const reloadedCardChildren = (reloadedCard?.children ?? []) as Array<Record<string, unknown>>;
    const reloadedChildBindings = reloadedCardChildren.flatMap((child) =>
      Array.isArray(child.bindings) ? (child.bindings as Array<Record<string, unknown>>) : [],
    );
    const restartedBindings = await inspector.query<{
      node_id: string;
      subfield: string | null;
      source_key: string;
    }>(
      "SELECT node_id, subfield, source_key FROM design_binding WHERE revision_id = ? ORDER BY node_id, prop",
      [releasedHeadId],
    );
    check(
      reloadedA.design.headRevisionId === releasedHeadId &&
        reloadedA.headRevision?.status === "released" &&
        reloadedSection !== null &&
        (reloadedSection.props as Record<string, unknown>).title === concurrentWinner.title &&
        reloadedSection.sharedRevision === 4 &&
        (reloadedSection.layout as Record<string, unknown>).direction === "row" &&
        (
          reloadedSection.overrides as {
            mobile?: { props?: { title?: string }; layout?: { direction?: string } };
          }
        ).mobile?.props?.title === "Promo Mobile Updated" &&
        (reloadedSection.overrides as { mobile?: { layout?: { direction?: string } } }).mobile
          ?.layout?.direction === "column" &&
        reloadedCard?.id === "card-items" &&
        Array.isArray(reloadedCard?.bindings) &&
        (reloadedCard.bindings as unknown[]).length === 1 &&
        reloadedChildBindings.some(
          (binding) =>
            binding.subfield === fixture.nameSubfield && binding.sourceKey === "treatments",
        ) &&
        reloadedChildBindings.some(
          (binding) =>
            binding.subfield === fixture.descriptionSubfield && binding.sourceKey === "treatments",
        ) &&
        restartedBindings.length === 3 &&
        restartedBindings.some(
          (binding) =>
            binding.node_id === "card-items" &&
            binding.subfield === null &&
            binding.source_key === "treatments",
        ) &&
        restartedBindings.some(
          (binding) =>
            binding.node_id === "item-title" && binding.subfield === fixture.nameSubfield,
        ) &&
        restartedBindings.some(
          (binding) =>
            binding.node_id === "item-desc" && binding.subfield === fixture.descriptionSubfield,
        ) &&
        reloadedA.affectedPages.length === 2 &&
        affectedOrder(reloadedA.affectedPages) === "en:about,en:home",
      "studio shared section/repeating bindings did not persist after restart",
    );
    const reloadedSharedList = studioSharedSectionListResponseSchema.parse(
      (await req(base, "/api/v1/studio/shared-sections", { cookie: ownerCookie })).json,
    );
    check(
      reloadedSharedList.sharedSections.length === 1 &&
        reloadedSharedList.sharedSections[0]?.revision === 4 &&
        (reloadedSharedList.sharedSections[0]?.content.props as Record<string, unknown> | undefined)
          ?.title === concurrentWinner.title,
      "shared section list did not persist after restart",
    );
    const reloadedB = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designB.id}`, { cookie: ownerCookie })).json,
    );
    const reloadedBSection = reloadedB.headRevision
      ? sharedSectionOf(reloadedB.headRevision.tree as unknown as Record<string, unknown>)
      : null;
    check(
      reloadedBSection !== null &&
        (reloadedBSection.props as Record<string, unknown>).title === concurrentWinner.title &&
        reloadedBSection.sharedRevision === 4 &&
        affectedOrder(reloadedB.affectedPages) === "en:about,en:home",
      "linked page did not resolve shared content after restart",
    );
    pass(
      `M02.B-release ${dialect}: release, audit/outbox redaction, shared section list revision 4 and restart persistence verified`,
    );

    // Same-design parallel saves: atomic head conditional guard prevents orphan revisions.
    const detailParallelBase = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designA.id}`, { cookie: ownerCookie })).json,
    );
    const parallelBaseHead = detailParallelBase.design.headRevisionId;
    check(
      detailParallelBase.headRevision !== null && parallelBaseHead !== null,
      "parallel same-design base head missing",
    );
    const parallelSharedTree = clone(detailParallelBase.headRevision.tree) as unknown as Record<
      string,
      unknown
    >;
    (sharedSectionOf(parallelSharedTree).props as Record<string, unknown>).title =
      "Parallel Shared Edit";
    const parallelSiblingTree = clone(detailParallelBase.headRevision.tree) as unknown as Record<
      string,
      unknown
    >;
    const parallelSiblingRoot = parallelSiblingTree.root as Record<string, unknown>;
    parallelSiblingRoot.children = [
      ...(parallelSiblingRoot.children as unknown[]),
      { id: "sibling-section", type: "section", props: { title: "Sibling Edit" }, children: [] },
    ];
    const canonicalParallelBefore = await inspector.query<{
      content: unknown;
      revision: number | string;
    }>("SELECT content, revision FROM design_shared_section WHERE key = ?", ["promo"]);
    const canonicalParallelRevisionBefore = Number(canonicalParallelBefore[0]?.revision);
    const canonicalParallelTitleBefore = (
      (parseJson(canonicalParallelBefore[0]?.content) as Record<string, unknown>).props as Record<
        string,
        unknown
      >
    ).title as string;
    const parallelRevBefore = await countRevisionsFor(designA.id);
    const parallelOutboxBefore = await countOutboxFor(designA.id);
    const parallelAuditBefore = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM audit WHERE action = 'design.saved' AND target_key = ?",
          [`design:${designA.id}`],
        )
      )[0]?.count,
    );
    const [parallelSharedRes, parallelSiblingRes] = await Promise.all([
      req(base, `/api/v1/designs/${designA.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: parallelBaseHead, tree: parallelSharedTree },
      }),
      req(base, `/api/v1/designs/${designA.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: parallelBaseHead, tree: parallelSiblingTree },
      }),
    ]);
    const parallelStatuses = [parallelSharedRes.status, parallelSiblingRes.status].sort();
    check(
      parallelStatuses[0] === 201 && parallelStatuses[1] === 409,
      `same-design parallel shared+sibling expected one 201 and one 409, got ${parallelSharedRes.status}/${parallelSiblingRes.status}: ${parallelSharedRes.text} | ${parallelSiblingRes.text}`,
    );
    const parallelSharedWon = parallelSharedRes.status === 201;
    const parallelWinnerRes = parallelSharedWon ? parallelSharedRes : parallelSiblingRes;
    const parallelConflictRes = parallelSharedWon ? parallelSiblingRes : parallelSharedRes;
    const parallelConflict = apiErrorResponseSchema.parse(parallelConflictRes.json);
    check(
      parallelConflict.code === "REVISION_CONFLICT",
      `same-design parallel conflict code mismatch: ${parallelConflictRes.text}`,
    );
    const parallelWinnerBody = designRevisionCreateResponseSchema.parse(parallelWinnerRes.json);
    check(
      parallelWinnerBody.issues.length === 0 &&
        parallelConflictRes.text.includes(parallelWinnerBody.revisionId),
      `parallel conflict did not name winner head: ${parallelConflictRes.text}`,
    );
    const parallelHeadRows = await inspector.query<{ head_revision_id: string | null }>(
      "SELECT head_revision_id FROM design WHERE id = ?",
      [designA.id],
    );
    const parallelRevisionRows = await inspector.query<{ id: string }>(
      "SELECT id FROM design_revision WHERE design_id = ? ORDER BY created_at, id",
      [designA.id],
    );
    const parallelOutboxAfter = await countOutboxFor(designA.id);
    const parallelAuditAfter = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM audit WHERE action = 'design.saved' AND target_key = ?",
          [`design:${designA.id}`],
        )
      )[0]?.count,
    );
    const canonicalParallelAfter = await inspector.query<{
      content: unknown;
      revision: number | string;
    }>("SELECT content, revision FROM design_shared_section WHERE key = ?", ["promo"]);
    const canonicalParallelTitleAfter = (
      (parseJson(canonicalParallelAfter[0]?.content) as Record<string, unknown>).props as Record<
        string,
        unknown
      >
    ).title as string;
    check(
      parallelHeadRows[0]?.head_revision_id === parallelWinnerBody.revisionId &&
        (await countRevisionsFor(designA.id)) === parallelRevBefore + 1 &&
        parallelRevisionRows.filter((row) => row.id === parallelWinnerBody.revisionId).length ===
          1 &&
        parallelOutboxAfter === parallelOutboxBefore + 1 &&
        parallelAuditAfter === parallelAuditBefore + 1 &&
        Number(canonicalParallelAfter[0]?.revision) ===
          canonicalParallelRevisionBefore + (parallelSharedWon ? 1 : 0) &&
        canonicalParallelTitleAfter ===
          (parallelSharedWon ? "Parallel Shared Edit" : canonicalParallelTitleBefore),
      "same-design parallel shared+sibling save left orphan revision/outbox or wrong head/canonical",
    );
    const parallelDetailAfter = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${designA.id}`, { cookie: ownerCookie })).json,
    );
    const parallelAfterRoot = parallelDetailAfter.headRevision?.tree.root as
      | Record<string, unknown>
      | undefined;
    const parallelAfterChildren = (parallelAfterRoot?.children ?? []) as Array<
      Record<string, unknown>
    >;
    check(
      parallelDetailAfter.design.headRevisionId === parallelWinnerBody.revisionId &&
        parallelDetailAfter.headRevision !== null &&
        (parallelSharedWon
          ? parallelAfterChildren.length === 1 &&
            (
              sharedSectionOf(
                parallelDetailAfter.headRevision.tree as unknown as Record<string, unknown>,
              ).props as Record<string, unknown>
            ).title === "Parallel Shared Edit"
          : parallelAfterChildren.some(
              (child) =>
                child.id === "sibling-section" &&
                (child.props as Record<string, unknown>).title === "Sibling Edit",
            ) &&
            (
              sharedSectionOf(
                parallelDetailAfter.headRevision.tree as unknown as Record<string, unknown>,
              ).props as Record<string, unknown>
            ).title === canonicalParallelTitleBefore),
      "same-design parallel winner head content mismatch",
    );
    const nonSharedDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "parallel-nonshared", locale: "en" },
        })
      ).json,
    ).design;
    const nonSharedBaseTree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "Parallel" },
        children: [{ id: "sibling-base", type: "section", props: { title: "Base" }, children: [] }],
      },
    };
    const nonSharedBaseSave = await req(base, `/api/v1/designs/${nonSharedDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: nonSharedBaseTree },
    });
    check(
      nonSharedBaseSave.status === 201,
      `parallel non-shared base save failed: ${nonSharedBaseSave.text}`,
    );
    const nonSharedBaseRev = designRevisionCreateResponseSchema.parse(nonSharedBaseSave.json);
    const nonSharedTreeOne = clone(nonSharedBaseTree);
    (nonSharedTreeOne.root.children[0]!.props as Record<string, unknown>).title = "Save One";
    const nonSharedTreeTwo = clone(nonSharedBaseTree);
    (nonSharedTreeTwo.root.children[0]!.props as Record<string, unknown>).title = "Save Two";
    const [nonSharedOneRes, nonSharedTwoRes] = await Promise.all([
      req(base, `/api/v1/designs/${nonSharedDesign.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: nonSharedBaseRev.revisionId, tree: nonSharedTreeOne },
      }),
      req(base, `/api/v1/designs/${nonSharedDesign.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: nonSharedBaseRev.revisionId, tree: nonSharedTreeTwo },
      }),
    ]);
    const nonSharedStatuses = [nonSharedOneRes.status, nonSharedTwoRes.status].sort();
    check(
      nonSharedStatuses[0] === 201 && nonSharedStatuses[1] === 409,
      `same-design parallel non-shared expected one 201 and one 409, got ${nonSharedOneRes.status}/${nonSharedTwoRes.status}: ${nonSharedOneRes.text} | ${nonSharedTwoRes.text}`,
    );
    const nonSharedOneWon = nonSharedOneRes.status === 201;
    const nonSharedWinner = nonSharedOneWon ? nonSharedOneRes : nonSharedTwoRes;
    const nonSharedLoser = nonSharedOneWon ? nonSharedTwoRes : nonSharedOneRes;
    const nonSharedWinnerBody = designRevisionCreateResponseSchema.parse(nonSharedWinner.json);
    const nonSharedConflict = apiErrorResponseSchema.parse(nonSharedLoser.json);
    check(
      nonSharedConflict.code === "REVISION_CONFLICT" &&
        nonSharedLoser.text.includes(nonSharedWinnerBody.revisionId),
      `same-design non-shared conflict mismatch: ${nonSharedLoser.text}`,
    );
    const nonSharedHeadRows = await inspector.query<{ head_revision_id: string | null }>(
      "SELECT head_revision_id FROM design WHERE id = ?",
      [nonSharedDesign.id],
    );
    const nonSharedRevisionCount = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
          [nonSharedDesign.id],
        )
      )[0]?.count,
    );
    const nonSharedOutboxCount = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
          [nonSharedDesign.id],
        )
      )[0]?.count,
    );
    const nonSharedDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${nonSharedDesign.id}`, { cookie: ownerCookie })).json,
    );
    const nonSharedWinnerTitle = nonSharedOneWon ? "Save One" : "Save Two";
    const nonSharedLostTitle = nonSharedOneWon ? "Save Two" : "Save One";
    check(
      nonSharedDetail.headRevision !== null,
      "same-design parallel non-shared detail head missing",
    );
    const nonSharedHeadSection = (
      nonSharedDetail.headRevision.tree.root.children as Array<Record<string, unknown>>
    )[0];
    check(
      nonSharedHeadRows[0]?.head_revision_id === nonSharedWinnerBody.revisionId &&
        nonSharedRevisionCount === 2 &&
        nonSharedOutboxCount === 2 &&
        nonSharedDetail.design.headRevisionId === nonSharedWinnerBody.revisionId &&
        (nonSharedHeadSection?.props as Record<string, unknown>)?.title === nonSharedWinnerTitle &&
        !JSON.stringify(nonSharedDetail.headRevision.tree).includes(nonSharedLostTitle),
      "same-design parallel non-shared save left orphan revision/outbox or wrong head",
    );
    pass(
      `M02.B-parallel-save ${dialect}: same-design shared+sibling and non-shared parallel saves produced one 201/one REVISION_CONFLICT, winner head, and no orphan loser revision/outbox`,
    );

    // Identical-content concurrent shared updates still conflict when one revision is stale.
    const identicalA = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "identical-a", locale: "en" },
        })
      ).json,
    ).design;
    const identicalB = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "identical-b", locale: "en" },
        })
      ).json,
    ).design;
    const identicalTreeA = makeSharedTree({
      fixture,
      sharedKey: "identical-promo",
      title: "Identical Base",
      sharedId: "identical-a-section",
    });
    const identicalSaveA = await req(base, `/api/v1/designs/${identicalA.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: identicalTreeA },
    });
    check(identicalSaveA.status === 201, `identical shared A save failed: ${identicalSaveA.text}`);
    const identicalRevA = designRevisionCreateResponseSchema.parse(identicalSaveA.json);
    check(identicalRevA.issues.length === 0, "identical shared A issues unexpected");
    const identicalTreeB = makeSharedTree({
      fixture,
      sharedKey: "identical-promo",
      referenceOnly: true,
      sharedId: "identical-b-ref",
    });
    const identicalSaveB = await req(base, `/api/v1/designs/${identicalB.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: identicalTreeB },
    });
    check(identicalSaveB.status === 201, `identical shared B save failed: ${identicalSaveB.text}`);
    const identicalRevB = designRevisionCreateResponseSchema.parse(identicalSaveB.json);
    check(identicalRevB.issues.length === 0, "identical shared B issues unexpected");
    const [identicalDetailA, identicalDetailB] = await Promise.all([
      req(base, `/api/v1/designs/${identicalA.id}`, { cookie: ownerCookie }),
      req(base, `/api/v1/designs/${identicalB.id}`, { cookie: ownerCookie }),
    ]);
    const identicalDetailABody = designDetailResponseSchema.parse(identicalDetailA.json);
    const identicalDetailBBody = designDetailResponseSchema.parse(identicalDetailB.json);
    check(
      identicalDetailABody.headRevision !== null &&
        identicalDetailBBody.headRevision !== null &&
        sharedSectionOf(
          identicalDetailABody.headRevision.tree as unknown as Record<string, unknown>,
        ).sharedRevision === 1 &&
        sharedSectionOf(
          identicalDetailBBody.headRevision.tree as unknown as Record<string, unknown>,
        ).sharedRevision === 1,
      "identical shared preconditions did not start at revision 1",
    );
    const identicalEditTreeA = clone(identicalDetailABody.headRevision.tree) as unknown as Record<
      string,
      unknown
    >;
    (sharedSectionOf(identicalEditTreeA).props as Record<string, unknown>).title = "Same New Title";
    const identicalEditTreeB = clone(identicalDetailBBody.headRevision.tree) as unknown as Record<
      string,
      unknown
    >;
    (sharedSectionOf(identicalEditTreeB).props as Record<string, unknown>).title = "Same New Title";
    const identicalRevisionsBefore = {
      a: await countRevisionsFor(identicalA.id),
      b: await countRevisionsFor(identicalB.id),
    };
    const identicalOutboxBefore = {
      a: await countOutboxFor(identicalA.id),
      b: await countOutboxFor(identicalB.id),
    };
    const [identicalResA, identicalResB] = await Promise.all([
      req(base, `/api/v1/designs/${identicalA.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: identicalRevA.revisionId, tree: identicalEditTreeA },
      }),
      req(base, `/api/v1/designs/${identicalB.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: identicalRevB.revisionId, tree: identicalEditTreeB },
      }),
    ]);
    const identicalStatuses = [identicalResA.status, identicalResB.status].sort();
    check(
      identicalStatuses[0] === 201 && identicalStatuses[1] === 409,
      `identical-content concurrent shared updates expected one 201 and one 409, got ${identicalResA.status}/${identicalResB.status}: ${identicalResA.text} | ${identicalResB.text}`,
    );
    const identicalAExists = identicalResA.status === 201;
    const identicalWinnerRes = identicalAExists ? identicalResA : identicalResB;
    const identicalLoserRes = identicalAExists ? identicalResB : identicalResA;
    const identicalWinnerBody = designRevisionCreateResponseSchema.parse(identicalWinnerRes.json);
    const identicalLoserConflict = apiErrorResponseSchema.parse(identicalLoserRes.json);
    check(
      identicalLoserConflict.code === "SHARED_SECTION_CONFLICT" &&
        identicalWinnerBody.issues.length === 0,
      `identical-content conflict mismatch: ${identicalLoserRes.text}`,
    );
    const identicalCanonical = await inspector.query<{
      content: unknown;
      revision: number | string;
    }>("SELECT content, revision FROM design_shared_section WHERE key = ?", ["identical-promo"]);
    const identicalWinnerDesign = identicalAExists ? identicalA : identicalB;
    const identicalLoserDesign = identicalAExists ? identicalB : identicalA;
    const identicalLoserHead = identicalAExists
      ? identicalRevB.revisionId
      : identicalRevA.revisionId;
    const identicalLoserDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${identicalLoserDesign.id}`, { cookie: ownerCookie })).json,
    );
    const identicalLoserSection = identicalLoserDetail.headRevision
      ? sharedSectionOf(
          identicalLoserDetail.headRevision.tree as unknown as Record<string, unknown>,
        )
      : null;
    check(
      Number(identicalCanonical[0]?.revision) === 2 &&
        (
          (parseJson(identicalCanonical[0]?.content) as Record<string, unknown>).props as Record<
            string,
            unknown
          >
        ).title === "Same New Title" &&
        identicalLoserDetail.design.headRevisionId === identicalLoserHead &&
        (identicalAExists
          ? (await countRevisionsFor(identicalLoserDesign.id)) === identicalRevisionsBefore.b &&
            (await countOutboxFor(identicalLoserDesign.id)) === identicalOutboxBefore.b
          : (await countRevisionsFor(identicalLoserDesign.id)) === identicalRevisionsBefore.a &&
            (await countOutboxFor(identicalLoserDesign.id)) === identicalOutboxBefore.a) &&
        identicalLoserSection !== null &&
        identicalLoserSection.sharedRevision === 2 &&
        (identicalLoserSection.props as Record<string, unknown>).title === "Same New Title",
      "identical-content concurrent shared update left wrong canonical/loser state",
    );
    const identicalWinnerDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${identicalWinnerDesign.id}`, { cookie: ownerCookie }))
        .json,
    );
    check(
      identicalWinnerDetail.design.headRevisionId === identicalWinnerBody.revisionId,
      "identical-content concurrent shared winner head mismatch",
    );
    pass(
      `M02.B-identical-shared ${dialect}: concurrent shared updates submitting identical new content still produced one 201 and one 409 SHARED_SECTION_CONFLICT; canonical advanced once`,
    );

    // Clearing an existing shared section persists cleared canonical content (not reference-only no-op).
    const clearDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "clear-shared", locale: "en" },
        })
      ).json,
    ).design;
    const clearValidTree = makeSharedTree({
      fixture,
      sharedKey: "clearable-section",
      title: "Shared Updated",
      sharedId: "clearable-section",
    });
    const clearInitialSave = await req(base, `/api/v1/designs/${clearDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: clearValidTree },
    });
    check(
      clearInitialSave.status === 201,
      `clearable shared save failed: ${clearInitialSave.text}`,
    );
    const clearInitialRev = designRevisionCreateResponseSchema.parse(clearInitialSave.json);
    const clearDetailBefore = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${clearDesign.id}`, { cookie: ownerCookie })).json,
    );
    const clearedTree = clone(clearDetailBefore.headRevision!.tree) as unknown as Record<
      string,
      unknown
    >;
    const clearedSection = sharedSectionOf(clearedTree);
    clearedSection.props = {};
    delete clearedSection.layout;
    delete clearedSection.overrides;
    delete clearedSection.bindings;
    clearedSection.children = [];
    const clearUpdateSave = await req(base, `/api/v1/designs/${clearDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: clearInitialRev.revisionId, tree: clearedTree },
    });
    check(
      clearUpdateSave.status === 201,
      `clear shared section update failed: ${clearUpdateSave.text}`,
    );
    const clearUpdateRev = designRevisionCreateResponseSchema.parse(clearUpdateSave.json);
    check(clearUpdateRev.issues.length === 0, "clear shared update issues unexpected");
    const clearCanonical = await inspector.query<{ content: unknown; revision: number | string }>(
      "SELECT content, revision FROM design_shared_section WHERE key = ?",
      ["clearable-section"],
    );
    const clearCanonicalContent = parseJson(clearCanonical[0]?.content) as Record<string, unknown>;
    const clearDetailAfter = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${clearDesign.id}`, { cookie: ownerCookie })).json,
    );
    const resolvedClearedSection = sharedSectionOf(
      clearDetailAfter.headRevision!.tree as unknown as Record<string, unknown>,
    );
    check(
      Number(clearCanonical[0]?.revision) === 2 &&
        Object.keys(clearCanonicalContent.props as Record<string, unknown>).length === 0 &&
        (clearCanonicalContent.children as unknown[]).length === 0 &&
        clearCanonicalContent.layout === undefined &&
        clearCanonicalContent.overrides === undefined &&
        Object.keys(resolvedClearedSection.props as Record<string, unknown>).length === 0 &&
        (resolvedClearedSection.children as unknown[]).length === 0 &&
        resolvedClearedSection.sharedRevision === 2,
      `clearing shared section did not persist/resolve cleared state: ${JSON.stringify({ clearCanonical, clearDetailTree: clearDetailAfter.headRevision?.tree })}`,
    );
    // UI-style sequential flow: reference-only save, then sibling edit with a stale/empty local marker.
    const uiOwnerDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "ui-owner", locale: "en" },
        })
      ).json,
    ).design;
    const uiOwnerTree = makeSharedTree({
      fixture,
      sharedKey: "ui-promo",
      title: "Promo Full",
      sharedId: "ui-promo-section",
    });
    const uiOwnerSave = await req(base, `/api/v1/designs/${uiOwnerDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: uiOwnerTree },
    });
    check(uiOwnerSave.status === 201, `ui owner canonical save failed: ${uiOwnerSave.text}`);
    const uiOwnerRev = designRevisionCreateResponseSchema.parse(uiOwnerSave.json);
    check(uiOwnerRev.issues.length === 0, "ui owner canonical save issues unexpected");
    const uiRefDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "ui-shared", locale: "en" },
        })
      ).json,
    ).design;
    const uiRefTree = makeSharedTree({
      fixture,
      sharedKey: "ui-promo",
      referenceOnly: true,
      sharedId: "ui-ref-node",
    });
    const uiRefSave = await req(base, `/api/v1/designs/${uiRefDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: uiRefTree },
    });
    check(uiRefSave.status === 201, `ui reference save failed: ${uiRefSave.text}`);
    const uiRefRev = designRevisionCreateResponseSchema.parse(uiRefSave.json);
    check(uiRefRev.issues.length === 0, "ui reference save issues unexpected");
    const uiCanonicalBefore = await inspector.query<{
      content: unknown;
      revision: number | string;
    }>("SELECT content, revision FROM design_shared_section WHERE key = ?", ["ui-promo"]);
    const uiRefDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${uiRefDesign.id}`, { cookie: ownerCookie })).json,
    );
    const uiRefResolvedBefore = sharedSectionOf(
      uiRefDetail.headRevision!.tree as unknown as Record<string, unknown>,
    );
    check(
      Number(uiCanonicalBefore[0]?.revision) === 1 &&
        (uiRefResolvedBefore.props as Record<string, unknown>).title === "Promo Full" &&
        uiRefResolvedBefore.sharedRevision === 1,
      "ui reference did not resolve original canonical content",
    );
    // Local UI tree is still the marker-less empty reference tree (no sharedRevision).
    const uiSiblingTree = clone(uiRefTree) as unknown as Record<string, unknown>;
    const uiSiblingRoot = uiSiblingTree.root as Record<string, unknown>;
    uiSiblingRoot.children = [
      ...(uiSiblingRoot.children as unknown[]),
      { id: "ui-sibling", type: "section", props: { title: "UI Sibling" }, children: [] },
    ];
    const uiSiblingSave = await req(base, `/api/v1/designs/${uiRefDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: uiRefRev.revisionId, tree: uiSiblingTree },
    });
    check(
      uiSiblingSave.status === 201,
      `ui sibling edit with stale empty marker failed: ${uiSiblingSave.text}`,
    );
    const uiSiblingRev = designRevisionCreateResponseSchema.parse(uiSiblingSave.json);
    check(uiSiblingRev.issues.length === 0, "ui sibling edit issues unexpected");
    const uiCanonicalAfter = await inspector.query<{
      content: unknown;
      revision: number | string;
    }>("SELECT content, revision FROM design_shared_section WHERE key = ?", ["ui-promo"]);
    const uiRefDetailAfter = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${uiRefDesign.id}`, { cookie: ownerCookie })).json,
    );
    const uiRefResolvedAfter = sharedSectionOf(
      uiRefDetailAfter.headRevision!.tree as unknown as Record<string, unknown>,
    );
    const uiAfterRoot = uiRefDetailAfter.headRevision!.tree.root as Record<string, unknown>;
    const uiAfterSections = (uiAfterRoot.children ?? []) as Array<Record<string, unknown>>;
    check(
      Number(uiCanonicalAfter[0]?.revision) === 1 &&
        (parseJson(uiCanonicalAfter[0]?.content) as Record<string, unknown>).props !== undefined &&
        (
          (parseJson(uiCanonicalAfter[0]?.content) as Record<string, unknown>).props as Record<
            string,
            unknown
          >
        ).title === "Promo Full" &&
        (uiRefResolvedAfter.props as Record<string, unknown>).title === "Promo Full" &&
        (uiRefResolvedAfter.children as unknown[]).length === 1 &&
        uiRefResolvedAfter.sharedRevision === 1 &&
        uiAfterSections.some(
          (child) =>
            child.id === "ui-sibling" &&
            (child.props as Record<string, unknown>).title === "UI Sibling",
        ) &&
        uiRefDetailAfter.design.headRevisionId === uiSiblingRev.revisionId,
      `marker-less empty sibling edit wiped or failed to resolve canonical shared content: ${JSON.stringify({ uiCanonicalAfter, tree: uiRefDetailAfter.headRevision?.tree })}`,
    );
    pass(
      `M02.B-clear-shared ${dialect}: explicit shared clear via sharedRevision persisted empty canonical revision 2; marker-less empty sibling save stayed reference-only and preserved canonical "Promo Full"`,
    );

    // Concurrent first-time creation of the same shared key conflicts once and rolls back.
    const raceDesignA = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "race-a", locale: "en" },
        })
      ).json,
    ).design;
    const raceDesignB = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "race-b", locale: "en" },
        })
      ).json,
    ).design;
    const raceTreeA = makeSharedTree({
      fixture,
      sharedKey: "launch-banner",
      title: "Race A",
      sharedId: "race-a-shared",
    });
    const raceTreeB = makeSharedTree({
      fixture,
      sharedKey: "launch-banner",
      title: "Race B",
      sharedId: "race-b-shared",
    });
    const [raceA, raceB] = await Promise.all([
      req(base, `/api/v1/designs/${raceDesignA.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: null, tree: raceTreeA },
      }),
      req(base, `/api/v1/designs/${raceDesignB.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: null, tree: raceTreeB },
      }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort();
    check(
      raceStatuses[0] === 201 && raceStatuses[1] === 409,
      `concurrent shared create expected one 201 and one 409, got ${raceA.status}/${raceB.status}: ${raceA.text} | ${raceB.text}`,
    );
    const raceLoserResponse = raceA.status === 409 ? raceA : raceB;
    const raceConflict = apiErrorResponseSchema.parse(raceLoserResponse.json);
    check(
      raceConflict.code === "SHARED_SECTION_CONFLICT" &&
        raceLoserResponse.text.includes("launch-banner"),
      `concurrent shared create conflict mismatch: ${raceLoserResponse.text}`,
    );
    const raceWinner =
      raceA.status === 201
        ? { response: raceA, design: raceDesignA, title: "Race A", loser: raceDesignB }
        : { response: raceB, design: raceDesignB, title: "Race B", loser: raceDesignA };
    const raceWinnerBody = designRevisionCreateResponseSchema.parse(raceWinner.response.json);
    check(
      raceWinnerBody.issues.length === 0 &&
        raceWinnerBody.affectedPages.length === 1 &&
        raceWinnerBody.affectedPages[0]?.designId === raceWinner.design.id,
      `concurrent shared create winner mismatch: ${raceWinner.response.text}`,
    );
    const raceRows = await inspector.query<{ content: unknown; revision: number | string }>(
      "SELECT content, revision FROM design_shared_section WHERE key = ?",
      ["launch-banner"],
    );
    check(
      raceRows.length === 1 &&
        Number(raceRows[0]?.revision) === 1 &&
        (
          (parseJson(raceRows[0]?.content) as Record<string, unknown>).props as Record<
            string,
            unknown
          >
        ).title === raceWinner.title,
      `concurrent shared create canonical mismatch: ${JSON.stringify(raceRows)}`,
    );
    const raceLoserDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${raceWinner.loser.id}`, { cookie: ownerCookie })).json,
    );
    const raceLoserRevisions = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
          [raceWinner.loser.id],
        )
      )[0]?.count,
    );
    const raceLoserOutbox = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
          [raceWinner.loser.id],
        )
      )[0]?.count,
    );
    check(
      raceLoserDetail.design.headRevisionId === null &&
        raceLoserDetail.headRevision === null &&
        raceLoserDetail.revisions.length === 0 &&
        raceLoserRevisions === 0 &&
        raceLoserOutbox === 0,
      "concurrent shared create loser was not rolled back",
    );
    pass(
      `M02.B-create-race ${dialect}: concurrent first-time shared key creation produced one 201 and one 409 SHARED_SECTION_CONFLICT with loser revision/outbox rolled back`,
    );

    // Resolved-tree binding validation: invalid shared bindings reject atomically; release re-validates.
    const sideEffectCounts = async (designId: string, sharedKey: string) => {
      const rows = await inspector.query<{
        revisions: number | string;
        outbox: number | string;
        shared: number | string;
        audit: number | string;
      }>(
        "SELECT (SELECT COUNT(*) FROM design_revision WHERE design_id = ?) AS revisions, (SELECT COUNT(*) FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?) AS outbox, (SELECT COUNT(*) FROM design_shared_section WHERE key = ?) AS shared, (SELECT COUNT(*) FROM audit WHERE action = 'design.saved' AND target_key = ?) AS audit",
        [designId, designId, sharedKey, `design:${designId}`],
      );
      const row = rows[0];
      return {
        revisions: Number(row?.revisions ?? 0),
        outbox: Number(row?.outbox ?? 0),
        shared: Number(row?.shared ?? 0),
        audit: Number(row?.audit ?? 0),
      };
    };
    const badSharedDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "bad-shared", locale: "en" },
        })
      ).json,
    ).design;
    const badSharedTree = makeSharedTree({
      fixture,
      sharedKey: "badpromo",
      title: "Bad Promo",
      sharedId: "bad-shared-section",
    });
    const badSharedSection = sharedSectionOf(badSharedTree);
    const badSharedCard = (badSharedSection.children as Array<Record<string, unknown>>)[0];
    const badSharedDesc = (badSharedCard!.children as Array<Record<string, unknown>>).find(
      (child) => child.id === "item-desc",
    );
    (
      (badSharedDesc!.bindings as Array<Record<string, unknown>>)[0] as Record<string, unknown>
    ).subfield = "missing";
    const badCountsBefore = await sideEffectCounts(badSharedDesign.id, "badpromo");
    const badSharedSave = await req(base, `/api/v1/designs/${badSharedDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: badSharedTree },
    });
    expectError(badSharedSave, 400, "INVALID_REQUEST");
    check(
      badSharedSave.text.includes("missing_subfield") &&
        badSharedSave.text.includes("item-desc") &&
        badSharedSave.text.includes(fixture.repeaterFieldId) &&
        badSharedSave.text.includes("treatments") &&
        badSharedSave.text.includes("missing"),
      `invalid shared binding rejection missing detail: ${badSharedSave.text}`,
    );
    const badCountsAfter = await sideEffectCounts(badSharedDesign.id, "badpromo");
    const badSharedDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${badSharedDesign.id}`, { cookie: ownerCookie })).json,
    );
    check(
      badCountsBefore.revisions === 0 &&
        badCountsBefore.outbox === 0 &&
        badCountsBefore.shared === 0 &&
        badCountsBefore.audit === 0 &&
        JSON.stringify(badCountsAfter) === JSON.stringify(badCountsBefore) &&
        badSharedDetail.design.headRevisionId === null &&
        badSharedDetail.headRevision === null &&
        badSharedDetail.revisions.length === 0,
      `invalid shared binding save had side effects: ${JSON.stringify({ badCountsBefore, badCountsAfter })}`,
    );
    const guardedDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "guarded-shared", locale: "en" },
        })
      ).json,
    ).design;
    const guardedTree = makeSharedTree({
      fixture,
      sharedKey: "guarded-promo",
      title: "Guarded Promo",
      sharedId: "guarded-shared-section",
    });
    const guardedSave = await req(base, `/api/v1/designs/${guardedDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: guardedTree },
    });
    check(guardedSave.status === 201, `guarded shared save failed: ${guardedSave.text}`);
    const guardedRev = designRevisionCreateResponseSchema.parse(guardedSave.json);
    check(guardedRev.issues.length === 0, "guarded shared save issues unexpected");
    const guardedCountsBefore = await sideEffectCounts(guardedDesign.id, "guarded-promo");
    const guardedDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${guardedDesign.id}`, { cookie: ownerCookie })).json,
    );
    const guardedBadTree = clone(guardedDetail.headRevision!.tree) as unknown as Record<
      string,
      unknown
    >;
    const guardedBadSection = sharedSectionOf(guardedBadTree);
    (guardedBadSection.props as Record<string, unknown>).title = "Guarded Bad";
    const guardedBadCard = (guardedBadSection.children as Array<Record<string, unknown>>)[0];
    const guardedBadDesc = (guardedBadCard!.children as Array<Record<string, unknown>>).find(
      (child) => child.id === "item-desc",
    );
    (
      (guardedBadDesc!.bindings as Array<Record<string, unknown>>)[0] as Record<string, unknown>
    ).subfield = "missing";
    const guardedBadSave = await req(base, `/api/v1/designs/${guardedDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: guardedRev.revisionId, tree: guardedBadTree },
    });
    expectError(guardedBadSave, 400, "INVALID_REQUEST");
    check(
      guardedBadSave.text.includes("missing_subfield") && guardedBadSave.text.includes("item-desc"),
      `invalid shared update rejection missing detail: ${guardedBadSave.text}`,
    );
    const guardedCountsAfter = await sideEffectCounts(guardedDesign.id, "guarded-promo");
    const guardedCanonical = await inspector.query<{ content: unknown; revision: number | string }>(
      "SELECT content, revision FROM design_shared_section WHERE key = ?",
      ["guarded-promo"],
    );
    const guardedDetailAfter = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${guardedDesign.id}`, { cookie: ownerCookie })).json,
    );
    check(
      guardedCountsBefore.revisions === 1 &&
        guardedCountsBefore.outbox === 1 &&
        guardedCountsBefore.shared === 1 &&
        guardedCountsBefore.audit === 1 &&
        JSON.stringify(guardedCountsAfter) === JSON.stringify(guardedCountsBefore) &&
        Number(guardedCanonical[0]?.revision) === 1 &&
        (
          (parseJson(guardedCanonical[0]?.content) as Record<string, unknown>).props as Record<
            string,
            unknown
          >
        ).title === "Guarded Promo" &&
        guardedDetailAfter.design.headRevisionId === guardedRev.revisionId &&
        guardedDetailAfter.headRevision !== null,
      `invalid shared update had side effects: ${JSON.stringify({ guardedCountsBefore, guardedCountsAfter })}`,
    );
    const legacyContent = (title: string, childId: string) => ({
      type: "section",
      props: { title, theme: "light" },
      layout: { direction: "row", columns: 2, gap: "md" },
      overrides: {
        mobile: { props: { title: "Legacy Mobile" }, layout: { direction: "column" } },
      },
      children: [
        {
          id: "legacy-card",
          type: "card",
          props: { title: "Legacy Items" },
          bindings: [{ prop: "items", fieldId: fixture.repeaterFieldId, sourceKey: "treatments" }],
          children: [
            {
              id: childId,
              type: "heading",
              props: { text: "" },
              bindings: [
                {
                  prop: "text",
                  fieldId: fixture.repeaterFieldId,
                  sourceKey: "treatments",
                  subfield: "missing",
                },
              ],
              children: [],
            },
          ],
        },
      ],
    });
    const seedHandle = openWriteHandle();
    try {
      await seedHandle.transaction(async (tx) => {
        const created = await tx.studio.createSharedSection({
          key: "legacy-bad",
          content: legacyContent("Legacy Bad", "legacy-item"),
          userId: "legacy-seed",
          at: Date.now(),
        });
        check(created !== null && created.revision === 1, "legacy bad shared section seed failed");
      });
    } finally {
      await seedHandle.close();
    }
    const legacyRefDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "legacy-ref", locale: "en" },
        })
      ).json,
    ).design;
    const legacyRefTree = makeSharedTree({
      fixture,
      sharedKey: "legacy-bad",
      referenceOnly: true,
      sharedId: "legacy-ref-node",
    });
    const legacyCountsBefore = await sideEffectCounts(legacyRefDesign.id, "legacy-bad");
    const legacyRefSave = await req(base, `/api/v1/designs/${legacyRefDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: legacyRefTree },
    });
    expectError(legacyRefSave, 400, "INVALID_REQUEST");
    check(
      legacyRefSave.text.includes("missing_subfield") &&
        legacyRefSave.text.includes("legacy-item") &&
        legacyRefSave.text.includes("treatments") &&
        legacyRefSave.text.includes("subfield"),
      `invalid legacy reference rejection missing detail: ${legacyRefSave.text}`,
    );
    const legacyCountsAfter = await sideEffectCounts(legacyRefDesign.id, "legacy-bad");
    const legacyRefDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${legacyRefDesign.id}`, { cookie: ownerCookie })).json,
    );
    const legacyCanonical = await inspector.query<{ content: unknown; revision: number | string }>(
      "SELECT content, revision FROM design_shared_section WHERE key = ?",
      ["legacy-bad"],
    );
    check(
      legacyCountsBefore.revisions === 0 &&
        legacyCountsBefore.outbox === 0 &&
        legacyCountsBefore.audit === 0 &&
        legacyCountsBefore.shared === 1 &&
        JSON.stringify(legacyCountsAfter) === JSON.stringify(legacyCountsBefore) &&
        legacyRefDetail.design.headRevisionId === null &&
        legacyRefDetail.revisions.length === 0 &&
        Number(legacyCanonical[0]?.revision) === 1 &&
        (
          (parseJson(legacyCanonical[0]?.content) as Record<string, unknown>).props as Record<
            string,
            unknown
          >
        ).title === "Legacy Bad",
      `invalid legacy reference save had side effects: ${JSON.stringify({ legacyCountsBefore, legacyCountsAfter })}`,
    );
    const legacyReleaseDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "legacy-release", locale: "en" },
        })
      ).json,
    ).design;
    const legacyReleaseTree = makeSharedTree({
      fixture,
      sharedKey: "legacy-release-section",
      title: "Legacy Release",
      sharedId: "legacy-release-section",
    });
    const legacyReleaseSave = await req(
      base,
      `/api/v1/designs/${legacyReleaseDesign.id}/revisions`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { base: null, tree: legacyReleaseTree },
      },
    );
    check(
      legacyReleaseSave.status === 201,
      `legacy release draft save failed: ${legacyReleaseSave.text}`,
    );
    const legacyReleaseRev = designRevisionCreateResponseSchema.parse(legacyReleaseSave.json);
    check(legacyReleaseRev.issues.length === 0, "legacy release draft unexpected issues");
    const corruptHandle = openWriteHandle();
    try {
      await corruptHandle.transaction(async (tx) => {
        const updated = await tx.studio.updateSharedSection({
          key: "legacy-release-section",
          content: legacyContent("Legacy Release Bad", "legacy-release-item"),
          userId: "legacy-seed",
          at: Date.now(),
          expectedRevision: 1,
        });
        check(
          updated !== null && updated.revision === 2,
          "legacy canonical corruption seed failed",
        );
      });
    } finally {
      await corruptHandle.close();
    }
    const legacyReleaseAttempt = await req(
      base,
      `/api/v1/designs/${legacyReleaseDesign.id}/revisions/${legacyReleaseRev.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    expectError(legacyReleaseAttempt, 409, "DESIGN_ISSUES_BLOCK_RELEASE");
    check(
      legacyReleaseAttempt.text.includes("missing_subfield") &&
        legacyReleaseAttempt.text.includes("legacy-release-item") &&
        legacyReleaseAttempt.text.includes("treatments") &&
        legacyReleaseAttempt.text.includes("subfield"),
      `release re-validation missing detail: ${legacyReleaseAttempt.text}`,
    );
    const legacyReleaseRevision = await inspector.query<{
      status: string;
      released_at: number | null;
    }>("SELECT status, released_at FROM design_revision WHERE id = ?", [
      legacyReleaseRev.revisionId,
    ]);
    const legacyReleaseOutbox = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.released' AND aggregate_id = ?",
      [legacyReleaseDesign.id],
    );
    check(
      legacyReleaseRevision[0]?.status === "draft" &&
        legacyReleaseRevision[0]?.released_at === null &&
        Number(legacyReleaseOutbox[0]?.count) === 0,
      "release re-validation allowed invalid resolved bindings to release",
    );
    pass(
      `M02.B-resolved-validation ${dialect}: invalid shared create/update and reference-only legacy invalid canonical rejected atomically; release re-validation blocked corrupted canonical bindings`,
    );

    // CMS publication projects the nested repeating list into repeated public nodes.
    const cmsCollection = collectionResponseSchema.parse(
      (
        await req(base, "/api/v1/collections", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            key: "treatments-cms",
            fields: [
              { key: "title", type: "text", required: true, unique: false },
              { key: "slug", type: "text", required: true, unique: true },
              {
                key: "items",
                type: "repeater",
                subfields: [
                  { key: "name", type: "text", required: true },
                  { key: "description", type: "text" },
                  { key: "price", type: "number", min: 0 },
                ],
              },
              {
                key: "related",
                type: "relation",
                targetCollection: "treatments",
                multiple: true,
              },
            ],
          },
        })
      ).json,
    ).collection;
    const cmsSchema = cmsCollection.activeSchema;
    check(cmsSchema !== null, "collection-page CMS schema missing");
    const cmsRepeater = cmsSchema.fields.find((field) => field.key === "items");
    const cmsRelated = cmsSchema.fields.find((field) => field.key === "related");
    check(
      cmsRepeater !== undefined && cmsRelated !== undefined,
      "collection-page repeater/relation fields missing",
    );
    const relatedTargetEntry = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            schemaId: schema.id,
            locale: "en",
            values: { title: "Related Target" },
          },
        })
      ).json,
    );
    const cmsEntry = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments-cms/entries", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            schemaId: cmsSchema.id,
            locale: "en",
            values: {
              title: "Treatment Menu",
              slug: "menu-page",
              items: [
                { name: "Deep Tissue", description: "Firm pressure", price: 80 },
                { name: "Facial", description: "Glow", price: 65 },
              ],
              related: [entry.entryId, relatedTargetEntry.entryId],
            },
          },
        })
      ).json,
    );
    const templateSource = await req(base, "/api/v1/translation-sources/collection-page", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "collection-page" }, requiredFields: [] },
    });
    check(templateSource.status === 200, `collection-page source failed: ${templateSource.text}`);
    const templatePath = await req(base, "/api/v1/translations/collection-page/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/treatments/:slug" },
    });
    check(templatePath.status === 200, `collection-page path failed: ${templatePath.text}`);
    const templateDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "collection-page", locale: "en" },
        })
      ).json,
    ).design;
    const templateTree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "Collection template" },
        children: [
          {
            id: "sec-collection",
            type: "section",
            props: { title: "Treatments" },
            children: [
              {
                id: "card-repeat",
                type: "card",
                props: { title: "" },
                bindings: [{ prop: "items", fieldId: cmsRepeater.id, sourceKey: "treatments-cms" }],
                children: [
                  {
                    id: "repeat-name",
                    type: "heading",
                    props: { text: "" },
                    bindings: [
                      {
                        prop: "text",
                        fieldId: cmsRepeater.id,
                        sourceKey: "treatments-cms",
                        subfield: "name",
                      },
                    ],
                    children: [],
                  },
                  {
                    id: "repeat-desc",
                    type: "text",
                    props: { text: "" },
                    bindings: [
                      {
                        prop: "text",
                        fieldId: cmsRepeater.id,
                        sourceKey: "treatments-cms",
                        subfield: "description",
                      },
                    ],
                    children: [],
                  },
                ],
              },
              {
                id: "related-node",
                type: "text",
                props: { text: "", related: [] },
                bindings: [
                  {
                    prop: "related",
                    fieldId: cmsRelated.id,
                    sourceKey: "treatments-cms",
                  },
                ],
                children: [],
              },
            ],
          },
        ],
      },
    };
    const templateRevisionResponse = await req(
      base,
      `/api/v1/designs/${templateDesign.id}/revisions`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { base: null, tree: templateTree },
      },
    );
    check(
      templateRevisionResponse.status === 201,
      `collection-page revision failed: ${templateRevisionResponse.text}`,
    );
    const templateRevision = designRevisionCreateResponseSchema.parse(
      templateRevisionResponse.json,
    );
    check(
      templateRevision.issues.length === 0,
      "collection-page template binding issues unexpected",
    );
    const templateRelease = await req(
      base,
      `/api/v1/designs/${templateDesign.id}/revisions/${templateRevision.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(
      templateRelease.status === 200,
      `collection-page release failed: ${templateRelease.text}`,
    );
    const publishResponse = await req(
      base,
      `/api/v1/collections/treatments-cms/entries/${cmsEntry.entryId}/publish`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { pageKey: "collection-page", locale: "en" },
      },
    );
    check(
      publishResponse.status === 201,
      `collection-page publish failed: ${publishResponse.text}`,
    );
    const publication = cmsEntryPublishResponseSchema.parse(publishResponse.json);
    check(
      publication.publication.path === "/treatments/menu-page" && publication.bindings.length === 4,
      `collection-page publication mismatch: ${publishResponse.text}`,
    );
    const publicPageResponse = await req(
      base,
      `/api/v1/public/site/page?locale=en&path=${encodeURIComponent(publication.publication.path)}`,
    );
    check(
      publicPageResponse.status === 200,
      `public collection page missing: ${publicPageResponse.text}`,
    );
    const publicPage = sitePublicPageResponseSchema.parse(publicPageResponse.json);
    const publicRoot = publicPage.tree.root as Record<string, unknown>;
    const publicSection = (publicRoot.children as Array<Record<string, unknown>>)[0];
    const publicChildren = (publicSection?.children ?? []) as Array<Record<string, unknown>>;
    const publicCards = publicChildren.filter(
      (child) => typeof child.id === "string" && child.id.startsWith("card-repeat:"),
    );
    const publicRelatedNode = publicChildren.find((child) => child.id === "related-node");
    const firstCardChildren = (publicCards[0]?.children ?? []) as Array<Record<string, unknown>>;
    const secondCardChildren = (publicCards[1]?.children ?? []) as Array<Record<string, unknown>>;
    check(
      publicChildren.length === 3 &&
        publicCards.length === 2 &&
        publicCards.map((card) => card.id).join(",") === "card-repeat:0,card-repeat:1" &&
        (firstCardChildren[0]?.props as Record<string, unknown>)?.text === "Deep Tissue" &&
        (firstCardChildren[1]?.props as Record<string, unknown>)?.text === "Firm pressure" &&
        (secondCardChildren[0]?.props as Record<string, unknown>)?.text === "Facial" &&
        (secondCardChildren[1]?.props as Record<string, unknown>)?.text === "Glow" &&
        publicRelatedNode !== undefined &&
        JSON.stringify((publicRelatedNode.props as Record<string, unknown>).related) ===
          JSON.stringify([entry.entryId, relatedTargetEntry.entryId]),
      `CMS repeater/relation publication projection mismatch: ${JSON.stringify(publicPage.tree)}`,
    );
    const publicCardsForSlug = async (slug: string): Promise<Array<Record<string, unknown>>> => {
      const response = await req(
        base,
        `/api/v1/public/site/page?locale=en&path=${encodeURIComponent(`/treatments/${slug}`)}`,
      );
      check(response.status === 200, `public collection page ${slug} missing: ${response.text}`);
      const page = sitePublicPageResponseSchema.parse(response.json);
      const root = page.tree.root as Record<string, unknown>;
      const section = (root.children as Array<Record<string, unknown>>)[0];
      return ((section?.children ?? []) as Array<Record<string, unknown>>).filter(
        (child) => typeof child.id === "string" && child.id.startsWith("card-repeat:"),
      );
    };
    const publishCmsEntry = async (
      values: Record<string, unknown>,
      slug: string,
    ): Promise<{ readonly pageKey: string; readonly path: string }> => {
      const createdEntry = cmsEntryCreateResponseSchema.parse(
        (
          await req(base, "/api/v1/collections/treatments-cms/entries", {
            method: "POST",
            cookie: ownerCookie,
            body: { schemaId: cmsSchema.id, locale: "en", values },
          })
        ).json,
      );
      const published = await req(
        base,
        `/api/v1/collections/treatments-cms/entries/${createdEntry.entryId}/publish`,
        {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "collection-page", locale: "en" },
        },
      );
      check(published.status === 201, `publish ${slug} failed: ${published.text}`);
      const body = cmsEntryPublishResponseSchema.parse(published.json);
      check(body.publication.path === `/treatments/${slug}`, `publish path mismatch for ${slug}`);
      return { pageKey: body.publication.pageKey, path: body.publication.path };
    };
    const missingPublished = await publishCmsEntry(
      { title: "Missing Items", slug: "missing" },
      "missing",
    );
    const missingCards = await publicCardsForSlug(
      missingPublished.path.slice("/treatments/".length),
    );
    check(
      missingCards.length === 0,
      `omitted repeater rendered phantom cards: ${JSON.stringify(missingCards)}`,
    );
    const emptyPublished = await publishCmsEntry(
      { title: "Empty Items", slug: "empty", items: [] },
      "empty",
    );
    const emptyCards = await publicCardsForSlug(emptyPublished.path.slice("/treatments/".length));
    check(
      emptyCards.length === 0,
      `empty repeater rendered phantom cards: ${JSON.stringify(emptyCards)}`,
    );
    const populatedCards = await publicCardsForSlug("menu-page");
    check(
      populatedCards.length === 2,
      `populated repeater rendered ${populatedCards.length} cards instead of 2`,
    );
    pass(
      `M02.B-cms ${dialect}: CMS publication rendered 0/0/2 repeated cards for omitted/empty/populated nested repeaters with projected subfield props and preserved relation-multiple node with its array prop`,
    );

    const treatmentsSchemaCountBefore = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM cms_schema WHERE collection_key = ?",
          ["treatments"],
        )
      )[0]?.count,
    );
    const sharedBoundDelete = await req(base, "/api/v1/collections/treatments/schema", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: schema.fields.filter((field) => field.id !== fixture.repeaterFieldId) },
    });
    expectError(sharedBoundDelete, 409, "FIELD_BOUND");
    check(
      sharedBoundDelete.text.includes(fixture.repeaterFieldId) &&
        sharedBoundDelete.text.includes("shared_section:promo") &&
        sharedBoundDelete.text.includes("studio_revision:"),
      `shared/studio field delete consumers missing: ${sharedBoundDelete.text}`,
    );
    const treatmentsSchemaCountAfter = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM cms_schema WHERE collection_key = ?",
          ["treatments"],
        )
      )[0]?.count,
    );
    const cmsSchemaCountBefore = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM cms_schema WHERE collection_key = ?",
          ["treatments-cms"],
        )
      )[0]?.count,
    );
    const cmsBoundDelete = await req(base, "/api/v1/collections/treatments-cms/schema", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: cmsSchema.fields.filter((field) => field.id !== cmsRepeater.id) },
    });
    expectError(cmsBoundDelete, 409, "FIELD_BOUND");
    check(
      cmsBoundDelete.text.includes(cmsRepeater.id) &&
        cmsBoundDelete.text.includes("cms_publication:") &&
        cmsBoundDelete.text.includes("studio_revision:"),
      `publication/studio field delete consumers missing: ${cmsBoundDelete.text}`,
    );
    const cmsRelationDelete = await req(base, "/api/v1/collections/treatments-cms/schema", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: cmsSchema.fields.filter((field) => field.id !== cmsRelated.id) },
    });
    expectError(cmsRelationDelete, 409, "FIELD_BOUND");
    check(
      cmsRelationDelete.text.includes(cmsRelated.id) &&
        cmsRelationDelete.text.includes("cms_publication:") &&
        cmsRelationDelete.text.includes("studio_revision:"),
      `publication/studio relation field delete consumers missing: ${cmsRelationDelete.text}`,
    );
    const cmsSchemaCountAfter = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM cms_schema WHERE collection_key = ?",
          ["treatments-cms"],
        )
      )[0]?.count,
    );
    check(
      treatmentsSchemaCountAfter === treatmentsSchemaCountBefore &&
        cmsSchemaCountAfter === cmsSchemaCountBefore,
      "blocked field deletion wrote a schema version",
    );
    pass(
      `M02.B-field-bound ${dialect}: CMS field deletion guard blocked Studio/shared-section/publication-bound repeater fields with FIELD_BOUND and no schema write`,
    );

    const allDesignOutbox = await inspector.query<{
      aggregate_id: string;
      event_type: string;
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT aggregate_id, event_type, payload, trace, stream_sequence FROM outbox WHERE aggregate_type = 'design' ORDER BY aggregate_id, stream_sequence",
    );
    const allRevisionRows = await inspector.query<{ id: string; design_id: string }>(
      "SELECT id, design_id FROM design_revision",
    );
    const revisionDesign = new Map(allRevisionRows.map((row) => [row.id, row.design_id]));
    const perAggregate = new Map<string, number>();
    const seenSavedRevisions = new Set<string>();
    let savedRowCount = 0;
    let releasedRowCount = 0;
    let allOutboxValid = true;
    const invalidOutboxRows: string[] = [];
    for (const row of allDesignOutbox) {
      const payload = parseJson(row.payload) as Record<string, unknown>;
      const revisionId = typeof payload.revisionId === "string" ? payload.revisionId : "";
      const expectedSequence = (perAggregate.get(row.aggregate_id) ?? 0) + 1;
      perAggregate.set(row.aggregate_id, expectedSequence);
      let valid =
        Number(row.stream_sequence) === expectedSequence &&
        row.trace.length > 0 &&
        typeof payload.revisionId === "string" &&
        revisionDesign.get(revisionId) === row.aggregate_id;
      if (row.event_type === "design.saved") {
        savedRowCount += 1;
        valid =
          valid && payload.designId === row.aggregate_id && !seenSavedRevisions.has(revisionId);
        seenSavedRevisions.add(revisionId);
      } else if (row.event_type === "design.released") {
        releasedRowCount += 1;
      } else {
        valid = false;
      }
      if (!valid) {
        allOutboxValid = false;
        invalidOutboxRows.push(
          `${row.aggregate_id}:${row.event_type}:${row.stream_sequence}/${expectedSequence}:${revisionId}:${revisionDesign.get(revisionId)}:trace=${row.trace.length}`,
        );
      }
    }
    check(
      allOutboxValid &&
        savedRowCount === allRevisionRows.length &&
        seenSavedRevisions.size === allRevisionRows.length &&
        releasedRowCount > 0,
      `global design outbox mismatch rows=${allDesignOutbox.length} saved=${savedRowCount} released=${releasedRowCount} revisions=${allRevisionRows.length} invalid=${invalidOutboxRows.slice(0, 5).join(" | ")}`,
    );
    pass(
      `M02.B-outbox ${dialect}: all design stream sequences are contiguous across saved/released events, every design.saved row maps one-to-one to persisted revisions with payload design/revision mapping, and release payloads match persisted revisions`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M02.B checks passed\n");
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
