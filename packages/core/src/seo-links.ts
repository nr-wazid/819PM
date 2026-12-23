import { matchSiteRoutePattern, normalizeSitePath } from "./site";

export const SEO_MAX_EXTERNAL_CHECKS = 20;
export const SEO_MAX_LINK_REFS_PER_SCAN = 500;

export interface SeoExtractedLink {
  readonly nodeId: string;
  readonly prop: string;
  readonly target: string;
}

export type SeoClassifiedLink =
  | { readonly kind: "skip"; readonly reason: string }
  | { readonly kind: "internal"; readonly path: string }
  | { readonly kind: "external"; readonly url: string; readonly origin: string }
  | { readonly kind: "unsafe"; readonly reason: string };

export interface SeoInternalRoute {
  readonly locale: string;
  readonly path: string;
  readonly kind: "page" | "redirect";
  readonly targetKey: string;
}

export type SeoInternalResolution =
  | {
      readonly status: "ok";
      readonly resolvedPath: string;
      readonly routePattern: string;
      readonly params: Readonly<Record<string, string>>;
    }
  | {
      readonly status: "redirected";
      readonly resolvedPath: string;
      readonly routePattern: string;
      readonly params: Readonly<Record<string, string>>;
      readonly redirects: number;
    }
  | { readonly status: "broken"; readonly reason: string };

const LINK_PROP_KEYS = new Set(["href", "url", "link", "destination", "to"]);
const SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function normalizeApprovedOrigin(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > 300) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username.length > 0 || parsed.password.length > 0) return null;
  if (parsed.pathname !== "/" && parsed.pathname !== "") return null;
  if (parsed.search.length > 0 || parsed.hash.length > 0) return null;
  if (parsed.hostname.length === 0) return null;
  return parsed.origin;
}

export function classifyRawLink(
  raw: string,
  sourcePath: string,
  siteOrigin?: string,
): SeoClassifiedLink {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { kind: "skip", reason: "empty" };
  if (trimmed.startsWith("#")) return { kind: "skip", reason: "fragment" };
  if (trimmed.startsWith("//")) {
    let parsed: URL;
    try {
      parsed = new URL(`https:${trimmed}`);
    } catch {
      return { kind: "unsafe", reason: "invalid_url" };
    }
    if (parsed.username.length > 0 || parsed.password.length > 0) {
      return { kind: "unsafe", reason: "credentials" };
    }
    return { kind: "external", url: parsed.toString(), origin: parsed.origin };
  }
  if (SCHEME_PATTERN.test(trimmed)) {
    const schemeEnd = trimmed.indexOf(":");
    const scheme = trimmed.slice(0, schemeEnd).toLowerCase();
    if (scheme === "mailto" || scheme === "tel" || scheme === "sms") {
      return { kind: "skip", reason: `non_web_${scheme}` };
    }
    if (scheme !== "http" && scheme !== "https") {
      return { kind: "unsafe", reason: "unsupported_scheme" };
    }
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { kind: "unsafe", reason: "invalid_url" };
    }
    if (parsed.username.length > 0 || parsed.password.length > 0) {
      return { kind: "unsafe", reason: "credentials" };
    }
    if (siteOrigin !== undefined) {
      let normalizedSiteOrigin: string | null = null;
      try {
        const site = new URL(siteOrigin);
        normalizedSiteOrigin = site.origin;
      } catch {
        normalizedSiteOrigin = null;
      }
      if (normalizedSiteOrigin !== null && parsed.origin === normalizedSiteOrigin) {
        const path = normalizeSitePath(parsed.pathname);
        if (path === null) return { kind: "unsafe", reason: "invalid_path" };
        return { kind: "internal", path };
      }
    }
    return { kind: "external", url: parsed.toString(), origin: parsed.origin };
  }
  let pathname: string;
  try {
    const baseInput = sourcePath.startsWith("/") ? sourcePath : `/${sourcePath}`;
    const parsed = new URL(trimmed, `https://site.invalid${baseInput}`);
    pathname = parsed.pathname;
  } catch {
    return { kind: "unsafe", reason: "invalid_url" };
  }
  const normalized = normalizeSitePath(pathname);
  if (normalized === null) return { kind: "unsafe", reason: "invalid_path" };
  return { kind: "internal", path: normalized };
}

function scanLinkProps(
  props: unknown,
  propPrefix: string,
  nodeId: string,
  result: SeoExtractedLink[],
  seenKeys: Set<string>,
): void {
  if (!isRecord(props)) return;
  for (const [key, value] of Object.entries(props)) {
    const propName = propPrefix.length > 0 ? `${propPrefix}.${key}` : key;
    if (LINK_PROP_KEYS.has(key) && typeof value === "string") {
      const dedupeKey = `${nodeId}\u0000${propName}\u0000${value}`;
      if (!seenKeys.has(dedupeKey)) {
        seenKeys.add(dedupeKey);
        result.push({ nodeId, prop: propName, target: value });
      }
      continue;
    }
    if (Array.isArray(value)) {
      value.forEach((entry, index) => {
        scanLinkProps(entry, `${propName}.${index}`, nodeId, result, seenKeys);
      });
    } else if (isRecord(value)) {
      scanLinkProps(value, propName, nodeId, result, seenKeys);
    }
  }
}

export function extractStudioLinks(tree: unknown): SeoExtractedLink[] {
  const root =
    isRecord(tree) && isRecord(tree.root)
      ? tree.root
      : isRecord(tree) && typeof tree.type === "string"
        ? tree
        : null;
  if (!root) return [];
  const result: SeoExtractedLink[] = [];
  const seenKeys = new Set<string>();
  const seenNodeOverrides = new Set<string>();
  const visit = (node: unknown): void => {
    if (!isRecord(node)) return;
    const nodeId = typeof node.id === "string" && node.id.length > 0 ? node.id : "unknown";
    scanLinkProps(node.props, "", nodeId, result, seenKeys);
    if (isRecord(node.overrides)) {
      for (const [breakpoint, override] of Object.entries(node.overrides)) {
        if (!isRecord(override)) continue;
        const marker = `${nodeId}:${breakpoint}`;
        if (seenNodeOverrides.has(marker)) continue;
        seenNodeOverrides.add(marker);
        scanLinkProps(override.props, breakpoint, nodeId, result, seenKeys);
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child);
    }
  };
  visit(root);
  return result;
}

function routeSpecificity(path: string): number {
  return path.split("/").filter((segment) => segment.length > 0 && !segment.startsWith(":")).length;
}

function findRoute(
  targetPath: string,
  locale: string,
  routes: readonly SeoInternalRoute[],
): { route: SeoInternalRoute; params: Record<string, string> } | null {
  const exact = routes.find(
    (route) => route.locale === locale && route.path === targetPath && route.kind === "page",
  );
  if (exact) return { route: exact, params: {} };
  const exactAny = routes.find((route) => route.locale === locale && route.path === targetPath);
  if (exactAny) return { route: exactAny, params: {} };
  const dynamicMatches = routes
    .filter((route) => route.locale === locale && route.path.includes(":"))
    .map((route) => ({ route, params: matchSiteRoutePattern(route.path, targetPath) }))
    .filter(
      (entry): entry is { route: SeoInternalRoute; params: Record<string, string> } =>
        entry.params !== null,
    )
    .sort((a, b) => {
      const delta = routeSpecificity(b.route.path) - routeSpecificity(a.route.path);
      return delta !== 0 ? delta : a.route.path.localeCompare(b.route.path);
    });
  return dynamicMatches[0] ?? null;
}

export function resolveInternalLink(
  targetPath: string,
  locale: string,
  routes: readonly SeoInternalRoute[],
): SeoInternalResolution {
  let current = normalizeSitePath(targetPath);
  if (current === null) return { status: "broken", reason: "invalid_path" };
  const visited = new Set<string>([`${locale}:${current}`]);
  let redirects = 0;
  for (let step = 0; step < 16; step += 1) {
    const found = findRoute(current, locale, routes);
    if (!found) return { status: "broken", reason: "target_missing" };
    if (found.route.kind === "page") {
      return redirects === 0
        ? {
            status: "ok",
            resolvedPath: current,
            routePattern: found.route.path,
            params: found.params,
          }
        : {
            status: "redirected",
            resolvedPath: current,
            routePattern: found.route.path,
            params: found.params,
            redirects,
          };
    }
    const rawTarget = found.route.targetKey.startsWith("/")
      ? found.route.targetKey
      : `/${found.route.targetKey}`;
    const next = normalizeSitePath(rawTarget);
    if (next === null) return { status: "broken", reason: "invalid_redirect_target" };
    const key = `${locale}:${next}`;
    if (visited.has(key)) return { status: "broken", reason: "redirect_loop" };
    visited.add(key);
    current = next;
    redirects += 1;
  }
  return { status: "broken", reason: "redirect_loop" };
}

export interface SeoExternalCheckPlanEntry {
  readonly target: string;
  readonly origin: string;
  readonly approved: boolean;
  readonly check: boolean;
  readonly reason: string | null;
}

export function planExternalChecks(
  targets: readonly { readonly target: string; readonly origin: string }[],
  approvedOrigins: readonly string[],
  maxChecks: number = SEO_MAX_EXTERNAL_CHECKS,
): readonly SeoExternalCheckPlanEntry[] {
  const approved = new Set(approvedOrigins);
  let checks = 0;
  const seen = new Set<string>();
  const plan: SeoExternalCheckPlanEntry[] = [];
  for (const entry of targets) {
    if (seen.has(entry.target)) continue;
    seen.add(entry.target);
    if (!approved.has(entry.origin)) {
      plan.push({
        target: entry.target,
        origin: entry.origin,
        approved: false,
        check: false,
        reason: "destination_not_approved",
      });
      continue;
    }
    if (checks >= maxChecks) {
      plan.push({
        target: entry.target,
        origin: entry.origin,
        approved: true,
        check: false,
        reason: "external_check_limit",
      });
      continue;
    }
    checks += 1;
    plan.push({
      target: entry.target,
      origin: entry.origin,
      approved: true,
      check: true,
      reason: null,
    });
  }
  return plan;
}
