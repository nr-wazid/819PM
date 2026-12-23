import { isDynamicSitePath, isReservedSitePath, normalizeSitePath } from "./site";

export const SHORT_LINK_UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
] as const;
export type ShortLinkUtmKey = (typeof SHORT_LINK_UTM_KEYS)[number];

export const SHORT_LINK_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function normalizeShortLinkSlug(input: string): string | null {
  const slug = input.trim().toLowerCase();
  if (!SHORT_LINK_SLUG_PATTERN.test(slug)) return null;
  return slug;
}

export type ShortLinkTargetResult =
  | { readonly ok: true; readonly target: string }
  | {
      readonly ok: false;
      readonly code: "INVALID_TARGET" | "RESERVED_PATH" | "REDIRECT_LOOP";
      readonly message: string;
    };

export function validateShortLinkTarget(input: string): ShortLinkTargetResult {
  const trimmed = input.trim();
  const hasUnsafeChar = [...trimmed].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 32 || code === 127 || character === "\\";
  });
  if (
    trimmed.length === 0 ||
    trimmed.length > 300 ||
    hasUnsafeChar ||
    trimmed.startsWith("//") ||
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
  ) {
    return {
      ok: false,
      code: "INVALID_TARGET",
      message: "Destination must be a normalized same-site path.",
    };
  }
  const target = normalizeSitePath(trimmed);
  if (target === null) {
    return {
      ok: false,
      code: "INVALID_TARGET",
      message: "Destination must be a normalized same-site path.",
    };
  }
  if (target === "/r" || target.startsWith("/r/")) {
    return {
      ok: false,
      code: "REDIRECT_LOOP",
      message: "Destination cannot point back into short-link routes.",
    };
  }
  if (isReservedSitePath(target)) {
    return {
      ok: false,
      code: "RESERVED_PATH",
      message: "Destination uses a reserved platform path.",
    };
  }
  if (isDynamicSitePath(target)) {
    return {
      ok: false,
      code: "INVALID_TARGET",
      message: "Destination must be a concrete path, not a dynamic route pattern.",
    };
  }
  return { ok: true, target };
}

export type ShortLinkUtmResult =
  | { readonly ok: true; readonly utm: Record<string, string> }
  | { readonly ok: false; readonly code: "INVALID_UTM"; readonly message: string };

export function validateShortLinkUtm(input: unknown): ShortLinkUtmResult {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return {
      ok: false,
      code: "INVALID_UTM",
      message: "utm must be an object of approved campaign parameters.",
    };
  }
  const allowed = new Set<string>(SHORT_LINK_UTM_KEYS);
  const utm: Record<string, string> = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!allowed.has(key)) {
      return {
        ok: false,
        code: "INVALID_UTM",
        message: `Campaign parameter ${key} is not approved. Use utm_source, utm_medium, utm_campaign, utm_term or utm_content.`,
      };
    }
    if (typeof raw !== "string") {
      return { ok: false, code: "INVALID_UTM", message: "Campaign parameter values must be text." };
    }
    const value = raw.trim();
    if (
      value.length === 0 ||
      value.length > 80 ||
      !/^[A-Za-z0-9._~-]+$/.test(value) ||
      value.includes("@") ||
      /\d{7,}/.test(value)
    ) {
      return {
        ok: false,
        code: "INVALID_UTM",
        message: "Campaign parameter values must be short non-personal tokens.",
      };
    }
    utm[key] = value;
  }
  const ordered: Record<string, string> = {};
  for (const key of SHORT_LINK_UTM_KEYS) {
    const value = utm[key];
    if (value !== undefined) ordered[key] = value;
  }
  return { ok: true, utm: ordered };
}

export function buildShortLinkDestination(
  target: string,
  utm: Readonly<Record<string, string>>,
): string {
  const parts: string[] = [];
  for (const key of SHORT_LINK_UTM_KEYS) {
    const value = utm[key];
    if (value !== undefined) parts.push(`${key}=${encodeURIComponent(value)}`);
  }
  return parts.length > 0 ? `${target}?${parts.join("&")}` : target;
}

export function buildShortLinkPath(slug: string): string {
  return `/r/${slug}`;
}

export function buildShortLinkUrl(appUrl: string, slug: string): string {
  return `${appUrl.replace(/\/+$/, "")}${buildShortLinkPath(slug)}`;
}

export function buildShortLinkPublicUrl(
  appUrl: string,
  slug: string,
  domain: string | null | undefined,
): string {
  return buildShortLinkUrl(domain ? `https://${domain}` : appUrl, slug);
}

export function shortLinkStatus(
  link: { readonly enabled: boolean; readonly expiresAt: number | null },
  at: number,
): "active" | "disabled" | "expired" {
  if (!link.enabled) return "disabled";
  if (link.expiresAt !== null && link.expiresAt <= at) return "expired";
  return "active";
}
