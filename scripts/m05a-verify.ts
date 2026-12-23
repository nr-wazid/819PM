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
  collectionResponseSchema,
  localeResponseSchema,
  menuDetailResponseSchema,
  menuListResponseSchema,
  menuPublishResponseSchema,
  menuResponseSchema,
  menuRevisionCreateResponseSchema,
  translationSaveResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = fileURLToPath(new URL("../apps/web/src/server.ts", import.meta.url));
const PG_ADMIN_URL =
  process.env.M05A_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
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

function menuTree(order: "hto" | "tho" = "hto") {
  const home = {
    id: "home",
    label: "Home",
    target: { kind: "subject", subject: "home" },
    children: [],
  };
  const treatments = {
    id: "treatments",
    label: "Treatments",
    target: { kind: "subject", subject: "treatments" },
    children: [
      {
        id: "faq",
        label: "FAQ",
        target: { kind: "external", url: "https://example.test/faq" },
        children: [],
      },
    ],
  };
  const about = {
    id: "about",
    label: "About",
    target: { kind: "subject", subject: "about" },
    children: [],
  };
  return { items: order === "hto" ? [home, treatments, about] : [treatments, home, about] };
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
const workDir = mkdtempSync(join(WORK_DIR, "m05a-"));
const cleanupPaths: string[] = [];

async function runScenario(dialect: "sqlite" | "postgres"): Promise<void> {
  let env: Record<string, string>;
  let inspector: Inspector;
  if (dialect === "sqlite") {
    const path = join(workDir, "m05a.sqlite");
    cleanupPaths.push(path);
    const setup = openSqliteDatabase(path);
    await setup.migrate();
    await bootstrapInstallation(setup);
    await setup.close();
    env = { DB_DIALECT: "sqlite", SQLITE_PATH: path };
    inspector = sqliteInspector(path);
  } else {
    const name = `svc_m05a_${process.pid}`;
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
  const claimToken = `m05a-claim-token-${dialect}-${process.pid}`;
  const serverEnv = {
    ...env,
    BETTER_AUTH_SECRET: `m05a-auth-secret-${dialect}-0123456789abcdef0123456789`,
    INSTALL_CLAIM_TOKEN: claimToken,
  };
  let server = await startServer(serverEnv, port);
  let base = server.baseUrl;
  try {
    const navPage = await req(base, "/admin/navigation");
    check(
      navPage.status === 200 && navPage.text.includes("Navigation menus"),
      "Navigation admin page missing",
    );
    const homePage = await req(base, "/");
    check(
      homePage.status === 200 && homePage.text.includes("/admin/navigation"),
      "home page navigation link missing",
    );
    const ownerEmail = `owner-m05a-${dialect}@example.test`;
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
      body: { email: `staff-m05a-${dialect}@example.test`, password: PASSWORD, name: "Staff" },
    });
    check(staffSignUp.status === 200, "staff sign-up failed");
    const staffCookie = cookieHeader(staffSignUp.response);

    expectError(await req(base, "/api/v1/menus"), 401, "UNAUTHENTICATED");
    expectError(await req(base, "/api/v1/menus", { cookie: staffCookie }), 403, "FORBIDDEN");
    expectError(
      await req(base, "/api/v1/menus", {
        method: "POST",
        cookie: staffCookie,
        body: { key: "header" },
      }),
      403,
      "FORBIDDEN",
    );

    // Configure bilingual locales, translation sources and paths.
    const frLocale = await req(base, "/api/v1/locales/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { fallback: "en", enabled: true },
    });
    check(frLocale.status === 200, `fr locale setup failed: ${frLocale.text}`);
    localeResponseSchema.parse(frLocale.json);
    for (const subject of ["home", "treatments", "about", "services"]) {
      const source = await req(base, `/api/v1/translation-sources/${subject}`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { fields: { heading: subject }, requiredFields: [] },
      });
      check(source.status === 200, `source ${subject} failed: ${source.text}`);
      const enPath = subject === "home" ? "/home" : `/${subject}`;
      const enSave = await req(base, `/api/v1/translations/${subject}/en`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: {}, path: enPath },
      });
      check(enSave.status === 200, `en path ${subject} failed: ${enSave.text}`);
      translationSaveResponseSchema.parse(enSave.json);
    }
    for (const [subject, path] of [
      ["home", "/accueil"],
      ["treatments", "/soins"],
    ] as const) {
      const frSave = await req(base, `/api/v1/translations/${subject}/fr`, {
        method: "PUT",
        cookie: ownerCookie,
        body: { sourceVersion: 1, fields: { heading: subject }, path },
      });
      check(frSave.status === 200, `fr path ${subject} failed: ${frSave.text}`);
      translationSaveResponseSchema.parse(frSave.json);
    }
    // Configure a CMS collection/entries for collection target resolution.
    const collection = collectionResponseSchema.parse(
      (
        await req(base, "/api/v1/collections", {
          method: "POST",
          cookie: ownerCookie,
          body: {
            key: "treatments",
            fields: [{ key: "title", type: "text", required: true }],
          },
        })
      ).json,
    ).collection;
    const schemaId = collection.activeSchema?.id;
    check(schemaId !== undefined, "CMS schema missing");
    const entryEn = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries", {
          method: "POST",
          cookie: ownerCookie,
          body: { locale: "en", values: { title: "Glow" } },
        })
      ).json,
    );
    const entryFr = cmsEntryCreateResponseSchema.parse(
      (
        await req(base, "/api/v1/collections/treatments/entries", {
          method: "POST",
          cookie: ownerCookie,
          body: { locale: "fr", values: { title: "Soin" } },
        })
      ).json,
    );

    // Create bilingual menus.
    const menuEn = menuResponseSchema.parse(
      (
        await req(base, "/api/v1/menus", {
          method: "POST",
          cookie: ownerCookie,
          body: { key: "header", locale: "en" },
        })
      ).json,
    ).menu;
    const menuEnAgain = await req(base, "/api/v1/menus", {
      method: "POST",
      cookie: ownerCookie,
      body: { key: "header", locale: "en" },
    });
    check(
      menuEnAgain.status === 200 &&
        menuResponseSchema.parse(menuEnAgain.json).menu.id === menuEn.id,
      "menu get-or-create was not idempotent",
    );
    const menuFr = menuResponseSchema.parse(
      (
        await req(base, "/api/v1/menus", {
          method: "POST",
          cookie: ownerCookie,
          body: { key: "header", locale: "fr" },
        })
      ).json,
    ).menu;
    check(
      menuFr.id !== menuEn.id && menuFr.locale === "fr",
      "bilingual menu distinct ids mismatch",
    );
    expectError(
      await req(base, "/api/v1/menus", {
        method: "POST",
        cookie: ownerCookie,
        body: { key: "Bad Key" },
      }),
      400,
      "INVALID_REQUEST",
    );
    expectError(
      await req(base, "/api/v1/menus", {
        method: "POST",
        cookie: ownerCookie,
        body: { key: "header", locale: "zz" },
      }),
      404,
      "LOCALE_NOT_FOUND",
    );
    const menuList = menuListResponseSchema.parse(
      (await req(base, "/api/v1/menus", { cookie: ownerCookie })).json,
    );
    check(menuList.menus.length === 2, "menu list mismatch");
    expectError(
      await req(base, "/api/v1/menus/missing", { cookie: ownerCookie }),
      404,
      "MENU_NOT_FOUND",
    );

    // M05-1 save, reorder, reload bilingual menu and external nested target.
    const saveTrace1 = `m05a-save1-${dialect}`;
    const revEn1 = await req(base, `/api/v1/menus/${menuEn.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      headers: { "x-trace-id": saveTrace1 },
      body: { base: null, tree: menuTree("hto"), layout: "dropdown" },
    });
    check(revEn1.status === 201, `en rev1 failed: ${revEn1.text}`);
    const enRev1 = menuRevisionCreateResponseSchema.parse(revEn1.json);
    check(enRev1.unresolved.length === 0, `en rev1 unresolved unexpected: ${revEn1.text}`);
    const detailEn1 = menuDetailResponseSchema.parse(
      (await req(base, `/api/v1/menus/${menuEn.id}`, { cookie: ownerCookie })).json,
    );
    const headEn1 = detailEn1.headRevision;
    check(headEn1 !== null, "en head missing");
    const items1 = headEn1.tree.items as Array<Record<string, unknown>>;
    check(
      detailEn1.menu.headRevisionId === enRev1.revisionId &&
        headEn1.layout === "dropdown" &&
        headEn1.status === "draft" &&
        items1.map((item) => item.id).join(",") === "home,treatments,about" &&
        headEn1.targets.length === 4 &&
        headEn1.targets.find((t) => t.nodeId === "home")?.destination === "/home" &&
        headEn1.targets.find((t) => t.nodeId === "treatments")?.destination === "/treatments" &&
        headEn1.targets.find((t) => t.nodeId === "about")?.destination === "/about" &&
        headEn1.targets.find((t) => t.nodeId === "faq")?.destination === "https://example.test/faq",
      "en rev1 tree/targets mismatch",
    );

    const revEn2 = await req(base, `/api/v1/menus/${menuEn.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: enRev1.revisionId, tree: menuTree("tho"), layout: "mega" },
    });
    check(revEn2.status === 201, `en rev2 failed: ${revEn2.text}`);
    const enRev2 = menuRevisionCreateResponseSchema.parse(revEn2.json);
    const detailEn2 = menuDetailResponseSchema.parse(
      (await req(base, `/api/v1/menus/${menuEn.id}`, { cookie: ownerCookie })).json,
    );
    const items2 = (detailEn2.headRevision?.tree.items ?? []) as Array<Record<string, unknown>>;
    check(
      detailEn2.menu.headRevisionId === enRev2.revisionId &&
        detailEn2.headRevision?.layout === "mega" &&
        items2.map((item) => item.id).join(",") === "treatments,home,about" &&
        ((items2[0]?.children ?? []) as Array<Record<string, unknown>>)[0]?.id === "faq" &&
        detailEn2.headRevision.targets.find((t) => t.nodeId === "home")?.destination === "/home",
      "reorder/reload did not persist menu order/targets",
    );
    // Old-base save gets a recoverable conflict.
    expectError(
      await req(base, `/api/v1/menus/${menuEn.id}/revisions`, {
        method: "POST",
        cookie: ownerCookie,
        body: { base: enRev1.revisionId, tree: menuTree("hto"), layout: "bar" },
      }),
      409,
      "REVISION_CONFLICT",
    );
    pass(
      `M05-1 ${dialect}: bilingual menus created; three items reordered, reloaded with stable IDs/targets and nested external target preserved`,
    );

    // Collection target resolution per locale (M03/M08 integration).
    const footerEn = menuResponseSchema.parse(
      (
        await req(base, "/api/v1/menus", {
          method: "POST",
          cookie: ownerCookie,
          body: { key: "footer", locale: "en" },
        })
      ).json,
    ).menu;
    const footerFr = menuResponseSchema.parse(
      (
        await req(base, "/api/v1/menus", {
          method: "POST",
          cookie: ownerCookie,
          body: { key: "footer", locale: "fr" },
        })
      ).json,
    ).menu;
    const collectionTree = (entryId: string) => ({
      items: [
        {
          id: "link",
          label: "Treatment",
          target: { kind: "collection", collection: "treatments", entryId },
          children: [],
        },
      ],
    });
    const footerEnRev = menuRevisionCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/menus/${footerEn.id}/revisions`, {
          method: "POST",
          cookie: ownerCookie,
          body: { base: null, tree: collectionTree(entryFr.entryId), layout: "bar" },
        })
      ).json,
    );
    check(
      footerEnRev.unresolved.length === 1 &&
        footerEnRev.unresolved[0]?.nodeId === "link" &&
        footerEnRev.unresolved[0]?.code === "missing_translation" &&
        footerEnRev.unresolved[0]?.targetKind === "collection",
      "collection target missing locale revision was not unresolved",
    );
    const footerFrRev = menuRevisionCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/menus/${footerFr.id}/revisions`, {
          method: "POST",
          cookie: ownerCookie,
          body: { base: null, tree: collectionTree(entryFr.entryId), layout: "bar" },
        })
      ).json,
    );
    const footerFrDetail = menuDetailResponseSchema.parse(
      (await req(base, `/api/v1/menus/${footerFr.id}`, { cookie: ownerCookie })).json,
    );
    check(
      footerFrRev.unresolved.length === 0 &&
        footerFrDetail.headRevision?.targets[0]?.destination ===
          `collection:treatments:${entryFr.entryId}` &&
        footerFrDetail.headRevision.targets[0]?.kind === "collection",
      "collection target locale resolution mismatch",
    );
    const missingCollectionRev = menuRevisionCreateResponseSchema.parse(
      (
        await req(base, `/api/v1/menus/${footerEn.id}/revisions`, {
          method: "POST",
          cookie: ownerCookie,
          body: {
            base: footerEnRev.revisionId,
            tree: collectionTree("missing-entry"),
            layout: "bar",
          },
        })
      ).json,
    );
    check(
      missingCollectionRev.unresolved.some(
        (item) => item.code === "missing_target" && item.targetKind === "collection",
      ),
      "missing collection entry should be unresolved missing_target",
    );
    void entryEn;
    pass(
      `M05.A ${dialect}: collection targets resolve per locale and report missing translation/target in unresolved list`,
    );

    // M05-2 dragging a parent below its child is rejected as a cycle and saved tree stays intact.
    const revisionsBeforeCycle = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM menu_revision WHERE menu_id = ?",
      [menuEn.id],
    );
    const outboxBeforeCycle = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'menu.revised' AND aggregate_id = ?",
      [menuEn.id],
    );
    const cycleAttempt = await req(base, `/api/v1/menus/${menuEn.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: enRev2.revisionId,
        layout: "mega",
        tree: {
          nodes: [
            {
              id: "treatments",
              label: "Treatments",
              target: { kind: "subject", subject: "treatments" },
              parentId: "faq",
            },
            {
              id: "faq",
              label: "FAQ",
              target: { kind: "external", url: "https://example.test/faq" },
              parentId: "treatments",
            },
            {
              id: "home",
              label: "Home",
              target: { kind: "subject", subject: "home" },
              parentId: null,
            },
          ],
        },
      },
    });
    expectError(cycleAttempt, 400, "INVALID_REQUEST");
    check(
      cycleAttempt.text.includes("treatments -> faq -> treatments"),
      `cycle message missing complete chain: ${cycleAttempt.text}`,
    );
    const deepAttempt = await req(base, `/api/v1/menus/${menuEn.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: enRev2.revisionId,
        layout: "mega",
        tree: {
          nodes: [
            { id: "l1", label: "L1", target: { kind: "subject", subject: "home" }, parentId: null },
            { id: "l2", label: "L2", target: { kind: "subject", subject: "home" }, parentId: "l1" },
            { id: "l3", label: "L3", target: { kind: "subject", subject: "home" }, parentId: "l2" },
            { id: "l4", label: "L4", target: { kind: "subject", subject: "home" }, parentId: "l3" },
          ],
        },
      },
    });
    expectError(deepAttempt, 400, "INVALID_REQUEST");
    check(deepAttempt.text.includes("depth"), `depth error missing context: ${deepAttempt.text}`);
    const actionAttempt = await req(base, `/api/v1/menus/${menuEn.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: enRev2.revisionId,
        layout: "mega",
        tree: {
          items: [
            {
              id: "bad",
              label: "Bad",
              target: { kind: "action" },
              children: [],
            },
          ],
        },
      },
    });
    expectError(actionAttempt, 400, "INVALID_REQUEST");
    check(actionAttempt.text.includes("inaccessible_action"), "action rejection code missing");
    const badUrlAttempt = await req(base, `/api/v1/menus/${menuEn.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: {
        base: enRev2.revisionId,
        layout: "mega",
        tree: {
          items: [
            {
              id: "bad-url",
              label: "Bad",
              target: { kind: "external", url: "javascript:alert(1)" },
              children: [],
            },
          ],
        },
      },
    });
    expectError(badUrlAttempt, 400, "INVALID_REQUEST");
    check(badUrlAttempt.text.includes("inaccessible_action"), "unsafe URL action code missing");
    const revisionsAfterCycle = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM menu_revision WHERE menu_id = ?",
      [menuEn.id],
    );
    const outboxAfterCycle = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'menu.revised' AND aggregate_id = ?",
      [menuEn.id],
    );
    const detailAfterCycle = menuDetailResponseSchema.parse(
      (await req(base, `/api/v1/menus/${menuEn.id}`, { cookie: ownerCookie })).json,
    );
    check(
      Number(revisionsAfterCycle[0]?.count) === Number(revisionsBeforeCycle[0]?.count) &&
        Number(outboxAfterCycle[0]?.count) === Number(outboxBeforeCycle[0]?.count) &&
        detailAfterCycle.menu.headRevisionId === enRev2.revisionId &&
        ((detailAfterCycle.headRevision?.tree.items ?? []) as Array<Record<string, unknown>>)
          .map((item) => item.id)
          .join(",") === "treatments,home,about",
      "rejected cycle/depth/action changed saved menu tree or head",
    );
    pass(
      `M05-2 ${dialect}: drag cycle rejected with full chain and depth/action/URL validation left saved menu intact`,
    );

    // M05-3 missing locale target blocks only the affected (fr) release until fixed.
    const revFr1 = await req(base, `/api/v1/menus/${menuFr.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: null, tree: menuTree("hto"), layout: "mega" },
    });
    check(revFr1.status === 201, `fr rev1 failed: ${revFr1.text}`);
    const frRev1 = menuRevisionCreateResponseSchema.parse(revFr1.json);
    const frUnresolved = frRev1.unresolved.find((item) => item.nodeId === "about");
    check(
      frRev1.unresolved.length === 1 &&
        frUnresolved?.code === "missing_translation" &&
        frUnresolved.targetKind === "subject" &&
        frUnresolved.targetKey === "about",
      `fr unresolved mismatch: ${revFr1.text}`,
    );
    const frPublishBlocked = await req(
      base,
      `/api/v1/menus/${menuFr.id}/revisions/${frRev1.revisionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    expectError(frPublishBlocked, 409, "MENU_UNRESOLVED_TARGETS");
    check(
      frPublishBlocked.text.includes("about") &&
        frPublishBlocked.text.includes("missing_translation"),
      `blocked publish message missing detail: ${frPublishBlocked.text}`,
    );
    const frDetailBlocked = menuDetailResponseSchema.parse(
      (await req(base, `/api/v1/menus/${menuFr.id}`, { cookie: ownerCookie })).json,
    );
    check(
      frDetailBlocked.headRevision?.status === "draft" &&
        frDetailBlocked.headRevision.unresolved.length === 1,
      "fr blocked revision should remain draft",
    );
    // English menu publishes unaffected while French menu is blocked.
    const publishEn = await req(
      base,
      `/api/v1/menus/${menuEn.id}/revisions/${enRev2.revisionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(publishEn.status === 200, `en publish failed: ${publishEn.text}`);
    const publishedEn = menuPublishResponseSchema.parse(publishEn.json).revision;
    check(
      publishedEn.id === enRev2.revisionId &&
        publishedEn.status === "published" &&
        publishedEn.publishedAt !== null,
      "en publish response mismatch",
    );
    expectError(
      await req(base, `/api/v1/menus/${menuEn.id}/revisions/${enRev1.revisionId}/publish`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      409,
      "REVISION_CONFLICT",
    );
    expectError(
      await req(base, `/api/v1/menus/${menuEn.id}/revisions/missing/publish`, {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      404,
      "REVISION_NOT_FOUND",
    );
    expectError(
      await req(base, "/api/v1/menus/missing/revisions/missing/publish", {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      404,
      "MENU_NOT_FOUND",
    );
    // Fix fr missing translation path, save new revision, publish fr.
    const fixPage = await req(base, "/api/v1/translations/about/fr", {
      method: "PUT",
      cookie: ownerCookie,
      body: { sourceVersion: 1, fields: { heading: "À propos" }, path: "/a-propos" },
    });
    check(fixPage.status === 200, `fr about path fix failed: ${fixPage.text}`);
    const revFr2 = await req(base, `/api/v1/menus/${menuFr.id}/revisions`, {
      method: "POST",
      cookie: ownerCookie,
      body: { base: frRev1.revisionId, tree: menuTree("hto"), layout: "mega" },
    });
    check(revFr2.status === 201, `fr rev2 failed: ${revFr2.text}`);
    const frRev2 = menuRevisionCreateResponseSchema.parse(revFr2.json);
    check(frRev2.unresolved.length === 0, "fr rev2 still unresolved after fix");
    const frPublish = await req(
      base,
      `/api/v1/menus/${menuFr.id}/revisions/${frRev2.revisionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(frPublish.status === 200, `fr publish failed: ${frPublish.text}`);
    const frDetailPublished = menuDetailResponseSchema.parse(
      (await req(base, `/api/v1/menus/${menuFr.id}`, { cookie: ownerCookie })).json,
    );
    check(
      frDetailPublished.headRevision?.status === "published" &&
        frDetailPublished.headRevision.targets.find((t) => t.nodeId === "about")?.destination ===
          "/a-propos" &&
        frDetailPublished.headRevision.targets.find((t) => t.nodeId === "home")?.destination ===
          "/accueil",
      "fr published resolution mismatch",
    );
    const frRepublish = await req(
      base,
      `/api/v1/menus/${menuFr.id}/revisions/${frRev2.revisionId}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(frRepublish.status === 200, "fr idempotent republish failed");
    const frPublishEvents = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM outbox WHERE event_type = 'menu.published' AND aggregate_id = ?",
      [menuFr.id],
    );
    check(Number(frPublishEvents[0]?.count) === 1, "idempotent publish duplicated event");
    pass(
      `M05-3 ${dialect}: missing locale target blocked only fr release until translation fixed, while en published`,
    );

    // Audit/outbox privacy and persistence.
    const auditRows = await inspector.query<{ action: string; trace: string; change: unknown }>(
      "SELECT action, trace, change FROM audit WHERE action LIKE 'menu.%'",
    );
    const auditText = auditRows.map((row) => JSON.stringify(parseJson(row.change))).join(" ");
    check(
      auditRows.some((row) => row.action === "menu.created") &&
        auditRows.some((row) => row.action === "menu.revised" && row.trace === saveTrace1) &&
        auditRows.some((row) => row.action === "menu.published"),
      "menu audit rows/traces missing",
    );
    for (const marker of ["Home", "Treatments", "FAQ", "https://example.test/faq", "About"]) {
      check(!auditText.includes(marker), `menu audit leaked label/target ${marker}`);
    }
    const outboxEn = await inspector.query<{
      payload: unknown;
      trace: string;
      stream_sequence: number | string;
    }>(
      "SELECT payload, trace, stream_sequence FROM outbox WHERE event_type = 'menu.revised' AND aggregate_id = ? ORDER BY stream_sequence",
      [menuEn.id],
    );
    check(
      outboxEn.length === 2 &&
        outboxEn[0]?.trace === saveTrace1 &&
        Number(outboxEn[0]?.stream_sequence) === 1 &&
        (parseJson(outboxEn[0]?.payload) as Record<string, unknown>).menuId === menuEn.id &&
        (parseJson(outboxEn[0]?.payload) as Record<string, unknown>).revisionId ===
          enRev1.revisionId &&
        Number(outboxEn[1]?.stream_sequence) === 2 &&
        (parseJson(outboxEn[1]?.payload) as Record<string, unknown>).revisionId ===
          enRev2.revisionId,
      "menu.revised outbox mismatch",
    );
    const dbTargets = await inspector.query<{ node_id: string; destination: string | null }>(
      "SELECT node_id, destination FROM menu_target WHERE revision_id = ? ORDER BY node_id",
      [enRev2.revisionId],
    );
    const targetByNode = new Map(dbTargets.map((row) => [row.node_id, row.destination]));
    check(
      targetByNode.get("home") === "/home" &&
        targetByNode.get("faq") === "https://example.test/faq" &&
        dbTargets.length === 4,
      "persisted menu_target rows mismatch",
    );
    const dbPublished = await inspector.query<{ count: number | string }>(
      "SELECT COUNT(*) AS count FROM menu_revision WHERE status = 'published'",
    );
    check(Number(dbPublished[0]?.count) === 2, "published menu revision count mismatch");
    pass(
      `M05.A ${dialect}: menu audit/outbox traces match and redact labels/targets; targets/publication persisted`,
    );

    // Restart persistence.
    await server.stop();
    server = await startServer(serverEnv, port);
    base = server.baseUrl;
    const reloadedEn = menuDetailResponseSchema.parse(
      (await req(base, `/api/v1/menus/${menuEn.id}`, { cookie: ownerCookie })).json,
    );
    const reloadedFr = menuDetailResponseSchema.parse(
      (await req(base, `/api/v1/menus/${menuFr.id}`, { cookie: ownerCookie })).json,
    );
    check(
      reloadedEn.headRevision?.status === "published" &&
        reloadedEn.headRevision.layout === "mega" &&
        (reloadedEn.headRevision.tree.items as Array<Record<string, unknown>>)
          .map((item) => item.id)
          .join(",") === "treatments,home,about" &&
        reloadedFr.headRevision?.status === "published" &&
        reloadedFr.headRevision.unresolved.length === 0 &&
        reloadedFr.headRevision.targets.find((target) => target.nodeId === "about")?.destination ===
          "/a-propos",
      "menus/revisions/targets did not persist after reload",
    );
    pass(
      `M05.A ${dialect}: bilingual menus, published revisions, nested tree and resolved targets persisted after reload`,
    );
  } finally {
    await server.stop();
    await inspector.close();
  }
}

try {
  await runScenario("sqlite");
  await runScenario("postgres");
  process.stdout.write("M05.A checks passed\n");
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
