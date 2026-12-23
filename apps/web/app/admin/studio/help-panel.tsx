"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface HelpArticle {
  key: string;
  locale: string;
  title: string;
  body: string;
  source: "library" | "local-fallback";
  missingTranslation: boolean;
  fallbackLocale: string | null;
  actions: Array<{ label: string; href: string }>;
}

interface HelpStep {
  id: string;
  title: string;
  instruction: string;
  verify: string;
  action: { label: string; href: string } | null;
}

interface HelpGuide {
  key: string;
  title: string;
  steps: HelpStep[];
  progress: { step: string; completed: boolean };
}

interface HelpData {
  context: string;
  locale: string;
  missingTranslation: boolean;
  articles: HelpArticle[];
  guides: HelpGuide[];
}

export default function HelpSidePanel({
  context = "publish:path_unresolved",
}: {
  context?: string;
}) {
  const [open, setOpen] = useState(false);
  const [contextText, setContextText] = useState(context);
  const [locale, setLocale] = useState("en");
  const [data, setData] = useState<HelpData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const initialContextRef = useRef(context);

  const closePanel = useCallback(() => {
    setOpen(false);
    openerRef.current?.focus();
  }, []);

  const loadHelp = useCallback(async (searchContext: string, searchLocale: string) => {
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
      setData((await response.json()) as HelpData);
    } catch {
      setError("Help could not be loaded. Local documentation may be unavailable.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    void loadHelp(initialContextRef.current, "en");
  }, [open, loadHelp]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closePanel();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closePanel]);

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
      await loadHelp(contextText, locale);
    } catch {
      setError("Guide progress could not be updated. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        ref={openerRef}
        type="button"
        className="secondary"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {open ? "Close help panel" : "Open help panel"}
      </button>
      {open ? (
        <aside
          aria-label="Help side panel"
          tabIndex={-1}
          style={{ border: "1px solid currentColor", padding: "1rem", marginTop: "0.5rem" }}
        >
          <div>
            <h2>Help</h2>
            <button
              ref={closeRef}
              type="button"
              className="secondary"
              aria-label="Close help panel"
              onClick={closePanel}
            >
              Dismiss
            </button>
          </div>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void loadHelp(contextText.trim(), locale.trim());
            }}
          >
            <label htmlFor="studio-help-search">Search help for failure context</label>
            <input
              id="studio-help-search"
              type="search"
              value={contextText}
              onChange={(event) => setContextText(event.target.value)}
            />
            <label htmlFor="studio-help-locale">Help locale</label>
            <input
              id="studio-help-locale"
              type="text"
              value={locale}
              onChange={(event) => setLocale(event.target.value)}
            />
            <button type="submit" disabled={busy}>
              Search help
            </button>
          </form>
          {data ? (
            <>
              {data.missingTranslation ? (
                <p role="status">
                  Missing translation — showing fallback locale{" "}
                  {data.articles.find((article) => article.missingTranslation)?.fallbackLocale ??
                    "en"}
                  .
                </p>
              ) : null}
              <h3>Related actions</h3>
              {data.articles.map((article) => (
                <article key={article.key}>
                  <h4>{article.title}</h4>
                  {article.missingTranslation ? (
                    <p>
                      Missing translation in {data.locale}; fallback locale {article.fallbackLocale}
                      .
                    </p>
                  ) : null}
                  <p>{article.body}</p>
                  {article.actions.length > 0 ? (
                    <ul>
                      {article.actions.map((action) => (
                        <li key={`${action.href}-${action.label}`}>
                          <a href={action.href}>{action.label}</a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No linked administrative shortcuts are available for this context.</p>
                  )}
                </article>
              ))}
              <h3>Guides</h3>
              {data.guides.map((guide) => {
                const currentStep = guide.progress.completed
                  ? null
                  : (guide.steps.find((step) => step.id === guide.progress.step) ?? guide.steps[0]);
                return (
                  <section key={guide.key}>
                    <h4>{guide.title}</h4>
                    <p>
                      {guide.progress.completed
                        ? "Guide completed."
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
                          Verify and advance: {currentStep.title}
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
                      Reset guide
                    </button>
                  </section>
                );
              })}
            </>
          ) : (
            <p role="status">Loading local help…</p>
          )}
        </aside>
      ) : null}
    </div>
  );
}
