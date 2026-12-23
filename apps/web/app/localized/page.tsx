"use client";

import { useEffect, useState } from "react";

interface PublicLocale {
  tag: string;
  fallback: string | null;
  default: boolean;
}

interface FormatPreview {
  locale: string;
  direction: "ltr" | "rtl";
  money: { minorAmount: number; currency: string; formatted: string };
  number: { value: number; formatted: string };
  instant: {
    epochMs: number;
    isoUtc: string;
    visitor: string;
    branch: string;
    visitorZone: string;
    branchZone: string;
  };
  longTextSample: string;
}

interface PublishedLanguageLink {
  locale: string;
  path: string;
  direction: "ltr" | "rtl";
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
  const [defaultLocale, setDefaultLocale] = useState("en");
  const [content, setContent] = useState<ResolvedContent | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [requestedSubject, setRequestedSubject] = useState("");
  const [requestedLocale, setRequestedLocale] = useState("");
  const [formatPreview, setFormatPreview] = useState<FormatPreview | null>(null);
  const [languageLinks, setLanguageLinks] = useState<PublishedLanguageLink[]>([]);

  useEffect(() => {
    async function load() {
      try {
        const params = new URLSearchParams(window.location.search);
        const locale = params.get("locale") ?? "";
        const path = params.get("path") ?? "";
        const subject = params.get("subject") ?? "";
        setRequestedLocale(locale);
        let defaultLocaleTag = "en";
        const localesResponse = await fetch("/api/v1/public/locales");
        if (localesResponse.ok) {
          const localeData = (await localesResponse.json()) as {
            locales: PublicLocale[];
            defaultLocale: string;
          };
          setDefaultLocale(localeData.defaultLocale);
          defaultLocaleTag = localeData.defaultLocale;
        }
        const formatLocale = locale || defaultLocaleTag || "en";
        const formatParams = new URLSearchParams({
          locale: formatLocale,
          minorAmount: "1234",
          currency: "USD",
          number: "9876543.21",
          instant: "1767225600000",
          visitorZone: "UTC",
          branchZone: "America/Chicago",
        });
        const formatResponse = await fetch(
          `/api/v1/public/localization/format?${formatParams.toString()}`,
        );
        if (formatResponse.ok) {
          setFormatPreview((await formatResponse.json()) as FormatPreview);
        }
        const linkParams = new URLSearchParams({
          subject: subject || "home",
          locale: formatLocale,
        });
        const linkResponse = await fetch(
          `/api/v1/public/localization/links?${linkParams.toString()}`,
        );
        if (linkResponse.ok) {
          const linkData = (await linkResponse.json()) as {
            links: PublishedLanguageLink[];
          };
          setLanguageLinks(linkData.links);
        } else {
          setLanguageLinks([]);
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
        {languageLinks.length === 0 ? (
          <p>No published language alternatives for this subject.</p>
        ) : (
          languageLinks.map((link) => {
            const query = new URLSearchParams();
            query.set("locale", link.locale);
            query.set("subject", activeSubject || "home");
            return (
              <span key={link.locale}>
                <a
                  href={`/localized?${query.toString()}`}
                  dir={link.direction}
                  aria-current={link.locale === activeLocale ? "page" : undefined}
                >
                  {link.locale} ({link.direction})
                </a>{" "}
              </span>
            );
          })
        )}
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
      {formatPreview ? (
        <section aria-labelledby="formatting-heading" dir={formatPreview.direction}>
          <h2 id="formatting-heading">Localized formatting preview</h2>
          <p>
            Direction: {formatPreview.direction} · locale: {formatPreview.locale}
          </p>
          <p>
            Money: {formatPreview.money.formatted} (minor amount {formatPreview.money.minorAmount}{" "}
            {formatPreview.money.currency})
          </p>
          <p>
            Number: {formatPreview.number.formatted} (value {formatPreview.number.value})
          </p>
          <p>
            Instant: {formatPreview.instant.isoUtc} · visitor {formatPreview.instant.visitor} (
            {formatPreview.instant.visitorZone}) · branch {formatPreview.instant.branch} (
            {formatPreview.instant.branchZone})
          </p>
          <p>{formatPreview.longTextSample}</p>
        </section>
      ) : null}
      <p>
        <a href="/">Home</a> · <a href="/account">Account</a>
      </p>
    </>
  );
}
