import { SearchClient, type SearchScope } from "./search-client";

type SearchParamsRecord = Record<string, string | string[] | undefined>;

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function parseScope(value: string): SearchScope {
  return value === "staff" || value === "portal" ? value : "public";
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  const params = await searchParams;
  const initialQuery = firstParam(params.q);
  const initialLocale = firstParam(params.locale).trim() || "en";
  const initialScope = parseScope(firstParam(params.scope));
  return (
    <SearchClient
      initialQuery={initialQuery}
      initialLocale={initialLocale}
      initialScope={initialScope}
    />
  );
}
