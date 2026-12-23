"use client";

import { useCallback, useEffect, useState } from "react";

interface HelpArticle {
  key: string;
  locale: string;
  title: string;
  body: string;
  source: string;
  missingTranslation: boolean;
  fallbackLocale: string | null;
  actions: Array<{ label: string; href: string }>;
}

interface HelpGuide {
  key: string;
  title: string;
  steps: Array<{
    id: string;
    title: string;
    instruction: string;
    action: { label: string; href: string } | null;
  }>;
  progress: { step: string; completed: boolean };
}

interface HelpRouteAuditEntry {
  href: string;
  kind: "admin" | "public";
  status: "ok" | "route_not_found" | "navigation_missing";
  sources: Array<{
    source: "article" | "guide";
    key: string;
    locale: string | null;
    stepId: string | null;
  }>;
  requiredModules: string[];
  requiredAbilities: string[];
}

export default function HelpCenterPage() {
  const [context, setContext] = useState("publish:path_unresolved");
  const [locale, setLocale] = useState("en");
  const [missingTitle, setMissingTitle] = useState("");
  const [articles, setArticles] = useState<HelpArticle[]>([]);
  const [guides, setGuides] = useState<HelpGuide[]>([]);
  const [routeAudit, setRouteAudit] = useState<HelpRouteAuditEntry[]>([]);
  const [missingTranslation, setMissingTranslation] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (searchContext: string, searchLocale: string) => {
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams({ context: searchContext, locale: searchLocale });
      const response = await fetch(`/api/v1/help?${params.toString()}`, {
        credentials: "same-origin",
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Help could not be loaded.");
        return;
      }
      const data = (await response.json()) as {
        missingTranslation: boolean;
        articles: HelpArticle[];
        guides: HelpGuide[];
        routeAudit: HelpRouteAuditEntry[];
      };
      setMissingTranslation(data.missingTranslation);
      setArticles(data.articles);
      setRouteAudit(data.routeAudit ?? []);
      setMissingTitle(
        data.articles.find((article) => article.missingTranslation)?.fallbackLocale ??
          data.articles[0]?.title ??
          "",
      );
      setGuides(data.guides);
    } catch {
      setError("Help could not be loaded. Local documentation remains stored on this device.");
    } finally {
      setBusy(false);
    }
  }, []);

  const initial = useCallback(async () => {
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
      const params = new URLSearchParams(window.location.search);
      const initialContext = params.get("context") ?? "publish:path_unresolved";
      const initialLocale = params.get("locale") ?? "en";
      setContext(initialContext);
      setLocale(initialLocale);
      await load(initialContext, initialLocale);
    } catch {
      setError("Help could not be loaded.");
    }
  }, [load]);

  useEffect(() => {
    void initial();
  }, [initial]);

  async function updateProgress(
    guideKey: string,
    step: string,
    action: "advance" | "skip" | "reset",
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/help/progress", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ guideKey, step, action }),
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Guide progress could not be updated.");
        return;
      }
      await load(context, locale);
    } catch {
      setError("Guide progress could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Help center</h1>
      <p>
        Local help articles and guided walkthroughs. Related actions: filtered by current
        permissions before rendering. Missing translation is labelled separately from localized
        content. Documented route audit checks every documented route against current admin pages
        and the live release enabled navigation. Never performs a business action or grants access.
      </p>
      <p>
        <a href="/account">Back to account</a> · <a href="/admin/studio">Studio designs</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void load(context.trim(), locale.trim());
        }}
      >
        <label htmlFor="help-context">Failure context or search term</label>
        <input
          id="help-context"
          type="search"
          value={context}
          onChange={(event) => setContext(event.target.value)}
        />
        <label htmlFor="help-locale">Locale</label>
        <input
          id="help-locale"
          type="text"
          value={locale}
          onChange={(event) => setLocale(event.target.value)}
        />
        <button type="submit" disabled={busy}>
          Search local help
        </button>
      </form>
      {missingTranslation ? (
        <p role="status">Missing translation — showing fallback locale {missingTitle || "en"}.</p>
      ) : null}
      <section aria-labelledby="help-articles-heading">
        <h2 id="help-articles-heading">Help articles</h2>
        {articles.map((article) => (
          <article key={article.key}>
            <h3>{article.title}</h3>
            {article.missingTranslation ? (
              <p>
                Missing translation for {locale}; showing {article.locale}.
              </p>
            ) : null}
            <p>{article.body}</p>
            <h4>Related actions</h4>
            {article.actions.length > 0 ? (
              <ul>
                {article.actions.map((action) => (
                  <li key={`${action.href}-${action.label}`}>
                    <a href={action.href}>{action.label}</a>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No permitted or enabled shortcuts for this context.</p>
            )}
          </article>
        ))}
      </section>
      <section aria-labelledby="help-guides-heading">
        <h2 id="help-guides-heading">Guides</h2>
        {guides.map((guide) => {
          const currentStep = guide.progress.completed
            ? null
            : (guide.steps.find((step) => step.id === guide.progress.step) ?? guide.steps[0]);
          return (
            <section key={guide.key}>
              <h3>{guide.title}</h3>
              <p>
                {guide.progress.completed
                  ? "Completed"
                  : `Current step: ${currentStep?.title ?? guide.progress.step}`}
              </p>
              <ol>
                {guide.steps.map((step) => (
                  <li key={step.id}>
                    {step.title}: {step.instruction}
                    {step.action ? (
                      <>
                        {" "}
                        <a href={step.action.href}>{step.action.label}</a>
                      </>
                    ) : null}
                  </li>
                ))}
              </ol>
              {currentStep ? (
                <div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void updateProgress(guide.key, currentStep.id, "advance")}
                  >
                    Verify and advance
                  </button>{" "}
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void updateProgress(guide.key, currentStep.id, "skip")}
                  >
                    Skip step
                  </button>{" "}
                </div>
              ) : null}
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void updateProgress(guide.key, guide.steps[0]?.id ?? "complete", "reset")
                }
              >
                Resume from beginning
              </button>
            </section>
          );
        })}
      </section>
      <section aria-labelledby="help-routes-heading">
        <h2 id="help-routes-heading">Documented route audit</h2>
        <p>
          Every documented help action route is checked against known admin pages and the live
          release's public routes plus enabled navigation menus. Missing or unlinked routes are
          omitted from related actions.
        </p>
        {routeAudit.length > 0 ? (
          <ul>
            {routeAudit.map((entry) => (
              <li key={`${entry.kind}-${entry.href}`}>
                <strong>{entry.status}</strong> · {entry.kind} · {entry.href}
                {entry.requiredModules.length > 0
                  ? ` · modules: ${entry.requiredModules.join(", ")}`
                  : ""}
                {entry.requiredAbilities.length > 0
                  ? ` · abilities: ${entry.requiredAbilities.join(", ")}`
                  : ""}{" "}
                · sources:{" "}
                {entry.sources
                  .map(
                    (source) =>
                      `${source.source}:${source.key}${source.locale ? `(${source.locale})` : ""}${source.stepId ? `#${source.stepId}` : ""}`,
                  )
                  .join(", ")}
              </li>
            ))}
          </ul>
        ) : (
          <p>No documented routes available for this context.</p>
        )}
      </section>
    </>
  );
}
