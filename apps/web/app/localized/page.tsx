"use client";

import { useEffect, useState } from "react";

interface PublicLocale {
  tag: string;
  fallback: string | null;
  default: boolean;
}

interface ResolvedContent {
  subject: string;
  locale: string;
  requestedLocale: string;
  defaultLocale: string;
  path: string | null;
  fields: Record<string, unknown>;
  fallbackFields: Array<{ field: string; fromLocale: string }>;
  usedFallback: boolean;
  sourceVersion: number;
}

function displayValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  return JSON.stringify(value);
}

export default function LocalizedContentPage() {
  const [locales, setLocales] = useState<PublicLocale[]>([]);
  const [defaultLocale, setDefaultLocale] = useState("en");
  const [content, setContent] = useState<ResolvedContent | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [requestedSubject, setRequestedSubject] = useState("");
  const [requestedLocale, setRequestedLocale] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const params = new URLSearchParams(window.location.search);
        const locale = params.get("locale") ?? "";
        const path = params.get("path") ?? "";
        const subject = params.get("subject") ?? "";
        setRequestedLocale(locale);
        const localesResponse = await fetch("/api/v1/public/locales");
        if (localesResponse.ok) {
          const localeData = (await localesResponse.json()) as {
            locales: PublicLocale[];
            defaultLocale: string;
          };
          setLocales(localeData.locales);
          setDefaultLocale(localeData.defaultLocale);
        }
        const query = new URLSearchParams();
        if (locale) query.set("locale", locale);
        if (path) query.set("path", path);
        else if (subject) query.set("subject", subject);
        else query.set("subject", "home");
        const response = await fetch(`/api/v1/public/localization/resolve?${query.toString()}`);
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { message?: string } | null;
          setError(body?.message ?? "Localized content is unavailable.");
          setContent(null);
        } else {
          const resolved = (await response.json()) as ResolvedContent;
          setContent(resolved);
          setRequestedSubject(resolved.subject);
          setError("");
        }
      } catch {
        setError("Localized content could not be loaded.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  if (loading) {
    return (
      <>
        <h1>Localized content</h1>
        <p role="status">Loading localized content…</p>
      </>
    );
  }

  const activeSubject = content?.subject ?? requestedSubject;
  const activeLocale = content?.locale ?? requestedLocale ?? defaultLocale;

  return (
    <>
      <h1>Localized content</h1>
      <nav aria-label="Language switcher">
        {locales.map((locale) => {
          const query = new URLSearchParams();
          query.set("locale", locale.tag);
          if (activeSubject) query.set("subject", activeSubject);
          return (
            <span key={locale.tag}>
              <a
                href={`/localized?${query.toString()}`}
                aria-current={locale.tag === activeLocale ? "page" : undefined}
              >
                {locale.tag}
                {locale.default ? " (default)" : ""}
              </a>{" "}
            </span>
          );
        })}
      </nav>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {content ? (
        <section aria-labelledby="resolved-heading">
          <h2 id="resolved-heading">
            {content.subject} · {content.locale}
          </h2>
          <p>
            Source v{content.sourceVersion} · path: {content.path ?? "none"}
          </p>
          {content.usedFallback ? (
            <p>
              Fallback used for:{" "}
              {content.fallbackFields
                .map((entry) => `${entry.field} from ${entry.fromLocale}`)
                .join(", ")}
            </p>
          ) : null}
          <dl>
            {Object.entries(content.fields).map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{displayValue(value)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      <p>
        <a href="/">Home</a> · <a href="/account">Account</a>
      </p>
    </>
  );
}
