#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrapInstallation, openPostgresDatabase } from "@sbp/database";
import { openSqliteDatabase } from "@sbp/database/sqlite";
import { Pool } from "pg";
import { NAV_SECTIONS } from "../apps/web/src/ui/nav";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WORK_DIR = "/tmp/opencode";
const SERVER_ENTRY = join(ROOT, "apps/web/src/server.ts");
const APP_DIR = join(ROOT, "apps/web/app");
const UI_DIR = join(ROOT, "apps/web/src/ui");
const PG_ADMIN_URL =
  process.env.UI1_PG_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";

const STORAGE_ENV = {
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
  S3_REGION: process.env.S3_REGION ?? "us-east-1",
  S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "rustfsadmin",
  S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "rustfsadmin",
  S3_BUCKET: process.env.S3_BUCKET ?? "service-platform",
};

const EXPECTED_SECTION_LABELS = [
  "Overview",
  "Website",
  "Engagement",
  "Customers",
  "Services",
  "Appointments",
  "Marketing",
  "Communications",
  "Sales & payments",
  "Automation",
  "Analytics",
  "Settings",
] as const;

const OLD_HOME_HREFS = [
  "/account",
  "/admin/backups",
  "/admin/bookings",
  "/admin/brand",
  "/admin/catalog",
  "/admin/cms",
  "/admin/crm",
  "/admin/developer",
  "/admin/documents",
  "/admin/engagement",
  "/admin/experiments",
  "/admin/forms",
  "/admin/funnels",
  "/admin/gift-cards",
  "/admin/health",
  "/admin/help",
  "/admin/interactive",
  "/admin/invoices",
  "/admin/jobs",
  "/admin/links",
  "/admin/localization",
  "/admin/loyalty",
  "/admin/media",
  "/admin/memberships",
  "/admin/modules",
  "/admin/navigation",
  "/admin/offers",
  "/admin/orders",
  "/admin/payments",
  "/admin/portal",
  "/admin/presets",
  "/admin/queue",
  "/admin/quotes",
  "/admin/referrals",
  "/admin/resources",
  "/admin/roles",
  "/admin/seo",
  "/admin/setup",
  "/admin/site",
  "/admin/studio",
  "/admin/tasks",
  "/admin/templates",
  "/brand",
  "/catalog",
  "/check-in",
  "/cookies",
  "/engagement",
  "/localized",
  "/maintenance",
  "/media",
  "/notices",
  "/offers",
  "/portal",
  "/preferences",
  "/queue",
  "/search",
  "/setup",
  "/sign-in",
  "/staff",
] as const;

interface ContrastPair {
  readonly foreground: string;
  readonly background: string;
  readonly minimum: number;
}

const CONTRAST_PAIRS: readonly ContrastPair[] = [
  { foreground: "foreground", background: "background", minimum: 4.5 },
  { foreground: "foreground", background: "surface", minimum: 4.5 },
  { foreground: "surface-foreground", background: "surface", minimum: 4.5 },
  { foreground: "muted-foreground", background: "background", minimum: 4.5 },
  { foreground: "muted-foreground", background: "surface", minimum: 4.5 },
  { foreground: "muted-foreground", background: "muted", minimum: 4.5 },
  { foreground: "accent-foreground", background: "accent", minimum: 4.5 },
  { foreground: "primary-foreground", background: "primary", minimum: 4.5 },
  { foreground: "primary", background: "background", minimum: 4.5 },
  { foreground: "primary", background: "surface", minimum: 4.5 },
  { foreground: "secondary-foreground", background: "secondary", minimum: 4.5 },
  { foreground: "destructive-foreground", background: "destructive", minimum: 4.5 },
  {
    foreground: "destructive-subtle-foreground",
    background: "destructive-subtle",
    minimum: 4.5,
  },
  { foreground: "destructive", background: "background", minimum: 4.5 },
  { foreground: "success-foreground", background: "success", minimum: 4.5 },
  { foreground: "success-subtle-foreground", background: "success-subtle", minimum: 4.5 },
  { foreground: "warning-foreground", background: "warning", minimum: 4.5 },
  { foreground: "warning-subtle-foreground", background: "warning-subtle", minimum: 4.5 },
  { foreground: "info-foreground", background: "info", minimum: 4.5 },
  { foreground: "info-subtle-foreground", background: "info-subtle", minimum: 4.5 },
  { foreground: "sidebar-foreground", background: "sidebar", minimum: 4.5 },
  { foreground: "sidebar-accent-foreground", background: "sidebar-accent", minimum: 4.5 },
  { foreground: "input", background: "surface", minimum: 3.0 },
  { foreground: "input", background: "background", minimum: 3.0 },
  { foreground: "ring", background: "background", minimum: 3.0 },
  { foreground: "ring", background: "surface", minimum: 3.0 },
];

const REQUIRED_TOKENS = [
  "background",
  "foreground",
  "surface",
  "surface-foreground",
  "popover",
  "popover-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "destructive",
  "destructive-foreground",
  "destructive-subtle",
  "destructive-subtle-foreground",
  "success",
  "success-foreground",
  "success-subtle",
  "success-subtle-foreground",
  "warning",
  "warning-foreground",
  "warning-subtle",
  "warning-subtle-foreground",
  "info",
  "info-foreground",
  "info-subtle",
  "info-subtle-foreground",
  "border",
  "input",
  "ring",
  "sidebar",
  "sidebar-foreground",
  "sidebar-border",
  "sidebar-accent",
  "sidebar-accent-foreground",
] as const;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function pass(label: string): void {
  process.stdout.write(`PASS ${label}\n`);
}

function readText(path: string): string {
  return readFileSync(path, "utf8");
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function hexLuminance(hex: string): number {
  const raw = hex.replace("#", "");
  const channels = [0, 2, 4].map(
    (offset) => Number.parseInt(raw.slice(offset, offset + 2), 16) / 255,
  );
  const linear = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

function contrastRatio(left: string, right: string): number {
  const a = hexLuminance(left);
  const b = hexLuminance(right);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function parseTokens(css: string): {
  light: Record<string, string>;
  dark: Record<string, string>;
} {
  const light: Record<string, string> = {};
  const dark: Record<string, string> = {};
  for (const match of css.matchAll(
    /--([a-z0-9-]+):\s*light-dark\(\s*(#[0-9a-fA-F]{6})\s*,\s*(#[0-9a-fA-F]{6})\s*\)/g,
  )) {
    const name = match[1];
    const lightValue = match[2];
    const darkValue = match[3];
    if (!name || !lightValue || !darkValue) continue;
    light[name] = lightValue;
    dark[name] = darkValue;
  }
  return { light, dark };
}

function staticChecks(): void {
  // 1. Stack dependencies + Tailwind/PostCSS config.
  const webPackage = JSON.parse(readText(join(ROOT, "apps/web/package.json"))) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const requiredRuntime = [
    "@radix-ui/react-dialog",
    "@radix-ui/react-label",
    "@radix-ui/react-select",
    "@radix-ui/react-slot",
    "@radix-ui/react-tabs",
    "class-variance-authority",
    "clsx",
    "lucide-react",
    "tailwind-merge",
  ];
  const requiredDev = ["tailwindcss", "@tailwindcss/postcss", "postcss"];
  for (const dependency of requiredRuntime) {
    check(
      typeof webPackage.dependencies?.[dependency] === "string",
      `missing runtime dependency ${dependency}`,
    );
  }
  for (const dependency of requiredDev) {
    check(
      typeof webPackage.devDependencies?.[dependency] === "string",
      `missing dev dependency ${dependency}`,
    );
  }
  const postcss = readText(join(ROOT, "apps/web/postcss.config.mjs"));
  check(postcss.includes("@tailwindcss/postcss"), "postcss config lacks Tailwind plugin");
  const css = readText(join(ROOT, "apps/web/app/globals.css"));
  check(css.includes('@import "tailwindcss"'), "globals.css lacks Tailwind import");
  check(css.includes("@theme inline"), "globals.css lacks @theme inline token mapping");
  pass("ui1: stack dependencies and Tailwind/PostCSS configuration present");

  // 2. Shared UI kit files and exports.
  const kitFiles: ReadonlyArray<readonly [string, readonly string[]]> = [
    ["cn.ts", ["export function cn"]],
    ["theme.ts", ["THEME_STORAGE_KEY", "prefers-color-scheme: dark", "dataset.theme"]],
    ["button.tsx", ["export function Button", "buttonVariants"]],
    ["icon-button.tsx", ["export function IconButton", "aria-label={label}"]],
    ["link-button.tsx", ["export function LinkButton", "next/link"]],
    ["input.tsx", ["export function Input", "aria-[invalid=true]"]],
    ["textarea.tsx", ["export function Textarea", "aria-[invalid=true]"]],
    [
      "select.tsx",
      ["@radix-ui/react-select", "export const Select", "export function SelectTrigger"],
    ],
    [
      "field.tsx",
      [
        "export function Field",
        "aria-describedby",
        "aria-invalid",
        "htmlFor={controlId}",
        'role="alert"',
      ],
    ],
    ["card.tsx", ["export function Card", "CardHeader", "CardContent"]],
    ["page-header.tsx", ["export function PageHeader", "<h1"]],
    ["table.tsx", ["export function Table", "TableHeader", "TableCaption"]],
    ["badge.tsx", ["export function Badge", "badgeVariants"]],
    ["alert.tsx", ["export function Alert", "AlertTitle", "role"]],
    [
      "dialog.tsx",
      [
        "@radix-ui/react-dialog",
        "DialogPrimitive.Overlay",
        "DialogPrimitive.Content",
        'label="Close dialog"',
      ],
    ],
    ["tabs.tsx", ["@radix-ui/react-tabs", "TabsList", "TabsTrigger", "TabsContent"]],
    ["empty-state.tsx", ["export function EmptyState", "action"]],
    ["stat.tsx", ["export function Stat", "tabular-nums"]],
    ["status-message.tsx", ["export function StatusMessage", "aria-live"]],
    ["toast.tsx", ["export function Toast", "aria-live", "aria-atomic"]],
    ["skeleton.tsx", ["export function Skeleton", "motion-reduce:animate-none"]],
    [
      "app-shell.tsx",
      [
        "export function AppShell",
        "NAV_SECTIONS",
        "DialogContent",
        'label="Open navigation"',
        "Skip to main content",
        "min-h-11",
      ],
    ],
    ["nav.ts", ["export const NAV_SECTIONS", "findActiveSection"]],
    ["nav-icons.ts", ["export const SECTION_ICONS"]],
    ["section-directory.tsx", ["export function SectionDirectory"]],
  ];
  for (const [file, snippets] of kitFiles) {
    const path = join(UI_DIR, file);
    check(existsSync(path), `missing UI kit file ${file}`);
    const source = readText(path);
    for (const snippet of snippets) {
      check(source.includes(snippet), `${file} lacks ${snippet}`);
    }
  }
  const indexSource = readText(join(UI_DIR, "index.ts"));
  const requiredExports = [
    "cn",
    "Button",
    "IconButton",
    "LinkButton",
    "Input",
    "Textarea",
    "Select",
    "Field",
    "Card",
    "PageHeader",
    "Table",
    "Badge",
    "Alert",
    "Dialog",
    "Tabs",
    "EmptyState",
    "Stat",
    "StatusMessage",
    "Toast",
    "Skeleton",
    "AppShell",
    "NAV_SECTIONS",
  ];
  for (const name of requiredExports) {
    check(new RegExp(`\\b${name}\\b`).test(indexSource), `UI index does not export ${name}`);
  }
  const layoutSource = readText(join(ROOT, "apps/web/app/layout.tsx"));
  for (const snippet of [
    'from "next/font/google"',
    "Instrument_Sans",
    "IBM_Plex_Mono",
    "AppShell",
    "THEME_INIT_SCRIPT",
    "export const metadata",
    "export const viewport",
  ]) {
    check(layoutSource.includes(snippet), `layout.tsx lacks ${snippet}`);
  }
  const homeSource = readText(join(ROOT, "apps/web/app/page.tsx"));
  for (const snippet of ["PageHeader", "LinkButton", "SectionDirectory"]) {
    check(homeSource.includes(snippet), `home page lacks ${snippet}`);
  }
  const adminSource = readText(join(ROOT, "apps/web/app/admin/page.tsx"));
  for (const snippet of [
    "PageHeader",
    "SectionDirectory",
    "EmptyState",
    "Stat",
    "Workspace overview",
  ]) {
    check(adminSource.includes(snippet), `admin overview lacks ${snippet}`);
  }
  pass("ui1: shared UI kit modules and required exports present");

  // 3. Nav map and preserved destinations.
  check(NAV_SECTIONS.length === 12, `expected 12 nav sections, got ${NAV_SECTIONS.length}`);
  check(
    JSON.stringify(NAV_SECTIONS.map((section) => section.label)) ===
      JSON.stringify(EXPECTED_SECTION_LABELS),
    "nav section labels do not match the UI spec",
  );
  const navHrefs = new Set<string>();
  for (const section of NAV_SECTIONS) {
    check(section.href.startsWith("/"), `section ${section.id} href must be app-relative`);
    check(section.summary.length >= 8, `section ${section.id} summary too short`);
    navHrefs.add(section.href);
    for (const link of section.links) {
      check(link.href.startsWith("/"), `link ${link.href} must be app-relative`);
      check(link.label.length > 0, `link ${link.href} lacks a label`);
      navHrefs.add(link.href);
    }
  }
  const reachableHrefs = new Set([...navHrefs, "/setup", "/sign-in"]);
  for (const href of OLD_HOME_HREFS) {
    check(reachableHrefs.has(href), `old home destination ${href} missing from shell nav`);
  }
  check(navHrefs.has("/admin#analytics"), "analytics section anchor route missing");
  pass("ui1: navigation map contains 12 sections and all previous home destinations");

  // 4. Token contrast checks (light and dark).
  const tokens = parseTokens(css);
  for (const token of REQUIRED_TOKENS) {
    check(Boolean(tokens.light[token]), `light token ${token} missing`);
    check(Boolean(tokens.dark[token]), `dark token ${token} missing`);
  }
  const contrastFailures: string[] = [];
  for (const pair of CONTRAST_PAIRS) {
    for (const [mode, values] of [
      ["light", tokens.light],
      ["dark", tokens.dark],
    ] as const) {
      const foreground = values[pair.foreground];
      const background = values[pair.background];
      if (!foreground || !background) {
        contrastFailures.push(`${mode} ${pair.foreground} on ${pair.background}: token missing`);
        continue;
      }
      const ratio = contrastRatio(foreground, background);
      if (ratio + 1e-9 < pair.minimum) {
        contrastFailures.push(
          `${mode} ${pair.foreground}(${foreground}) on ${pair.background}(${background}) = ${ratio.toFixed(2)} < ${pair.minimum}`,
        );
      }
    }
  }
  check(contrastFailures.length === 0, `token contrast failures: ${contrastFailures.join("; ")}`);
  pass(
    `ui1: operational tokens meet AA contrast in light and dark (${CONTRAST_PAIRS.length} pairs per theme)`,
  );

  // 5. Focus, reduced motion, dark switching, theme init and Radix dialog wiring.
  for (const snippet of [
    "color-scheme: light dark",
    "color-scheme: dark",
    ':root[data-theme="dark"]',
    ".dark",
    ":focus-visible",
    "outline: 2px solid var(--ring)",
    "outline-offset: 2px",
    "prefers-reduced-motion: reduce",
    "scroll-behavior: auto",
  ]) {
    check(css.includes(snippet), `globals.css lacks ${snippet}`);
  }
  check(
    css.includes("@media (prefers-reduced-motion: reduce)"),
    "globals.css lacks reduced-motion media query",
  );
  const dialogSource = readText(join(UI_DIR, "dialog.tsx"));
  check(
    dialogSource.includes("@radix-ui/react-dialog") &&
      dialogSource.includes("DialogPrimitive.Content") &&
      dialogSource.includes("DialogPrimitive.Overlay"),
    "Dialog does not use Radix focus-trapping primitives",
  );
  check(
    !css.includes("--brand-") && !css.includes("brand-primary"),
    "operational root tokens must stay independent from brand tokens",
  );
  pass("ui1: focus-visible, reduced-motion, dark switching and Radix dialog wiring present");

  // 6. Persistent shell search and /search URL query wiring.
  const appShellSource = readText(join(UI_DIR, "app-shell.tsx"));
  check(
    appShellSource.includes('action="/search"') &&
      appShellSource.includes('method="get"') &&
      appShellSource.includes('name="q"'),
    "app shell search form must submit GET /search?q=",
  );
  const searchPageSource = readText(join(ROOT, "apps/web/app/search/page.tsx"));
  for (const snippet of [
    "searchParams",
    "params.q",
    "params.locale",
    "params.scope",
    "SearchClient",
  ]) {
    check(searchPageSource.includes(snippet), `search page lacks URL parameter wiring: ${snippet}`);
  }
  const searchClientSource = readText(join(ROOT, "apps/web/app/search/search-client.tsx"));
  for (const snippet of [
    "initialQuery",
    "initialLocale",
    "initialScope",
    "executeSearch",
    "updateSearchUrl",
    "window.history.replaceState",
    "/api/v1/search",
  ]) {
    check(
      searchClientSource.includes(snippet),
      `search client lacks query execution/preservation wiring: ${snippet}`,
    );
  }
  pass("ui1: shell search and /search URL query wiring present");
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
}

const adminPool = new Pool({ connectionString: PG_ADMIN_URL, max: 2 });
const createdDatabases: string[] = [];
let workDir = "";
let dbCounter = 0;

async function createDb(dialect: "sqlite" | "postgres"): Promise<DbFixture> {
  dbCounter += 1;
  if (dialect === "sqlite") {
    const path = join(workDir, `ui1-${dbCounter}.sqlite`);
    const handle = openSqliteDatabase(path);
    await handle.migrate();
    await bootstrapInstallation(handle);
    await handle.close();
    return { env: { DB_DIALECT: "sqlite", SQLITE_PATH: path } };
  }
  const name = `svc_ui1_${process.pid}_${dbCounter}`;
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
  return { env: { DB_DIALECT: "postgres", DATABASE_URL: target } };
}

async function dropCreatedDatabases(): Promise<void> {
  for (const name of createdDatabases.splice(0)) {
    await adminPool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  }
}

function discoverStaticRoutes(): string[] {
  const routes: string[] = [];
  const walk = (directory: string, segments: string[]): void => {
    for (const entry of readdirSync(directory).sort()) {
      const full = join(directory, entry);
      if (statSync(full).isDirectory()) {
        if (entry.startsWith("[")) continue;
        walk(full, [...segments, entry]);
      } else if (entry === "page.tsx") {
        routes.push(`/${segments.join("/")}`.replace(/\/$/, "") || "/");
      }
    }
  };
  walk(APP_DIR, []);
  return routes.sort();
}

function stripHash(href: string): string {
  const index = href.indexOf("#");
  return index >= 0 ? href.slice(0, index) : href;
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

const PRESERVED_TEXT_CHECKS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["/setup", ["First-time setup"]],
  ["/account", ["Account and devices"]],
  ["/admin/site", ["Website releases"]],
  [
    "/admin/studio",
    ["Studio designs", "Editor controls stay isolated from scoped CSS and script slots."],
  ],
  ["/admin/seo", ["Search and link previews", "bounded external destinations and link findings"]],
  ["/admin/experiments", ["Experiments"]],
  ["/admin/bookings", ["Bookings"]],
  ["/book", ["Book an appointment"]],
  ["/admin/navigation", ["Navigation menus"]],
  ["/admin/gift-cards", ["Gift cards"]],
  ["/gift-cards", ["Gift card balance"]],
  ["/admin/documents", ["Documents and checklists"]],
  ["/portal/documents", ["Document checklist"]],
  ["/admin/interactive", ["Interactive questionnaires"]],
  ["/admin/forms", ["Form"]],
  ["/admin/help", ["Help center"]],
  ["/admin/setup", ["Setup and readiness"]],
];

async function runDialect(
  dialect: "sqlite" | "postgres",
  staticRoutes: readonly string[],
): Promise<void> {
  const db = await createDb(dialect);
  const port = await freePort();
  const server = await startServer(
    {
      ...db.env,
      ...STORAGE_ENV,
      BETTER_AUTH_SECRET: `ui1-auth-secret-${dialect}-0123456789abcdef0123456789`,
      INSTALL_CLAIM_TOKEN: `ui1-claim-${dialect}-${process.pid}`,
    },
    port,
  );
  try {
    pass(`ui1:${dialect}: fresh database migrated and production server ready`);

    const pages = new Map<string, FetchedPage>();
    for (let index = 0; index < staticRoutes.length; index += 8) {
      const batch = staticRoutes.slice(index, index + 8);
      const fetched = await Promise.all(
        batch.map(async (route) => ({ route, page: await fetchPage(server.baseUrl, route) })),
      );
      for (const { route, page } of fetched) {
        check(page.status === 200, `${route} status ${page.status}`);
        check(page.contentType.includes("text/html"), `${route} is not HTML`);
        // UI.2 introduced the customer portal shell on /portal and /portal/*.
        const expectedShell =
          route === "/portal" || route.startsWith("/portal/")
            ? 'data-ui-shell="portal"'
            : 'data-ui-shell="operational"';
        check(page.text.includes(expectedShell), `${route} lacks expected app shell`);
        check(
          page.text.includes('aria-label="Primary navigation"'),
          `${route} lacks primary navigation`,
        );
        check(page.text.includes("stylesheet"), `${route} lacks stylesheet asset`);
        check(!page.text.includes("Internal Server Error"), `${route} rendered an error page`);
        const mainLandmarks = page.text.match(/<main\b/g) ?? [];
        check(
          mainLandmarks.length === 1,
          `${route} has ${mainLandmarks.length} main landmarks; expected exactly one`,
        );
        pages.set(route, page);
      }
    }
    const navDestinations = new Set(
      NAV_SECTIONS.flatMap((section) => [section.href, ...section.links.map((link) => link.href)])
        .map(stripHash)
        .filter((href) => href.length > 0),
    );
    for (const destination of navDestinations) {
      check(
        pages.has(destination),
        `navigation destination ${destination} was not exercised as a static route`,
      );
    }
    pass(
      `ui1:${dialect}: ${staticRoutes.length} static routes return 200 inside the shared shell with one main landmark`,
    );

    const home = pages.get("/");
    check(home, "home page not fetched");
    const homeHtml = home.text;
    check(homeHtml.includes("<title>Service Business Platform</title>"), "home title mismatch");
    check(homeHtml.includes('<html lang="en"'), "html lang missing");
    for (const label of EXPECTED_SECTION_LABELS) {
      const escaped = escapeHtml(label);
      check(homeHtml.includes(escaped), `home lacks nav label ${label}`);
    }
    for (const section of NAV_SECTIONS) {
      check(
        homeHtml.includes(`data-nav-section="${section.id}"`),
        `home lacks nav section ${section.id}`,
      );
    }
    check(homeHtml.includes('aria-label="Open navigation"'), "mobile navigation trigger missing");
    check(homeHtml.includes('aria-label="Switch to dark theme"'), "theme toggle missing");
    check(homeHtml.includes("<search"), "search landmark missing");
    check(homeHtml.includes('href="/account"'), "account shell link missing");
    check(homeHtml.includes('href="/admin/help"'), "help shell link missing");
    check(homeHtml.includes('href="/notices"'), "alerts shell link missing");
    check(homeHtml.includes("Skip to main content"), "skip link missing");
    check(homeHtml.includes("Staff view"), "home missing reorganized Staff view destination label");
    pass(`ui1:${dialect}: home renders operational shell with 12 nav sections and controls`);

    for (const required of [
      "Service Business Platform",
      "Set up this installation or sign in to manage your business.",
      "First-time setup",
      "Sign in",
      "Account and devices",
    ]) {
      check(homeHtml.includes(required), `home missing preserved copy: ${required}`);
    }
    for (const href of OLD_HOME_HREFS) {
      check(homeHtml.includes(`href="${href}"`), `home missing preserved link ${href}`);
    }
    pass(`ui1:${dialect}: home preserves title, description, primary actions and all old hrefs`);

    const assetUrls = new Set(
      [...homeHtml.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)]
        .map((match) => match[1])
        .filter((value): value is string => typeof value === "string"),
    );
    check(assetUrls.size >= 5, `expected at least 5 static assets, saw ${assetUrls.size}`);
    let cssText = "";
    let jsText = "";
    let sawCss = false;
    let sawJs = false;
    for (const asset of assetUrls) {
      const response = await fetch(`${server.baseUrl}${asset}`);
      check(response.status === 200, `asset ${asset} status ${response.status}`);
      if (asset.endsWith(".css")) {
        sawCss = true;
        cssText += await response.text();
      } else if (asset.endsWith(".js")) {
        sawJs = true;
        jsText += await response.text();
      }
    }
    check(sawCss && sawJs, "home HTML must reference CSS and JS assets");
    for (const token of [
      "--background:",
      "--foreground:",
      "--surface:",
      "--primary:",
      "--primary-foreground:",
      "--muted:",
      "--muted-foreground:",
      "--destructive:",
      "--success:",
      "--warning:",
      "--info:",
      "--border:",
      "--ring:",
      "--sidebar:",
    ]) {
      check(cssText.includes(token), `built CSS lacks token ${token}`);
    }
    check(
      cssText.includes("[data-theme=dark]") || cssText.includes('[data-theme="dark"]'),
      "built CSS lacks explicit dark selector",
    );
    check(cssText.includes(".dark"), "built CSS lacks .dark selector");
    check(cssText.includes("color-scheme:dark"), "built CSS lacks dark color-scheme");
    check(cssText.includes("prefers-color-scheme:dark"), "built CSS lacks OS dark scheme support");
    check(cssText.includes("focus-visible"), "built CSS lacks focus-visible styles");
    check(
      /focus-visible[^{}]*\{[^{}]*outline:2px solid var\(--ring\)/.test(cssText),
      "built CSS lacks visible focus outline",
    );
    check(
      cssText.includes("prefers-reduced-motion:reduce"),
      "built CSS lacks reduced-motion support",
    );
    check(cssText.includes(".bg-background"), "built CSS lacks semantic utility classes");
    check(jsText.includes("Open navigation"), "client bundle lacks app shell navigation code");
    check(jsText.includes("data-ui-shell"), "client bundle lacks app shell marker code");
    pass(
      `ui1:${dialect}: production CSS and JS assets load with tokens, dark scheme, focus and reduced-motion rules`,
    );

    const admin = pages.get("/admin");
    check(admin, "admin overview not fetched");
    const adminHtml = admin.text;
    for (const text of [
      "Workspace overview",
      "Start here",
      "Navigation coverage",
      "All sections",
      "Outcomes reporting is not yet available",
    ]) {
      check(adminHtml.includes(text), `admin overview missing ${text}`);
    }
    check(adminHtml.includes('id="analytics"'), "admin overview lacks analytics anchor");
    check(adminHtml.includes('aria-current="page"'), "admin overview lacks active nav state");
    check(adminHtml.includes('href="/admin/health"'), "admin overview missing health link");
    for (const label of EXPECTED_SECTION_LABELS) {
      check(adminHtml.includes(escapeHtml(label)), `admin overview lacks section ${label}`);
    }
    pass(`ui1:${dialect}: admin overview renders 12 sections with honest analytics state`);

    const searchPage = await fetchPage(server.baseUrl, "/search?q=Welcome&locale=fr&scope=staff");
    check(searchPage.status === 200, `/search?q=... status ${searchPage.status}`);
    check(searchPage.contentType.includes("text/html"), "/search?q=... is not HTML");
    const searchHtml = searchPage.text;
    check(searchHtml.includes('data-ui-shell="operational"'), "/search lacks app shell");
    const queryInput = /<input[^>]*id="search-q"[^>]*>/.exec(searchHtml)?.[0] ?? "";
    const localeInput = /<input[^>]*id="search-locale"[^>]*>/.exec(searchHtml)?.[0] ?? "";
    const scopeSelect = /<select[^>]*id="search-scope"[^>]*>([\s\S]*?)<\/select>/.exec(searchHtml);
    const staffOption = /<option[^>]*value="staff"[^>]*>/.exec(scopeSelect?.[1] ?? "")?.[0] ?? "";
    check(queryInput.includes('value="Welcome"'), "search URL q did not populate the query input");
    check(
      localeInput.includes('value="fr"'),
      "search URL locale did not populate the locale input",
    );
    check(staffOption.includes("selected"), "search URL scope did not select staff scope");
    for (const text of [
      "Scoped filters",
      "privacy preferences",
      "Portal search never expands into staff records",
      "Zero-result searches are counted only when you opt in",
    ]) {
      check(searchHtml.includes(text), `/search missing preserved copy: ${text}`);
    }
    pass(`ui1:${dialect}: /search reads q, locale and scope from URL and preserves search copy`);

    const signIn = pages.get("/sign-in");
    check(signIn, "sign-in page not fetched");
    const signInLower = signIn.text.toLowerCase();
    check(signInLower.includes("sign in"), "sign-in page text missing");
    check(signInLower.includes('type="email"'), "sign-in email input missing");
    check(signInLower.includes('autocomplete="username"'), "sign-in email autocomplete missing");
    check(
      signInLower.includes('autocomplete="current-password"'),
      "sign-in password autocomplete missing",
    );
    check(signInLower.includes("required"), "sign-in required attributes missing");
    for (const [route, texts] of PRESERVED_TEXT_CHECKS) {
      const page = pages.get(route);
      check(page, `page ${route} not fetched`);
      for (const text of texts) {
        check(page.text.includes(text), `${route} missing preserved text: ${text}`);
      }
    }
    pass(`ui1:${dialect}: existing verifier-visible text remains on key pages`);
  } finally {
    await server.stop();
  }
}

async function main(): Promise<void> {
  workDir = mkdtempSync(join(WORK_DIR, "ui1-"));
  const staticRoutes = discoverStaticRoutes();
  check(
    staticRoutes.length >= 60,
    `expected at least 60 static pages, found ${staticRoutes.length}`,
  );
  try {
    staticChecks();
    await runDialect("sqlite", staticRoutes);
    await runDialect("postgres", staticRoutes);
  } finally {
    await dropCreatedDatabases();
    await adminPool.end();
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(
    `UI1 VERIFY FAILED: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
