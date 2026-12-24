export type SearchScope = "public" | "staff" | "portal";

export interface SearchUrlInput {
  readonly query: string;
  readonly locale: string;
  readonly scope: SearchScope;
}

/**
 * Public searches may keep their query in the URL for shareable deep links.
 * Staff and portal searches never write the query term into the URL.
 */
export function buildSearchUrl({ query, locale, scope }: SearchUrlInput): string {
  const params = new URLSearchParams();
  if (scope === "public") {
    const trimmedQuery = query.trim();
    if (trimmedQuery.length > 0) params.set("q", trimmedQuery);
  }
  const normalizedLocale = locale.trim() || "en";
  if (normalizedLocale !== "en") params.set("locale", normalizedLocale);
  if (scope !== "public") params.set("scope", scope);
  const next = params.toString();
  return next.length > 0 ? `/search?${next}` : "/search";
}
