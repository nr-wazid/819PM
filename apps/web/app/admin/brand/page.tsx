"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface BrandIssue {
  code: string;
  severity: "warning" | "error";
  token: string;
  relatedToken: string | null;
  source: string[];
  fallback: string | null;
  ratio: number | null;
  message: string;
}

interface BrandComponents {
  button: { background: string; color: string };
  body: { background: string; color: string; font: string | null };
  heading: { color: string; font: string | null };
}

interface BrandRevision {
  id: string;
  parentId: string | null;
  tokens: Record<string, unknown>;
  resolvedTokens: Record<string, unknown>;
  issues: BrandIssue[];
  components: BrandComponents;
  logoVersionId: string | null;
  state: "draft" | "published" | "superseded";
  createdAt: number;
  updatedAt: number;
  publishedAt: number | null;
  revision: number;
}

interface BrandLogoPreview {
  versionId: string;
  assetId: string;
  title: string;
  alt: string;
  recipe: string;
}

interface BrandPreview {
  revision: BrandRevision;
  logo: BrandLogoPreview | null;
}

async function responseError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // use fallback
  }
  return fallback;
}

function tokenColor(tokens: Record<string, unknown>, key: string, fallback: string): string {
  const raw = tokens[key];
  if (
    raw !== null &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    (raw as { value?: unknown }).value !== undefined
  ) {
    const value = (raw as { value?: unknown }).value;
    return typeof value === "string" ? value : fallback;
  }
  return fallback;
}

export default function BrandAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [revisions, setRevisions] = useState<BrandRevision[]>([]);
  const [latest, setLatest] = useState<BrandRevision | null>(null);
  const [published, setPublished] = useState<BrandRevision | null>(null);
  const [preview, setPreview] = useState<BrandPreview | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    parent: "",
    accent: "#2563eb",
    background: "#ffffff",
    text: "#111111",
    onAccent: "#ffffff",
    buttonBackground: "",
    buttonTextColor: "",
    bodyFont: "sans-serif",
    headingFont: "sans-serif",
    logo: "",
  });

  const loadPreview = useCallback(async (revisionId: string) => {
    if (!revisionId) {
      setPreview(null);
      return;
    }
    try {
      const response = await fetch(
        `/api/v1/brand/revisions/${encodeURIComponent(revisionId)}/preview`,
        {
          credentials: "same-origin",
        },
      );
      if (response.ok) setPreview((await response.json()) as BrandPreview);
      else setPreview(null);
    } catch {
      setPreview(null);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const sessionResponse = await fetch("/api/auth/get-session", { credentials: "same-origin" });
      const session = (await sessionResponse.json().catch(() => null)) as {
        user?: { email?: string };
      } | null;
      if (!session?.user) {
        window.location.assign("/sign-in");
        return;
      }
      setEmail(session.user.email ?? "");
      const response = await fetch("/api/v1/brand", { credentials: "same-origin" });
      if (response.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!response.ok) {
        setError("You do not have access to edit brand tokens.");
        return;
      }
      const data = (await response.json()) as {
        revisions: BrandRevision[];
        latest: BrandRevision | null;
        published: BrandRevision | null;
      };
      setRevisions(data.revisions);
      setLatest(data.latest);
      setPublished(data.published);
      setSelectedId((current) => {
        if (current && data.revisions.some((revision) => revision.id === current)) {
          void loadPreview(current);
          return current;
        }
        const next = data.latest?.id ?? data.revisions[data.revisions.length - 1]?.id ?? "";
        if (next) void loadPreview(next);
        return next;
      });
    } catch {
      setError("Brand revisions could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [loadPreview]);

  useEffect(() => {
    void load();
  }, [load]);

  async function createRevision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const tokens: Record<string, unknown> = {
      "color.accent": { type: "color", value: form.accent.trim() },
      "color.background": { type: "color", value: form.background.trim() },
      "color.text": { type: "color", value: form.text.trim() },
      "color.onAccent": { type: "color", value: form.onAccent.trim() },
      "font.body": { type: "font", value: form.bodyFont.trim() },
      "font.heading": { type: "font", value: form.headingFont.trim() },
      "button.background": form.buttonBackground.trim()
        ? { type: "color", value: form.buttonBackground.trim() }
        : { type: "alias", ref: "color.accent" },
      "button.textColor": form.buttonTextColor.trim()
        ? { type: "color", value: form.buttonTextColor.trim() }
        : { type: "alias", ref: "color.onAccent" },
    };
    try {
      const response = await fetch("/api/v1/brand/revisions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          parent: form.parent || null,
          tokens,
          logo: form.logo.trim() || null,
        }),
      });
      if (!response.ok) {
        setError(await responseError(response, "Brand revision could not be created."));
        return;
      }
      const created = (await response.json()) as { revisionId: string; issues: BrandIssue[] };
      setMessage(
        created.issues.length > 0
          ? `Revision created with ${created.issues.length} issue(s) to review before release.`
          : "Brand revision created with no issues.",
      );
      setSelectedId(created.revisionId);
      await load();
      await loadPreview(created.revisionId);
    } catch {
      setError("Brand revision could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function publishRevision(revisionId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/brand/revisions/${encodeURIComponent(revisionId)}/publish`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: "{}",
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Brand revision could not be published."));
        return;
      }
      setMessage(`Revision ${revisionId.slice(0, 8)} published.`);
      await load();
      await loadPreview(revisionId);
    } catch {
      setError("Brand revision could not be published. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function loadParentDefaults(parentId: string) {
    setForm((current) => ({ ...current, parent: parentId }));
    const parent = revisions.find((revision) => revision.id === parentId);
    if (!parent) return;
    setForm((current) => ({
      ...current,
      parent: parentId,
      accent: tokenColor(parent.tokens, "color.accent", current.accent),
      background: tokenColor(parent.tokens, "color.background", current.background),
      text: tokenColor(parent.tokens, "color.text", current.text),
      onAccent: tokenColor(parent.tokens, "color.onAccent", current.onAccent),
      buttonBackground: tokenColor(parent.tokens, "button.background", ""),
      buttonTextColor: tokenColor(parent.tokens, "button.textColor", ""),
      bodyFont:
        (parent.tokens["font.body"] as { value?: string } | undefined)?.value ?? current.bodyFont,
      headingFont:
        (parent.tokens["font.heading"] as { value?: string } | undefined)?.value ??
        current.headingFont,
      logo: parent.logoVersionId ?? "",
    }));
  }

  if (loading) {
    return (
      <>
        <h1>Brand management</h1>
        <p role="status">Loading brand revisions…</p>
      </>
    );
  }

  return (
    <>
      <h1>Brand management</h1>
      <p>
        Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a> ·{" "}
        <a href="/brand">Public brand preview</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="revisions-heading">
        <h2 id="revisions-heading">Brand revisions</h2>
        <p>
          Latest: {latest?.id ?? "none"} · Published: {published?.id ?? "none"}
        </p>
        {revisions.length === 0 ? <p>No brand revisions yet.</p> : null}
        <ul className="session-list">
          {revisions.map((revision) => (
            <li key={revision.id}>
              <strong>{revision.id}</strong> · {revision.state} · parent:{" "}
              {revision.parentId ?? "none"} · issues: {revision.issues.length}
              <div>
                Accent: {String(revision.resolvedTokens["color.accent"] ?? "unset")} · Button:{" "}
                {revision.components.button.background} / {revision.components.button.color}
              </div>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setSelectedId(revision.id);
                  void loadPreview(revision.id);
                }}
              >
                Preview revision
              </button>{" "}
              {revision.state !== "published" ? (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void publishRevision(revision.id)}
                >
                  Publish revision
                </button>
              ) : null}
            </li>
          ))}
        </ul>

        <h3>Create a brand revision</h3>
        <form onSubmit={createRevision} aria-busy={busy}>
          <div>
            <label htmlFor="brand-parent">Parent revision (inherits omitted tokens)</label>
            <select
              id="brand-parent"
              value={form.parent}
              onChange={(event) => loadParentDefaults(event.target.value)}
            >
              <option value="">New root revision</option>
              {revisions.map((revision) => (
                <option key={revision.id} value={revision.id}>
                  {revision.id} ({revision.state})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="brand-accent">Accent color</label>
            <input
              id="brand-accent"
              type="text"
              value={form.accent}
              onChange={(event) =>
                setForm((current) => ({ ...current, accent: event.target.value }))
              }
              required
            />
          </div>
          <div>
            <label htmlFor="brand-background">Background color</label>
            <input
              id="brand-background"
              type="text"
              value={form.background}
              onChange={(event) =>
                setForm((current) => ({ ...current, background: event.target.value }))
              }
              required
            />
          </div>
          <div>
            <label htmlFor="brand-text">Body text color</label>
            <input
              id="brand-text"
              type="text"
              value={form.text}
              onChange={(event) => setForm((current) => ({ ...current, text: event.target.value }))}
              required
            />
          </div>
          <div>
            <label htmlFor="brand-on-accent">On-accent text color</label>
            <input
              id="brand-on-accent"
              type="text"
              value={form.onAccent}
              onChange={(event) =>
                setForm((current) => ({ ...current, onAccent: event.target.value }))
              }
              required
            />
          </div>
          <div>
            <label htmlFor="brand-button-bg">Explicit button background override (optional)</label>
            <input
              id="brand-button-bg"
              type="text"
              value={form.buttonBackground}
              placeholder="empty inherits color.accent"
              onChange={(event) =>
                setForm((current) => ({ ...current, buttonBackground: event.target.value }))
              }
            />
          </div>
          <div>
            <label htmlFor="brand-button-text">Explicit button text override (optional)</label>
            <input
              id="brand-button-text"
              type="text"
              value={form.buttonTextColor}
              placeholder="empty inherits color.onAccent"
              onChange={(event) =>
                setForm((current) => ({ ...current, buttonTextColor: event.target.value }))
              }
            />
          </div>
          <div>
            <label htmlFor="brand-body-font">Body font family</label>
            <input
              id="brand-body-font"
              type="text"
              value={form.bodyFont}
              onChange={(event) =>
                setForm((current) => ({ ...current, bodyFont: event.target.value }))
              }
              required
            />
          </div>
          <div>
            <label htmlFor="brand-heading-font">Heading font family</label>
            <input
              id="brand-heading-font"
              type="text"
              value={form.headingFont}
              onChange={(event) =>
                setForm((current) => ({ ...current, headingFont: event.target.value }))
              }
              required
            />
          </div>
          <div>
            <label htmlFor="brand-logo">Logo asset version id (optional)</label>
            <input
              id="brand-logo"
              type="text"
              value={form.logo}
              onChange={(event) => setForm((current) => ({ ...current, logo: event.target.value }))}
            />
          </div>
          <button type="submit" disabled={busy}>
            Create revision
          </button>
        </form>
      </section>

      {preview ? (
        <section aria-labelledby="brand-preview-heading">
          <h2 id="brand-preview-heading">
            Preview of revision {preview.revision.id} ({preview.revision.state})
          </h2>
          {preview.revision.issues.length > 0 ? (
            <div role="alert">
              <h3>Issues to review before release</h3>
              <ul>
                {preview.revision.issues.map((issue) => (
                  <li key={`${issue.code}-${issue.token}-${issue.relatedToken ?? ""}`}>
                    <strong>{issue.severity}</strong> {issue.code}: {issue.message} Source:{" "}
                    {issue.source.map((token) => (
                      <a key={token} href={`#token-${token}`}>
                        {token}{" "}
                      </a>
                    ))}
                    {issue.fallback ? <> · fallback: {issue.fallback}</> : null}
                    {issue.ratio !== null ? <> · ratio: {issue.ratio}:1</> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p>No contrast or font issues for this revision.</p>
          )}

          <div
            style={{
              background: preview.revision.components.body.background,
              color: preview.revision.components.body.color,
              fontFamily: preview.revision.components.body.font ?? undefined,
              padding: "1rem",
              border: "1px solid #cbd5e1",
            }}
          >
            {preview.logo ? (
              <img
                src={`/api/v1/assets/${encodeURIComponent(preview.logo.assetId)}/variants/${encodeURIComponent(preview.logo.recipe)}/content?versionId=${encodeURIComponent(preview.logo.versionId)}`}
                alt={preview.logo.alt || preview.logo.title}
                width={160}
              />
            ) : (
              <p>No logo selected.</p>
            )}
            <h3
              style={{
                color: preview.revision.components.heading.color,
                fontFamily: preview.revision.components.heading.font ?? undefined,
              }}
            >
              Heading in context
            </h3>
            <p>
              Body text preview with resolved brand tokens. Accent:{" "}
              {String(preview.revision.resolvedTokens["color.accent"] ?? "unset")} · Heading font:{" "}
              {preview.revision.components.heading.font ?? "default"}
            </p>
            <button
              type="button"
              style={{
                background: preview.revision.components.button.background,
                color: preview.revision.components.button.color,
              }}
            >
              Primary action
            </button>
          </div>

          <h3>Resolved tokens</h3>
          <ul>
            {Object.entries(preview.revision.resolvedTokens).map(([key, value]) => (
              <li key={key} id={`token-${key}`}>
                {key}: {typeof value === "string" ? value : JSON.stringify(value)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
