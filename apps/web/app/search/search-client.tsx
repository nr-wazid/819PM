"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

interface SearchItem {
  subject: string;
  audience: "public" | "staff" | "portal";
  locale: string;
  path: string;
  title: string;
  snippet: string;
  matchedTerms: string[];
}

interface SearchAlternative {
  label: string;
  path: string;
  kind: "page" | "destination" | "contact" | "service" | "document";
}

interface SearchResult {
  items: SearchItem[];
  next: string | null;
  suggestions: string[];
  alternatives: SearchAlternative[];
}

export type SearchScope = "public" | "staff" | "portal";

export interface SearchClientProps {
  readonly initialQuery: string;
  readonly initialLocale: string;
  readonly initialScope: SearchScope;
}

interface SearchRequest {
  readonly query: string;
  readonly locale: string;
  readonly scope: SearchScope;
  readonly cursor?: string;
  readonly append?: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightedText({ text, terms }: { text: string; terms: readonly string[] }) {
  const valid = terms.filter((term) => term.length > 0);
  if (valid.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(${valid.map(escapeRegExp).join("|")})`, "gi");
  const parts = text.split(pattern);
  const seen = new Map<string, number>();
  const nodes: ReactNode[] = [];
  for (const part of parts) {
    const occurrence = (seen.get(part) ?? 0) + 1;
    seen.set(part, occurrence);
    const key = `part-${part}-${occurrence}`;
    nodes.push(
      valid.some((term) => term.toLowerCase() === part.toLowerCase()) ? (
        <mark key={key}>{part}</mark>
      ) : (
        <span key={key}>{part}</span>
      ),
    );
  }
  return <>{nodes}</>;
}

function updateSearchUrl(query: string, locale: string, scope: SearchScope): void {
  const params = new URLSearchParams();
  const trimmedQuery = query.trim();
  if (trimmedQuery.length > 0) params.set("q", trimmedQuery);
  const normalizedLocale = locale.trim() || "en";
  if (normalizedLocale !== "en") params.set("locale", normalizedLocale);
  if (scope !== "public") params.set("scope", scope);
  const next = params.toString();
  window.history.replaceState(null, "", next.length > 0 ? `/search?${next}` : "/search");
}

export function SearchClient({ initialQuery, initialLocale, initialScope }: SearchClientProps) {
  const [queryText, setQueryText] = useState(initialQuery);
  const [locale, setLocale] = useState(initialLocale);
  const [scope, setScope] = useState<SearchScope>(initialScope);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [submittedTerms, setSubmittedTerms] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const requestSeq = useRef(0);
  const appliedInitial = useRef<string | null>(null);

  const executeSearch = useCallback(async (request: SearchRequest) => {
    const query = request.query.trim();
    if (query.length === 0) {
      setError("Enter a search term.");
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    const seq = ++requestSeq.current;
    try {
      const params = new URLSearchParams({
        q: query,
        locale: request.locale.trim(),
        scope: request.scope,
        limit: "10",
      });
      if (request.cursor) params.set("cursor", request.cursor);
      const response = await fetch(`/api/v1/search?${params.toString()}`, {
        credentials: "same-origin",
      });
      if (seq !== requestSeq.current) return;
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Search could not be completed.");
        return;
      }
      const data = (await response.json()) as SearchResult;
      if (seq !== requestSeq.current) return;
      const terms = query
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((term) => term.length > 0);
      setSubmittedTerms(terms);
      if (request.append) {
        setResult((current) =>
          current ? { ...data, items: [...current.items, ...data.items] } : data,
        );
      } else {
        setResult(data);
      }
    } catch {
      if (seq === requestSeq.current) {
        setError("Search could not be completed. Check the connection and try again.");
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const initialKey = JSON.stringify([initialQuery, initialLocale, initialScope]);
    if (appliedInitial.current === initialKey) return;
    appliedInitial.current = initialKey;
    setQueryText(initialQuery);
    setLocale(initialLocale);
    setScope(initialScope);
    if (initialQuery.trim().length > 0) {
      void executeSearch({
        query: initialQuery,
        locale: initialLocale,
        scope: initialScope,
      });
    } else {
      requestSeq.current += 1;
      setResult(null);
      setSubmittedTerms([]);
      setError("");
    }
  }, [initialQuery, initialLocale, initialScope, executeSearch]);

  function submitSearch() {
    if (queryText.trim().length === 0) {
      setError("Enter a search term.");
      return;
    }
    updateSearchUrl(queryText, locale, scope);
    void executeSearch({ query: queryText, locale, scope });
  }

  function clearSearch() {
    requestSeq.current += 1;
    setQueryText("");
    setResult(null);
    setSubmittedTerms([]);
    setError("");
    window.history.replaceState(null, "", "/search");
  }

  const activeTerms = result
    ? [...new Set([...submittedTerms, ...result.items.flatMap((item) => item.matchedTerms)])]
    : [];

  return (
    <>
      <h1>Search</h1>
      <p>
        Scoped filters, highlighted accessible snippets and zero-result alternatives for published
        pages and visible services (public), scoped contacts and permitted document metadata
        (staff), or only your own permitted document metadata (portal). <a href="/">Back to home</a>{" "}
        · <a href="/account">Account</a> · <a href="/portal/documents">Portal documents</a>
      </p>
      <p>
        Edits and publications are indexed in the background; recently published changes may take a
        moment to appear in search results. Portal search never expands into staff records.
      </p>
      <p>
        Zero-result searches are counted only when you opt in to analytics in{" "}
        <a href="/preferences">privacy preferences</a>. Those counts keep no search terms, and
        withdrawing opt-in stops counting immediately.
      </p>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitSearch();
        }}
      >
        <label htmlFor="search-q">Search term</label>
        <input
          id="search-q"
          type="search"
          value={queryText}
          onChange={(event) => setQueryText(event.target.value)}
        />
        <label htmlFor="search-locale">Locale</label>
        <input
          id="search-locale"
          type="text"
          value={locale}
          onChange={(event) => setLocale(event.target.value)}
        />
        <label htmlFor="search-scope">Scope</label>
        <select
          id="search-scope"
          value={scope}
          onChange={(event) => {
            const value = event.target.value;
            setScope(value === "staff" ? "staff" : value === "portal" ? "portal" : "public");
          }}
        >
          <option value="public">Public published pages and services</option>
          <option value="staff">Staff destinations, scoped contacts and documents</option>
          <option value="portal">Portal documents (my permitted records only)</option>
        </select>{" "}
        <button type="submit" disabled={busy}>
          Search
        </button>{" "}
        <button type="button" className="secondary" onClick={clearSearch}>
          Clear
        </button>
      </form>

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {result ? (
        <section aria-labelledby="results-heading">
          <h2 id="results-heading">Results</h2>
          {result.items.length === 0 ? (
            <div role="status">
              <p>
                No results found for “{queryText}” in {scope} scope ({locale}).
              </p>
              {result.suggestions.length > 0 ? (
                <div>
                  <p>Try one of these permitted suggestions:</p>
                  <ul>
                    {result.suggestions.map((suggestion) => (
                      <li key={suggestion}>{suggestion}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {result.alternatives.length > 0 ? (
                <div>
                  <p>Available alternatives:</p>
                  <ul>
                    {result.alternatives.map((alternative) => (
                      <li key={`${alternative.kind}-${alternative.path}`}>
                        <a href={alternative.path}>{alternative.label}</a>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : (
            <ul>
              {result.items.map((item) => (
                <li key={`${item.audience}-${item.locale}-${item.subject}-${item.path}`}>
                  <article>
                    <h3>
                      <a href={item.path}>
                        <HighlightedText text={item.title} terms={activeTerms} />
                      </a>
                    </h3>
                    <p>
                      {item.path} · {item.locale} · {item.audience}
                    </p>
                    <p>
                      <HighlightedText text={item.snippet} terms={activeTerms} />
                    </p>
                  </article>
                </li>
              ))}
            </ul>
          )}
          {result.next ? (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                void executeSearch({
                  query: queryText,
                  locale,
                  scope,
                  cursor: result.next ?? undefined,
                  append: true,
                })
              }
            >
              Load more results
            </button>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
