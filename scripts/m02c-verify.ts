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
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateResponseSchema,
  extensionResponseSchema,
  preferencesListResponseSchema,
  publicSiteScriptsResponseSchema,
  sitePreviewResponseSchema,
  sitePublicPageResponseSchema,
  siteReleaseCreateResponseSchema,
  siteReleaseDetailResponseSchema,
  siteScriptResponseSchema,
  studioDeveloperComponentListResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase, schemaLevelFor } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M02C_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}
interface Inspector {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string, params?: unknown[]): Promise<void>;
  close(): Promise<void>;
}
function sqliteInspector(path: string): Inspector {
  const db = new Database(path, { readonly: true });
  const writer = new Database(path);
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return db.query(s).all(...p) as T[];
    },
    async exec(s: string, p: unknown[] = []) {
      writer.query(s).run(...p);
    },
    async close() {
      db.close();
      writer.close();
    },
  };
}
function pgInspector(url: string): Inspector {
  const pool = new Pool({ connectionString: url, max: 2 });
  const convert = (s: string) => {
    let index = 0;
    return s.replaceAll("?", () => `$${++index}`);
  };
  return {
    async query<T>(s: string, p: unknown[] = []) {
      return (await pool.query(convert(s), p)).rows as T[];
    },
    async exec(s: string, p: unknown[] = []) {
      await pool.query(convert(s), p);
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
) {
  check(
    result.status === status,
    `expected ${status} ${code}, got ${result.status} ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success && parsed.data.code === code, `expected error ${code}, got ${result.text}`);
  return parsed.data;
}

interface RestrictedTreeOptions {
  readonly scriptId: string;
  readonly scopedCss?: string;
  readonly componentKey?: string;
  readonly componentProps?: Record<string, unknown>;
}

function restrictedTree(options: RestrictedTreeOptions) {
  return {
    schemaVersion: 1,
    root: {
      id: "root",
      type: "page",
      props: { title: "Restricted Home" },
      children: [
        {
          id: "sec-dev",
          type: "section",
          props: { title: "Developer" },
          scopedCss: options.scopedCss ?? "color: #445566; & .title { font-weight: 700; }",
          children: [
            {
              id: "dev-promo",
              type: "component",
              componentKey: options.componentKey ?? "studio.promo",
              props: options.componentProps ?? {
                title: "Promo Secret",
                items: [{ label: "A" }],
              },
              children: [],
            },
            {
              id: "dev-slot",
              type: "script_slot",
              props: { slotKey: "analytics-slot", scriptId: options.scriptId },
              children: [],
            },
          ],
        },
      ],
    },
  };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m02c-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m02c.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m02c_${process.pid}`;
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
  check(schemaLevelFor(dialect) === 91, `unexpected schema level ${schemaLevelFor(dialect)}`);
  const port = await freePort();
  const claimToken = `m02c-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m02c-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const studioPage = await req(base, "/admin/studio");
    check(
      studioPage.status === 200 &&
        studioPage.text.includes("Studio designs") &&
        studioPage.text.includes("Editor controls stay isolated from scoped CSS and script slots."),
      "studio admin shell or isolation copy missing",
    );
    const ownerEmail = `owner-m02c-${dialect}@example.test`;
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
      body: { email: `staff-m02c-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    // Auth, registered developer components and page localization.
    expectError(await req(base, "/api/v1/studio/components"), 401, "UNAUTHENTICATED");
    expectError(
      await req(base, "/api/v1/studio/components", { cookie: staffCookie }),
      403,
      "FORBIDDEN",
    );
    const emptyComponents = studioDeveloperComponentListResponseSchema.parse(
      (await req(base, "/api/v1/studio/components", { cookie: ownerCookie })).json,
    );
    check(emptyComponents.components.length === 0, "initial component registry must be empty");

    const homeSource = await req(base, "/api/v1/translation-sources/home", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "Home" }, requiredFields: [] },
    });
    check(homeSource.status === 200, `home source failed: ${homeSource.text}`);
    const homePath = await req(base, "/api/v1/translations/home/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/home" },
    });
    check(homePath.status === 200, `home path failed: ${homePath.text}`);

    const extensionKey = `studio-components-${dialect}`;
    const manifest = {
      apiMajor: 1,
      key: extensionKey,
      version: "1.0.0",
      displayName: "Studio components",
      scopes: ["content.read"],
      permissions: ["content.read"],
      components: ["studio.promo", "studio.badge"],
    };
    const install = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": `m02c-install-${dialect}`,
      },
      body: { manifest, trust: "trusted" },
    });
    check(install.status === 201, `extension install failed: ${install.text}`);
    extensionResponseSchema.parse(install.json);
    const components = studioDeveloperComponentListResponseSchema.parse(
      (await req(base, "/api/v1/studio/components", { cookie: ownerCookie })).json,
    );
    check(
      components.components.length === 2 &&
        components.components.some(
          (component) =>
            component.key === "studio.promo" &&
            component.extensionKey === extensionKey &&
            component.extensionVersion === "1.0.0",
        ) &&
        components.components.some((component) => component.key === "studio.badge"),
      `studio component registry mismatch: ${JSON.stringify(components)}`,
    );
    const design = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "home", locale: "en" },
        })
      ).json,
    ).design;
    expectError(
      await req(base, `/api/v1/designs/${design.id}/preview`, {
        method: "POST",
        body: {},
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(base, `/api/v1/designs/${design.id}/preview`, {
        method: "POST",
        cookie: staffCookie,
        body: {},
      }),
      403,
      "FORBIDDEN",
    );
    pass(
      `M02.C-auth ${dialect}: studio.edit gates component registry and preview; trusted M60.C extension components are listed and editor shell stays isolated`,
    );

    // M62 script approval lifecycle gates Studio script slots.
    const analyticsCreate = await req(base, "/api/v1/site/scripts", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        provider: "analytics-provider",
        purpose: "Visit measurement",
        placement: "head",
        origin: "https://analytics.example.test",
        consentCategory: "analytics",
      },
    });
    check(
      analyticsCreate.status === 201,
      `analytics script create failed: ${analyticsCreate.text}`,
    );
    const analyticsScript = siteScriptResponseSchema.parse(analyticsCreate.json).script;
    check(
      analyticsScript.approved === false && analyticsScript.enabled === false,
      "new script must be unapproved and disabled",
    );
    const marketingCreate = await req(base, "/api/v1/site/scripts", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        provider: "ads-provider",
        purpose: "Campaign measurement",
        placement: "body_end",
        origin: "https://ads.example.test",
        consentCategory: "marketing",
      },
    });
    check(
      marketingCreate.status === 201,
      `marketing script create failed: ${marketingCreate.text}`,
    );
    const marketingScript = siteScriptResponseSchema.parse(marketingCreate.json).script;

    const cleanTree = restrictedTree({ scriptId: analyticsScript.id });
    const beforeApproval = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: cleanTree },
    });
    check(beforeApproval.status === 201, `pre-approval save failed: ${beforeApproval.text}`);
    const revUnapproved = designRevisionCreateResponseSchema.parse(beforeApproval.json);
    check(
      revUnapproved.issues.length === 1 &&
        revUnapproved.issues[0]?.code === "script_slot_unapproved" &&
        revUnapproved.issues[0]?.nodeId === "dev-slot",
      `unapproved script slot issue mismatch: ${beforeApproval.text}`,
    );
    const releaseUnapproved = await req(
      base,
      `/api/v1/designs/${design.id}/revisions/${revUnapproved.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    expectError(releaseUnapproved, 409, "DESIGN_ISSUES_BLOCK_RELEASE");
    check(
      releaseUnapproved.text.includes("script_slot_unapproved") &&
        releaseUnapproved.text.includes("dev-slot"),
      "blocked release detail missing script slot issue",
    );
    const approve = await req(base, `/api/v1/site/scripts/${analyticsScript.id}/approve`, {
      method: "POST",
      cookie: ownerCookie,
      body: { approved: true },
    });
    check(approve.status === 200, `script approve failed: ${approve.text}`);
    siteScriptResponseSchema.parse(approve.json);
    const beforeEnable = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revUnapproved.revisionId, tree: cleanTree },
    });
    check(beforeEnable.status === 201, `approved-only save failed: ${beforeEnable.text}`);
    const revDisabled = designRevisionCreateResponseSchema.parse(beforeEnable.json);
    check(
      revDisabled.issues.length === 1 && revDisabled.issues[0]?.code === "script_slot_disabled",
      `disabled script slot issue mismatch: ${beforeEnable.text}`,
    );
    const enable = await req(base, `/api/v1/site/scripts/${analyticsScript.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: true },
    });
    check(enable.status === 200, `script enable failed: ${enable.text}`);
    const enabledAnalytics = siteScriptResponseSchema.parse(enable.json).script;
    check(enabledAnalytics.enabled === true, "script enable mismatch");
    const cleanSave = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revDisabled.revisionId, tree: cleanTree },
    });
    check(cleanSave.status === 201, `clean restricted save failed: ${cleanSave.text}`);
    const revClean = designRevisionCreateResponseSchema.parse(cleanSave.json);
    check(revClean.issues.length === 0, `clean save has unexpected issues: ${cleanSave.text}`);
    pass(
      `M02.C-script ${dialect}: M62 approval lifecycle produced script_slot_unapproved/disabled issues and blocked release; approved+enabled script slot saved clean`,
    );

    // Shared restricted invalid content rejects atomically, then unknown component draft blocks release.
    const beforeBadShared = await Promise.all([
      inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM design_shared_section WHERE key = ?",
        ["bad-dev"],
      ),
      inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
        [design.id],
      ),
      inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
        [design.id],
      ),
    ]);
    const badSharedTree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "Bad shared" },
        children: [
          {
            id: "shared-dev",
            type: "section",
            sharedKey: "bad-dev",
            props: {},
            children: [
              {
                id: "bad-component",
                type: "component",
                componentKey: "studio.missing",
                props: {},
                children: [],
              },
            ],
          },
        ],
      },
    };
    const badSharedSave = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revClean.revisionId, tree: badSharedTree },
    });
    expectError(badSharedSave, 400, "INVALID_REQUEST");
    check(
      badSharedSave.text.includes("component_not_registered") &&
        badSharedSave.text.includes("bad-component"),
      `shared restricted rejection detail missing: ${badSharedSave.text}`,
    );
    const afterBadShared = await Promise.all([
      inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM design_shared_section WHERE key = ?",
        ["bad-dev"],
      ),
      inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
        [design.id],
      ),
      inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
        [design.id],
      ),
    ]);
    check(
      JSON.stringify(afterBadShared) === JSON.stringify(beforeBadShared),
      "shared restricted rejection left side effects",
    );

    const unknownTree = restrictedTree({
      scriptId: analyticsScript.id,
      componentKey: "studio.missing",
    });
    const unknownSave = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revClean.revisionId, tree: unknownTree },
    });
    check(unknownSave.status === 201, `unknown component save failed: ${unknownSave.text}`);
    const revUnknown = designRevisionCreateResponseSchema.parse(unknownSave.json);
    check(
      revUnknown.issues.length === 1 &&
        revUnknown.issues[0]?.code === "component_not_registered" &&
        revUnknown.issues[0]?.nodeId === "dev-promo",
      `unknown component issue mismatch: ${unknownSave.text}`,
    );
    const unknownRelease = await req(
      base,
      `/api/v1/designs/${design.id}/revisions/${revUnknown.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    expectError(unknownRelease, 409, "DESIGN_ISSUES_BLOCK_RELEASE");
    const unknownPreview = await req(base, `/api/v1/designs/${design.id}/preview`, {
      method: "POST",
      cookie: ownerCookie,
      body: { revisionId: revUnknown.revisionId },
    });
    check(unknownPreview.status === 200, `unknown preview request failed: ${unknownPreview.text}`);
    const unknownPreviewBody = sitePreviewResponseSchema.parse(unknownPreview.json);
    check(
      unknownPreviewBody.valid === false &&
        unknownPreviewBody.page === null &&
        unknownPreviewBody.failureCode === "restricted_content_invalid" &&
        unknownPreviewBody.message?.includes("component_not_registered") === true,
      `unknown component preview mismatch: ${unknownPreview.text}`,
    );
    const restoreSave = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revUnknown.revisionId, tree: cleanTree },
    });
    check(restoreSave.status === 201, `restore clean save failed: ${restoreSave.text}`);
    const revClean2 = designRevisionCreateResponseSchema.parse(restoreSave.json);
    check(
      revClean2.issues.length === 0,
      `restored clean save issues mismatch: ${restoreSave.text}`,
    );
    pass(
      `M02.C-shared ${dialect}: invalid restricted node inside shared section rejected atomically; unknown component draft carried issue, blocked release and failed preview`,
    );

    // Structural validation for restricted components, CSS and script slots without side effects.
    const headBeforeInvalid = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    const countsBeforeInvalid = await Promise.all([
      inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
        [design.id],
      ),
      inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
        [design.id],
      ),
    ]);
    const structuralCases: Array<{ name: string; tree: Record<string, unknown>; marker: string }> =
      [];
    const cssTree = restrictedTree({
      scriptId: analyticsScript.id,
      scopedCss: ".global { color: red; }",
    });
    structuralCases.push({
      name: "unscoped css",
      tree: cssTree as unknown as Record<string, unknown>,
      marker: "invalid_scoped_css",
    });
    const urlCssTree = restrictedTree({
      scriptId: analyticsScript.id,
      scopedCss: "& .title { background: url(https://evil.example.test/x.png); }",
    });
    structuralCases.push({
      name: "url css",
      tree: urlCssTree as unknown as Record<string, unknown>,
      marker: "invalid_scoped_css",
    });
    const childTree = restrictedTree({ scriptId: analyticsScript.id }) as unknown as Record<
      string,
      unknown
    >;
    const childSection = (
      (childTree.root as Record<string, unknown>).children as Array<Record<string, unknown>>
    )[0];
    const childComponent = childSection
      ? (childSection.children as Array<Record<string, unknown>>)[0]
      : undefined;
    if (childComponent) {
      childComponent.children = [{ id: "unexpected", type: "text", props: {}, children: [] }];
    }
    structuralCases.push({
      name: "component children",
      tree: childTree,
      marker: "component_children_forbidden",
    });
    const propTree = restrictedTree({
      scriptId: analyticsScript.id,
      componentProps: { dangerouslySetInnerHTML: "<b>x</b>" },
    });
    structuralCases.push({
      name: "forbidden component prop",
      tree: propTree as unknown as Record<string, unknown>,
      marker: "restricted_prop_key",
    });
    const duplicateSlotTree = clone(cleanTree) as unknown as Record<string, unknown>;
    const duplicateSection = (
      (duplicateSlotTree.root as Record<string, unknown>).children as Array<Record<string, unknown>>
    )[0];
    if (duplicateSection) {
      (duplicateSection.children as Array<Record<string, unknown>>).push({
        id: "dev-slot-dup",
        type: "script_slot",
        props: { slotKey: "analytics-slot", scriptId: analyticsScript.id },
        children: [],
      });
    }
    structuralCases.push({
      name: "duplicate script slot",
      tree: duplicateSlotTree,
      marker: "duplicate_script_slot",
    });
    const bindSlotTree = clone(cleanTree) as unknown as Record<string, unknown>;
    const bindSlotSection = (
      (bindSlotTree.root as Record<string, unknown>).children as Array<Record<string, unknown>>
    )[0];
    const bindSlotNode = bindSlotSection
      ? (bindSlotSection.children as Array<Record<string, unknown>>)[1]
      : undefined;
    if (bindSlotNode) {
      bindSlotNode.bindings = [{ prop: "slotKey", fieldId: "f", sourceKey: "home" }];
    }
    structuralCases.push({
      name: "script slot bindings",
      tree: bindSlotTree,
      marker: "script_slot_bindings_forbidden",
    });
    for (const structuralCase of structuralCases) {
      const response = await req(base, `/api/v1/designs/${design.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: headBeforeInvalid.design.headRevisionId, tree: structuralCase.tree },
      });
      expectError(response, 400, "INVALID_REQUEST");
      check(
        response.text.includes(structuralCase.marker),
        `structural case ${structuralCase.name} missing ${structuralCase.marker}: ${response.text}`,
      );
    }
    const countsAfterInvalid = await Promise.all([
      inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
        [design.id],
      ),
      inspector.query<{ count: number | string }>(
        "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
        [design.id],
      ),
    ]);
    const headAfterInvalid = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    check(
      JSON.stringify(countsAfterInvalid) === JSON.stringify(countsBeforeInvalid) &&
        headAfterInvalid.design.headRevisionId === headBeforeInvalid.design.headRevisionId,
      "structural rejections moved head or created revisions/outbox",
    );
    pass(
      `M02.C-structure ${dialect}: invalid scoped CSS, restricted props, component children, duplicate slots and slot bindings rejected 400 without head/revision/outbox side effects`,
    );

    // Preview matches live rendering; editor/privileged views stay isolated.
    const previewClean = await req(base, `/api/v1/designs/${design.id}/preview`, {
      method: "POST",
      cookie: ownerCookie,
      body: { revisionId: revClean2.revisionId },
    });
    check(previewClean.status === 200, `clean preview failed: ${previewClean.text}`);
    const preview = sitePreviewResponseSchema.parse(previewClean.json);
    const expectedCss =
      '[data-studio-node="sec-dev"] { color: #445566; }\n[data-studio-node="sec-dev"] .title { font-weight: 700; }';
    const previewRender = preview.page?.render;
    const previewComponent = previewRender ? previewRender.components[0] : undefined;
    const previewComponentProps = previewComponent
      ? (previewComponent.props as Record<string, unknown>)
      : null;
    const previewSlot = previewRender ? previewRender.scriptSlots[0] : undefined;
    check(
      preview.valid &&
        previewRender !== undefined &&
        previewRender.scopedCss === expectedCss &&
        previewRender.components.length === 1 &&
        previewComponent !== undefined &&
        previewComponent.componentKey === "studio.promo" &&
        previewComponent.extensionKey === extensionKey &&
        previewComponent.extensionVersion === "1.0.0" &&
        previewComponentProps !== null &&
        previewComponentProps.title === "Promo Secret" &&
        previewRender.scriptSlots.length === 1 &&
        previewSlot !== undefined &&
        previewSlot.slotKey === "analytics-slot" &&
        previewSlot.scriptId === analyticsScript.id &&
        previewSlot.origin === "https://analytics.example.test" &&
        previewSlot.digest === analyticsScript.digest &&
        previewSlot.isolated === true &&
        !previewClean.text.includes("<style") &&
        !previewClean.text.includes("<script"),
      `clean preview render mismatch: ${previewClean.text}`,
    );
    const releaseClean = await req(
      base,
      `/api/v1/designs/${design.id}/revisions/${revClean2.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(releaseClean.status === 200, `release clean failed: ${releaseClean.text}`);
    designReleaseResponseSchema.parse(releaseClean.json);
    const publish1 = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 0, revisionIds: [revClean2.revisionId] },
    });
    check(publish1.status === 201, `site release 1 failed: ${publish1.text}`);
    const release1 = siteReleaseCreateResponseSchema.parse(publish1.json);
    check(release1.state === "active", `site release 1 not active: ${publish1.text}`);
    const livePage1Response = await req(base, "/api/v1/public/site/page?locale=en&path=/home");
    check(livePage1Response.status === 200, `public page 1 failed: ${livePage1Response.text}`);
    const livePage1 = sitePublicPageResponseSchema.parse(livePage1Response.json);
    check(
      JSON.stringify(livePage1.render) === JSON.stringify(preview.page?.render) &&
        JSON.stringify(livePage1.tree) === JSON.stringify(preview.page?.tree) &&
        livePage1.render.scopedCss === expectedCss,
      `preview/live render mismatch: preview=${JSON.stringify(preview.page?.render)} live=${JSON.stringify(livePage1.render)}`,
    );

    const firstScripts = await req(base, "/api/v1/public/site/scripts?placement=head&path=/home");
    const visitorCookie = cookieHeader(firstScripts.response);
    const deniedScripts = publicSiteScriptsResponseSchema.parse(firstScripts.json);
    check(
      deniedScripts.privileged === false &&
        deniedScripts.scripts.length === 0 &&
        deniedScripts.consent.find((entry) => entry.category === "analytics")?.effective ===
          "denied" &&
        visitorCookie.includes("pref_subject="),
      `declined visual script delivery mismatch: ${firstScripts.text}`,
    );
    const ownerScripts = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/home", {
          cookie: ownerCookie,
        })
      ).json,
    );
    const staffScripts = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/admin/studio", {
          cookie: staffCookie,
        })
      ).json,
    );
    check(
      ownerScripts.privileged === true &&
        ownerScripts.scripts.length === 0 &&
        staffScripts.privileged === true &&
        staffScripts.scripts.length === 0,
      "privileged views received script slots or scripts",
    );
    const prefs = preferencesListResponseSchema.parse(
      (await req(base, "/api/v1/preferences", { cookie: visitorCookie })).json,
    );
    const analyticsPolicy = prefs.policies.find((policy) => policy.purpose === "analytics");
    check(analyticsPolicy !== undefined, "analytics policy missing");
    const grantAnalytics = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: visitorCookie,
      body: { channel: "web", choice: "granted", policyVersion: analyticsPolicy.version },
    });
    check(grantAnalytics.status === 200, `analytics grant failed: ${grantAnalytics.text}`);
    const grantedScripts = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/home", {
          cookie: visitorCookie,
        })
      ).json,
    );
    check(
      grantedScripts.scripts.length === 1 &&
        grantedScripts.scripts[0]?.id === analyticsScript.id &&
        grantedScripts.scripts[0]?.origin === "https://analytics.example.test" &&
        grantedScripts.scripts[0]?.consentCategory === "analytics",
      `granted script delivery mismatch: ${JSON.stringify(grantedScripts)}`,
    );
    const declineAnalytics = await req(base, "/api/v1/preferences/analytics", {
      method: "PUT",
      cookie: visitorCookie,
      body: { channel: "web", choice: "denied", policyVersion: analyticsPolicy.version },
    });
    check(declineAnalytics.status === 200, `analytics decline failed: ${declineAnalytics.text}`);
    const declinedAgain = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/home", {
          cookie: visitorCookie,
        })
      ).json,
    );
    check(declinedAgain.scripts.length === 0, "declined script still returned");

    // Draft change: preview shows new render while live manifest stays frozen; publish refreshes both.
    const draftTree = restrictedTree({
      scriptId: analyticsScript.id,
      scopedCss: "color: #778899; & .title { font-weight: 700; }",
      componentProps: { title: "Draft Secret", items: [{ label: "B" }] },
    });
    const draftSave = await req(base, `/api/v1/designs/${design.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revClean2.revisionId, tree: draftTree },
    });
    check(draftSave.status === 201, `draft restricted save failed: ${draftSave.text}`);
    const revDraft = designRevisionCreateResponseSchema.parse(draftSave.json);
    check(revDraft.issues.length === 0, `draft restricted issues mismatch: ${draftSave.text}`);
    const previewDraftResponse = await req(base, `/api/v1/designs/${design.id}/preview`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(
      previewDraftResponse.status === 200,
      `draft preview failed: ${previewDraftResponse.text}`,
    );
    const previewDraft = sitePreviewResponseSchema.parse(previewDraftResponse.json);
    check(
      previewDraft.valid &&
        previewDraft.page?.render?.scopedCss.includes("#778899") === true &&
        (previewDraft.page?.render?.components[0]?.props as Record<string, unknown> | undefined)
          ?.title === "Draft Secret" &&
        previewDraft.page?.render?.scriptSlots.length === 1,
      `draft preview mismatch: ${previewDraftResponse.text}`,
    );
    const liveStill1 = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const liveStillComponent = liveStill1.render.components[0];
    const liveStillProps = liveStillComponent
      ? (liveStillComponent.props as Record<string, unknown>)
      : null;
    check(
      liveStill1.render.scopedCss.includes("#445566") &&
        liveStillProps !== null &&
        liveStillProps.title === "Promo Secret",
      "live release changed before publishing draft",
    );
    const releaseDraft = await req(
      base,
      `/api/v1/designs/${design.id}/revisions/${revDraft.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(releaseDraft.status === 200, `release draft failed: ${releaseDraft.text}`);
    const publish2 = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 1, revisionIds: [revDraft.revisionId] },
    });
    check(publish2.status === 201, `site release 2 failed: ${publish2.text}`);
    const release2 = siteReleaseCreateResponseSchema.parse(publish2.json);
    check(release2.state === "active", `site release 2 not active: ${publish2.text}`);
    const livePage2 = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      JSON.stringify(livePage2.render) === JSON.stringify(previewDraft.page?.render),
      "published draft render does not match preview",
    );
    const studioShellAfterSave = await req(base, "/admin/studio");
    check(
      studioShellAfterSave.status === 200 &&
        !studioShellAfterSave.text.includes("#445566") &&
        !studioShellAfterSave.text.includes("#778899") &&
        !studioShellAfterSave.text.includes("Promo Secret") &&
        !studioShellAfterSave.text.includes("Draft Secret"),
      "admin studio shell inlined stored scoped CSS or component props",
    );
    pass(
      `M02.C-render ${dialect}: preview matched live render model; draft preview changed while live stayed frozen; M62 consent/privileged gates suppressed scripts; editor shell stayed isolated`,
    );

    // Candidate-build rejection when a previously released script is disabled or unapproved.
    const disableScript = await req(base, `/api/v1/site/scripts/${analyticsScript.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: false },
    });
    check(disableScript.status === 200, `script disable failed: ${disableScript.text}`);
    const disabledPreviewRes = await req(base, `/api/v1/designs/${design.id}/preview`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(disabledPreviewRes.status === 200, `disabled preview failed: ${disabledPreviewRes.text}`);
    const disabledPreview = sitePreviewResponseSchema.parse(disabledPreviewRes.json);
    check(
      disabledPreview.valid === false &&
        disabledPreview.page === null &&
        disabledPreview.failureCode === "restricted_content_invalid" &&
        disabledPreview.message?.includes("script_slot_disabled") === true,
      `disabled candidate preview mismatch: ${disabledPreviewRes.text}`,
    );
    const failedPublish = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 2, revisionIds: [revDraft.revisionId] },
    });
    check(failedPublish.status === 201, `disabled release attempt failed: ${failedPublish.text}`);
    const failedRelease = siteReleaseCreateResponseSchema.parse(failedPublish.json);
    const failedDetail = siteReleaseDetailResponseSchema.parse(
      (
        await req(base, `/api/v1/site/releases/${failedRelease.releaseId}`, {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      failedRelease.state === "failed" &&
        failedDetail.release.state === "failed" &&
        failedDetail.release.failureCode === "restricted_content_invalid" &&
        failedDetail.release.generation === null,
      `failed restricted release mismatch: ${JSON.stringify(failedRelease)} ${JSON.stringify(failedDetail.release)}`,
    );
    const liveAfterFailed = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      liveAfterFailed.generation === 2 &&
        JSON.stringify(liveAfterFailed.render) === JSON.stringify(previewDraft.page?.render),
      "failed restricted release replaced live content",
    );
    const reEnable = await req(base, `/api/v1/site/scripts/${analyticsScript.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: true },
    });
    check(reEnable.status === 200, `script re-enable failed: ${reEnable.text}`);
    const unapprove = await req(base, `/api/v1/site/scripts/${analyticsScript.id}/approve`, {
      method: "POST",
      cookie: ownerCookie,
      body: { approved: false },
    });
    check(unapprove.status === 200, `script unapprove failed: ${unapprove.text}`);
    siteScriptResponseSchema.parse(unapprove.json);
    const unapprovedPreviewRes = await req(base, `/api/v1/designs/${design.id}/preview`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(
      unapprovedPreviewRes.status === 200,
      `unapproved preview failed: ${unapprovedPreviewRes.text}`,
    );
    const unapprovedPreview = sitePreviewResponseSchema.parse(unapprovedPreviewRes.json);
    check(
      unapprovedPreview.valid === false &&
        unapprovedPreview.failureCode === "restricted_content_invalid" &&
        unapprovedPreview.message?.includes("script_slot_unapproved") === true,
      `unapproved candidate preview mismatch: ${unapprovedPreviewRes.text}`,
    );
    const reApprove = await req(base, `/api/v1/site/scripts/${analyticsScript.id}/approve`, {
      method: "POST",
      cookie: ownerCookie,
      body: { approved: true },
    });
    check(reApprove.status === 200, `script re-approve failed: ${reApprove.text}`);
    siteScriptResponseSchema.parse(reApprove.json);
    const reEnableAfterApprove = await req(base, `/api/v1/site/scripts/${analyticsScript.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: true },
    });
    check(
      reEnableAfterApprove.status === 200,
      `script re-enable after approval failed: ${reEnableAfterApprove.text}`,
    );
    const restoredPreviewRes = await req(base, `/api/v1/designs/${design.id}/preview`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(restoredPreviewRes.status === 200, `restored preview failed: ${restoredPreviewRes.text}`);
    const restoredPreview = sitePreviewResponseSchema.parse(restoredPreviewRes.json);
    check(
      restoredPreview.valid &&
        JSON.stringify(restoredPreview.page?.render) === JSON.stringify(previewDraft.page?.render),
      `restored script state preview mismatch: ${restoredPreviewRes.text}`,
    );
    pass(
      `M02.C-candidate ${dialect}: disabling or unapproving a previously released M62 script made preview and site release fail restricted_content_invalid while live generation stayed 2; restoring approval/enable restored preview`,
    );

    // Hostile node IDs compile to escaped selectors through save, preview and public render.
    const hostileSource = await req(base, "/api/v1/translation-sources/hostile", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "Hostile" }, requiredFields: [] },
    });
    check(hostileSource.status === 200, `hostile source failed: ${hostileSource.text}`);
    const hostilePath = await req(base, "/api/v1/translations/hostile/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/hostile" },
    });
    check(hostilePath.status === 200, `hostile path failed: ${hostilePath.text}`);
    const hostileDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "hostile", locale: "en" },
        })
      ).json,
    ).design;
    const hostileId =
      "hostile</style><script>alert(1)</script>\n] { color: red; } body { background: blue; } /*";
    const hostileTree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "Hostile" },
        children: [
          {
            id: hostileId,
            type: "section",
            props: { title: "Scoped" },
            scopedCss: "color: #445566; & .title { font-weight: 700; }",
            children: [],
          },
        ],
      },
    };
    const hostileSave = await req(base, `/api/v1/designs/${hostileDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: hostileTree },
    });
    check(hostileSave.status === 201, `hostile save failed: ${hostileSave.text}`);
    const revHostile = designRevisionCreateResponseSchema.parse(hostileSave.json);
    check(revHostile.issues.length === 0, `hostile save issues mismatch: ${hostileSave.text}`);
    const hostilePreviewRes = await req(base, `/api/v1/designs/${hostileDesign.id}/preview`, {
      method: "POST",
      cookie: ownerCookie,
      body: { revisionId: revHostile.revisionId },
    });
    check(hostilePreviewRes.status === 200, `hostile preview failed: ${hostilePreviewRes.text}`);
    const hostilePreview = sitePreviewResponseSchema.parse(hostilePreviewRes.json);
    const hostileCss = hostilePreview.page?.render?.scopedCss ?? "";
    check(
      hostilePreview.valid &&
        hostileCss.startsWith('[data-studio-node="hostile\\3c ') &&
        hostileCss.includes("\\3c ") &&
        hostileCss.includes("\\3e ") &&
        hostileCss.includes("\\a ") &&
        hostileCss.includes("\\7b ") &&
        !hostileCss.includes("</style") &&
        !hostileCss.includes("<script") &&
        !hostileCss.includes("body {") &&
        !hostileCss.includes("\n] {") &&
        hostileCss.split("\n").every((line) => line.startsWith('[data-studio-node="')),
      `hostile preview CSS was not escaped: ${hostileCss}`,
    );
    const hostileRelease = await req(
      base,
      `/api/v1/designs/${hostileDesign.id}/revisions/${revHostile.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(hostileRelease.status === 200, `hostile release failed: ${hostileRelease.text}`);
    const publish3 = await req(base, "/api/v1/site/releases", {
      method: "POST",
      cookie: ownerCookie,
      body: { baseGeneration: 2, revisionIds: [revDraft.revisionId, revHostile.revisionId] },
    });
    check(publish3.status === 201, `hostile publish failed: ${publish3.text}`);
    const release3 = siteReleaseCreateResponseSchema.parse(publish3.json);
    check(release3.state === "active", `hostile publish not active: ${publish3.text}`);
    const publicHostileRes = await req(base, "/api/v1/public/site/page?locale=en&path=/hostile");
    check(publicHostileRes.status === 200, `public hostile page failed: ${publicHostileRes.text}`);
    const publicHostile = sitePublicPageResponseSchema.parse(publicHostileRes.json);
    const publicHome3 = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    check(
      publicHostile.generation === 3 &&
        !publicHostile.render.scopedCss.includes("</style") &&
        !publicHostile.render.scopedCss.includes("<script") &&
        !publicHostile.render.scopedCss.includes("body {") &&
        JSON.stringify(publicHostile.render) === JSON.stringify(hostilePreview.page?.render) &&
        JSON.stringify(publicHome3.render) === JSON.stringify(previewDraft.page?.render),
      `public hostile render mismatch: ${publicHostileRes.text}`,
    );
    pass(
      `M02.C-hostile ${dialect}: hostile node IDs with newline/braces/<style>/<script> save, preview and publish with escaped scoped selectors and no CSS or HTML breakout`,
    );

    // API issue coverage: missing script slot, untrusted/disabled/ambiguous components, foreign revision preview.
    const issuesDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "issues", locale: "en" },
        })
      ).json,
    ).design;
    const otherDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "other", locale: "en" },
        })
      ).json,
    ).design;
    const otherSave = await req(base, `/api/v1/designs/${otherDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: null,
        tree: {
          schemaVersion: 1,
          root: { id: "root", type: "page", props: { title: "Other" }, children: [] },
        },
      },
    });
    check(otherSave.status === 201, `other design save failed: ${otherSave.text}`);
    const otherRevision = designRevisionCreateResponseSchema.parse(otherSave.json);
    expectError(
      await req(base, `/api/v1/designs/${design.id}/preview`, {
        method: "POST",
        cookie: ownerCookie,
        body: { revisionId: otherRevision.revisionId },
      }),
      404,
      "REVISION_NOT_FOUND",
    );
    expectError(
      await req(base, `/api/v1/designs/${design.id}/preview`, {
        method: "POST",
        cookie: ownerCookie,
        body: { revisionId: "missing-revision" },
      }),
      404,
      "REVISION_NOT_FOUND",
    );
    const missingScriptTree = restrictedTree({ scriptId: "script_missing" });
    const missingSave = await req(base, `/api/v1/designs/${issuesDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: missingScriptTree },
    });
    check(missingSave.status === 201, `missing script slot save failed: ${missingSave.text}`);
    const revMissingScript = designRevisionCreateResponseSchema.parse(missingSave.json);
    check(
      revMissingScript.issues.length === 1 &&
        revMissingScript.issues[0]?.code === "script_slot_missing" &&
        revMissingScript.issues[0]?.nodeId === "dev-slot",
      `missing script slot issue mismatch: ${missingSave.text}`,
    );
    const missingScriptRelease = await req(
      base,
      `/api/v1/designs/${issuesDesign.id}/revisions/${revMissingScript.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    expectError(missingScriptRelease, 409, "DESIGN_ISSUES_BLOCK_RELEASE");
    check(
      missingScriptRelease.text.includes("script_slot_missing"),
      "missing script slot release detail missing",
    );

    const untrustedKey = `studio-untrusted-${dialect}`;
    const untrustedInstall = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": `m02c-untrusted-install-${dialect}`,
      },
      body: {
        manifest: {
          apiMajor: 1,
          key: untrustedKey,
          version: "1.0.0",
          displayName: "Untrusted fixture",
          scopes: ["content.read"],
          permissions: ["content.read"],
          components: ["studio.untrusted"],
        },
        trust: "trusted",
      },
    });
    check(
      untrustedInstall.status === 201,
      `untrusted fixture install failed: ${untrustedInstall.text}`,
    );
    await inspector.exec("UPDATE extension SET trust = ? WHERE key = ?", [
      "untrusted",
      untrustedKey,
    ]);
    const untrustedTree = restrictedTree({
      scriptId: analyticsScript.id,
      componentKey: "studio.untrusted",
    });
    const untrustedSave = await req(base, `/api/v1/designs/${issuesDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revMissingScript.revisionId, tree: untrustedTree },
    });
    check(untrustedSave.status === 201, `untrusted component save failed: ${untrustedSave.text}`);
    const revUntrusted = designRevisionCreateResponseSchema.parse(untrustedSave.json);
    check(
      revUntrusted.issues.length === 1 &&
        revUntrusted.issues[0]?.code === "component_untrusted" &&
        revUntrusted.issues[0]?.nodeId === "dev-promo",
      `untrusted component issue mismatch: ${untrustedSave.text}`,
    );

    const disabledKey = `studio-disabled-${dialect}`;
    const disabledInstall = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": `m02c-disabled-install-${dialect}`,
      },
      body: {
        manifest: {
          apiMajor: 1,
          key: disabledKey,
          version: "1.0.0",
          displayName: "Disabled fixture",
          scopes: ["content.read"],
          permissions: ["content.read"],
          components: ["studio.disabled"],
        },
        trust: "trusted",
      },
    });
    check(
      disabledInstall.status === 201,
      `disabled fixture install failed: ${disabledInstall.text}`,
    );
    await inspector.exec("UPDATE extension SET state = ? WHERE key = ?", ["disabled", disabledKey]);
    const disabledComponentTree = restrictedTree({
      scriptId: analyticsScript.id,
      componentKey: "studio.disabled",
    });
    const disabledSave = await req(base, `/api/v1/designs/${issuesDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revUntrusted.revisionId, tree: disabledComponentTree },
    });
    check(disabledSave.status === 201, `disabled component save failed: ${disabledSave.text}`);
    const revDisabledComponent = designRevisionCreateResponseSchema.parse(disabledSave.json);
    check(
      revDisabledComponent.issues.length === 1 &&
        revDisabledComponent.issues[0]?.code === "component_disabled" &&
        revDisabledComponent.issues[0]?.nodeId === "dev-promo",
      `disabled component issue mismatch: ${disabledSave.text}`,
    );

    const ambiguousKey = `studio-ambiguous-${dialect}`;
    const ambiguousInstall = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": `m02c-ambiguous-install-${dialect}`,
      },
      body: {
        manifest: {
          apiMajor: 1,
          key: ambiguousKey,
          version: "1.0.0",
          displayName: "Ambiguous fixture",
          scopes: ["content.read"],
          permissions: ["content.read"],
          components: ["studio.promo"],
        },
        trust: "trusted",
      },
    });
    check(
      ambiguousInstall.status === 201,
      `ambiguous fixture install failed: ${ambiguousInstall.text}`,
    );
    const ambiguousTree = restrictedTree({
      scriptId: analyticsScript.id,
      componentKey: "studio.promo",
    });
    const ambiguousSave = await req(base, `/api/v1/designs/${issuesDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: revDisabledComponent.revisionId, tree: ambiguousTree },
    });
    check(ambiguousSave.status === 201, `ambiguous component save failed: ${ambiguousSave.text}`);
    const revAmbiguous = designRevisionCreateResponseSchema.parse(ambiguousSave.json);
    check(
      revAmbiguous.issues.length === 1 &&
        revAmbiguous.issues[0]?.code === "component_ambiguous" &&
        revAmbiguous.issues[0]?.nodeId === "dev-promo",
      `ambiguous component issue mismatch: ${ambiguousSave.text}`,
    );
    const clearAmbiguous = await req(base, "/api/v1/developer/extensions/install", {
      method: "POST",
      cookie: ownerCookie,
      headers: {
        "x-sbp-intent": "developer.extension.install",
        "idempotency-key": `m02c-ambiguous-clear-${dialect}`,
      },
      body: {
        manifest: {
          apiMajor: 1,
          key: ambiguousKey,
          version: "1.0.1",
          displayName: "Ambiguous fixture",
          scopes: ["content.read"],
          permissions: ["content.read"],
          components: ["studio.other"],
        },
        trust: "trusted",
      },
    });
    check(clearAmbiguous.status === 201, `ambiguous fixture clear failed: ${clearAmbiguous.text}`);
    const componentsAfterClear = studioDeveloperComponentListResponseSchema.parse(
      (await req(base, "/api/v1/studio/components", { cookie: ownerCookie })).json,
    );
    check(
      componentsAfterClear.components.filter((component) => component.key === "studio.promo")
        .length === 1,
      "ambiguous component declaration was not cleared via extension update",
    );
    pass(
      `M02.C-issues ${dialect}: API saves reported script_slot_missing, component_untrusted, component_disabled and component_ambiguous; foreign/missing revision preview returned 404 REVISION_NOT_FOUND`,
    );

    // Audit, outbox, persisted tree and release manifest redaction.
    const revisionRows = await inspector.query<{
      id: string;
      tree: unknown;
      status: string;
      issues: unknown;
    }>("SELECT id, tree, status, issues FROM design_revision WHERE design_id = ?", [design.id]);
    const revMap = new Map(revisionRows.map((row) => [row.id, row]));
    const savedCount = Number(
      (
        await inspector.query<{ count: number | string }>(
          "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'design.saved' AND aggregate_id = ?",
          [design.id],
        )
      )[0]?.count,
    );
    const outboxRows = await inspector.query<{
      payload: unknown;
      stream_sequence: number | string;
      trace: string;
      event_type: string;
    }>(
      "SELECT payload, stream_sequence, trace, event_type FROM outbox WHERE event_type IN ('design.saved', 'design.released') AND aggregate_id = ? ORDER BY stream_sequence",
      [design.id],
    );
    check(
      savedCount === outboxRows.filter((row) => row.event_type === "design.saved").length &&
        savedCount === 6 &&
        outboxRows.length === 8 &&
        outboxRows.every(
          (row, index) =>
            Number(row.stream_sequence) === index + 1 &&
            row.trace.length > 0 &&
            revMap.has(
              String((parseJson(row.payload) as Record<string, unknown>).revisionId ?? ""),
            ),
        ) &&
        revisionRows.length === 6,
      `design outbox stream mismatch: saved=${savedCount} total=${outboxRows.length} revisions=${revisionRows.length}`,
    );
    const releasedOutbox = await inspector.query<{ payload: unknown }>(
      "SELECT payload FROM outbox WHERE event_type = 'design.released' AND aggregate_id = ? ORDER BY stream_sequence",
      [design.id],
    );
    check(
      releasedOutbox.length === 2 &&
        releasedOutbox.some(
          (row) =>
            (parseJson(row.payload) as Record<string, unknown>).revisionId === revClean2.revisionId,
        ) &&
        releasedOutbox.some(
          (row) =>
            (parseJson(row.payload) as Record<string, unknown>).revisionId === revDraft.revisionId,
        ),
      "design.released outbox mismatch",
    );
    const persistedClean = revMap.get(revClean2.revisionId);
    const persistedDraft = revMap.get(revDraft.revisionId);
    const persistedCleanTree = parseJson(persistedClean?.tree) as Record<string, unknown>;
    const persistedCleanSection = persistedCleanTree.root
      ? (
          (persistedCleanTree.root as Record<string, unknown>).children as Array<
            Record<string, unknown>
          >
        )[0]
      : undefined;
    const persistedChildren = persistedCleanSection
      ? (persistedCleanSection.children as Array<Record<string, unknown>>)
      : [];
    const persistedSlot = persistedChildren[1];
    const persistedSlotProps = persistedSlot
      ? (persistedSlot.props as Record<string, unknown>)
      : null;
    check(
      persistedClean?.status === "released" &&
        persistedCleanSection !== undefined &&
        persistedCleanSection.scopedCss === "color: #445566; & .title { font-weight: 700; }" &&
        persistedChildren[0] !== undefined &&
        persistedChildren[0].componentKey === "studio.promo" &&
        persistedSlotProps !== null &&
        persistedSlotProps.scriptId === analyticsScript.id &&
        persistedDraft?.status === "released",
      "restricted tree fields did not persist",
    );
    const auditRows = await inspector.query<{ action: string; change: unknown; trace: string }>(
      "SELECT action, change, trace FROM audit WHERE action LIKE 'design.%' AND target_key = ? ORDER BY at, id",
      [`design:${design.id}`],
    );
    const auditText = auditRows
      .map((row) => `${row.action} ${row.trace} ${JSON.stringify(parseJson(row.change))}`)
      .join(" ");
    for (const marker of [
      "Promo Secret",
      "Draft Secret",
      "#445566",
      "#778899",
      "studio.promo",
      "analytics-slot",
      "analytics.example.test",
      "data-studio-node",
    ]) {
      check(!auditText.includes(marker), `Studio audit leaked restricted content ${marker}`);
    }
    const savedAuditChanges = auditRows
      .filter((row) => row.action === "design.saved")
      .map((row) => parseJson(row.change) as Record<string, unknown>);
    check(
      savedAuditChanges.length === 6 &&
        savedAuditChanges.every(
          (change) =>
            change.componentCount === 1 &&
            change.scopedCssCount === 1 &&
            change.scriptSlotCount === 1,
        ) &&
        auditRows.some((row) => row.action === "design.released") &&
        auditRows.some((row) => row.action === "design.created"),
      "Studio audit restricted counts missing",
    );
    const releaseRows = await inspector.query<{
      generation: number | string | null;
      manifest: unknown;
      state: string;
    }>(
      "SELECT generation, manifest, state FROM site_release WHERE state IN ('active', 'superseded') ORDER BY generation",
    );
    const manifest2 = parseJson(releaseRows[1]?.manifest) as Record<string, unknown>;
    const manifest2Pages = (manifest2.pages ?? []) as Array<Record<string, unknown>>;
    const manifest2Render = manifest2Pages
      .map((page) => page.render as Record<string, unknown> | undefined)
      .find((render) => String(render?.scopedCss ?? "").includes("#778899"));
    const manifest3Raw = parseJson(releaseRows[2]?.manifest);
    const manifest3Pages =
      manifest3Raw !== null && typeof manifest3Raw === "object"
        ? ((manifest3Raw as Record<string, unknown>).pages as Array<Record<string, unknown>>)
        : [];
    const manifest3HostileRender = manifest3Pages
      .map((page) => page.render as Record<string, unknown> | undefined)
      .find((render) => String(render?.scopedCss ?? "").includes("\\3c "));
    const failedRows = await inspector.query<{ failure_code: string | null; state: string }>(
      "SELECT failure_code, state FROM site_release WHERE state = 'failed' ORDER BY created_at",
    );
    check(
      releaseRows.length === 3 &&
        Number(releaseRows[1]?.generation) === 2 &&
        Number(releaseRows[2]?.generation) === 3 &&
        manifest2Render !== undefined &&
        String(manifest2Render.scopedCss).includes('[data-studio-node="sec-dev"]') &&
        String(manifest2Render.scopedCss).includes("#778899") &&
        Array.isArray(manifest2Render.components) &&
        (manifest2Render.components as Array<Record<string, unknown>>)[0]?.componentKey ===
          "studio.promo" &&
        Array.isArray(manifest2Render.scriptSlots) &&
        (manifest2Render.scriptSlots as Array<Record<string, unknown>>)[0]?.isolated === true &&
        manifest3HostileRender !== undefined &&
        !String(manifest3HostileRender.scopedCss).includes("</style") &&
        !String(manifest3HostileRender.scopedCss).includes("<script") &&
        failedRows.length >= 1 &&
        failedRows.some((row) => row.failure_code === "restricted_content_invalid"),
      `frozen release manifest render mismatch: ${JSON.stringify(manifest2Render)} hostile=${JSON.stringify(manifest3HostileRender)} failed=${JSON.stringify(failedRows)}`,
    );
    const scriptCountRows = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM site_script",
    );
    check(
      marketingScript.id.length > 0 && Number(scriptCountRows[0]?.count) === 2,
      "M62 script registry mismatch",
    );
    pass(
      `M02.C-audit ${dialect}: restricted tree and frozen manifest persisted, design outbox stream contiguous, audit stored only counts with redaction`,
    );

    // Restart persistence and preview/live match after restart.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloaded = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${design.id}`, { cookie: ownerCookie })).json,
    );
    const reloadedTree = reloaded.headRevision?.tree as unknown as
      | Record<string, unknown>
      | undefined;
    const reloadedSection = reloadedTree
      ? (
          (reloadedTree.root as Record<string, unknown>).children as Array<Record<string, unknown>>
        )[0]
      : undefined;
    const reloadedChildren = reloadedSection
      ? (reloadedSection.children as Array<Record<string, unknown>>)
      : [];
    const reloadedPreviewResponse = await req(base, `/api/v1/designs/${design.id}/preview`, {
      method: "POST",
      cookie: ownerCookie,
      body: {},
    });
    check(reloadedPreviewResponse.status === 200, "restart preview failed");
    const reloadedPreview = sitePreviewResponseSchema.parse(reloadedPreviewResponse.json);
    const reloadedLive = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/home")).json,
    );
    const reloadedHostile = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/hostile")).json,
    );
    const reloadedScripts = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/home", {
          cookie: visitorCookie,
        })
      ).json,
    );
    const reloadedOwnerScripts = publicSiteScriptsResponseSchema.parse(
      (
        await req(base, "/api/v1/public/site/scripts?placement=head&path=/home", {
          cookie: ownerCookie,
        })
      ).json,
    );
    check(
      reloaded.design.headRevisionId === revDraft.revisionId &&
        reloadedSection !== undefined &&
        reloadedSection.scopedCss === "color: #778899; & .title { font-weight: 700; }" &&
        reloadedChildren[0] !== undefined &&
        reloadedChildren[0].componentKey === "studio.promo" &&
        reloadedPreview.valid &&
        JSON.stringify(reloadedPreview.page?.render) === JSON.stringify(reloadedLive.render) &&
        reloadedLive.render.scopedCss.includes('[data-studio-node="sec-dev"]') &&
        reloadedHostile.generation === 3 &&
        JSON.stringify(reloadedHostile.render) === JSON.stringify(hostilePreview.page?.render) &&
        !reloadedHostile.render.scopedCss.includes("</style") &&
        !reloadedHostile.render.scopedCss.includes("<script") &&
        reloadedScripts.scripts.length === 0 &&
        reloadedOwnerScripts.privileged === true &&
        reloadedOwnerScripts.scripts.length === 0,
      "restart persistence or post-restart isolation mismatch",
    );
    pass(
      `M02.C-restart ${dialect}: component/CSS/script-slot tree, hostile escaped render match and script isolation survived restart`,
    );

    // CMS publication recomputes restricted render from the projected template tree.
    const cmsCollectionKey = `cms-m02c-${dialect}`;
    const cmsCollectionResponse = await req(base, "/api/v1/collections", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: cmsCollectionKey,
        fields: [
          { key: "title", type: "text", required: true, unique: false },
          { key: "slug", type: "text", required: true, unique: true },
          {
            key: "items",
            type: "repeater",
            subfields: [
              { key: "name", type: "text", required: true },
              { key: "note", type: "text" },
            ],
          },
        ],
      },
    });
    check(
      cmsCollectionResponse.status === 201 || cmsCollectionResponse.status === 200,
      `CMS collection create failed: ${cmsCollectionResponse.text}`,
    );
    const cmsSchema = collectionResponseSchema.parse(cmsCollectionResponse.json).collection
      .activeSchema;
    check(cmsSchema !== null, "CMS collection schema missing");
    const cmsTitleField = cmsSchema.fields.find((field) => field.key === "title");
    const cmsRepeaterField = cmsSchema.fields.find((field) => field.key === "items");
    check(
      cmsTitleField !== undefined && cmsRepeaterField !== undefined,
      "CMS collection fields missing",
    );
    const cmsSource = await req(base, "/api/v1/translation-sources/cms-m02c", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "CMS template" }, requiredFields: [] },
    });
    check(cmsSource.status === 200, `CMS template source failed: ${cmsSource.text}`);
    const cmsPath = await req(base, "/api/v1/translations/cms-m02c/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/cms-m02c/:slug" },
    });
    check(cmsPath.status === 200, `CMS template path failed: ${cmsPath.text}`);
    const cmsDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "cms-m02c", locale: "en" },
        })
      ).json,
    ).design;
    const cmsTemplateTree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "CMS Template" },
        children: [
          {
            id: "cms-sec",
            type: "section",
            props: { title: "CMS" },
            scopedCss: "color: #abcdef; & .card { font-weight: 700; }",
            children: [
              {
                id: "card-repeat",
                type: "card",
                props: { title: "" },
                scopedCss: "& .card { color: #654321; }",
                bindings: [
                  {
                    prop: "items",
                    fieldId: cmsRepeaterField.id,
                    sourceKey: cmsCollectionKey,
                  },
                ],
                children: [
                  {
                    id: "comp-repeat",
                    type: "component",
                    componentKey: "studio.promo",
                    props: { title: "Template Bound", note: "" },
                    scopedCss: "& .x { color: #123456; }",
                    bindings: [
                      {
                        prop: "title",
                        fieldId: cmsRepeaterField.id,
                        sourceKey: cmsCollectionKey,
                        subfield: "name",
                      },
                      {
                        prop: "note",
                        fieldId: cmsRepeaterField.id,
                        sourceKey: cmsCollectionKey,
                        subfield: "note",
                      },
                    ],
                    children: [],
                  },
                ],
              },
              {
                id: "comp-bound",
                type: "component",
                componentKey: "studio.badge",
                props: { title: "Fallback Title" },
                bindings: [
                  {
                    prop: "title",
                    fieldId: cmsTitleField.id,
                    sourceKey: cmsCollectionKey,
                  },
                ],
                children: [],
              },
            ],
          },
        ],
      },
    };
    const cmsTemplateSave = await req(base, `/api/v1/designs/${cmsDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: cmsTemplateTree },
    });
    check(cmsTemplateSave.status === 201, `CMS template save failed: ${cmsTemplateSave.text}`);
    const cmsTemplateRevision = designRevisionCreateResponseSchema.parse(cmsTemplateSave.json);
    check(
      cmsTemplateRevision.issues.length === 0,
      `CMS template save issues: ${JSON.stringify(cmsTemplateRevision.issues)}`,
    );
    const cmsTemplateRelease = await req(
      base,
      `/api/v1/designs/${cmsDesign.id}/revisions/${cmsTemplateRevision.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(
      cmsTemplateRelease.status === 200,
      `CMS template release failed: ${cmsTemplateRelease.text}`,
    );
    const cmsEntry = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/collections/${cmsCollectionKey}/entries`, {
          method: "POST",
          cookie: ownerCookie,
          body: {
            schemaId: cmsSchema.id,
            locale: "en",
            values: {
              title: "Bound Title",
              slug: "glow",
              items: [
                { name: "First", note: "One" },
                { name: "Second", note: "Two" },
              ],
            },
          },
        })
      ).json,
    );
    const cmsPublish = await req(
      base,
      `/api/v1/collections/${cmsCollectionKey}/entries/${cmsEntry.entryId}/publish`,
      {
        method: "POST",
        cookie: ownerCookie,
        body: { pageKey: "cms-m02c", locale: "en" },
      },
    );
    check(cmsPublish.status === 201, `CMS publish failed: ${cmsPublish.text}`);
    const cmsPublication = cmsEntryPublishResponseSchema.parse(cmsPublish.json);
    check(
      cmsPublication.publication.path === "/cms-m02c/glow" &&
        cmsPublication.bindings.length === 4 &&
        cmsPublication.generation > 3,
      `CMS publication mismatch: ${cmsPublish.text}`,
    );
    const cmsPublicResponse = await req(
      base,
      "/api/v1/public/site/page?locale=en&path=/cms-m02c/glow",
    );
    check(cmsPublicResponse.status === 200, `CMS public page failed: ${cmsPublicResponse.text}`);
    const cmsPublicPage = sitePublicPageResponseSchema.parse(cmsPublicResponse.json);
    const cmsRoot = cmsPublicPage.tree.root as Record<string, unknown>;
    const cmsSection = (cmsRoot.children as Array<Record<string, unknown>>)[0];
    const cmsChildren = (cmsSection?.children ?? []) as Array<Record<string, unknown>>;
    const repeatedCards = cmsChildren.filter(
      (child) => typeof child.id === "string" && child.id.startsWith("card-repeat:"),
    );
    const firstRepeatedComponent = repeatedCards[0]
      ? ((repeatedCards[0].children as Array<Record<string, unknown>>)[0] ?? null)
      : null;
    const secondRepeatedComponent = repeatedCards[1]
      ? ((repeatedCards[1].children as Array<Record<string, unknown>>)[0] ?? null)
      : null;
    const boundComponent = cmsChildren.find((child) => child.id === "comp-bound");
    const cmsRender = cmsPublicPage.render;
    const componentById = new Map(
      cmsRender.components.map((component) => [component.nodeId, component]),
    );
    check(
      repeatedCards.map((card) => card.id).join(",") === "card-repeat:0,card-repeat:1" &&
        firstRepeatedComponent?.id === "comp-repeat:0" &&
        secondRepeatedComponent?.id === "comp-repeat:1" &&
        ((firstRepeatedComponent?.props ?? {}) as Record<string, unknown>).title === "First" &&
        ((firstRepeatedComponent?.props ?? {}) as Record<string, unknown>).note === "One" &&
        ((secondRepeatedComponent?.props ?? {}) as Record<string, unknown>).title === "Second" &&
        ((secondRepeatedComponent?.props ?? {}) as Record<string, unknown>).note === "Two" &&
        ((boundComponent?.props ?? {}) as Record<string, unknown>).title === "Bound Title" &&
        cmsRender.components.length === 3 &&
        componentById.get("comp-bound")?.componentKey === "studio.badge" &&
        componentById.get("comp-bound")?.extensionKey === extensionKey &&
        componentById.get("comp-bound")?.extensionVersion === "1.0.0" &&
        (componentById.get("comp-bound")?.props as Record<string, unknown> | undefined)?.title ===
          "Bound Title" &&
        componentById.get("comp-repeat:0")?.componentKey === "studio.promo" &&
        (componentById.get("comp-repeat:0")?.props as Record<string, unknown> | undefined)
          ?.title === "First" &&
        (componentById.get("comp-repeat:0")?.props as Record<string, unknown> | undefined)?.note ===
          "One" &&
        (componentById.get("comp-repeat:1")?.props as Record<string, unknown> | undefined)
          ?.title === "Second" &&
        (componentById.get("comp-repeat:1")?.props as Record<string, unknown> | undefined)?.note ===
          "Two" &&
        cmsRender.scriptSlots.length === 0 &&
        cmsRender.scopedCss.includes('[data-studio-node="cms-sec"]') &&
        cmsRender.scopedCss.includes('[data-studio-node="card-repeat:0"]') &&
        cmsRender.scopedCss.includes('[data-studio-node="card-repeat:1"]') &&
        cmsRender.scopedCss.includes('[data-studio-node="comp-repeat:0"]') &&
        cmsRender.scopedCss.includes('[data-studio-node="comp-repeat:1"]') &&
        !cmsRender.scopedCss.includes('[data-studio-node="card-repeat"]') &&
        !cmsRender.scopedCss.includes('[data-studio-node="comp-repeat"]'),
      `CMS projected render parity mismatch: ${cmsPublicResponse.text}`,
    );
    pass(
      `M02.C-cms-render ${dialect}: CMS publication recomputed scoped CSS and component descriptors from the projected repeater/bound template tree with bound props and no stale template node IDs`,
    );

    // Restricted bindings and later-invalid components/scripts fail closed at save/publish.
    const cmsBadDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "cms-bad", locale: "en" },
        })
      ).json,
    ).design;
    const restrictedBindingTree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "Bad binding" },
        children: [
          {
            id: "bad-sec",
            type: "section",
            props: {},
            children: [
              {
                id: "bad-comp",
                type: "component",
                componentKey: "studio.promo",
                props: { title: "Safe" },
                bindings: [
                  {
                    prop: "dangerouslySetInnerHTML",
                    fieldId: cmsTitleField.id,
                    sourceKey: cmsCollectionKey,
                  },
                ],
                children: [],
              },
            ],
          },
        ],
      },
    };
    const badBindingSave = await req(base, `/api/v1/designs/${cmsBadDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: restrictedBindingTree },
    });
    expectError(badBindingSave, 400, "INVALID_REQUEST");
    check(
      badBindingSave.text.includes("restricted_prop_key") &&
        badBindingSave.text.includes("dangerouslySetInnerHTML"),
      `restricted binding rejection detail missing: ${badBindingSave.text}`,
    );
    const badDesignDetail = designDetailResponseSchema.parse(
      (await req(base, `/api/v1/designs/${cmsBadDesign.id}`, { cookie: ownerCookie })).json,
    );
    const badDesignRevisions = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM design_revision WHERE design_id = ?",
      [cmsBadDesign.id],
    );
    check(
      badDesignDetail.headRevision === null && Number(badDesignRevisions[0]?.count) === 0,
      "restricted binding save left a revision or head behind",
    );
    const badTemplate = await req(base, "/api/v1/templates", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        key: `cms-bad-template-${dialect}`,
        kind: "section",
        title: "Bad binding template",
        rights: "owned",
        content: {
          schemaVersion: 1,
          node: {
            id: "tpl-bad-sec",
            type: "section",
            props: {},
            children: [
              {
                id: "tpl-bad-comp",
                type: "component",
                componentKey: "studio.promo",
                props: { title: "Safe" },
                bindings: [
                  {
                    prop: "dangerouslySetInnerHTML",
                    fieldId: cmsTitleField.id,
                    sourceKey: cmsCollectionKey,
                  },
                ],
                children: [],
              },
            ],
          },
        },
        requires: { schemaVersion: 1 },
      },
    });
    expectError(badTemplate, 400, "TEMPLATE_INVALID");
    check(
      badTemplate.text.includes("restricted_prop_key"),
      `template restricted binding rejection detail missing: ${badTemplate.text}`,
    );

    const cmsScriptSource = await req(base, "/api/v1/translation-sources/cms-script", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fields: { heading: "CMS script" }, requiredFields: [] },
    });
    check(cmsScriptSource.status === 200, `CMS script source failed: ${cmsScriptSource.text}`);
    const cmsScriptPath = await req(base, "/api/v1/translations/cms-script/en", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: {}, path: "/cms-script/:slug" },
    });
    check(cmsScriptPath.status === 200, `CMS script path failed: ${cmsScriptPath.text}`);
    const cmsScriptDesign = designResponseSchema.parse(
      (
        await req(base, "/api/v1/designs", {
          method: "POST",
          cookie: ownerCookie,
          body: { pageKey: "cms-script", locale: "en" },
        })
      ).json,
    ).design;
    const cmsScriptTree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "CMS Script Template" },
        children: [
          {
            id: "cms-script-sec",
            type: "section",
            props: { title: "Script" },
            children: [
              {
                id: "cms-script-slot",
                type: "script_slot",
                props: { slotKey: "cms-script-slot", scriptId: analyticsScript.id },
                children: [],
              },
            ],
          },
        ],
      },
    };
    const cmsScriptSave = await req(base, `/api/v1/designs/${cmsScriptDesign.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: cmsScriptTree },
    });
    check(cmsScriptSave.status === 201, `CMS script template save failed: ${cmsScriptSave.text}`);
    const cmsScriptRevision = designRevisionCreateResponseSchema.parse(cmsScriptSave.json);
    check(
      cmsScriptRevision.issues.length === 0,
      `CMS script template issues: ${JSON.stringify(cmsScriptRevision.issues)}`,
    );
    const cmsScriptRelease = await req(
      base,
      `/api/v1/designs/${cmsScriptDesign.id}/revisions/${cmsScriptRevision.revisionId}/release`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(
      cmsScriptRelease.status === 200,
      `CMS script template release failed: ${cmsScriptRelease.text}`,
    );
    const createCmsArticle = async (slug: string) =>
      cmsEntryCreateResponseSchema.parse(
        (
          await req(base, `/api/v1/collections/${cmsCollectionKey}/entries`, {
            method: "POST",
            cookie: ownerCookie,
            body: {
              schemaId: cmsSchema.id,
              locale: "en",
              values: { title: slug, slug, items: [] },
            },
          })
        ).json,
      );
    const publishCmsArticle = async (entryId: string, pageKey: string) =>
      req(base, `/api/v1/collections/${cmsCollectionKey}/entries/${entryId}/publish`, {
        method: "POST",
        cookie: ownerCookie,
        body: { pageKey, locale: "en" },
      });
    const scriptedEntry = await createCmsArticle("scripted");
    const scriptedPublish = await publishCmsArticle(scriptedEntry.entryId, "cms-script");
    check(scriptedPublish.status === 201, `CMS script publish failed: ${scriptedPublish.text}`);
    const scriptedPublication = cmsEntryPublishResponseSchema.parse(scriptedPublish.json);
    const scriptedPublic = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/cms-script/scripted")).json,
    );
    check(
      scriptedPublic.render.scriptSlots.length === 1 &&
        scriptedPublic.render.scriptSlots[0]?.slotKey === "cms-script-slot" &&
        scriptedPublic.render.scriptSlots[0]?.scriptId === analyticsScript.id &&
        scriptedPublic.render.scriptSlots[0]?.isolated === true,
      `CMS script slot render mismatch: ${JSON.stringify(scriptedPublic.render)}`,
    );

    const cmsDisable = await req(base, `/api/v1/site/scripts/${analyticsScript.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: false },
    });
    check(cmsDisable.status === 200, `CMS script disable failed: ${cmsDisable.text}`);
    const disabledCmsEntry = await createCmsArticle("blocked-script");
    const disabledCmsPublish = await publishCmsArticle(disabledCmsEntry.entryId, "cms-script");
    expectError(disabledCmsPublish, 400, "INVALID_REQUEST");
    check(
      disabledCmsPublish.text.includes("script_slot_disabled"),
      `disabled CMS script publish detail missing: ${disabledCmsPublish.text}`,
    );
    const blockedPublications = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM cms_publication WHERE entry_id = ?",
      [disabledCmsEntry.entryId],
    );
    const liveAfterDisabledCms = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/cms-script/scripted")).json,
    );
    check(
      Number(blockedPublications[0]?.count) === 0 &&
        liveAfterDisabledCms.generation === scriptedPublication.generation &&
        JSON.stringify(liveAfterDisabledCms.render) === JSON.stringify(scriptedPublic.render),
      "disabled CMS script publish changed live or created a publication",
    );
    const cmsReEnable = await req(base, `/api/v1/site/scripts/${analyticsScript.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: true },
    });
    check(cmsReEnable.status === 200, `CMS script re-enable failed: ${cmsReEnable.text}`);
    const disabledRetryPublish = await publishCmsArticle(disabledCmsEntry.entryId, "cms-script");
    check(
      disabledRetryPublish.status === 201,
      `CMS script retry publish failed: ${disabledRetryPublish.text}`,
    );
    const retriedScriptPublication = cmsEntryPublishResponseSchema.parse(disabledRetryPublish.json);

    const cmsUnapprove = await req(base, `/api/v1/site/scripts/${analyticsScript.id}/approve`, {
      method: "POST",
      cookie: ownerCookie,
      body: { approved: false },
    });
    check(cmsUnapprove.status === 200, `CMS script unapprove failed: ${cmsUnapprove.text}`);
    const unapprovedCmsEntry = await createCmsArticle("blocked-unapproved");
    const unapprovedCmsPublish = await publishCmsArticle(unapprovedCmsEntry.entryId, "cms-script");
    expectError(unapprovedCmsPublish, 400, "INVALID_REQUEST");
    check(
      unapprovedCmsPublish.text.includes("script_slot_unapproved"),
      `unapproved CMS script publish detail missing: ${unapprovedCmsPublish.text}`,
    );
    const liveAfterUnapprovedCms = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/cms-script/scripted")).json,
    );
    check(
      liveAfterUnapprovedCms.generation === retriedScriptPublication.generation,
      "unapproved CMS script publish changed live generation",
    );
    const cmsReApprove = await req(base, `/api/v1/site/scripts/${analyticsScript.id}/approve`, {
      method: "POST",
      cookie: ownerCookie,
      body: { approved: true },
    });
    check(cmsReApprove.status === 200, `CMS script re-approve failed: ${cmsReApprove.text}`);
    const cmsReEnableFinal = await req(base, `/api/v1/site/scripts/${analyticsScript.id}`, {
      method: "PUT",
      cookie: ownerCookie,
      body: { enabled: true },
    });
    check(
      cmsReEnableFinal.status === 200,
      `CMS script final enable failed: ${cmsReEnableFinal.text}`,
    );

    await inspector.exec("UPDATE extension SET state = ? WHERE key = ?", [
      "disabled",
      extensionKey,
    ]);
    const disabledComponentCmsEntry = await createCmsArticle("blocked-component");
    const disabledComponentCmsPublish = await publishCmsArticle(
      disabledComponentCmsEntry.entryId,
      "cms-m02c",
    );
    expectError(disabledComponentCmsPublish, 400, "INVALID_REQUEST");
    check(
      disabledComponentCmsPublish.text.includes("component_disabled"),
      `disabled CMS component publish detail missing: ${disabledComponentCmsPublish.text}`,
    );
    const liveAfterDisabledComponent = sitePublicPageResponseSchema.parse(
      (await req(base, "/api/v1/public/site/page?locale=en&path=/cms-m02c/glow")).json,
    );
    check(
      JSON.stringify(liveAfterDisabledComponent.render) === JSON.stringify(cmsRender),
      "disabled CMS component publish changed frozen live render",
    );
    await inspector.exec("UPDATE extension SET state = ? WHERE key = ?", [
      "installed",
      extensionKey,
    ]);
    const componentRetryPublish = await publishCmsArticle(
      disabledComponentCmsEntry.entryId,
      "cms-m02c",
    );
    check(
      componentRetryPublish.status === 201,
      `CMS component retry publish failed: ${componentRetryPublish.text}`,
    );
    pass(
      `M02.C-cms-guards ${dialect}: restricted prop bindings rejected at Studio/template save; disabled/unapproved M62 scripts and disabled extension components blocked CMS publication without changing live, then succeeded after restore`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M02.C checks passed\n");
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
