"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface LocaleConfig {
  tag: string;
  fallback: string | null;
  enabled: boolean;
  default: boolean;
  revision: number;
}

interface TranslationSource {
  subject: string;
  version: number;
  fields: Record<string, unknown>;
  requiredFields: string[];
}

interface QueueLocale {
  locale: string;
  enabled: boolean;
  state: "missing" | "draft" | "approved" | "stale";
  conflict: boolean;
  sourceVersion: number | null;
  path: string | null;
  values: Record<string, unknown>;
  counts: { missing: number; draft: number; stale: number; approved: number };
  staleFields: string[];
  missingRequired: string[];
}

interface QueueSubject {
  subject: string;
  version: number;
  requiredFields: string[];
  fields: Array<{ key: string; required: boolean; value: unknown }>;
  locales: QueueLocale[];
}

interface Draft {
  values: Record<string, string>;
  path: string;
}

function displayValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  return JSON.stringify(value);
}

function buildDrafts(subjects: readonly QueueSubject[]): Record<string, Draft> {
  const next: Record<string, Draft> = {};
  for (const subject of subjects) {
    for (const locale of subject.locales) {
      const values: Record<string, string> = {};
      for (const field of subject.fields) {
        values[field.key] = displayValue(locale.values[field.key]);
      }
      next[`${subject.subject}|${locale.locale}`] = { values, path: locale.path ?? "" };
    }
  }
  return next;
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

export default function LocalizationAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [locales, setLocales] = useState<LocaleConfig[]>([]);
  const [defaultLocale, setDefaultLocale] = useState("en");
  const [sources, setSources] = useState<TranslationSource[]>([]);
  const [subjects, setSubjects] = useState<QueueSubject[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [localeForm, setLocaleForm] = useState({
    tag: "fr",
    fallback: "en",
    enabled: true,
    makeDefault: false,
  });
  const [sourceForm, setSourceForm] = useState({
    subject: "home",
    fieldsJson: '{\n  "heading": "Welcome",\n  "legalNotice": "Terms apply"\n}',
    requiredCsv: "legalNotice",
  });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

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
      const [localeResponse, sourceResponse, queueResponse] = await Promise.all([
        fetch("/api/v1/locales", { credentials: "same-origin" }),
        fetch("/api/v1/translation-sources", { credentials: "same-origin" }),
        fetch("/api/v1/translations/queue", { credentials: "same-origin" }),
      ]);
      if (localeResponse.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!localeResponse.ok || !sourceResponse.ok || !queueResponse.ok) {
        setError("You do not have access to edit localization.");
        return;
      }
      const localeData = (await localeResponse.json()) as {
        locales: LocaleConfig[];
        defaultLocale: string;
      };
      const sourceData = (await sourceResponse.json()) as { sources: TranslationSource[] };
      const queueData = (await queueResponse.json()) as { subjects: QueueSubject[] };
      setLocales(localeData.locales);
      setDefaultLocale(localeData.defaultLocale);
      setSources(sourceData.sources);
      setSubjects(queueData.subjects);
      setDrafts(buildDrafts(queueData.subjects));
    } catch {
      setError("Localization data could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function updateLocale(tag: string, body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/locales/${encodeURIComponent(tag)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        setError(await responseError(response, "Locale could not be saved."));
        return;
      }
      setMessage(`Locale ${tag} saved.`);
      await load();
    } catch {
      setError("Locale could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitLocale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const tag = localeForm.tag.trim().toLowerCase();
    if (!tag) {
      setError("Provide a locale tag such as fr or fr-CA.");
      return;
    }
    await updateLocale(tag, {
      fallback: localeForm.fallback.trim() ? localeForm.fallback.trim().toLowerCase() : null,
      enabled: localeForm.enabled,
      ...(localeForm.makeDefault ? { default: true } : {}),
    });
  }

  async function submitSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    let fields: unknown;
    try {
      fields = JSON.parse(sourceForm.fieldsJson);
    } catch {
      setError("Source fields must be valid JSON object text.");
      return;
    }
    if (fields === null || typeof fields !== "object" || Array.isArray(fields)) {
      setError("Source fields must be a JSON object.");
      return;
    }
    const requiredFields = sourceForm.requiredCsv
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    setBusy(true);
    try {
      const response = await fetch(
        `/api/v1/translation-sources/${encodeURIComponent(sourceForm.subject.trim())}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ fields, requiredFields }),
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Translation source could not be saved."));
        return;
      }
      const data = (await response.json()) as { source: TranslationSource };
      setMessage(`Source ${data.source.subject} saved as version ${data.source.version}.`);
      await load();
    } catch {
      setError("Translation source could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveTranslationDraft(
    subject: QueueSubject,
    localeTag: string,
    includeFields: boolean,
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const key = `${subject.subject}|${localeTag}`;
    const draft = drafts[key] ?? { values: {}, path: "" };
    const fields: Record<string, string> = {};
    if (includeFields) {
      for (const field of subject.fields) {
        fields[field.key] = draft.values[field.key] ?? displayValue(field.value);
      }
    }
    try {
      const response = await fetch(
        `/api/v1/translations/${encodeURIComponent(subject.subject)}/${encodeURIComponent(localeTag)}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            sourceVersion: subject.version,
            fields,
            ...(draft.path.trim() ? { path: draft.path.trim() } : {}),
          }),
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Translation could not be saved."));
        return;
      }
      const saved = (await response.json()) as {
        state: string;
        conflict: boolean;
        currentSourceVersion: number;
      };
      setMessage(
        saved.conflict || saved.state === "stale"
          ? `Draft preserved for ${subject.subject} (${localeTag}) but flagged stale/conflict against source v${saved.currentSourceVersion}.`
          : `Saved ${subject.subject} (${localeTag}) as ${saved.state}.`,
      );
      await load();
    } catch {
      setError("Translation could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function approveTranslation(subject: QueueSubject, localeTag: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/translations/${encodeURIComponent(subject.subject)}/${encodeURIComponent(localeTag)}/approve`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ sourceVersion: subject.version }),
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Translation could not be approved."));
        return;
      }
      const approved = (await response.json()) as { fieldCount: number; sourceVersion: number };
      setMessage(
        `Approved ${subject.subject} (${localeTag}) for source v${approved.sourceVersion} (${approved.fieldCount} fields).`,
      );
      await load();
    } catch {
      setError("Translation could not be approved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Localization and translations</h1>
        <p role="status">Loading localization…</p>
      </>
    );
  }

  return (
    <>
      <h1>Localization and translations</h1>
      <p>
        Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a> ·{" "}
        <a href="/localized">Localized content page</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="locales-heading">
        <h2 id="locales-heading">Locales (default: {defaultLocale})</h2>
        <p>
          Fallback chains are explicit for descriptive fields only; required legal copy cannot fall
          back and must be approved in each locale.
        </p>
        <ul className="session-list">
          {locales.map((locale) => (
            <li key={locale.tag}>
              <strong>{locale.tag}</strong> · fallback: {locale.fallback ?? "none"} ·{" "}
              {locale.enabled ? "enabled" : "disabled"} ·{" "}
              {locale.default ? "default" : "not default"}
              {!locale.default ? (
                <>
                  {" "}
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void updateLocale(locale.tag, { default: true })}
                  >
                    Make default
                  </button>
                </>
              ) : null}{" "}
              <button
                type="button"
                className="secondary"
                disabled={busy || locale.default}
                onClick={() => void updateLocale(locale.tag, { enabled: !locale.enabled })}
              >
                {locale.enabled ? "Disable" : "Enable"}
              </button>
            </li>
          ))}
        </ul>
        <h3>Add or update a locale</h3>
        <form onSubmit={submitLocale} aria-busy={busy}>
          <div>
            <label htmlFor="locale-tag">Locale tag</label>
            <input
              id="locale-tag"
              type="text"
              value={localeForm.tag}
              onChange={(event) =>
                setLocaleForm((current) => ({ ...current, tag: event.target.value }))
              }
              required
            />
          </div>
          <div>
            <label htmlFor="locale-fallback">Fallback locale (optional)</label>
            <input
              id="locale-fallback"
              type="text"
              value={localeForm.fallback}
              onChange={(event) =>
                setLocaleForm((current) => ({ ...current, fallback: event.target.value }))
              }
            />
          </div>
          <div>
            <label htmlFor="locale-enabled">
              <input
                id="locale-enabled"
                type="checkbox"
                checked={localeForm.enabled}
                onChange={(event) =>
                  setLocaleForm((current) => ({ ...current, enabled: event.target.checked }))
                }
              />{" "}
              Enabled
            </label>
          </div>
          <div>
            <label htmlFor="locale-default">
              <input
                id="locale-default"
                type="checkbox"
                checked={localeForm.makeDefault}
                onChange={(event) =>
                  setLocaleForm((current) => ({ ...current, makeDefault: event.target.checked }))
                }
              />{" "}
              Make this the default locale
            </label>
          </div>
          <button type="submit" disabled={busy}>
            Save locale
          </button>
        </form>
      </section>

      <section aria-labelledby="sources-heading">
        <h2 id="sources-heading">Source content</h2>
        <ul className="session-list">
          {sources.map((source) => (
            <li key={source.subject}>
              <strong>{source.subject}</strong> (v{source.version}) · required:{" "}
              {source.requiredFields.length > 0 ? source.requiredFields.join(", ") : "none"}
              <div>{JSON.stringify(source.fields)}</div>
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  setSourceForm({
                    subject: source.subject,
                    fieldsJson: JSON.stringify(source.fields, null, 2),
                    requiredCsv: source.requiredFields.join(", "),
                  })
                }
              >
                Load source
              </button>
            </li>
          ))}
        </ul>
        <h3>Save source fields (increments version and marks translations stale)</h3>
        <form onSubmit={submitSource} aria-busy={busy}>
          <div>
            <label htmlFor="source-subject">Subject</label>
            <input
              id="source-subject"
              type="text"
              value={sourceForm.subject}
              onChange={(event) =>
                setSourceForm((current) => ({ ...current, subject: event.target.value }))
              }
              required
            />
          </div>
          <div>
            <label htmlFor="source-fields">Fields (JSON object)</label>
            <textarea
              id="source-fields"
              rows={5}
              value={sourceForm.fieldsJson}
              onChange={(event) =>
                setSourceForm((current) => ({ ...current, fieldsJson: event.target.value }))
              }
              required
            />
          </div>
          <div>
            <label htmlFor="source-required">Required legal fields (comma separated)</label>
            <input
              id="source-required"
              type="text"
              value={sourceForm.requiredCsv}
              onChange={(event) =>
                setSourceForm((current) => ({ ...current, requiredCsv: event.target.value }))
              }
            />
          </div>
          <button type="submit" disabled={busy}>
            Save source
          </button>
        </form>
      </section>

      <section aria-labelledby="queue-heading">
        <h2 id="queue-heading">Translation queue</h2>
        {subjects.length === 0 ? <p>No translation sources yet.</p> : null}
        {subjects.map((subject) => (
          <article key={subject.subject}>
            <h3>
              {subject.subject} · source v{subject.version}
            </h3>
            <ul>
              {subject.fields.map((field) => (
                <li key={field.key}>
                  {field.key}
                  {field.required ? " (required legal)" : ""}: {displayValue(field.value)}
                </li>
              ))}
            </ul>
            {subject.locales.map((locale) => {
              const key = `${subject.subject}|${locale.locale}`;
              const draft = drafts[key] ?? { values: {}, path: "" };
              const isDefaultLocale = locale.locale === defaultLocale;
              return (
                <section key={locale.locale} aria-label={`${subject.subject} ${locale.locale}`}>
                  <h4>
                    {locale.locale} · state: {locale.state} · missing {locale.counts.missing} ·
                    stale {locale.counts.stale} · draft {locale.counts.draft} · approved{" "}
                    {locale.counts.approved}
                  </h4>
                  {locale.conflict ? (
                    <p>Conflict: source changed; the saved draft was preserved and needs review.</p>
                  ) : null}
                  {locale.missingRequired.length > 0 ? (
                    <p>Missing required legal copy: {locale.missingRequired.join(", ")}</p>
                  ) : null}
                  <div>
                    <label htmlFor={`path-${key}`}>Localized path ({locale.locale})</label>
                    <input
                      id={`path-${key}`}
                      type="text"
                      value={draft.path}
                      onChange={(event) =>
                        setDrafts((current) => ({
                          ...current,
                          [key]: {
                            values: current[key]?.values ?? draft.values,
                            path: event.target.value,
                          },
                        }))
                      }
                    />
                  </div>
                  {isDefaultLocale ? (
                    <div>
                      <p>
                        Source locale fields come from the source above; only its path is stored.
                      </p>
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => void saveTranslationDraft(subject, locale.locale, false)}
                      >
                        Save default-locale path
                      </button>
                    </div>
                  ) : (
                    <>
                      {subject.fields.map((field) => (
                        <div key={field.key}>
                          <label htmlFor={`tr-${key}-${field.key}`}>
                            {field.key} ({locale.locale})
                          </label>
                          <input
                            id={`tr-${key}-${field.key}`}
                            type="text"
                            value={draft.values[field.key] ?? ""}
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [key]: {
                                  values: {
                                    ...(current[key]?.values ?? draft.values),
                                    [field.key]: event.target.value,
                                  },
                                  path: current[key]?.path ?? draft.path,
                                },
                              }))
                            }
                          />
                        </div>
                      ))}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void saveTranslationDraft(subject, locale.locale, true)}
                      >
                        Save draft ({locale.locale})
                      </button>{" "}
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() => void approveTranslation(subject, locale.locale)}
                      >
                        Approve ({locale.locale})
                      </button>
                    </>
                  )}
                </section>
              );
            })}
          </article>
        ))}
      </section>
    </>
  );
}
