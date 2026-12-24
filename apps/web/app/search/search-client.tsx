"use client";

import { Search as SearchIcon, X } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { NativeSelect } from "@/ui/native-select";
import { PageHeader } from "@/ui/page-header";
import {
  type PendingShellSearch,
  subscribeShellSearch,
  takePendingShellSearch,
} from "@/ui/search-handoff";
import { buildSearchUrl } from "@/ui/search-url";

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

interface SubmittedSearch {
  readonly query: string;
  readonly locale: string;
  readonly scope: SearchScope;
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
        <mark
          key={key}
          className="rounded-sm bg-warning-subtle px-0.5 text-warning-subtle-foreground"
        >
          {part}
        </mark>
      ) : (
        <span key={key}>{part}</span>
      ),
    );
  }
  return <>{nodes}</>;
}

function updateSearchUrl(query: string, locale: string, scope: SearchScope): void {
  window.history.replaceState(null, "", buildSearchUrl({ query, locale, scope }));
}

export function SearchClient({ initialQuery, initialLocale, initialScope }: SearchClientProps) {
  const [queryText, setQueryText] = useState(initialQuery);
  const [locale, setLocale] = useState(initialLocale);
  const [scope, setScope] = useState<SearchScope>(initialScope);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [submitted, setSubmitted] = useState<SubmittedSearch>({
    query: initialQuery,
    locale: initialLocale,
    scope: initialScope,
  });
  const [submittedTerms, setSubmittedTerms] = useState<string[]>([]);
  const [pendingHandoff] = useState<PendingShellSearch | null>(() => takePendingShellSearch());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const requestSeq = useRef(0);
  const appliedInitial = useRef<string | null>(null);

  const executeSearch = useCallback(
    async (request: SearchRequest, options?: { readonly supersede?: boolean }) => {
      const query = request.query.trim();
      const normalizedLocale = request.locale.trim() || "en";
      if (query.length === 0) {
        setError("Enter a search term.");
        return;
      }
      if (busyRef.current && !options?.supersede) return;
      busyRef.current = true;
      setBusy(true);
      setError("");
      const seq = ++requestSeq.current;
      if (!request.append) {
        setSubmitted({ query, locale: normalizedLocale, scope: request.scope });
      }
      try {
        const params = new URLSearchParams({
          q: query,
          locale: normalizedLocale,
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
        if (seq === requestSeq.current) {
          busyRef.current = false;
          setBusy(false);
        }
      }
    },
    [],
  );

  const applyShellSearch = useCallback(
    (pending: PendingShellSearch) => {
      const query = pending.query.trim();
      setQueryText(pending.query);
      setLocale(pending.locale);
      setScope(pending.scope);
      setError("");
      if (pending.scope !== "public") {
        updateSearchUrl("", pending.locale, pending.scope);
      }
      if (query.length === 0) {
        requestSeq.current += 1;
        busyRef.current = false;
        setBusy(false);
        setResult(null);
        setSubmitted({
          query: "",
          locale: pending.locale.trim() || "en",
          scope: pending.scope,
        });
        setSubmittedTerms([]);
        return;
      }
      void executeSearch(
        { query, locale: pending.locale, scope: pending.scope },
        { supersede: true },
      );
    },
    [executeSearch],
  );

  useEffect(() => subscribeShellSearch(applyShellSearch), [applyShellSearch]);

  useEffect(() => {
    const hasInitialQuery = initialQuery.trim().length > 0;
    const effectiveQuery = hasInitialQuery ? initialQuery : (pendingHandoff?.query ?? "");
    const effectiveLocale = hasInitialQuery
      ? initialLocale
      : (pendingHandoff?.locale ?? initialLocale);
    const effectiveScope = hasInitialQuery ? initialScope : (pendingHandoff?.scope ?? initialScope);
    const initialKey = JSON.stringify([
      effectiveQuery,
      effectiveLocale,
      effectiveScope,
      pendingHandoff !== null,
    ]);
    if (appliedInitial.current === initialKey) return;
    appliedInitial.current = initialKey;
    setQueryText(effectiveQuery);
    setLocale(effectiveLocale);
    setScope(effectiveScope);
    if (effectiveScope !== "public" && effectiveQuery.trim().length > 0) {
      // Private/staff queries stay out of the address bar and history after hydration.
      if (pendingHandoff) {
        updateSearchUrl("", effectiveLocale, effectiveScope);
      } else {
        updateSearchUrl("", initialLocale, initialScope);
      }
    }
    if (effectiveQuery.trim().length > 0) {
      void executeSearch({
        query: effectiveQuery,
        locale: effectiveLocale,
        scope: effectiveScope,
      });
    } else {
      requestSeq.current += 1;
      busyRef.current = false;
      setBusy(false);
      setResult(null);
      setSubmittedTerms([]);
      setError("");
    }
  }, [initialQuery, initialLocale, initialScope, pendingHandoff, executeSearch]);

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
    busyRef.current = false;
    setBusy(false);
    setQueryText("");
    setResult(null);
    setSubmitted({ query: "", locale: locale.trim() || "en", scope });
    setSubmittedTerms([]);
    setError("");
    window.history.replaceState(null, "", "/search");
  }

  const activeTerms = result
    ? [...new Set([...submittedTerms, ...result.items.flatMap((item) => item.matchedTerms)])]
    : [];

  return (
    <>
      <PageHeader
        title="Search"
        description={
          <>
            Scoped filters, highlighted accessible snippets and zero-result alternatives for
            published pages and visible services (public), scoped contacts and permitted document
            metadata (staff), or only your own permitted document metadata (portal). Edits and
            publications are indexed in the background; recently published changes may take a moment
            to appear in search results. Portal search never expands into staff records. Zero-result
            searches are counted only when you opt in to analytics in{" "}
            <Link href="/preferences" className="underline underline-offset-4">
              privacy preferences
            </Link>
            . Those counts keep no search terms, and withdrawing opt-in stops counting immediately.
          </>
        }
        actions={
          <>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline underline-offset-4"
            >
              Back to home
            </Link>
            <Link
              href="/account"
              className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline underline-offset-4"
            >
              Account
            </Link>
            <Link
              href="/portal/documents"
              className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline underline-offset-4"
            >
              Portal documents
            </Link>
          </>
        }
      />

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Search workspace and website</CardTitle>
          <CardDescription>
            Choose a scope before searching. Public keeps the term in the URL; staff and portal
            searches never write the term into the URL.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="m-0 grid gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_8rem_16rem] lg:items-start"
            aria-busy={busy}
            onSubmit={(event) => {
              event.preventDefault();
              submitSearch();
            }}
          >
            <Field label="Search term" htmlFor="search-q">
              <Input
                id="search-q"
                type="search"
                value={queryText}
                onChange={(event) => setQueryText(event.target.value)}
              />
            </Field>
            <Field label="Locale" htmlFor="search-locale" hint="BCP 47 tag, for example en or fr">
              <Input
                id="search-locale"
                type="text"
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
              />
            </Field>
            <Field label="Scope" htmlFor="search-scope">
              <NativeSelect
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
              </NativeSelect>
            </Field>
            <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3">
              <Button type="submit" disabled={busy}>
                <SearchIcon aria-hidden="true" className="size-4" />
                {busy ? "Searching…" : "Search"}
              </Button>
              <Button type="button" variant="outline" onClick={clearSearch}>
                <X aria-hidden="true" className="size-4" />
                Clear
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {error ? (
        <Alert variant="destructive" className="mt-6">
          <AlertTitle>Search could not be completed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {result ? (
        <section aria-labelledby="results-heading" className="mt-8 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="results-heading" className="m-0 text-lg font-semibold tracking-tight">
              Results
            </h2>
            <Badge variant="outline">
              {result.items.length} shown · {submitted.scope} scope · {submitted.locale}
            </Badge>
          </div>
          {result.items.length === 0 ? (
            <div role="status">
              <EmptyState
                icon={SearchIcon}
                title="No results found"
                description={`No results found for “${submitted.query}” in ${submitted.scope} scope (${submitted.locale}).`}
              />
              {result.suggestions.length > 0 ? (
                <Card className="mt-4">
                  <CardHeader>
                    <CardTitle>Try one of these permitted suggestions</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="m-0 grid list-disc gap-1 pl-5 text-sm">
                      {result.suggestions.map((suggestion) => (
                        <li key={suggestion}>{suggestion}</li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              ) : null}
              {result.alternatives.length > 0 ? (
                <Card className="mt-4">
                  <CardHeader>
                    <CardTitle>Available alternatives</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="m-0 grid list-none gap-1 p-0 text-sm">
                      {result.alternatives.map((alternative) => (
                        <li key={`${alternative.kind}-${alternative.path}`}>
                          <Link
                            href={alternative.path}
                            className="inline-flex min-h-11 items-center underline underline-offset-4"
                          >
                            {alternative.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              ) : null}
            </div>
          ) : (
            <ul className="m-0 grid list-none gap-3 p-0">
              {result.items.map((item) => (
                <li key={`${item.audience}-${item.locale}-${item.subject}-${item.path}`}>
                  <article className="rounded-xl border border-border bg-surface p-4 text-surface-foreground">
                    <h3 className="m-0 text-base font-semibold leading-snug">
                      <Link
                        href={item.path}
                        className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
                      >
                        <HighlightedText text={item.title} terms={activeTerms} />
                      </Link>
                    </h3>
                    <p className="my-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-mono">{item.path}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.locale}</span>
                      <span aria-hidden="true">·</span>
                      <Badge variant="outline">{item.audience}</Badge>
                    </p>
                    <p className="my-0 text-sm leading-relaxed">
                      <HighlightedText text={item.snippet} terms={activeTerms} />
                    </p>
                  </article>
                </li>
              ))}
            </ul>
          )}
          {result.next ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void executeSearch({
                  query: submitted.query,
                  locale: submitted.locale,
                  scope: submitted.scope,
                  cursor: result.next ?? undefined,
                  append: true,
                })
              }
            >
              {busy ? "Loading…" : "Load more results"}
            </Button>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
