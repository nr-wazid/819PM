#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  apiErrorResponseSchema,
  brandPreviewResponseSchema,
  brandRevisionCreateResponseSchema,
  brandRevisionResponseSchema,
  businessProfileResponseSchema,
  claimOwnerResponseSchema,
} from "@sbp/contracts";
import { bootstrapInstallation, openPostgresDatabase, schemaLevelFor } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = join(ROOT, "apps/web/src/server.ts");
const APP_DIR = join(ROOT, "apps/web");
const UI_DIR = join(ROOT, "apps/web/src/ui");
const PG_ADMIN_URL =
  process.env.UI2_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const PASSWORD = "correct horse battery staple";

const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};

const OPERATIONAL_PAGES: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    "/",
    [
      "Service Business Platform",
      "First-time setup",
      "Sign in",
      "Account and devices",
      "Workspace sections",
    ],
  ],
  [
    "/sign-in",
    [
      "Sign in",
      "Passwordless sign-in",
      "Email me a passwordless link",
      'type="email"',
      'autocomplete="username"',
      'autocomplete="current-password"',
      "required",
    ],
  ],
  ["/setup", ["First-time setup", "Checking installation status…"]],
  ["/account", ["Account and devices", "Loading account…"]],
  ["/admin", ["Workspace overview", "Start here", "Navigation coverage", "All sections"]],
  ["/admin/business", ["Business profile and hours", "Loading business profile…"]],
  ["/admin/cms", ["CMS collections", "Loading CMS collections"]],
  ["/admin/catalog", ["Service catalog", "Sortable menu", "branch overrides", "Visitor preview"]],
  ["/admin/brand", ["Brand management", "approved font families, weights, icons"]],
  ["/admin/roles", ["Roles and access", "Loading roles…"]],
  ["/admin/health", ["System health", "Loading system health…"]],
  ["/admin/help", ["Help center", "Related actions", "Missing translation"]],
  ["/admin/media", ["Media library", "Loading media assets"]],
  [
    "/admin/studio",
    [
      "Studio designs",
      "Editor controls stay isolated from scoped CSS and script slots.",
      "Open help panel",
    ],
  ],
];

const PUBLIC_PAGES: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    "/catalog",
    [
      "Catalog",
      "appointment controls are not rendered",
      "quote CTA",
      "add-ons",
      "availability previews",
    ],
  ],
  ["/business", ["Business profile", "Loading business profile…"]],
  ["/brand", ["Brand preview", "Loading published brand…"]],
  ["/book", ["Book an appointment", "quote-only bookings never initiate an unpriced charge"]],
];

const PORTAL_PAGES: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    "/portal",
    [
      "Customer portal",
      "Loading portal…",
      "/portal/documents",
      "/portal/quotes",
      "/portal/orders",
      "/portal/invoices",
      "/portal/memberships",
      "/referrals",
      "/portal/help",
    ],
  ],
  [
    "/portal/documents",
    ["Document checklist", "Search your documents", "never expands into staff"],
  ],
  ["/portal/quotes", ["Quote approvals", "Loading your quotes…"]],
  ["/portal/orders", ["Service progress", "Loading service orders…"]],
  ["/portal/invoices", ["Invoices and receipts", "Loading your invoices…"]],
  ["/portal/memberships", ["Membership visits", "Loading your memberships…"]],
  ["/portal/help", ["Help and support", "Common tasks", "Contact the business"]],
];

const PORTAL_FORBIDDEN_MARKERS = [
  "data-nav-section=",
  'href="/admin',
  "Workspace overview",
  "Staff view",
  "Operations",
  'Primary navigation">Operations',
];

const KIT_FILES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["native-select.tsx", ["export function NativeSelect", 'data-slot="native-select"', "h-11"]],
  ["checkbox.tsx", ["export function Checkbox", 'data-slot="checkbox"']],
  ["advanced-json.tsx", ["export function AdvancedJson", "Advanced JSON", "<details"]],
  [
    "portal-nav.ts",
    ["export const PORTAL_NAV_ITEMS", "isActivePortalHref", '"/portal/help"', 'label: "Help"'],
  ],
  [
    "portal-shell.tsx",
    [
      "export function PortalShell",
      'data-ui-shell="portal"',
      'ariaLabel="Primary navigation"',
      "export function PortalShell",
    ],
  ],
  ["root-shell.tsx", ["export function AppShellRouter", "isPortalPath", "PortalShell"]],
  [
    "public-brand-tokens.ts",
    [
      "brandTokensFromPreview",
      "publicBrandStyle",
      "publicBrandFontFaceCss",
      "FALLBACK_PUBLIC_BRAND",
    ],
  ],
  [
    "public-brand.tsx",
    [
      "export function PublicBrandScope",
      "data-public-brand",
      "/api/v1/public/brand",
      "brandTokensFromPreview",
    ],
  ],
  ["search-url.ts", ["buildSearchUrl", 'scope === "public"']],
  ["search-handoff.ts", ["shellSearchScope", "setPendingShellSearch", "takePendingShellSearch"]],
  [
    "property-editor-model.ts",
    ["propertiesFromValue", "serializeProperties", "convertPropertyRowType", "coercePropertyValue"],
  ],
  ["cms-field-options.ts", ["parseCommaSeparatedOptions", "formatCommaSeparatedOptions"]],
];

const PAGE_KIT_EXPECTATIONS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["app/page.tsx", ["PageHeader", "SectionDirectory", "Card", "LinkButton"]],
  ["app/sign-in/page.tsx", ["PageHeader", "Card", "Field", "Input", "Button", "Alert"]],
  ["app/setup/page.tsx", ["PageHeader", "Card", "Field", "Input", "Button", "StatusMessage"]],
  ["app/account/page.tsx", ["PageHeader", "Card", "Button", "EmptyState", "Stat", "Alert"]],
  ["app/admin/page.tsx", ["PageHeader", "SectionDirectory", "EmptyState", "Stat"]],
  [
    "app/admin/business/page.tsx",
    ["PageHeader", "Card", "Field", "Input", "NativeSelect", "Button"],
  ],
  [
    "app/admin/cms/page.tsx",
    ["PageHeader", "Card", "Field", "Table", "FieldsBuilder", "RepeaterInput"],
  ],
  [
    "app/admin/cms/fields-builder.tsx",
    [
      "AdvancedJson",
      "RepeaterInput",
      "FieldsBuilder",
      "rowKeysRef",
      "optionDrafts",
      "parseCommaSeparatedOptions",
    ],
  ],
  ["app/admin/catalog/page.tsx", ["PageHeader", "Card", "Field", "NativeSelect", "Checkbox"]],
  ["app/admin/brand/page.tsx", ["PageHeader", "Card", "Field", "Checkbox", "Badge"]],
  ["app/admin/roles/page.tsx", ["PageHeader", "Card", "Field", "Textarea", "NativeSelect"]],
  ["app/admin/health/page.tsx", ["PageHeader", "Card", "Badge", "Button", "LinkButton"]],
  ["app/admin/help/page.tsx", ["PageHeader", "Card", "Field", "Input", "EmptyState"]],
  ["app/admin/media/page.tsx", ["PageHeader", "Card", "Field", "NativeSelect", "EmptyState"]],
  [
    "app/admin/studio/page.tsx",
    ["PageHeader", "Card", "LayoutEditor", "PropertyEditor", "BindingsEditor", "AdvancedJson"],
  ],
  [
    "app/admin/studio/inspector-editors.tsx",
    [
      "export function LayoutEditor",
      "export function PropertyEditor",
      "export function BindingsEditor",
      "property-editor-model",
      "convertPropertyRowType",
    ],
  ],
  ["app/admin/studio/help-panel.tsx", ["Button", "Field", "Card", "Open help panel"]],
  ["app/search/search-client.tsx", ["PageHeader", "Card", "Field", "Input", "NativeSelect"]],
  ["app/portal/help/page.tsx", ["PageHeader", "Card", "Help and support"]],
];

const PUBLIC_PAGE_FILES = [
  "app/catalog/page.tsx",
  "app/business/page.tsx",
  "app/brand/page.tsx",
  "app/book/page.tsx",
];

const PORTAL_PAGE_FILES = [
  "app/portal/page.tsx",
  "app/portal/documents/page.tsx",
  "app/portal/quotes/page.tsx",
  "app/portal/orders/page.tsx",
  "app/portal/invoices/page.tsx",
  "app/portal/memberships/page.tsx",
  "app/portal/help/page.tsx",
];

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}

function readText(path: string): string {
  return readFileSync(path, "utf8");
}

function staticChecks(): void {
  // 1. New shared kit additions and exports.
  for (const [file, snippets] of KIT_FILES) {
    const path = join(UI_DIR, file);
    check(existsSync(path), `missing UI.2 kit file ${file}`);
    const source = readText(path);
    for (const snippet of snippets) {
      check(source.includes(snippet), `${file} lacks ${snippet}`);
    }
  }
  const indexSource = readText(join(UI_DIR, "index.ts"));
  for (const name of [
    "NativeSelect",
    "Checkbox",
    "AdvancedJson",
    "PublicBrandScope",
    "PortalShell",
    "AppShellRouter",
    "PORTAL_NAV_ITEMS",
    "buildSearchUrl",
  ]) {
    check(new RegExp(`\\b${name}\\b`).test(indexSource), `UI index does not export ${name}`);
  }
  pass(
    "ui2: shared kit additions (selects, checkbox, Advanced JSON, public brand, portal shell, search URL) present",
  );

  // 2. Scope pages use the shared kit and structured editors.
  for (const [relative, snippets] of PAGE_KIT_EXPECTATIONS) {
    const path = join(APP_DIR, relative);
    check(existsSync(path), `missing page ${relative}`);
    const source = readText(path);
    for (const snippet of snippets) {
      check(source.includes(snippet), `${relative} lacks shared kit/editor usage: ${snippet}`);
    }
  }
  for (const relative of PUBLIC_PAGE_FILES) {
    const source = readText(join(APP_DIR, relative));
    check(source.includes("PublicBrandScope"), `${relative} lacks PublicBrandScope`);
    check(source.includes("PageHeader"), `${relative} lacks PageHeader`);
  }
  for (const relative of PORTAL_PAGE_FILES) {
    const source = readText(join(APP_DIR, relative));
    check(source.includes("PageHeader"), `${relative} lacks PageHeader`);
    check(source.includes("@/ui/"), `${relative} does not use shared kit components`);
  }
  const cmsBuilder = readText(join(APP_DIR, "app/admin/cms/fields-builder.tsx"));
  check(
    cmsBuilder.includes("AdvancedJson") &&
      cmsBuilder.includes("FieldsBuilder") &&
      cmsBuilder.includes("RepeaterInput") &&
      cmsBuilder.includes("key={rowKey}") &&
      cmsBuilder.includes("optionDrafts") &&
      cmsBuilder.includes("onBlur"),
    "CMS fields builder must keep structured fields with stable row keys, raw option editing and collapsed Advanced JSON",
  );
  const studioEditors = readText(join(APP_DIR, "app/admin/studio/inspector-editors.tsx"));
  check(
    studioEditors.includes('label="Direction"') &&
      studioEditors.includes("BindingRow") &&
      studioEditors.includes("PropertyRow") &&
      studioEditors.includes("property-editor-model") &&
      studioEditors.includes("convertPropertyRowType"),
    "Studio inspector must provide typed structured layout/property/binding editors",
  );
  const propertyModel = readText(join(UI_DIR, "property-editor-model.ts"));
  check(
    propertyModel.includes(
      'PropertyValueType = "string" | "number" | "boolean" | "null" | "json"',
    ) &&
      propertyModel.includes('if (type === "string") return text;') &&
      propertyModel.includes("return JSON.stringify(object, null, 2)"),
    "Property model must preserve string values without JSON coercion",
  );
  pass(
    "ui2: core pages use shared kit, public pages use brand scope, portal pages use kit, CMS/Studio structured editors present",
  );

  // 3. Search state and URL redaction fixes.
  const searchClient = readText(join(APP_DIR, "app/search/search-client.tsx"));
  for (const snippet of [
    "buildSearchUrl",
    "submitted.query",
    "submitted.scope",
    "submitted.locale",
    "busyRef.current = false",
    "setBusy(false)",
    "requestSeq.current += 1",
    'effectiveScope !== "public"',
    'updateSearchUrl("", initialLocale, initialScope)',
  ]) {
    check(
      searchClient.includes(snippet),
      `search client lacks required state/redaction wiring: ${snippet}`,
    );
  }
  check(
    searchClient.includes("Load more results") &&
      searchClient.includes("No results found for “") &&
      searchClient.includes("submitted.query"),
    "search client must render empty-state/Load-more from submitted search state",
  );
  const searchUrlSource = readText(join(UI_DIR, "search-url.ts"));
  check(
    searchUrlSource.includes('scope === "public"') && searchUrlSource.includes('params.set("q"'),
    "search URL builder must only write q for public scope",
  );
  const searchPageSource = readText(join(APP_DIR, "app/search/search-client.tsx"));
  for (const id of [
    'id="search-q"',
    'id="search-locale"',
    'id="search-scope"',
    'value="staff"',
    'value="portal"',
  ]) {
    check(searchPageSource.includes(id), `search page lacks UI.1-compatible control ${id}`);
  }
  const appShellSource = readText(join(UI_DIR, "app-shell.tsx"));
  for (const snippet of [
    'action="/search"',
    'method="get"',
    'name="q"',
    "shellSearchScope",
    "setPendingShellSearch",
    "handleSearchSubmit",
    "router.push",
  ]) {
    check(
      appShellSource.includes(snippet),
      `app shell lacks shell-search handoff wiring: ${snippet}`,
    );
  }
  check(
    appShellSource.includes("fallbackSearchScope") &&
      appShellSource.includes("Search staff workspace"),
    "app shell must signal staff search scope",
  );
  const handoffSource = readText(join(UI_DIR, "search-handoff.ts"));
  check(
    handoffSource.includes('pathname === "/admin"') &&
      handoffSource.includes('pathname.startsWith("/admin/")') &&
      handoffSource.includes('pathname === "/account"') &&
      handoffSource.includes('pathname === "/portal"') &&
      handoffSource.includes('currentScope === "portal"') &&
      handoffSource.includes("subscribeShellSearch") &&
      handoffSource.includes("setPendingShellSearch") &&
      handoffSource.includes("takePendingShellSearch") &&
      handoffSource.includes("listeners.size > 0"),
    "shell search handoff must route staff/portal searches securely with subscribed listener delivery",
  );
  check(
    searchClient.includes("takePendingShellSearch") &&
      searchClient.includes("subscribeShellSearch") &&
      searchClient.includes("applyShellSearch") &&
      searchClient.includes("pendingHandoff"),
    "search client must consume one-shot and subscribed shell query handoffs",
  );
  pass(
    "ui2: search uses submitted state, clears pending busy state, redacts staff/portal query terms, and hands off staff shell searches without URL terms",
  );

  // 4. Portal shell isolation and root shell switch.
  const portalShell = readText(join(UI_DIR, "portal-shell.tsx"));
  for (const forbidden of [
    "NAV_SECTIONS",
    "data-nav-section",
    "Staff view",
    "Workspace",
    "Operations",
  ]) {
    check(
      !portalShell.includes(forbidden),
      `portal shell must not contain staff marker ${forbidden}`,
    );
  }
  check(!portalShell.includes('"/admin'), "portal shell must not link to admin routes");
  const portalNav = readText(join(UI_DIR, "portal-nav.ts"));
  check(
    portalNav.includes('label: "Help", href: "/portal/help"'),
    "portal nav lacks customer Help destination",
  );
  check(
    portalShell.includes("PORTAL_QUICK_HREFS") &&
      portalShell.includes("isActivePortalHref(pathname, item.href)") &&
      portalShell.includes('aria-current={active ? "page" : undefined}'),
    "portal mobile quick links must compute current-page state like desktop navigation",
  );
  const portalHelp = readText(join(APP_DIR, "app/portal/help/page.tsx"));
  check(
    portalHelp.includes("Help and support") &&
      !portalHelp.includes("/admin") &&
      !/\bstaff\b/i.test(portalHelp),
    "portal help page must be customer-facing without staff terminology or admin links",
  );
  const navSource = readText(join(UI_DIR, "nav.ts"));
  check(
    navSource.includes("findActiveHref") &&
      navSource.includes("pathname === basePath") &&
      navSource.includes("if (!exact) exact"),
    "nav active matching must resolve a single exact owner before nested prefixes",
  );
  const rootShell = readText(join(UI_DIR, "root-shell.tsx"));
  check(
    rootShell.includes("isPortalPath") && rootShell.includes("<PortalShell"),
    "root shell router must render PortalShell on portal paths",
  );
  const layout = readText(join(APP_DIR, "app/layout.tsx"));
  check(layout.includes("AppShellRouter"), "layout must use AppShellRouter");
  pass(
    "ui2: portal shell has private navigation with Help, no staff markers/admin links, and root shell routes /portal/* to it",
  );

  // 5. Typography restoration, public brand scope CSS, no brand token aliases, no restricted assets.
  const css = readText(join(APP_DIR, "app/globals.css"));
  for (const snippet of [
    "font-size: 1.875rem",
    "list-style: disc",
    "margin-block: 0.5rem",
    ".public-brand-scope",
    "--public-heading-font",
    "accent-color: var(--primary)",
  ]) {
    check(css.includes(snippet), `globals.css lacks UI.2 typography/public-scope rule: ${snippet}`);
  }
  check(
    !css.includes("--brand-") && !css.includes("brand-primary"),
    "operational CSS must not alias brand tokens",
  );
  const brandTokens = readText(join(UI_DIR, "public-brand-tokens.ts"));
  check(
    brandTokens.includes('from "@sbp/core/brand"') &&
      brandTokens.includes('from "@sbp/contracts"') &&
      brandTokens.includes("BrandPreviewResponse") &&
      brandTokens.includes("contrastRatio") &&
      !brandTokens.includes("relativeLuminance") &&
      !brandTokens.includes("0.2126"),
    "public brand tokens must use shared contract/core brand owners",
  );
  for (const file of [
    "public-brand.tsx",
    "public-brand-tokens.ts",
    "portal-shell.tsx",
    "app-shell.tsx",
  ]) {
    const source = readText(join(UI_DIR, file)).toLowerCase();
    check(
      !source.includes("aceternity") &&
        !source.includes("magicui") &&
        !source.includes("reactbits"),
      `${file} mentions a restricted UI asset/kit`,
    );
  }
  pass(
    "ui2: base typography restored, public brand scope is page-scoped and operational tokens stay independent",
  );

  // 6. Required accessibility/touch/focus markers on restyled surfaces.
  for (const relative of [
    ...PUBLIC_PAGE_FILES,
    ...PORTAL_PAGE_FILES,
    "app/sign-in/page.tsx",
    "app/setup/page.tsx",
    "app/account/page.tsx",
  ]) {
    const source = readText(join(APP_DIR, relative));
    check(
      source.includes("min-h-11") || source.includes("LinkButton") || source.includes("Button"),
      `${relative} lacks 44px-oriented touch controls`,
    );
  }
  const fieldSource = readText(join(UI_DIR, "field.tsx"));
  check(
    fieldSource.includes("aria-describedby") &&
      fieldSource.includes("aria-invalid") &&
      fieldSource.includes('role="alert"'),
    "Field must keep label/hint/error association",
  );
  pass(
    "ui2: accessible field associations and 44px-oriented touch/focus controls present on restyled surfaces",
  );

  // 7. Documentation corrections and revisit notes.
  const designSystem = readText(join(ROOT, "docs/operations/design-system.md"));
  for (const snippet of [
    "17 rem (272 px)",
    "PortalShell",
    "PublicBrandScope",
    "NativeSelect",
    "AdvancedJson",
    "aria-hidden",
  ]) {
    check(designSystem.includes(snippet), `design-system.md lacks updated wording: ${snippet}`);
  }
  check(
    !designSystem.includes("240 px"),
    "design-system.md still contains the old 240 px sidebar width",
  );
  check(!designSystem.includes("`aria-modal`"), "design-system.md still claims aria-modal");
  const revisit = readText(join(ROOT, "docs/operations/revisit-notes.md"));
  check(
    revisit.includes("**UI.2 app shell + core surfaces restyle"),
    "revisit-notes.md lacks UI.2 entry",
  );
  pass("ui2: design-system sidebar width/aria wording corrected and UI.2 revisit notes recorded");
}

async function freePort(): Promise<number> {
  const { createServer } = await import("node:net");
  const listener = createServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => resolve());
  });
  const address = listener.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  check(port > 0, "could not allocate local port");
  return port;
}

interface ServerHandle {
  readonly baseUrl: string;
  stop(): Promise<void>;
}

async function startServer(env: Record<string, string>, port: number): Promise<ServerHandle> {
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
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
  check(live, `server did not become live: ${stderr.slice(0, 500)}`);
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

interface DbFixture {
  readonly env: Record<string, string>;
  readonly sqlitePath?: string;
  readonly postgresUrl?: string;
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
let workDir = "";
let dbCounter = 0;

async function createDb(dialect: "sqlite" | "postgres"): Promise<DbFixture> {
  dbCounter += 1;
  if (dialect === "sqlite") {
    const path = join(workDir, `ui2-${dbCounter}.sqlite`);
    const handle = openSqliteDatabase(path);
    await handle.migrate();
    await bootstrapInstallation(handle);
    await handle.close();
    return { env: { DB_DIALECT: "sqlite", SQLITE_PATH: path }, sqlitePath: path };
  }
  const name = `svc_ui2_${process.pid}_${dbCounter}`;
  await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await adminPool.query(`CREATE DATABASE "${name}"`);
  createdDatabases.push(name);
  const url = new URL(PG_ADMIN_URL);
  url.pathname = `/${name}`;
  const target = url.toString();
  const handle = openPostgresDatabase(target);
  await handle.migrate();
  await bootstrapInstallation(handle);
  await handle.close();
  return { env: { DB_DIALECT: "postgres", DATABASE_URL: target }, postgresUrl: target };
}

async function dropCreatedDatabases(): Promise<void> {
  for (const name of createdDatabases.splice(0)) {
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  }
}

interface FetchedPage {
  readonly status: number;
  readonly contentType: string;
  readonly text: string;
}

async function fetchPage(baseUrl: string, path: string): Promise<FetchedPage> {
  const response = await fetch(`${baseUrl}${path}`, { redirect: "manual" });
  return {
    status: response.status,
    contentType: response.headers.get("content-type") ?? "",
    text: await response.text(),
  };
}

function cookieHeader(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const values =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""].filter(Boolean);
  return values
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => value.length > 0)
    .join("; ");
}

async function req(
  base: string,
  path: string,
  options: { method?: string; body?: unknown; cookie?: string } = {},
): Promise<{ status: number; text: string; json: unknown; response: Response }> {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = options.cookie;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, text, json, response };
}

async function dbAssertions(dialect: "sqlite" | "postgres", db: DbFixture): Promise<void> {
  const expectedSchema = schemaLevelFor(dialect);
  if (db.sqlitePath) {
    const handle = new Database(db.sqlitePath, { readonly: true });
    try {
      const install = handle.query("SELECT schema_level FROM installation LIMIT 1").get() as {
        schema_level: number;
      } | null;
      check(
        Number(install?.schema_level) === expectedSchema,
        `sqlite schema level ${install?.schema_level} != ${expectedSchema}`,
      );
      const audits = handle
        .query(
          "SELECT action, COUNT(*) AS count FROM audit WHERE action IN ('business.updated','brand.revised') GROUP BY action",
        )
        .all() as Array<{ action: string; count: number }>;
      const actions = new Set(
        audits.filter((row) => Number(row.count) > 0).map((row) => row.action),
      );
      check(
        actions.has("business.updated") && actions.has("brand.revised"),
        "sqlite audit rows missing",
      );
      const revisions = handle.query("SELECT COUNT(*) AS count FROM brand_revision").get() as {
        count: number;
      } | null;
      check(Number(revisions?.count) >= 1, "sqlite brand_revision row missing");
    } finally {
      handle.close();
    }
    return;
  }
  if (db.postgresUrl) {
    const pool = new Pool({ connectionString: db.postgresUrl, max: 2 });
    try {
      const install = await pool.query("SELECT schema_level FROM installation LIMIT 1");
      check(
        Number(install.rows[0]?.schema_level) === expectedSchema,
        `postgres schema level ${install.rows[0]?.schema_level} != ${expectedSchema}`,
      );
      const audits = await pool.query(
        "SELECT action, COUNT(*) AS count FROM audit WHERE action IN ('business.updated','brand.revised') GROUP BY action",
      );
      const actions = new Set(
        audits.rows.filter((row) => Number(row.count) > 0).map((row) => String(row.action)),
      );
      check(
        actions.has("business.updated") && actions.has("brand.revised"),
        "postgres audit rows missing",
      );
      const revisions = await pool.query("SELECT COUNT(*) AS count FROM brand_revision");
      check(Number(revisions.rows[0]?.count) >= 1, "postgres brand_revision row missing");
    } finally {
      await pool.end();
    }
  }
}

async function runDialect(dialect: "sqlite" | "postgres"): Promise<void> {
  const db = await createDb(dialect);
  const port = await freePort();
  const claimToken = `ui2-claim-${dialect}-${process.pid}`;
  const server = await startServer(
    {
      ...db.env,
      ...STORAGE_ENV,
      BETTER_AUTH_SECRET: `ui2-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: claimToken,
    },
    port,
  );
  try {
    pass(`ui2:${dialect}: fresh database migrated and production server ready`);

    const corePages: Array<{ route: string; expectedShell: string; text: string }> = [
      ...OPERATIONAL_PAGES.map(([route]) => ({
        route,
        expectedShell: 'data-ui-shell="operational"',
      })),
      ...PUBLIC_PAGES.map(([route]) => ({
        route,
        expectedShell: 'data-ui-shell="operational"',
      })),
      ...PORTAL_PAGES.map(([route]) => ({
        route,
        expectedShell: 'data-ui-shell="portal"',
      })),
    ].map((entry) => ({ ...entry, text: "" }));

    for (const entry of corePages) {
      const page = await fetchPage(server.baseUrl, entry.route);
      check(page.status === 200, `${entry.route} status ${page.status}`);
      check(page.contentType.includes("text/html"), `${entry.route} is not HTML`);
      check(!page.text.includes("Internal Server Error"), `${entry.route} rendered an error page`);
      check(
        page.text.includes(entry.expectedShell),
        `${entry.route} lacks expected shell ${entry.expectedShell}`,
      );
      check(
        page.text.includes('aria-label="Primary navigation"'),
        `${entry.route} lacks primary navigation landmark`,
      );
      const mainLandmarks = page.text.match(/<main\b/g) ?? [];
      check(
        mainLandmarks.length === 1,
        `${entry.route} has ${mainLandmarks.length} main landmarks; expected exactly one`,
      );
      check(
        page.text.includes('data-slot="page-header"'),
        `${entry.route} lacks PageHeader structure`,
      );
      check(page.text.includes("stylesheet"), `${entry.route} lacks stylesheet asset`);
      entry.text = page.text;
    }
    pass(
      `ui2:${dialect}: ${corePages.length} core pages return 200 with the correct shell, one main landmark and PageHeader structure`,
    );

    for (const [route, snippets] of [...OPERATIONAL_PAGES, ...PUBLIC_PAGES, ...PORTAL_PAGES]) {
      const page = corePages.find((entry) => entry.route === route);
      check(page, `missing fetched page ${route}`);
      for (const snippet of snippets) {
        check(
          page.text.toLowerCase().includes(snippet.toLowerCase()),
          `${route} missing expected UI/text: ${snippet}`,
        );
      }
    }
    pass(
      `ui2:${dialect}: all core pages preserve required headings, states and verifier-visible copy`,
    );

    for (const [route] of PORTAL_PAGES) {
      const page = corePages.find((entry) => entry.route === route);
      check(page, `missing portal page ${route}`);
      for (const marker of PORTAL_FORBIDDEN_MARKERS) {
        check(
          !page.text.includes(marker),
          `portal route ${route} leaks staff shell/navigation marker ${marker}`,
        );
      }
      check(
        page.text.includes('data-ui-shell="portal"'),
        `portal route ${route} is not in the customer portal shell`,
      );
    }
    pass(
      `ui2:${dialect}: portal routes use the private customer shell with no staff nav sections or admin links`,
    );

    for (const [route] of PUBLIC_PAGES) {
      const page = corePages.find((entry) => entry.route === route);
      check(page, `missing public page ${route}`);
      check(
        page.text.includes('data-slot="public-brand-scope"') &&
          page.text.includes("public-brand-scope") &&
          page.text.includes("data-public-brand="),
        `${route} lacks page-scope public brand wrapper`,
      );
      check(
        page.text.includes("--background") && page.text.includes("--public-button-bg"),
        `${route} lacks inline page-scope brand token variables`,
      );
    }
    pass(`ui2:${dialect}: public pages render inside page-scope brand token wrapper`);

    const activeExpectations: ReadonlyArray<readonly [string, string, string]> = [
      ["/admin", "/admin", "overview"],
      ["/admin/business", "/admin/business", "settings"],
      ["/admin/cms", "/admin/cms", "website"],
      ["/admin/jobs", "/admin/jobs", "automation"],
      ["/admin/templates", "/admin/templates", "communications"],
      ["/notices", "/notices", "overview"],
    ];
    for (const [route, expectedHref, expectedSection] of activeExpectations) {
      const existing = corePages.find((entry) => entry.route === route);
      const page = existing
        ? { status: 200, text: existing.text }
        : await fetchPage(server.baseUrl, route);
      check(page.status === 200, `${route} status ${page.status}`);
      const currentLinks = [...page.text.matchAll(/<a\b[^>]*aria-current="page"[^>]*>/g)]
        .map((match) => /href="([^"]+)"/.exec(match[0])?.[1] ?? "")
        .filter((href) => href.length > 0);
      check(
        currentLinks.length === 1 && currentLinks[0] === expectedHref,
        `${route} active links mismatch: ${JSON.stringify(currentLinks)}`,
      );
      check(
        page.text.includes(`data-nav-section="${expectedSection}" data-active="true"`),
        `${route} active section is not ${expectedSection}`,
      );
    }
    pass(
      `ui2:${dialect}: navigation active ownership resolves one aria-current destination and one active section per route`,
    );

    const signIn = corePages.find((entry) => entry.route === "/sign-in")?.text.toLowerCase() ?? "";
    check(signIn.includes('type="email"'), "sign-in page lacks email input");
    check(signIn.includes('autocomplete="username"'), "sign-in email lacks autocomplete");
    check(
      signIn.includes('autocomplete="current-password"'),
      "sign-in password lacks autocomplete",
    );
    check(signIn.includes("required"), "sign-in form lacks required attributes");
    check(
      signIn.includes('for="email"') && signIn.includes('id="email"'),
      "sign-in email label not associated",
    );
    pass(
      `ui2:${dialect}: sign-in form keeps labelled required email/password semantics and autocomplete`,
    );

    const searchPage = await fetchPage(server.baseUrl, "/search?q=Welcome&locale=fr&scope=staff");
    check(searchPage.status === 200, `/search status ${searchPage.status}`);
    const searchHtml = searchPage.text;
    const queryInput = /<input[^>]*id="search-q"[^>]*>/.exec(searchHtml)?.[0] ?? "";
    const localeInput = /<input[^>]*id="search-locale"[^>]*>/.exec(searchHtml)?.[0] ?? "";
    const scopeSelect = /<select[^>]*id="search-scope"[^>]*>([\s\S]*?)<\/select>/.exec(searchHtml);
    const staffOption = /<option[^>]*value="staff"[^>]*>/.exec(scopeSelect?.[1] ?? "")?.[0] ?? "";
    check(queryInput.includes('value="Welcome"'), "search URL q did not populate query input");
    check(localeInput.includes('value="fr"'), "search URL locale did not populate locale input");
    check(staffOption.includes("selected"), "search URL scope did not select staff scope");
    for (const text of [
      "Scoped filters",
      "privacy preferences",
      "Portal search never expands into staff records",
      "Zero-result searches are counted only when you opt in",
      "visible services",
    ]) {
      check(searchHtml.includes(text), `/search missing preserved copy: ${text}`);
    }
    pass(
      `ui2:${dialect}: /search keeps URL-prefill compatibility, scoped copy and visible controls`,
    );

    expectError(await req(server.baseUrl, "/api/v1/public/brand"), 404, "REVISION_NOT_FOUND");
    expectError(
      await req(server.baseUrl, "/api/v1/business", {
        method: "PUT",
        body: { name: "Synthetic UI2", locale: "en-US", currency: "USD", contact: {} },
      }),
      401,
      "UNAUTHENTICATED",
    );
    expectError(
      await req(server.baseUrl, "/api/v1/brand/revisions", {
        method: "POST",
        body: { parent: null, tokens: {} },
      }),
      401,
      "UNAUTHENTICATED",
    );

    const ownerEmail = `owner-ui2-${dialect}@example.test`;
    const claim = await req(server.baseUrl, "/api/v1/setup/claim", {
      method: "POST",
      body: { email: ownerEmail, credential: PASSWORD, claimProof: claimToken },
    });
    check(claim.status === 201, `claim failed: ${claim.text}`);
    claimOwnerResponseSchema.parse(claim.json);
    const signInResponse = await req(server.baseUrl, "/api/auth/sign-in/email", {
      method: "POST",
      body: { email: ownerEmail, password: PASSWORD },
    });
    check(signInResponse.status === 200, `owner sign-in failed: ${signInResponse.text}`);
    const ownerCookie = cookieHeader(signInResponse.response);

    const businessSave = await req(server.baseUrl, "/api/v1/business", {
      method: "PUT",
      cookie: ownerCookie,
      body: {
        name: `UI2 Synthetic Business ${dialect}`,
        locale: "en-US",
        currency: "USD",
        contact: { email: "hello-ui2@example.test" },
      },
    });
    check(businessSave.status === 200, `business save failed: ${businessSave.text}`);
    const savedBusiness = businessProfileResponseSchema.parse(businessSave.json);
    check(
      savedBusiness.business?.name === `UI2 Synthetic Business ${dialect}`,
      "business response mismatch",
    );

    const brandCreate = await req(server.baseUrl, "/api/v1/brand/revisions", {
      method: "POST",
      cookie: ownerCookie,
      body: {
        parent: null,
        tokens: {
          "color.accent": { type: "color", value: "#b45309" },
          "color.background": { type: "color", value: "#fffdf7" },
          "color.text": { type: "color", value: "#1c1917" },
          "color.onAccent": { type: "color", value: "#ffffff" },
          "font.body": { type: "font", value: "sans-serif" },
          "font.heading": { type: "font", value: "serif" },
        },
      },
    });
    check(brandCreate.status === 201, `brand create failed: ${brandCreate.text}`);
    const brandCreated = brandRevisionCreateResponseSchema.parse(brandCreate.json);
    const brandPublish = await req(
      server.baseUrl,
      `/api/v1/brand/revisions/${encodeURIComponent(brandCreated.revisionId)}/publish`,
      { method: "POST", cookie: ownerCookie, body: {} },
    );
    check(brandPublish.status === 200, `brand publish failed: ${brandPublish.text}`);
    brandRevisionResponseSchema.parse(brandPublish.json);
    const publicBrand = await req(server.baseUrl, "/api/v1/public/brand");
    check(publicBrand.status === 200, `public brand failed: ${publicBrand.text}`);
    const parsedBrand = brandPreviewResponseSchema.parse(publicBrand.json);
    check(
      parsedBrand.revision.components.body.background === "#fffdf7" &&
        parsedBrand.revision.components.button.background === "#b45309" &&
        parsedBrand.revision.components.body.font === "sans-serif",
      "public brand snapshot does not reflect the published revision",
    );

    const brandPageAfterPublish = await fetchPage(server.baseUrl, "/brand");
    check(
      brandPageAfterPublish.status === 200 &&
        brandPageAfterPublish.text.includes('data-slot="public-brand-scope"'),
      "/brand page did not keep the brand scope after publish",
    );
    const delayed = await fetchPage(server.baseUrl, "/admin/health");
    check(
      delayed.status === 200 && delayed.text.includes("System health"),
      "/admin/health unavailable after brand publish",
    );
    pass(
      `ui2:${dialect}: claim/business/brand contract flow works and public brand snapshot returns published tokens`,
    );

    await dbAssertions(dialect, db);
    pass(
      `ui2:${dialect}: database schema level ${schemaLevelFor(dialect)}, brand revision row and audit entries verified`,
    );
  } finally {
    await server.stop();
  }
}

function expectError(
  result: { status: number; text: string; json: unknown },
  status: number,
  code: string,
): void {
  check(
    result.status === status,
    `expected ${status}/${code}, got ${result.status}: ${result.text}`,
  );
  const parsed = apiErrorResponseSchema.safeParse(result.json);
  check(parsed.success, `error body is not a typed API error: ${result.text}`);
  check(parsed.data.code === code, `expected error code ${code}, got ${parsed.data.code}`);
}

async function main(): Promise<void> {
  workDir = mkdtempSync(join(WORK_DIR, "ui2-"));
  try {
    staticChecks();
    await runDialect("sqlite");
    await runDialect("postgres");
  } finally {
    await dropCreatedDatabases();
    await adminPool.end();
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(
    `UI2 VERIFY FAILED: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
