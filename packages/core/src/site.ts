import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { normalizeLocalPath } from "./localization";

export interface SiteLayoutDefinition {
  readonly parent: string | null;
  readonly slots: readonly string[];
}

export const SITE_LAYOUTS: Readonly<Record<string, SiteLayoutDefinition>> = Object.freeze({
  default: { parent: null, slots: ["main"] },
  "default/wide": { parent: "default", slots: ["main", "aside"] },
  "default/wide/full": { parent: "default/wide", slots: ["main", "aside", "banner"] },
  minimal: { parent: null, slots: ["main"] },
});

export const SITE_RESERVED_PREFIXES = [
  "/api",
  "/admin",
  "/live",
  "/ready",
  "/metrics",
  "/setup",
  "/sign-in",
  "/sign-up",
  "/account",
  "/r",
] as const;

export function resolveSiteLayoutChain(layoutKey: string): string[] | null {
  if (layoutKey.trim().length === 0) return null;
  const parts = layoutKey.split("/");
  const chain: string[] = [];
  let current = "";
  for (const part of parts) {
    if (part.length === 0) return null;
    current = current.length === 0 ? part : `${current}/${part}`;
    if (!Object.hasOwn(SITE_LAYOUTS, current)) return null;
    const definition = SITE_LAYOUTS[current];
    if (definition && chain.length > 0 && definition.parent !== chain[chain.length - 1]) {
      return null;
    }
    chain.push(current);
  }
  const last = chain[chain.length - 1];
  if (!last) return null;
  const definition = SITE_LAYOUTS[last];
  if (definition && definition.parent !== null && chain.length === 1) {
    return [definition.parent, last];
  }
  return chain;
}

export function normalizeSitePath(input: string): string | null {
  const normalized = normalizeLocalPath(input);
  if (normalized === null) return null;
  return normalized;
}

export function isReservedSitePath(path: string): boolean {
  const normalized = normalizeSitePath(path);
  if (normalized === null) return true;
  return SITE_RESERVED_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

export interface SiteRouteInput {
  readonly locale: string;
  readonly path: string;
  readonly kind: "page" | "redirect";
  readonly targetKey: string;
}

export interface SiteRouteIssue {
  readonly code: string;
  readonly locale: string | null;
  readonly path: string | null;
  readonly message: string;
}

export type SiteRouteValidation =
  | {
      readonly ok: true;
      readonly routes: readonly {
        locale: string;
        path: string;
        kind: "page" | "redirect";
        targetKey: string;
      }[];
    }
  | { readonly ok: false; readonly issues: readonly SiteRouteIssue[] };

const DYNAMIC_SEGMENT = /^:[a-z][a-z0-9_]*$/;

function routeSegments(path: string): string[] {
  return path.split("/").slice(1);
}

export function validateSiteRoutePattern(path: string): string | null {
  const params = new Set<string>();
  for (const segment of routeSegments(path)) {
    if (segment.includes(":") && !DYNAMIC_SEGMENT.test(segment)) {
      return `Dynamic segment ${segment} must look like :name.`;
    }
    if (segment.startsWith(":")) {
      const name = segment.slice(1);
      if (params.has(name)) return `Dynamic parameter :${name} is duplicated.`;
      params.add(name);
    }
  }
  return null;
}

export function isDynamicSitePath(path: string): boolean {
  return routeSegments(path).some((segment) => segment.startsWith(":"));
}

function routeShape(path: string): string {
  return `/${routeSegments(path)
    .map((segment) => (segment.startsWith(":") ? "*" : segment))
    .join("/")}`;
}

export function matchSiteRoutePattern(
  pattern: string,
  requestPath: string,
): Record<string, string> | null {
  const patternSegments = routeSegments(pattern);
  const requestSegments = routeSegments(requestPath);
  if (patternSegments.length !== requestSegments.length) return null;
  const params: Record<string, string> = {};
  for (let index = 0; index < patternSegments.length; index += 1) {
    const patternSegment = patternSegments[index] ?? "";
    const requestSegment = requestSegments[index] ?? "";
    if (patternSegment.startsWith(":")) {
      if (requestSegment.length === 0) return null;
      params[patternSegment.slice(1)] = requestSegment;
    } else if (patternSegment !== requestSegment) {
      return null;
    }
  }
  return params;
}

export function substituteSiteRouteParams(
  pattern: string,
  params: Readonly<Record<string, string>>,
): string {
  return `/${routeSegments(pattern)
    .map((segment) => (segment.startsWith(":") ? (params[segment.slice(1)] ?? segment) : segment))
    .join("/")}`;
}

export function hashSitePassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifySitePassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = parts[1] ?? "";
  const expected = parts[2] ?? "";
  if (salt.length === 0 || expected.length !== 64) return false;
  try {
    const derived = scryptSync(password, salt, 32);
    const expectedBytes = Buffer.from(expected, "hex");
    return derived.length === expectedBytes.length && timingSafeEqual(derived, expectedBytes);
  } catch {
    return false;
  }
}

export function validateSiteRoutes(routes: readonly SiteRouteInput[]): SiteRouteValidation {
  const issues: SiteRouteIssue[] = [];
  const normalized: {
    locale: string;
    path: string;
    kind: "page" | "redirect";
    targetKey: string;
  }[] = [];
  const seen = new Set<string>();
  const redirectMap = new Map<string, string>();
  for (const route of routes) {
    const path = normalizeSitePath(route.path);
    if (path === null) {
      issues.push({
        code: "invalid_path",
        locale: route.locale,
        path: route.path,
        message: `Route path ${route.path} is invalid after normalization.`,
      });
      continue;
    }
    if (isReservedSitePath(path)) {
      issues.push({
        code: "reserved_path",
        locale: route.locale,
        path,
        message: `Route path ${path} is reserved by the platform.`,
      });
    }
    const patternIssue = validateSiteRoutePattern(path);
    if (patternIssue !== null) {
      issues.push({
        code: "invalid_dynamic_route",
        locale: route.locale,
        path,
        message: patternIssue,
      });
      continue;
    }
    const key = `${route.locale}:${routeShape(path)}`;
    if (seen.has(key)) {
      issues.push({
        code: "route_conflict",
        locale: route.locale,
        path,
        message: `Duplicate route ${path} for locale ${route.locale}.`,
      });
      continue;
    }
    seen.add(key);
    normalized.push({ locale: route.locale, path, kind: route.kind, targetKey: route.targetKey });
    if (route.kind === "redirect") {
      redirectMap.set(
        key,
        route.targetKey.startsWith("/") ? route.targetKey : `/${route.targetKey}`,
      );
    }
  }
  for (const [startKey, target] of redirectMap) {
    const chain = [startKey];
    let current = target;
    let steps = 0;
    while (current) {
      steps += 1;
      if (steps > 32) {
        issues.push({
          code: "route_loop",
          locale: startKey.split(":")[0] ?? null,
          path: startKey.split(":")[1] ?? null,
          message: `Redirect chain from ${startKey} exceeds 32 hops.`,
        });
        break;
      }
      const normalizedTarget = normalizeSitePath(current);
      if (normalizedTarget === null) {
        issues.push({
          code: "invalid_path",
          locale: startKey.split(":")[0] ?? null,
          path: current,
          message: `Redirect target ${current} is invalid.`,
        });
        break;
      }
      const locale = startKey.split(":")[0] ?? "";
      const targetKey = `${locale}:${routeShape(normalizedTarget)}`;
      if (chain.includes(targetKey)) {
        const loopStart = chain.indexOf(targetKey);
        const loop = [
          ...chain.slice(loopStart).map((entry) => entry.split(":")[1] ?? entry),
          normalizedTarget,
        ];
        issues.push({
          code: "route_loop",
          locale,
          path: startKey.split(":")[1] ?? null,
          message: `Redirect loop: ${loop.join(" -> ")}.`,
        });
        break;
      }
      chain.push(targetKey);
      const next = redirectMap.get(targetKey);
      if (!next) break;
      current = next;
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, routes: normalized };
}

export function collectSiteAssetVersionIds(tree: unknown): string[] {
  const ids = new Set<string>();
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (value === null || typeof value !== "object") return;
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (key === "assetVersionId" && typeof entry === "string" && entry.length > 0) {
        ids.add(entry);
      } else if (typeof entry === "object") {
        visit(entry);
      }
    }
  };
  visit(tree);
  return [...ids].sort();
}
