import {
  type SeoIssue,
  type SeoMetaOverviewResponse,
  type SeoMetaSource,
  type SeoPublicPage,
  type SeoResolvedMeta,
  type SiteManifest,
  type SiteManifestPage,
  siteManifestSchema,
} from "@sbp/contracts";
import { isReservedSitePath, normalizeSitePath } from "@sbp/core";
import type {
  BusinessRecord,
  LocationHoursConfig,
  LocationRecord,
  UnitOfWorkContext,
} from "@sbp/database";

const DAY_NAMES = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

export function seoSubjectForPageKey(pageKey: string): string {
  const prefix = "locations-";
  if (pageKey.startsWith(prefix) && pageKey.length > prefix.length) {
    return `location:${pageKey.slice(prefix.length)}`;
  }
  return pageKey;
}

export function seoPageKeyForSubject(subject: string): string {
  const prefix = "location:";
  if (subject.startsWith(prefix) && subject.length > prefix.length) {
    return `locations-${subject.slice(prefix.length)}`;
  }
  return subject;
}

export function seoBranchLocationId(subject: string): string | null {
  const prefix = "location:";
  if (subject.startsWith(prefix) && subject.length > prefix.length) {
    return subject.slice(prefix.length);
  }
  return null;
}

export interface SeoContext {
  readonly baseUrl: string;
  readonly defaultLocaleTag: string;
  readonly localeTags: readonly string[];
  readonly liveReleaseId: string | null;
  readonly liveGeneration: number;
  readonly liveReleaseState: string | null;
  readonly liveEffectiveAt: number | null;
  readonly liveManifest: SiteManifest | null;
}

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

export async function loadSeoContext(tx: UnitOfWorkContext, baseUrl: string): Promise<SeoContext> {
  const locales = await tx.localization.listLocales();
  const localeTags = locales.map((locale) => locale.tag);
  const defaultLocaleTag = locales.find((locale) => locale.isDefault)?.tag ?? localeTags[0] ?? "en";
  const live = await tx.site.getLive();
  let liveReleaseState: string | null = null;
  let liveEffectiveAt: number | null = null;
  let liveManifest: SiteManifest | null = null;
  if (live.releaseId) {
    const release = await tx.site.getRelease(live.releaseId);
    if (release) {
      liveReleaseState = release.state;
      liveEffectiveAt = release.effectiveAt;
      if (release.state === "active") {
        const raw = await tx.site.getReleaseManifest(live.releaseId);
        if (raw) {
          const parsed = siteManifestSchema.safeParse(raw);
          if (parsed.success) liveManifest = parsed.data;
        }
      }
    }
  }
  return {
    baseUrl: trimBaseUrl(baseUrl),
    defaultLocaleTag,
    localeTags,
    liveReleaseId: live.releaseId,
    liveGeneration: live.generation,
    liveReleaseState,
    liveEffectiveAt,
    liveManifest,
  };
}

function canonicalizeJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalizeJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalizeJson((value as Record<string, unknown>)[key])}`,
      );
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

interface BranchProfile {
  readonly location: LocationRecord | null;
  readonly business: BusinessRecord | null;
  readonly hours: LocationHoursConfig | null;
  readonly base: Record<string, unknown> | null;
  readonly issues: readonly SeoIssue[];
}

async function loadBranchProfile(
  tx: UnitOfWorkContext,
  locationId: string,
): Promise<BranchProfile> {
  const location = await tx.business.getLocation(locationId);
  if (!location) {
    return {
      location: null,
      business: null,
      hours: null,
      base: null,
      issues: [
        {
          code: "branch_location_missing",
          severity: "error",
          field: "subject",
          message: `Branch location ${locationId} does not exist in the public business profile.`,
        },
      ],
    };
  }
  const business = await tx.business.getBusiness();
  const hours = await tx.business.getHoursConfig(locationId);
  const issues: SeoIssue[] = [];
  if (!location.active) {
    issues.push({
      code: "branch_location_inactive",
      severity: "error",
      field: "subject",
      message: `Branch location ${locationId} is not active in the public business profile.`,
    });
  }
  const base: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: location.name,
    address: location.address,
  };
  const contact = location.contact ?? {};
  const phone =
    typeof contact.phone === "string"
      ? contact.phone
      : typeof contact.telephone === "string"
        ? contact.telephone
        : null;
  if (phone) base.telephone = phone;
  if (typeof contact.email === "string" && contact.email.length > 0) {
    base.email = contact.email;
  }
  if (business) {
    base.parentOrganization = { "@type": "Organization", name: business.name };
  }
  if (hours) {
    const parts: string[] = [];
    for (const day of hours.week) {
      if (day.intervals.length === 0) continue;
      const label = DAY_NAMES[day.weekday] ?? "Day";
      parts.push(
        `${label} ${day.intervals.map((interval) => `${interval.start}-${interval.end}`).join(",")}`,
      );
    }
    if (parts.length > 0) base.openingHours = parts;
  }
  return { location, business, hours, base, issues };
}

function validateBranchSchema(schema: Record<string, unknown>, profile: BranchProfile): SeoIssue[] {
  const issues: SeoIssue[] = [];
  if (!profile.location) return issues;
  if (schema["@context"] !== "https://schema.org") {
    issues.push({
      code: "schema_context_missing",
      severity: "error",
      field: "schema.@context",
      message: "Structured data must declare @context https://schema.org.",
    });
  }
  if (schema["@type"] !== "LocalBusiness") {
    issues.push({
      code: "schema_type_mismatch",
      severity: "error",
      field: "schema.@type",
      message: "Branch structured data must use @type LocalBusiness.",
    });
  }
  if (typeof schema.name !== "string" || schema.name.length === 0) {
    issues.push({
      code: "branch_name_missing",
      severity: "error",
      field: "schema.name",
      message: "Branch structured data must include the location name.",
    });
  } else if (schema.name !== profile.location.name) {
    issues.push({
      code: "branch_profile_mismatch",
      severity: "error",
      field: "schema.name",
      message: `Branch schema name "${schema.name}" does not match the public profile name "${profile.location.name}".`,
    });
  }
  if (schema.address === undefined) {
    issues.push({
      code: "branch_address_missing",
      severity: "error",
      field: "schema.address",
      message: "Branch structured data must include the public profile address.",
    });
  } else if (canonicalizeJson(schema.address) !== canonicalizeJson(profile.location.address)) {
    issues.push({
      code: "branch_profile_mismatch",
      severity: "error",
      field: "schema.address",
      message: "Branch structured data address does not match the public business profile.",
    });
  }
  const expectedPhone = profile.base?.telephone;
  if (schema.telephone !== undefined) {
    if (
      typeof schema.telephone !== "string" ||
      typeof expectedPhone !== "string" ||
      schema.telephone !== expectedPhone
    ) {
      issues.push({
        code: "branch_profile_mismatch",
        severity: "error",
        field: "schema.telephone",
        message: "Branch structured data telephone does not match the public business profile.",
      });
    }
  }
  const parent = schema.parentOrganization;
  if (parent !== undefined && profile.business) {
    const parentName =
      parent !== null && typeof parent === "object"
        ? (parent as Record<string, unknown>).name
        : null;
    if (parentName !== profile.business.name) {
      issues.push({
        code: "branch_profile_mismatch",
        severity: "error",
        field: "schema.parentOrganization",
        message: `Branch parentOrganization does not match the public business name "${profile.business.name}".`,
      });
    }
  }
  return issues;
}

function mergeBranchSchema(
  base: Record<string, unknown>,
  stored: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base, ...stored };
  merged["@context"] = base["@context"];
  merged["@type"] = base["@type"];
  merged.name = base.name;
  merged.address = base.address;
  for (const key of ["telephone", "email", "parentOrganization", "openingHours"]) {
    if (base[key] === undefined) delete merged[key];
    else merged[key] = base[key];
  }
  return merged;
}

interface CanonicalValidation {
  readonly issues: readonly SeoIssue[];
  readonly path: string | null;
  readonly absolute: string | null;
}

function validateCanonical(input: {
  canonical: string;
  locale: string;
  baseUrl: string;
  ctx: SeoContext;
}): CanonicalValidation {
  const issues: SeoIssue[] = [];
  const raw = input.canonical.trim();
  let pathname: string | null = null;
  let absolute: string | null = null;
  let origin = "";
  try {
    origin = new URL(input.baseUrl).origin;
  } catch {
    issues.push({
      code: "canonical_invalid",
      severity: "error",
      field: "canonical",
      message: "The site origin is not configured as a valid URL.",
    });
    return { issues, path: null, absolute: null };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        issues.push({
          code: "canonical_invalid",
          severity: "error",
          field: "canonical",
          message: "Canonical URL must use http or https.",
        });
        return { issues, path: null, absolute: null };
      }
      if (url.origin !== origin) {
        issues.push({
          code: "canonical_external",
          severity: "error",
          field: "canonical",
          message: "Canonical URL must point to this installation's public origin.",
        });
        return { issues, path: null, absolute: null };
      }
      pathname = normalizeSitePath(url.pathname);
      if (pathname === null) {
        issues.push({
          code: "canonical_invalid",
          severity: "error",
          field: "canonical",
          message: "Canonical URL path is invalid.",
        });
        return { issues, path: null, absolute: null };
      }
      absolute = `${origin}${pathname}`;
    } catch {
      issues.push({
        code: "canonical_invalid",
        severity: "error",
        field: "canonical",
        message: "Canonical URL is not valid.",
      });
      return { issues, path: null, absolute: null };
    }
  } else {
    pathname = normalizeSitePath(raw);
    if (pathname === null) {
      issues.push({
        code: "canonical_invalid",
        severity: "error",
        field: "canonical",
        message: "Canonical path is invalid.",
      });
      return { issues, path: null, absolute: null };
    }
    absolute = `${input.baseUrl}${pathname}`;
  }
  if (isReservedSitePath(pathname)) {
    issues.push({
      code: "canonical_reserved",
      severity: "error",
      field: "canonical",
      message: `Canonical path ${pathname} is reserved by the platform.`,
    });
  }
  if (input.ctx.liveManifest) {
    const route = input.ctx.liveManifest.routes.find(
      (entry) => entry.locale === input.locale && entry.path === pathname,
    );
    if (route?.kind === "redirect") {
      issues.push({
        code: "canonical_redirected",
        severity: "error",
        field: "canonical",
        message: `Canonical path ${pathname} is a redirect, not a canonical page.`,
      });
    }
    const page = input.ctx.liveManifest.pages.find(
      (entry) => entry.locale === input.locale && entry.path === pathname,
    );
    if (!page) {
      issues.push({
        code: "canonical_not_found",
        severity: "error",
        field: "canonical",
        message: `Canonical path ${pathname} is not a page in the live release for locale ${input.locale}.`,
      });
    } else if (page.access === "protected") {
      issues.push({
        code: "canonical_private",
        severity: "error",
        field: "canonical",
        message: `Canonical path ${pathname} is a private/protected page and cannot be indexed.`,
      });
    }
  }
  return { issues, path: pathname, absolute };
}

export async function resolveSeoEntry(
  tx: UnitOfWorkContext,
  ctx: SeoContext,
  input: { readonly subject: string; readonly locale: string },
): Promise<SeoResolvedMeta> {
  const { subject, locale } = input;
  const storedExact = await tx.seo.getMeta(subject, locale);
  const storedInherited =
    !storedExact && locale !== ctx.defaultLocaleTag
      ? await tx.seo.getMeta(subject, ctx.defaultLocaleTag)
      : null;
  const chosen = storedExact ?? storedInherited;
  const source: SeoMetaSource = storedExact
    ? "override"
    : storedInherited
      ? "inherited"
      : "default";
  const inheritedFromLocale = storedExact ? null : storedInherited ? ctx.defaultLocaleTag : null;
  const pageKey = seoPageKeyForSubject(subject);
  const page =
    ctx.liveManifest?.pages.find((entry) => entry.pageKey === pageKey && entry.locale === locale) ??
    null;
  const locationId = seoBranchLocationId(subject);
  const profile = locationId ? await loadBranchProfile(tx, locationId) : null;
  const issues: SeoIssue[] = [];
  if (profile) issues.push(...profile.issues);
  const title = chosen?.title ?? profile?.location?.name ?? pageKey;
  const description = chosen?.description ?? "";
  const indexable = chosen?.indexable ?? true;
  const storedSchema = chosen?.schema ?? {};
  let resolvedSchema: Record<string, unknown>;
  if (profile) {
    if (chosen) issues.push(...validateBranchSchema(storedSchema, profile));
    resolvedSchema = profile.base ? mergeBranchSchema(profile.base, storedSchema) : storedSchema;
  } else if (chosen) {
    resolvedSchema = storedSchema;
  } else {
    resolvedSchema = {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: title,
      ...(page ? { url: `${ctx.baseUrl}${page.path}` } : {}),
    };
  }
  if (chosen?.canonical) {
    const canonicalCheck = validateCanonical({
      canonical: chosen.canonical,
      locale,
      baseUrl: ctx.baseUrl,
      ctx,
    });
    issues.push(...canonicalCheck.issues);
  }
  if (chosen) {
    if (title.length > 60) {
      issues.push({
        code: "title_too_long",
        severity: "warning",
        field: "title",
        message: "Title is longer than 60 characters and may be truncated in search results.",
      });
    }
    if (description.length === 0) {
      issues.push({
        code: "description_missing",
        severity: "warning",
        field: "description",
        message: "Add a meta description for search previews.",
      });
    } else if (description.length > 160) {
      issues.push({
        code: "description_too_long",
        severity: "warning",
        field: "description",
        message: "Description is longer than 160 characters and may be truncated.",
      });
    }
    if (page && page.access === "protected" && indexable) {
      issues.push({
        code: "protected_page_indexable",
        severity: "warning",
        field: "indexable",
        message:
          "This page is protected/private; it is excluded from the sitemap even when indexable is true.",
      });
    }
    if (!page && ctx.liveManifest) {
      issues.push({
        code: "subject_not_in_live_release",
        severity: "warning",
        field: "subject",
        message: "This metadata subject does not match a page in the live release for this locale.",
      });
    }
  }
  const canonical = chosen?.canonical
    ? (validateCanonical({
        canonical: chosen.canonical,
        locale,
        baseUrl: ctx.baseUrl,
        ctx,
      }).absolute ?? chosen.canonical)
    : page
      ? `${ctx.baseUrl}${page.path}`
      : null;
  const sortedIssues = [...issues].sort((a, b) => {
    const severity = (a.severity === "error" ? 0 : 1) - (b.severity === "error" ? 0 : 1);
    return severity !== 0
      ? severity
      : `${a.code}:${a.field ?? ""}`.localeCompare(`${b.code}:${b.field ?? ""}`);
  });
  return {
    subject,
    locale,
    title,
    description,
    canonical,
    socialImageAssetVersionId: chosen?.socialImageAssetVersionId ?? null,
    indexable,
    schema: resolvedSchema,
    source,
    inheritedFromLocale,
    issues: sortedIssues,
  };
}

export function buildSeoAlternates(
  manifest: SiteManifest,
  pageKey: string,
  baseUrl: string,
): readonly { locale: string; hreflang: string; path: string; href: string }[] {
  return manifest.pages
    .filter((page) => page.pageKey === pageKey && page.access === "public")
    .filter((page) =>
      manifest.routes.some(
        (route) =>
          route.locale === page.locale && route.path === page.path && route.kind === "page",
      ),
    )
    .map((page) => ({
      locale: page.locale,
      hreflang: page.locale,
      path: page.path,
      href: `${baseUrl}${page.path}`,
    }))
    .sort((a, b) => a.locale.localeCompare(b.locale));
}

export async function buildPublicSeoPage(
  tx: UnitOfWorkContext,
  ctx: SeoContext,
  input: { readonly page: SiteManifestPage; readonly releaseId: string },
): Promise<SeoPublicPage> {
  const subject = seoSubjectForPageKey(input.page.pageKey);
  const resolved = await resolveSeoEntry(tx, ctx, { subject, locale: input.page.locale });
  const canonical = resolved.canonical ?? `${ctx.baseUrl}${input.page.path}`;
  const alternates = ctx.liveManifest
    ? buildSeoAlternates(ctx.liveManifest, input.page.pageKey, ctx.baseUrl)
    : [];
  return {
    releaseId: input.releaseId,
    generation: ctx.liveGeneration,
    pageKey: input.page.pageKey,
    subject,
    locale: input.page.locale,
    path: input.page.path,
    title: resolved.title,
    description: resolved.description,
    canonical,
    alternates: [...alternates],
    indexable: resolved.indexable,
    schema: resolved.schema,
    source: resolved.source,
    issues: resolved.issues,
  };
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export async function buildSitemapXml(
  tx: UnitOfWorkContext,
  ctx: SeoContext,
  at: number,
): Promise<string> {
  const header =
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">';
  if (
    !ctx.liveManifest ||
    !ctx.liveReleaseId ||
    ctx.liveReleaseState !== "active" ||
    (ctx.liveEffectiveAt !== null && ctx.liveEffectiveAt > at)
  ) {
    return `${header}\n</urlset>\n`;
  }
  const manifest = ctx.liveManifest;
  const candidates: { page: SiteManifestPage; href: string }[] = [];
  for (const page of manifest.pages) {
    if (page.access !== "public") continue;
    const route = manifest.routes.find(
      (entry) => entry.locale === page.locale && entry.path === page.path,
    );
    if (!route || route.kind !== "page") continue;
    const subject = seoSubjectForPageKey(page.pageKey);
    const resolved = await resolveSeoEntry(tx, ctx, { subject, locale: page.locale });
    if (!resolved.indexable) continue;
    if (
      resolved.issues.some(
        (issue) =>
          issue.code === "branch_location_missing" || issue.code === "branch_location_inactive",
      )
    ) {
      continue;
    }
    candidates.push({ page, href: `${ctx.baseUrl}${page.path}` });
  }
  const seen = new Set<string>();
  const unique = candidates.filter((candidate) => {
    if (seen.has(candidate.href)) return false;
    seen.add(candidate.href);
    return true;
  });
  const lines = [header];
  for (const candidate of unique) {
    const siblings = unique
      .filter((entry) => entry.page.pageKey === candidate.page.pageKey)
      .sort((a, b) => a.page.locale.localeCompare(b.page.locale));
    const defaultEntry = siblings.find((entry) => entry.page.locale === ctx.defaultLocaleTag);
    lines.push("  <url>");
    lines.push(`    <loc>${escapeXml(candidate.href)}</loc>`);
    for (const sibling of siblings) {
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="${escapeXml(sibling.page.locale)}" href="${escapeXml(sibling.href)}"/>`,
      );
    }
    if (defaultEntry) {
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(defaultEntry.href)}"/>`,
      );
    }
    lines.push("  </url>");
  }
  lines.push("</urlset>");
  return `${lines.join("\n")}\n`;
}

export function buildRobotsTxt(baseUrl: string): string {
  const trimmed = trimBaseUrl(baseUrl);
  return [
    "User-agent: *",
    "Allow: /api/v1/public/seo/",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /admin",
    "Disallow: /account",
    "Disallow: /sign-in",
    "Disallow: /sign-up",
    "Disallow: /setup",
    `Sitemap: ${trimmed}/api/v1/public/seo/sitemap.xml`,
    "",
  ].join("\n");
}

export async function buildSeoOverview(
  tx: UnitOfWorkContext,
  ctx: SeoContext,
): Promise<SeoMetaOverviewResponse> {
  const stored = await tx.seo.listMeta();
  const keys = new Map<string, { subject: string; locale: string }>();
  for (const meta of stored) {
    keys.set(`${meta.subject}\u0000${meta.locale}`, {
      subject: meta.subject,
      locale: meta.locale,
    });
  }
  if (ctx.liveManifest) {
    for (const page of ctx.liveManifest.pages) {
      const subject = seoSubjectForPageKey(page.pageKey);
      keys.set(`${subject}\u0000${page.locale}`, { subject, locale: page.locale });
    }
  }
  const entries: SeoResolvedMeta[] = [];
  for (const key of [...keys.values()].sort((a, b) =>
    `${a.subject}:${a.locale}`.localeCompare(`${b.subject}:${b.locale}`),
  )) {
    entries.push(await resolveSeoEntry(tx, ctx, key));
  }
  const groupMap = new Map<string, { subject: string; locales: Set<string>; issues: SeoIssue[] }>();
  for (const entry of entries) {
    for (const issue of entry.issues) {
      let group = groupMap.get(entry.subject);
      if (!group) {
        group = { subject: entry.subject, locales: new Set(), issues: [] };
        groupMap.set(entry.subject, group);
      }
      group.locales.add(entry.locale);
      if (
        !group.issues.some(
          (existing) =>
            existing.code === issue.code &&
            existing.field === issue.field &&
            existing.message === issue.message,
        )
      ) {
        group.issues.push(issue);
      }
    }
  }
  const groups = [...groupMap.values()]
    .sort((a, b) => a.subject.localeCompare(b.subject))
    .map((group) => ({
      subject: group.subject,
      locales: [...group.locales].sort(),
      issues: group.issues,
    }));
  return { entries, groups };
}
