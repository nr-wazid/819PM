import { type CatalogPriceDisplayMode, formatPriceDisplay } from "./catalog";

export type SearchAudience = "public" | "staff" | "portal";

export interface SearchStaffDestination {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly ability: string;
  readonly keywords: readonly string[];
}

export const SEARCH_STAFF_DESTINATIONS: readonly SearchStaffDestination[] = Object.freeze([
  {
    id: "admin-cms",
    path: "/admin/cms",
    title: "CMS collections",
    description: "Manage content collections, entries and schema versions",
    ability: "cms.write",
    keywords: ["cms", "content", "collection", "article", "blog", "entry"],
  },
  {
    id: "admin-media",
    path: "/admin/media",
    title: "Media library",
    description: "Upload, organize and process images and media assets",
    ability: "media.write",
    keywords: ["media", "image", "asset", "upload"],
  },
  {
    id: "admin-brand",
    path: "/admin/brand",
    title: "Brand management",
    description: "Edit brand tokens, components and published brand revisions",
    ability: "brand.edit",
    keywords: ["brand", "logo", "colors", "tokens"],
  },
  {
    id: "admin-studio",
    path: "/admin/studio",
    title: "Studio designs",
    description: "Edit page layouts, designs and released revisions",
    ability: "studio.edit",
    keywords: ["studio", "design", "layout", "page"],
  },
  {
    id: "admin-navigation",
    path: "/admin/navigation",
    title: "Navigation menus",
    description: "Edit menus, menu trees and menu targets",
    ability: "navigation.edit",
    keywords: ["navigation", "menu", "header", "footer"],
  },
  {
    id: "admin-localization",
    path: "/admin/localization",
    title: "Localization and translations",
    description: "Manage locales, translation sources, localized fields and paths",
    ability: "locales.edit",
    keywords: ["locale", "translation", "language", "localization"],
  },
  {
    id: "admin-business",
    path: "/admin/business",
    title: "Business profile and hours",
    description: "Edit business profile, locations, departments, contacts and hours",
    ability: "business.edit",
    keywords: ["business", "location", "branch", "hours", "contact", "department"],
  },
  {
    id: "admin-site",
    path: "/admin/site",
    title: "Website releases",
    description: "Publish, roll back and configure website releases and maintenance",
    ability: "site.publish",
    keywords: ["website", "release", "publish", "maintenance", "page", "layout"],
  },
  {
    id: "admin-seo",
    path: "/admin/seo",
    title: "SEO metadata",
    description: "Edit search titles, descriptions, structured data, sitemap and scans",
    ability: "seo.edit",
    keywords: ["seo", "search", "sitemap", "metadata", "canonical", "robots"],
  },
  {
    id: "admin-roles",
    path: "/admin/roles",
    title: "Roles and access",
    description: "Manage roles, policy rules and user grants",
    ability: "roles.manage",
    keywords: ["roles", "permissions", "access", "grants", "policy"],
  },
  {
    id: "admin-security",
    path: "/admin/security",
    title: "Security alerts",
    description: "Review security alerts, sessions and warnings",
    ability: "security.review",
    keywords: ["security", "alerts", "sessions", "warnings"],
  },
  {
    id: "admin-health",
    path: "/admin/health",
    title: "Health and readiness",
    description: "Inspect health probes, readiness and recovery status",
    ability: "health.inspect",
    keywords: ["health", "probe", "readiness", "recovery", "status"],
  },
  {
    id: "admin-jobs",
    path: "/admin/jobs",
    title: "Background jobs",
    description: "Inspect job queue state, retries and scheduled work",
    ability: "jobs.operate",
    keywords: ["jobs", "queue", "worker", "retry", "schedule"],
  },
  {
    id: "admin-modules",
    path: "/admin/modules",
    title: "Modules",
    description: "Enable and configure installed modules",
    ability: "modules.configure",
    keywords: ["modules", "features", "install", "configure"],
  },
]);

export interface SearchProjectionSource {
  readonly subject: string;
  readonly locale: string;
  readonly path: string;
  readonly title: string;
  readonly body: string;
  readonly kind: "page" | "destination" | "service" | "document";
  readonly ability?: string;
}

export interface ServiceSearchProjectionInput {
  readonly serviceId: string;
  readonly title: string;
  readonly kind: string;
  readonly pricing: CatalogPriceDisplayMode;
  readonly active: boolean;
  readonly bookable: boolean;
  readonly durationMin: number | null;
  readonly categoryName: string | null;
  readonly locationId: string;
  readonly locationName: string;
  readonly amount: number | null;
  readonly currency: string;
  readonly visible: boolean;
  readonly locale: string;
}

export function serviceSearchSubject(serviceId: string): string {
  return `service:${serviceId}`;
}

export function serviceSearchPath(locationId: string, locale: string, serviceId?: string): string {
  const base = `/catalog?location=${encodeURIComponent(locationId)}&locale=${encodeURIComponent(locale)}`;
  return serviceId !== undefined && serviceId.length > 0
    ? `${base}&service=${encodeURIComponent(serviceId)}`
    : base;
}

export function buildServiceSearchProjection(
  input: ServiceSearchProjectionInput,
): Record<string, unknown> {
  const priceDisplay = formatPriceDisplay(input.pricing, input.amount, input.currency);
  return {
    kind: "service",
    resourceType: "service",
    resourceId: input.serviceId,
    subject: serviceSearchSubject(input.serviceId),
    locale: input.locale,
    path: serviceSearchPath(input.locationId, input.locale, input.serviceId),
    title: input.title,
    body: [
      input.kind.replaceAll("_", " "),
      input.pricing,
      priceDisplay,
      input.categoryName ?? "",
      input.locationName,
      input.bookable && input.durationMin !== null ? `${input.durationMin} min` : "",
    ]
      .filter((entry) => entry.length > 0)
      .join(" "),
    locationId: input.locationId,
    active: input.active,
    visible: input.visible,
  };
}

export interface DocumentSearchVersionMeta {
  readonly number: number;
  readonly filename: string;
  readonly state: string;
}

export interface DocumentSearchProjectionInput {
  readonly itemId: string;
  readonly checklistId: string;
  readonly contactId: string;
  readonly label: string;
  readonly required: boolean;
  readonly itemState: string;
  readonly checklistState: string;
  readonly versions: readonly DocumentSearchVersionMeta[];
  readonly locale: string;
  readonly channel: "staff" | "portal";
}

export function documentSearchSubject(itemId: string): string {
  return `document:${itemId}`;
}

export function documentSearchPath(checklistId: string, channel: "staff" | "portal"): string {
  return channel === "portal"
    ? "/portal/documents"
    : `/admin/documents?checklist=${encodeURIComponent(checklistId)}`;
}

export function buildDocumentSearchProjection(
  input: DocumentSearchProjectionInput,
): Record<string, unknown> {
  const title = input.label.trim().length > 0 ? input.label.trim() : "Document request";
  const body = [
    "document request",
    input.required ? "required" : "optional",
    input.itemState,
    input.checklistState,
    ...input.versions.map(
      (version) => `version ${version.number} ${version.filename} ${version.state}`,
    ),
  ].join(" ");
  return {
    kind: "document",
    resourceType: "document",
    resourceId: input.itemId,
    itemId: input.itemId,
    checklistId: input.checklistId,
    contactId: input.contactId,
    subject: documentSearchSubject(input.itemId),
    locale: input.locale,
    path: documentSearchPath(input.checklistId, input.channel),
    title,
    body,
    required: input.required,
    itemState: input.itemState,
    checklistState: input.checklistState,
    versionCount: input.versions.length,
    channel: input.channel,
  };
}

export interface SearchTreeDocument {
  readonly pageKey: string;
  readonly locale: string;
  readonly path: string;
  readonly tree: unknown;
}

export function tokenizeSearchQuery(query: string): string[] {
  const tokens = query
    .toLowerCase()
    .trim()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0);
  return [...new Set(tokens)].slice(0, 8);
}

export function studioRootTitle(tree: unknown, fallback: string): string {
  if (tree === null || typeof tree !== "object") return fallback;
  const root = (tree as Record<string, unknown>).root;
  if (root === null || typeof root !== "object") return fallback;
  const props = (root as Record<string, unknown>).props;
  if (props === null || typeof props !== "object") return fallback;
  const title = (props as Record<string, unknown>).title;
  return typeof title === "string" && title.trim().length > 0 ? title.trim() : fallback;
}

export function studioTreeSearchText(tree: unknown): string {
  const values: string[] = [];
  const ignoredKeys = new Set([
    "id",
    "type",
    "schemaVersion",
    "assetVersionId",
    "variantId",
    "blobKey",
    "digest",
  ]);
  const visit = (value: unknown, key?: string): void => {
    if (typeof value === "string") {
      if (key !== undefined && !ignoredKeys.has(key) && value.trim().length > 0) {
        values.push(value.trim());
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (value !== null && typeof value === "object") {
      for (const [nestedKey, nested] of Object.entries(value as Record<string, unknown>)) {
        visit(nested, nestedKey);
      }
    }
  };
  visit(tree);
  return [...new Set(values)].join(" ");
}

export function buildPublicSearchProjection(document: SearchTreeDocument): SearchProjectionSource {
  const title = studioRootTitle(document.tree, document.pageKey);
  const bodyText = studioTreeSearchText(document.tree);
  return {
    subject: document.pageKey,
    locale: document.locale,
    path: document.path,
    title,
    body: bodyText.length > 0 ? bodyText : title,
    kind: "page",
  };
}

export function buildStaffSearchProjection(
  destination: SearchStaffDestination,
  locale: string,
): SearchProjectionSource {
  return {
    subject: destination.id,
    locale,
    path: destination.path,
    title: destination.title,
    body: `${destination.description} ${destination.keywords.join(" ")}`,
    kind: "destination",
    ability: destination.ability,
  };
}

export function scoreSearchProjection(
  tokens: readonly string[],
  input: { readonly title: string; readonly body: string },
): number {
  if (tokens.length === 0) return 0;
  const titleLower = input.title.toLowerCase();
  const bodyLower = input.body.toLowerCase();
  let score = 0;
  for (const token of tokens) {
    const inTitle = titleLower.includes(token);
    const inBody = bodyLower.includes(token);
    if (!inTitle && !inBody) return 0;
    if (inTitle) score += 20;
    if (inBody) score += 5;
  }
  const phrase = tokens.join(" ");
  if (titleLower.includes(phrase)) score += 100;
  else if (bodyLower.includes(phrase)) score += 20;
  return score;
}

export function matchedSearchTerms(tokens: readonly string[], text: string): string[] {
  const lower = text.toLowerCase();
  return tokens.filter((token) => lower.includes(token));
}

export function buildSearchSnippet(
  tokens: readonly string[],
  input: { readonly title: string; readonly body: string },
  maxLength = 180,
): string {
  const source = input.body.trim().length > 0 ? input.body.trim() : input.title.trim();
  if (source.length <= maxLength) return source;
  const lower = source.toLowerCase();
  let firstIndex = -1;
  for (const token of tokens) {
    const index = lower.indexOf(token);
    if (index >= 0 && (firstIndex === -1 || index < firstIndex)) firstIndex = index;
  }
  const start = firstIndex >= 0 ? Math.max(0, firstIndex - 40) : 0;
  const sliced = source.slice(start, start + maxLength);
  return `${start > 0 ? "…" : ""}${sliced}${start + maxLength < source.length ? "…" : ""}`;
}
