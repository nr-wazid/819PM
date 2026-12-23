export type SeoPreviewProviderKey = "google" | "bing" | "facebook" | "x";
export type SeoPreviewProviderKind = "search" | "social";
export type SeoPreviewProviderState = "connected" | "revoked";

export interface SeoPreviewProviderDefinition {
  readonly key: SeoPreviewProviderKey;
  readonly kind: SeoPreviewProviderKind;
  readonly label: string;
  readonly maxTitle: number;
  readonly maxDescription: number;
}

export const SEO_PREVIEW_PROVIDERS: readonly SeoPreviewProviderDefinition[] = Object.freeze([
  {
    key: "google",
    kind: "search",
    label: "Google Search",
    maxTitle: 60,
    maxDescription: 160,
  },
  { key: "bing", kind: "search", label: "Bing Search", maxTitle: 65, maxDescription: 160 },
  {
    key: "facebook",
    kind: "social",
    label: "Facebook / Open Graph",
    maxTitle: 70,
    maxDescription: 200,
  },
  { key: "x", kind: "social", label: "X / Twitter Card", maxTitle: 70, maxDescription: 200 },
]);

export function getSeoPreviewProvider(key: string): SeoPreviewProviderDefinition | null {
  return SEO_PREVIEW_PROVIDERS.find((provider) => provider.key === key) ?? null;
}

export interface SeoPreviewText {
  readonly value: string;
  readonly truncated: boolean;
}

export function truncateSeoPreviewText(value: string, maxLength: number): SeoPreviewText {
  if (value.length <= maxLength) return { value, truncated: false };
  if (maxLength <= 1) return { value: "…".slice(0, maxLength), truncated: true };
  return { value: `${value.slice(0, maxLength - 1)}…`, truncated: true };
}

export interface SeoPreviewContentInput {
  readonly title: string;
  readonly description: string;
  readonly canonical: string;
  readonly siteName: string | null;
  readonly imageUrl: string | null;
  readonly imageAlt: string | null;
  readonly hasRichResult: boolean;
}

export interface SeoSearchPreview {
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly displayUrl: string;
  readonly siteName: string | null;
  readonly truncatedTitle: boolean;
  readonly truncatedDescription: boolean;
}

export interface SeoSocialPreview {
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly siteName: string | null;
  readonly card: "summary" | "summary_large_image";
  readonly imageUrl: string | null;
  readonly imageAlt: string | null;
  readonly truncatedTitle: boolean;
  readonly truncatedDescription: boolean;
}

export interface SeoProviderPreview {
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly imageUrl: string | null;
  readonly imageAlt: string | null;
  readonly card: "summary" | "summary_large_image" | null;
  readonly richResult: boolean;
  readonly truncatedTitle: boolean;
  readonly truncatedDescription: boolean;
  readonly maxTitle: number;
  readonly maxDescription: number;
}

function displayUrlFor(canonical: string): string {
  try {
    const url = new URL(canonical);
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    return `${url.hostname}${path}`;
  } catch {
    return canonical;
  }
}

export function buildSeoLocalSearchPreview(input: SeoPreviewContentInput): SeoSearchPreview {
  const title = truncateSeoPreviewText(input.title, 60);
  const description = truncateSeoPreviewText(input.description, 160);
  return {
    title: title.value,
    description: description.value,
    url: input.canonical,
    displayUrl: displayUrlFor(input.canonical),
    siteName: input.siteName,
    truncatedTitle: title.truncated,
    truncatedDescription: description.truncated,
  };
}

export function buildSeoLocalSocialPreview(input: SeoPreviewContentInput): SeoSocialPreview {
  const title = truncateSeoPreviewText(input.title, 70);
  const description = truncateSeoPreviewText(input.description, 200);
  return {
    title: title.value,
    description: description.value,
    url: input.canonical,
    siteName: input.siteName,
    card: input.imageUrl !== null ? "summary_large_image" : "summary",
    imageUrl: input.imageUrl,
    imageAlt: input.imageAlt,
    truncatedTitle: title.truncated,
    truncatedDescription: description.truncated,
  };
}

export function buildSeoProviderPreview(
  definition: SeoPreviewProviderDefinition,
  input: SeoPreviewContentInput,
): SeoProviderPreview {
  const title = truncateSeoPreviewText(input.title, definition.maxTitle);
  const description = truncateSeoPreviewText(input.description, definition.maxDescription);
  return {
    title: title.value,
    description: description.value,
    url: input.canonical,
    imageUrl: definition.kind === "social" ? input.imageUrl : null,
    imageAlt: definition.kind === "social" ? input.imageAlt : null,
    card:
      definition.kind === "social"
        ? input.imageUrl !== null
          ? "summary_large_image"
          : "summary"
        : null,
    richResult: definition.kind === "search" ? input.hasRichResult : false,
    truncatedTitle: title.truncated,
    truncatedDescription: description.truncated,
    maxTitle: definition.maxTitle,
    maxDescription: definition.maxDescription,
  };
}
