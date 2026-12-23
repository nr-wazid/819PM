"use client";

import { useCallback, useEffect, useState } from "react";

interface SeoIssue {
  code: string;
  severity: "error" | "warning";
  field: string | null;
  message: string;
}

interface SeoEntry {
  subject: string;
  locale: string;
  title: string;
  description: string;
  canonical: string | null;
  socialImageAssetVersionId: string | null;
  indexable: boolean;
  schema: Record<string, unknown>;
  source: "override" | "inherited" | "default";
  inheritedFromLocale: string | null;
  issues: SeoIssue[];
}

interface SeoGroup {
  subject: string;
  locales: string[];
  issues: SeoIssue[];
}

interface Diagnostics {
  releaseId: string | null;
  generation: number;
  latestScanId: string | null;
  latestCheckedAt: number | null;
  entries: Array<{
    url: string;
    result: string;
    detail: Record<string, unknown> | null;
  }>;
}

interface LinkFinding {
  sourceUrl: string;
  sourcePageKey: string;
  sourceKind: "page" | "menu";
  nodeIds: string[];
  linkKind: "internal" | "external";
  target: string;
  resolvedPath: string | null;
  result: string;
  detail: Record<string, unknown> | null;
}

interface LinkIssueTarget {
  target: string;
  resolvedPath: string | null;
  result: string;
  detail: Record<string, unknown> | null;
  referringPages: Array<{
    sourceUrl: string;
    sourcePageKey: string;
    sourceKind: "page" | "menu";
    nodeIds: string[];
    linkKind: "internal" | "external";
    result: string;
    detail: Record<string, unknown> | null;
  }>;
}

interface LinksReport {
  releaseId: string | null;
  generation: number;
  latestScanId: string | null;
  latestCheckedAt: number | null;
  findings: LinkFinding[];
  issueTargets: LinkIssueTarget[];
  summary: {
    totalLinks: number;
    ok: number;
    redirected: number;
    brokenInternal: number;
    brokenExternal: number;
    unreachableExternal: number;
    unapprovedExternal: number;
    unsafeTarget: number;
    notChecked: number;
  };
}

interface DestinationsState {
  origins: string[];
  maxExternalChecks: number;
}

interface PreviewProvider {
  key: "google" | "bing" | "facebook" | "x";
  kind: "search" | "social";
  label: string;
  state: "connected" | "revoked";
  revision: number;
  updatedAt: number | null;
}

interface ProviderPreviewResult extends PreviewProvider {
  preview: {
    title: string;
    description: string;
    url: string;
    imageUrl: string | null;
    imageAlt: string | null;
    card: "summary" | "summary_large_image" | null;
    richResult: boolean;
    truncatedTitle: boolean;
    truncatedDescription: boolean;
    maxTitle: number;
    maxDescription: number;
  } | null;
  reason: "provider_revoked" | null;
}

interface Previews {
  subject: string;
  locale: string;
  releaseId: string | null;
  generation: number;
  resolved: SeoEntry;
  socialImage: {
    status: "ready" | "missing" | "invalid" | "unavailable" | "stale";
    assetId: string | null;
    assetVersionId: string | null;
    url: string | null;
    width: number | null;
    height: number | null;
    contentType: string | null;
    alt: string | null;
    issues: SeoIssue[];
  };
  local: {
    search: {
      title: string;
      description: string;
      url: string;
      displayUrl: string;
      siteName: string | null;
      truncatedTitle: boolean;
      truncatedDescription: boolean;
    };
    social: {
      title: string;
      description: string;
      url: string;
      siteName: string | null;
      card: "summary" | "summary_large_image";
      imageUrl: string | null;
      imageAlt: string | null;
      truncatedTitle: boolean;
      truncatedDescription: boolean;
    };
  };
  providers: ProviderPreviewResult[];
  diagnostics: { issues: SeoIssue[] };
}

function safeTargetHref(target: string): string | null {
  return target.startsWith("/") || /^https?:\/\//i.test(target) ? target : null;
}

function sourceHref(sourceUrl: string, sourceKind: "page" | "menu"): string {
  if (sourceKind === "menu") return "/admin/navigation";
  const separator = sourceUrl.indexOf(":");
  if (separator <= 0) return "/api/v1/public/site/page";
  const locale = sourceUrl.slice(0, separator);
  const path = sourceUrl.slice(separator + 1);
  return `/api/v1/public/site/page?locale=${encodeURIComponent(locale)}&path=${encodeURIComponent(path)}`;
}

function entryKey(entry: { subject: string; locale: string }): string {
  return `${entry.subject}\u0000${entry.locale}`;
}

export default function SeoAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [entries, setEntries] = useState<SeoEntry[]>([]);
  const [groups, setGroups] = useState<SeoGroup[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [subject, setSubject] = useState("home");
  const [locale, setLocale] = useState("en");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [canonical, setCanonical] = useState("");
  const [indexable, setIndexable] = useState(true);
  const [schemaText, setSchemaText] = useState("{}");
  const [issues, setIssues] = useState<SeoIssue[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [destinations, setDestinations] = useState<DestinationsState | null>(null);
  const [originsText, setOriginsText] = useState("");
  const [links, setLinks] = useState<LinksReport | null>(null);
  const [providers, setProviders] = useState<PreviewProvider[]>([]);
  const [previews, setPreviews] = useState<Previews | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const loadPreviews = useCallback(async (targetSubject: string, targetLocale: string) => {
    const params = new URLSearchParams({ subject: targetSubject, locale: targetLocale });
    const response = await fetch(`/api/v1/seo/previews?${params.toString()}`, {
      credentials: "same-origin",
    });
    if (!response.ok) {
      setPreviews(null);
      return;
    }
    setPreviews((await response.json()) as Previews);
  }, []);

  const applyEntry = useCallback(
    (entry: SeoEntry) => {
      setSelectedKey(entryKey(entry));
      setSubject(entry.subject);
      setLocale(entry.locale);
      setTitle(entry.title);
      setDescription(entry.description);
      setCanonical(entry.canonical ?? "");
      setIndexable(entry.indexable);
      setSchemaText(JSON.stringify(entry.schema, null, 2));
      setIssues(entry.issues);
      void loadPreviews(entry.subject, entry.locale);
    },
    [loadPreviews],
  );

  const loadOverview = useCallback(
    async (preferred?: { subject: string; locale: string }) => {
      const response = await fetch("/api/v1/seo/meta", { credentials: "same-origin" });
      if (!response.ok) {
        if (response.status === 403) {
          setError("You do not have access to edit SEO metadata.");
          return;
        }
        setError("SEO metadata could not be loaded.");
        return;
      }
      const data = (await response.json()) as { entries: SeoEntry[]; groups: SeoGroup[] };
      setEntries(data.entries);
      setGroups(data.groups);
      let target: SeoEntry | undefined;
      if (preferred) {
        target = data.entries.find(
          (entry) => entry.subject === preferred.subject && entry.locale === preferred.locale,
        );
      }
      if (!target && typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const querySubject = params.get("subject");
        const queryLocale = params.get("locale");
        if (querySubject) {
          target = data.entries.find(
            (entry) =>
              entry.subject === querySubject && (!queryLocale || entry.locale === queryLocale),
          );
        }
      }
      if (!target) target = data.entries[0];
      if (target) applyEntry(target);
    },
    [applyEntry],
  );

  const loadDiagnostics = useCallback(async () => {
    const response = await fetch("/api/v1/seo/diagnostics", { credentials: "same-origin" });
    if (!response.ok) return;
    setDiagnostics((await response.json()) as Diagnostics);
  }, []);

  const loadDestinations = useCallback(async () => {
    const response = await fetch("/api/v1/seo/destinations", { credentials: "same-origin" });
    if (!response.ok) return;
    const data = (await response.json()) as DestinationsState;
    setDestinations(data);
    setOriginsText(data.origins.join("\n"));
  }, []);

  const loadLinks = useCallback(async () => {
    const response = await fetch("/api/v1/seo/links", { credentials: "same-origin" });
    if (!response.ok) return;
    setLinks((await response.json()) as LinksReport);
  }, []);

  const loadProviders = useCallback(async () => {
    const response = await fetch("/api/v1/seo/providers", { credentials: "same-origin" });
    if (!response.ok) return;
    const data = (await response.json()) as { providers: PreviewProvider[] };
    setProviders(data.providers);
  }, []);

  const load = useCallback(async () => {
    try {
      const sessionResponse = await fetch("/api/auth/get-session", {
        credentials: "same-origin",
      });
      const session = (await sessionResponse.json().catch(() => null)) as {
        user?: { email?: string };
      } | null;
      if (!session?.user) {
        window.location.assign("/sign-in");
        return;
      }
      setEmail(session.user.email ?? "");
      await Promise.all([
        loadOverview(),
        loadDiagnostics(),
        loadDestinations(),
        loadLinks(),
        loadProviders(),
      ]);
    } catch {
      setError("SEO data could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [loadOverview, loadDiagnostics, loadDestinations, loadLinks, loadProviders]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveMeta() {
    if (busy) return;
    let parsedSchema: Record<string, unknown>;
    try {
      const parsed = JSON.parse(schemaText) as unknown;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        setError("Structured data must be a JSON object.");
        return;
      }
      parsedSchema = parsed as Record<string, unknown>;
    } catch {
      setError("Structured data must be valid JSON.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/seo/${encodeURIComponent(subject.trim())}/${encodeURIComponent(locale.trim())}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            title: title.trim(),
            description: description.trim(),
            canonical: canonical.trim().length === 0 ? null : canonical.trim(),
            indexable,
            schema: parsedSchema,
          }),
        },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "SEO metadata could not be saved.");
        return;
      }
      const result = (await response.json()) as { issues: SeoIssue[] };
      setIssues(result.issues);
      setMessage(
        `Saved SEO metadata for ${subject} (${locale}); ${result.issues.length} issue(s) reported.`,
      );
      await loadOverview({ subject, locale });
    } catch {
      setError("SEO metadata could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function requestScan() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/seo/scans", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Scan could not be requested.");
        return;
      }
      const data = (await response.json()) as { scanId: string; releaseId: string };
      setMessage(
        `Scan ${data.scanId} queued for release ${data.releaseId}. Diagnostics update after the worker processes it.`,
      );
      await loadDiagnostics();
    } catch {
      setError("Scan could not be requested. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function setProviderState(key: PreviewProvider["key"], state: PreviewProvider["state"]) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/seo/providers/${encodeURIComponent(key)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ state }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Preview provider could not be updated.");
        return;
      }
      const saved = (await response.json()) as { provider: PreviewProvider };
      setProviders((current) =>
        current.map((provider) =>
          provider.key === saved.provider.key ? saved.provider : provider,
        ),
      );
      setMessage(`Preview provider ${saved.provider.label} is ${saved.provider.state}.`);
      await loadPreviews(subject, locale);
    } catch {
      setError("Preview provider could not be updated. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveOrigins() {
    if (busy) return;
    const origins = originsText
      .split(/[\n,]+/)
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/seo/destinations", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ origins }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Approved destinations could not be saved.");
        return;
      }
      const saved = (await response.json()) as DestinationsState;
      setDestinations(saved);
      setOriginsText(saved.origins.join("\n"));
      setMessage(`Saved ${saved.origins.length} approved external destination(s).`);
      await loadLinks();
    } catch {
      setError("Approved destinations could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function editGroup(group: SeoGroup) {
    const target = entries.find(
      (entry) => entry.subject === group.subject && group.locales.includes(entry.locale),
    );
    if (target) applyEntry(target);
  }

  const selectedEntry = entries.find((entry) => entryKey(entry) === selectedKey) ?? null;

  return (
    <>
      <h1>Search and link previews</h1>
      {loading ? (
        <p role="status">
          Loading SEO metadata, previews, bounded external destinations and link findings…
        </p>
      ) : (
        <>
          <p>
            Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a> ·{" "}
            <a href="/admin/site">Website releases</a>
          </p>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          {message ? <p role="status">{message}</p> : null}

          <section aria-labelledby="issues-heading">
            <h2 id="issues-heading">Issues grouped by source page</h2>
            {groups.length === 0 ? (
              <p>No metadata issues across current pages.</p>
            ) : (
              <ul>
                {groups.map((group) => (
                  <li key={group.subject}>
                    <strong>{group.subject}</strong> ({group.locales.join(", ")}){" "}
                    <button type="button" className="secondary" onClick={() => editGroup(group)}>
                      Edit {group.subject}
                    </button>
                    <ul>
                      {group.issues.map((issue) => (
                        <li key={`${issue.code}-${issue.field ?? ""}-${issue.message}`}>
                          [{issue.severity}] {issue.code}
                          {issue.field ? ` (${issue.field})` : ""}: {issue.message}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="editor-heading">
            <h2 id="editor-heading">Metadata editor</h2>
            <ul>
              {entries.map((entry) => (
                <li key={entryKey(entry)}>
                  <a
                    href={`/admin/seo?subject=${encodeURIComponent(entry.subject)}&locale=${encodeURIComponent(entry.locale)}`}
                    onClick={(event) => {
                      event.preventDefault();
                      applyEntry(entry);
                    }}
                  >
                    {entry.subject} · {entry.locale}
                  </a>{" "}
                  ({entry.source}
                  {entry.inheritedFromLocale ? ` from ${entry.inheritedFromLocale}` : ""})
                </li>
              ))}
            </ul>
            {selectedEntry ? (
              <p>
                Resolved source: <strong>{selectedEntry.source}</strong>
                {selectedEntry.inheritedFromLocale
                  ? ` (inherits locale ${selectedEntry.inheritedFromLocale}; saving creates an override)`
                  : ""}
              </p>
            ) : null}
            <div>
              <label htmlFor="seo-subject">Subject</label>
              <input
                id="seo-subject"
                type="text"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              />
              <label htmlFor="seo-locale">Locale</label>
              <input
                id="seo-locale"
                type="text"
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
              />
              <label htmlFor="seo-title">Title</label>
              <input
                id="seo-title"
                type="text"
                maxLength={200}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
              <label htmlFor="seo-description">Description</label>
              <textarea
                id="seo-description"
                rows={3}
                maxLength={1000}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
              <label htmlFor="seo-canonical">Canonical URL or path (optional)</label>
              <input
                id="seo-canonical"
                type="text"
                value={canonical}
                onChange={(event) => setCanonical(event.target.value)}
              />
              <label htmlFor="seo-indexable">
                <input
                  id="seo-indexable"
                  type="checkbox"
                  checked={indexable}
                  onChange={(event) => setIndexable(event.target.checked)}
                />{" "}
                Indexable (include reachable public pages in sitemap)
              </label>
              <label htmlFor="seo-schema">
                Structured data JSON (LocalBusiness for branch subjects)
              </label>
              <textarea
                id="seo-schema"
                rows={8}
                value={schemaText}
                onChange={(event) => setSchemaText(event.target.value)}
              />
              <button type="button" disabled={busy} onClick={() => void saveMeta()}>
                Save metadata
              </button>
            </div>
            {issues.length > 0 ? (
              <ul>
                {issues.map((issue) => (
                  <li key={`${issue.code}-${issue.field ?? ""}-${issue.message}`}>
                    [{issue.severity}] {issue.code}: {issue.message}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No issues for the saved metadata.</p>
            )}
          </section>

          <section aria-labelledby="preview-heading">
            <h2 id="preview-heading">Search and link previews</h2>
            <div>
              <p>
                <strong>{title || "Untitled page"}</strong>
              </p>
              <p>{canonical || "/…"}</p>
              <p>{description || "No meta description yet."}</p>
              {selectedEntry?.socialImageAssetVersionId ? (
                <p>Social image asset version: {selectedEntry.socialImageAssetVersionId}</p>
              ) : null}
            </div>
            <p>
              Sitemap: <a href="/api/v1/public/seo/sitemap.xml">/api/v1/public/seo/sitemap.xml</a> ·
              Robots: <a href="/api/v1/public/seo/robots.txt">/api/v1/public/seo/robots.txt</a>
            </p>
            {previews ? (
              <div>
                <h3>Local preview diagnostics</h3>
                <p>
                  Social image: <strong>{previews.socialImage.status}</strong>
                  {previews.socialImage.url ? " · " : ""}
                  {previews.socialImage.url ? (
                    <a href={previews.socialImage.url}>{previews.socialImage.url}</a>
                  ) : null}
                  {previews.socialImage.width && previews.socialImage.height
                    ? ` (${previews.socialImage.width}×${previews.socialImage.height})`
                    : ""}
                </p>
                {previews.socialImage.issues.length > 0 ? (
                  <ul>
                    {previews.socialImage.issues.map((issue) => (
                      <li key={`${issue.code}-${issue.message}`}>
                        [{issue.severity}] {issue.code}: {issue.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <h3>Search snippet preview</h3>
                <p>
                  <small>{previews.local.search.displayUrl}</small>
                </p>
                <p>
                  <strong>{previews.local.search.title}</strong>
                </p>
                <p>{previews.local.search.description || "No meta description yet."}</p>
                <h3>Social card preview</h3>
                <p>
                  Card: <strong>{previews.local.social.card}</strong>
                </p>
                <p>
                  <strong>{previews.local.social.title}</strong>
                </p>
                <p>{previews.local.social.description || "No meta description yet."}</p>
                {previews.local.social.imageUrl ? (
                  <p>
                    Image:{" "}
                    <a href={previews.local.social.imageUrl}>{previews.local.social.imageUrl}</a>
                    {previews.local.social.imageAlt
                      ? ` (alt: ${previews.local.social.imageAlt})`
                      : ""}
                  </p>
                ) : (
                  <p>No ready social image; card uses summary without an image.</p>
                )}
                <h3>Local diagnostics</h3>
                {previews.diagnostics.issues.length > 0 ? (
                  <ul>
                    {previews.diagnostics.issues.map((issue) => (
                      <li key={`${issue.code}-${issue.field ?? ""}-${issue.message}`}>
                        [{issue.severity}] {issue.code}: {issue.message}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No preview diagnostics.</p>
                )}
              </div>
            ) : (
              <p>Preview data is not available for this subject and locale.</p>
            )}
          </section>

          <section aria-labelledby="providers-heading">
            <h2 id="providers-heading">Search and social preview providers</h2>
            <p>
              Local search/social previews and diagnostics stay available when an integration
              provider is revoked; revoked providers are excluded from integration previews.
            </p>
            <ul>
              {providers.map((provider) => {
                const result = previews?.providers.find((entry) => entry.key === provider.key);
                return (
                  <li key={provider.key}>
                    <strong>{provider.label}</strong> ({provider.kind}) · {provider.state} · rev{" "}
                    {provider.revision}{" "}
                    {provider.state === "connected" ? (
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => void setProviderState(provider.key, "revoked")}
                      >
                        Revoke {provider.label}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void setProviderState(provider.key, "connected")}
                      >
                        Connect {provider.label}
                      </button>
                    )}
                    {result ? (
                      <div>
                        {result.preview ? (
                          <>
                            <p>
                              Title ({result.preview.maxTitle}): {result.preview.title}
                              {result.preview.truncatedTitle ? " (truncated)" : ""}
                            </p>
                            <p>
                              Description: {result.preview.description}
                              {result.preview.truncatedDescription ? " (truncated)" : ""}
                            </p>
                            <p>
                              URL: {result.preview.url}
                              {result.preview.richResult ? " · rich result" : ""}
                              {result.preview.card ? ` · card ${result.preview.card}` : ""}
                            </p>
                            {result.preview.imageUrl ? (
                              <p>
                                Image:{" "}
                                <a href={result.preview.imageUrl}>{result.preview.imageUrl}</a>
                              </p>
                            ) : null}
                          </>
                        ) : (
                          <p>Provider revoked: {result.reason ?? "provider_revoked"}</p>
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-labelledby="destinations-heading">
            <h2 id="destinations-heading">Approved external destinations</h2>
            <p>
              Link scans fetch only approved http(s) origins and stop after{" "}
              {destinations?.maxExternalChecks ?? 0} external checks per scan. Unapproved external
              links are reported without any request.
            </p>
            <p>
              {destinations && destinations.origins.length > 0
                ? `Approved origins: ${destinations.origins.join(", ")}`
                : "No external origins are approved yet."}
            </p>
            <label htmlFor="seo-origins">Approved origins (one per line or comma separated)</label>
            <textarea
              id="seo-origins"
              rows={4}
              value={originsText}
              onChange={(event) => setOriginsText(event.target.value)}
              placeholder="https://docs.example.com"
            />
            <button type="button" disabled={busy} onClick={() => void saveOrigins()}>
              Save approved destinations
            </button>
          </section>

          <section aria-labelledby="diagnostics-heading">
            <h2 id="diagnostics-heading">Link and release diagnostics</h2>
            <p>
              Live release: {diagnostics?.releaseId ?? "none"} · generation{" "}
              {diagnostics?.generation ?? 0}
            </p>
            <button type="button" disabled={busy} onClick={() => void requestScan()}>
              Request scan of live release
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void loadDiagnostics()}
            >
              Refresh diagnostics
            </button>
            {diagnostics?.latestScanId ? (
              <p>
                Latest scan {diagnostics.latestScanId} at{" "}
                {diagnostics.latestCheckedAt
                  ? new Date(diagnostics.latestCheckedAt).toLocaleString()
                  : "unknown"}
              </p>
            ) : (
              <p>No scan diagnostics for the live release yet.</p>
            )}
            <ul>
              {diagnostics?.entries.map((entry) => (
                <li key={entry.url}>
                  {entry.url}: <strong>{entry.result}</strong>
                  {entry.detail ? ` ${JSON.stringify(entry.detail)}` : ""}
                </li>
              ))}
            </ul>
            <p>
              {links?.latestScanId
                ? `Link findings scan ${links.latestScanId} for release ${links.releaseId ?? "none"} (generation ${links.generation}).`
                : "No link findings for the live release yet."}
            </p>
            {links ? (
              <p>
                Links: {links.summary.totalLinks} · ok {links.summary.ok} · redirected{" "}
                {links.summary.redirected} · broken internal {links.summary.brokenInternal} · broken
                external {links.summary.brokenExternal} · unreachable external{" "}
                {links.summary.unreachableExternal} · unapproved external{" "}
                {links.summary.unapprovedExternal} · unsafe {links.summary.unsafeTarget} · not
                checked {links.summary.notChecked}
              </p>
            ) : null}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void loadLinks()}
            >
              Refresh link findings
            </button>
            <h3>Broken links and referring pages</h3>
            {links && links.issueTargets.length > 0 ? (
              <ul>
                {links.issueTargets.map((target) => {
                  const targetHref = safeTargetHref(target.target);
                  return (
                    <li key={`${target.result}-${target.target}-${target.resolvedPath ?? ""}`}>
                      <strong>{target.result}</strong>:{` `}
                      {targetHref ? (
                        <a href={targetHref} rel="noreferrer noopener">
                          {target.target}
                        </a>
                      ) : (
                        <code>{target.target}</code>
                      )}
                      {target.resolvedPath ? ` → ${target.resolvedPath}` : ""}
                      {target.detail ? ` ${JSON.stringify(target.detail)}` : ""}
                      <ul>
                        {target.referringPages.map((page) => (
                          <li key={`${page.sourceUrl}-${page.nodeIds.join(",")}`}>
                            Referring page:{" "}
                            <a href={sourceHref(page.sourceUrl, page.sourceKind)}>
                              {page.sourceUrl}
                            </a>{" "}
                            ({page.sourceKind}: {page.sourcePageKey}; nodes{" "}
                            {page.nodeIds.join(", ")})
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>No broken link warnings for the current live release scan.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
