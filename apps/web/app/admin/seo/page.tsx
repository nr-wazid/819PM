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
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const applyEntry = useCallback((entry: SeoEntry) => {
    setSelectedKey(entryKey(entry));
    setSubject(entry.subject);
    setLocale(entry.locale);
    setTitle(entry.title);
    setDescription(entry.description);
    setCanonical(entry.canonical ?? "");
    setIndexable(entry.indexable);
    setSchemaText(JSON.stringify(entry.schema, null, 2));
    setIssues(entry.issues);
  }, []);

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
      await Promise.all([loadOverview(), loadDiagnostics()]);
    } catch {
      setError("SEO data could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [loadOverview, loadDiagnostics]);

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
        <p role="status">Loading SEO metadata…</p>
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
          </section>
        </>
      )}
    </>
  );
}
