"use client";

import { useCallback, useEffect, useState } from "react";

interface CookieCategory {
  key: string;
  name: string;
  description: string;
  required: boolean;
  defaultEnabled: boolean;
  purpose: string | null;
  channel: string | null;
}

interface Script {
  id: string;
  provider: string;
  purpose: string;
  placement: "head" | "body_start" | "body_end";
  origin: string;
  consentCategory: string;
  digest: string;
  approved: boolean;
  enabled: boolean;
}

interface LegalPage {
  id: string;
  kind: string;
  locale: string;
  pageKey: string;
  title: string;
  body: string;
  version: number;
}

export default function SiteAdminPanels() {
  const [categories, setCategories] = useState<CookieCategory[]>([]);
  const [scripts, setScripts] = useState<Script[]>([]);
  const [legalPages, setLegalPages] = useState<LegalPage[]>([]);
  const [scriptForm, setScriptForm] = useState({
    provider: "",
    purpose: "",
    placement: "head",
    origin: "",
    consentCategory: "analytics",
  });
  const [legalForm, setLegalForm] = useState({
    kind: "privacy",
    locale: "en",
    pageKey: "home",
    title: "",
    body: "",
  });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [categoriesRes, scriptsRes, legalRes] = await Promise.all([
        fetch("/api/v1/site/cookie-categories", { credentials: "same-origin" }),
        fetch("/api/v1/site/scripts", { credentials: "same-origin" }),
        fetch("/api/v1/site/legal-pages", { credentials: "same-origin" }),
      ]);
      if (categoriesRes.ok) {
        setCategories(
          ((await categoriesRes.json()) as { categories: CookieCategory[] }).categories,
        );
      }
      if (scriptsRes.ok) {
        setScripts(((await scriptsRes.json()) as { scripts: Script[] }).scripts);
      } else if (scriptsRes.status === 403) {
        setScripts([]);
      }
      if (legalRes.ok) {
        setLegalPages(((await legalRes.json()) as { pages: LegalPage[] }).pages);
      }
    } catch {
      setError("Scripts, cookies or legal pages could not be loaded.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function post(path: string, method: string, body: unknown) {
    if (busy) return null;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(path, {
        method,
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Request failed.");
        return null;
      }
      return (await response.json()) as Record<string, unknown>;
    } catch {
      setError("Request failed. Check the connection and try again.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function createScript() {
    const result = await post("/api/v1/site/scripts", "POST", {
      provider: scriptForm.provider.trim(),
      purpose: scriptForm.purpose.trim(),
      placement: scriptForm.placement,
      origin: scriptForm.origin.trim(),
      consentCategory: scriptForm.consentCategory,
    });
    if (result) {
      setMessage("Script registered unapproved and disabled.");
      setScriptForm((current) => ({ ...current, provider: "", purpose: "", origin: "" }));
      await load();
    }
  }

  async function approveScript(id: string, approved: boolean) {
    const result = await post(`/api/v1/site/scripts/${id}/approve`, "POST", { approved });
    if (result) {
      setMessage(approved ? "Script approved." : "Script approval revoked and script disabled.");
      await load();
    }
  }

  async function toggleScript(id: string, enabled: boolean) {
    const result = await post(`/api/v1/site/scripts/${id}`, "PUT", { enabled });
    if (result) {
      setMessage(enabled ? "Script enabled." : "Script disabled.");
      await load();
    }
  }

  async function publishLegal() {
    const result = await post("/api/v1/site/legal-pages", "POST", {
      kind: legalForm.kind,
      locale: legalForm.locale.trim(),
      pageKey: legalForm.pageKey.trim(),
      title: legalForm.title.trim(),
      body: legalForm.body.trim(),
    });
    if (result) {
      setMessage("Legal page version published.");
      setLegalForm((current) => ({ ...current, title: "", body: "" }));
      await load();
    }
  }

  return (
    <section aria-labelledby="site-admin-panels-heading">
      <h2 id="site-admin-panels-heading">Scripts, cookies and legal pages</h2>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <div>
        <h3>Cookie categories</h3>
        <ul>
          {categories.map((category) => (
            <li key={category.key}>
              <strong>{category.name}</strong> ({category.key}) ·{" "}
              {category.required ? "always on" : "optional"} · default{" "}
              {category.defaultEnabled ? "on" : "off"}
              {category.purpose
                ? ` · privacy ${category.purpose}/${category.channel ?? "web"}`
                : " · no consent needed"}
              : {category.description}
            </li>
          ))}
        </ul>
        <p>
          <a href="/cookies">Cookie preferences</a> · <a href="/preferences">Privacy preferences</a>
        </p>
      </div>

      <div>
        <h3>Registered scripts</h3>
        <ul>
          {scripts.map((script) => (
            <li key={script.id}>
              {script.provider} · placement {script.placement} · scope {script.origin} · consent{" "}
              {script.consentCategory} · purpose {script.purpose} · digest{" "}
              {script.digest.slice(0, 12)}… · approval {script.approved ? "approved" : "pending"} ·{" "}
              {script.enabled ? "enabled" : "disabled"}{" "}
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void approveScript(script.id, !script.approved)}
              >
                {script.approved ? "Revoke approval" : "Approve"}
              </button>{" "}
              <button
                type="button"
                className="secondary"
                disabled={busy || !script.approved}
                onClick={() => void toggleScript(script.id, !script.enabled)}
              >
                {script.enabled ? "Disable" : "Enable"}
              </button>
            </li>
          ))}
        </ul>
        <label htmlFor="script-provider">Script provider</label>
        <input
          id="script-provider"
          type="text"
          value={scriptForm.provider}
          onChange={(event) =>
            setScriptForm((current) => ({ ...current, provider: event.target.value }))
          }
        />
        <label htmlFor="script-purpose">Purpose</label>
        <input
          id="script-purpose"
          type="text"
          value={scriptForm.purpose}
          onChange={(event) =>
            setScriptForm((current) => ({ ...current, purpose: event.target.value }))
          }
        />
        <label htmlFor="script-origin">Declared origin (https)</label>
        <input
          id="script-origin"
          type="text"
          value={scriptForm.origin}
          onChange={(event) =>
            setScriptForm((current) => ({ ...current, origin: event.target.value }))
          }
        />
        <label htmlFor="script-placement">Placement</label>
        <select
          id="script-placement"
          value={scriptForm.placement}
          onChange={(event) =>
            setScriptForm((current) => ({ ...current, placement: event.target.value }))
          }
        >
          <option value="head">head</option>
          <option value="body_start">body_start</option>
          <option value="body_end">body_end</option>
        </select>
        <label htmlFor="script-category">Consent category</label>
        <select
          id="script-category"
          value={scriptForm.consentCategory}
          onChange={(event) =>
            setScriptForm((current) => ({ ...current, consentCategory: event.target.value }))
          }
        >
          {categories
            .filter((category) => !category.required)
            .map((category) => (
              <option key={category.key} value={category.key}>
                {category.key}
              </option>
            ))}
        </select>
        <button
          type="button"
          disabled={
            busy || scriptForm.provider.trim().length === 0 || scriptForm.origin.trim().length === 0
          }
          onClick={() => void createScript()}
        >
          Register script
        </button>
      </div>

      <div>
        <h3>Legal page versions</h3>
        <ul>
          {legalPages.map((page) => (
            <li key={page.id}>
              {page.kind} · {page.locale} · v{page.version} · {page.title} (linked page{" "}
              {page.pageKey})
            </li>
          ))}
        </ul>
        <label htmlFor="legal-kind">Legal kind</label>
        <select
          id="legal-kind"
          value={legalForm.kind}
          onChange={(event) =>
            setLegalForm((current) => ({ ...current, kind: event.target.value }))
          }
        >
          <option value="privacy">privacy</option>
          <option value="terms">terms</option>
          <option value="cookies">cookies</option>
          <option value="accessibility">accessibility</option>
        </select>
        <label htmlFor="legal-locale">Locale</label>
        <input
          id="legal-locale"
          type="text"
          value={legalForm.locale}
          onChange={(event) =>
            setLegalForm((current) => ({ ...current, locale: event.target.value }))
          }
        />
        <label htmlFor="legal-page">Page key</label>
        <input
          id="legal-page"
          type="text"
          value={legalForm.pageKey}
          onChange={(event) =>
            setLegalForm((current) => ({ ...current, pageKey: event.target.value }))
          }
        />
        <label htmlFor="legal-title">Title</label>
        <input
          id="legal-title"
          type="text"
          value={legalForm.title}
          onChange={(event) =>
            setLegalForm((current) => ({ ...current, title: event.target.value }))
          }
        />
        <label htmlFor="legal-body">Body</label>
        <textarea
          id="legal-body"
          rows={4}
          value={legalForm.body}
          onChange={(event) =>
            setLegalForm((current) => ({ ...current, body: event.target.value }))
          }
        />
        <button
          type="button"
          disabled={
            busy || legalForm.title.trim().length === 0 || legalForm.body.trim().length === 0
          }
          onClick={() => void publishLegal()}
        >
          Publish legal page version
        </button>
      </div>
    </section>
  );
}
