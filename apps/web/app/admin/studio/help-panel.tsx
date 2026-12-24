"use client";

import { CircleHelp } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Button } from "@/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/ui/card";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { StatusMessage } from "@/ui/status-message";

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
  const [initialContext] = useState(context);

  const closePanel = useCallback(() => {
    setOpen(false);
    document.getElementById("studio-help-open")?.focus();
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
    document.getElementById("studio-help-close")?.focus();
    void loadHelp(initialContext, "en");
  }, [open, loadHelp, initialContext]);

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
    <div className="space-y-3">
      <Button
        id="studio-help-open"
        type="button"
        variant="outline"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <CircleHelp aria-hidden="true" className="size-4" />
        {open ? "Close help panel" : "Open help panel"}
      </Button>
      {open ? (
        <aside
          aria-label="Help side panel"
          tabIndex={-1}
          className="rounded-xl border border-border bg-surface p-4 text-surface-foreground shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="m-0 text-base font-semibold">Help</h2>
            <Button
              id="studio-help-close"
              type="button"
              aria-label="Close help panel"
              variant="outline"
              size="sm"
              className="min-h-11 sm:min-h-9"
              onClick={closePanel}
            >
              Dismiss
            </Button>
          </div>
          {error ? (
            <Alert variant="destructive">
              <AlertTitle>Help action failed</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <form
            className="m-0 mt-3 grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void loadHelp(contextText.trim(), locale.trim());
            }}
          >
            <Field label="Search help for failure context" htmlFor="studio-help-search">
              <Input
                id="studio-help-search"
                type="search"
                value={contextText}
                onChange={(event) => setContextText(event.target.value)}
              />
            </Field>
            <Field label="Help locale" htmlFor="studio-help-locale">
              <Input
                id="studio-help-locale"
                type="text"
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
              />
            </Field>
            <Button type="submit" disabled={busy}>
              {busy ? "Searching…" : "Search help"}
            </Button>
          </form>
          <div className="mt-4 space-y-3">
            {data ? (
              <>
                {data.missingTranslation ? (
                  <StatusMessage tone="warning" live="polite">
                    Missing translation — showing fallback locale{" "}
                    {data.articles.find((article) => article.missingTranslation)?.fallbackLocale ??
                      "en"}
                    .
                  </StatusMessage>
                ) : null}
                <h3 className="m-0 text-sm font-semibold">Related actions</h3>
                {data.articles.map((article) => (
                  <article
                    key={article.key}
                    className="rounded-lg border border-border bg-background/40 p-3"
                  >
                    <h4 className="my-0 text-sm font-semibold">{article.title}</h4>
                    {article.missingTranslation ? (
                      <p className="my-1 text-xs text-muted-foreground">
                        Missing translation in {data.locale}; fallback locale{" "}
                        {article.fallbackLocale}.
                      </p>
                    ) : null}
                    <p className="my-1 text-sm leading-relaxed">{article.body}</p>
                    {article.actions.length > 0 ? (
                      <ul className="m-0 grid list-none gap-1 p-0 text-sm">
                        {article.actions.map((action) => (
                          <li key={`${action.href}-${action.label}`}>
                            <Link
                              href={action.href}
                              className="inline-flex min-h-11 items-center underline underline-offset-4"
                            >
                              {action.label}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="my-0 text-sm text-muted-foreground">
                        No linked administrative shortcuts are available for this context.
                      </p>
                    )}
                  </article>
                ))}
                <h3 className="m-0 text-sm font-semibold">Guides</h3>
                {data.guides.map((guide) => {
                  const currentStep = guide.progress.completed
                    ? null
                    : (guide.steps.find((step) => step.id === guide.progress.step) ??
                      guide.steps[0]);
                  return (
                    <Card key={guide.key}>
                      <CardHeader>
                        <CardTitle>{guide.title}</CardTitle>
                        <p className="my-0 text-xs text-muted-foreground">
                          {guide.progress.completed
                            ? "Guide completed."
                            : `Current step: ${currentStep?.title ?? guide.progress.step}`}
                        </p>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <ol className="m-0 grid list-decimal gap-1 pl-5 text-sm">
                          {guide.steps.map((step) => (
                            <li key={step.id}>
                              {step.title}: {step.instruction}
                              {step.action ? (
                                <>
                                  {" "}
                                  <Link
                                    href={step.action.href}
                                    className="inline-flex min-h-11 items-center underline underline-offset-4"
                                  >
                                    {step.action.label}
                                  </Link>
                                </>
                              ) : null}
                            </li>
                          ))}
                        </ol>
                        <div className="flex flex-wrap gap-2">
                          {currentStep ? (
                            <Button
                              type="button"
                              size="sm"
                              className="min-h-11 sm:min-h-9"
                              disabled={busy}
                              onClick={() =>
                                void updateProgress(guide.key, currentStep.id, "advance")
                              }
                            >
                              Verify and advance: {currentStep.title}
                            </Button>
                          ) : null}
                          {currentStep ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-11 sm:min-h-9"
                              disabled={busy}
                              onClick={() => void updateProgress(guide.key, currentStep.id, "skip")}
                            >
                              Skip step
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-11 sm:min-h-9"
                            disabled={busy}
                            onClick={() =>
                              void updateProgress(
                                guide.key,
                                guide.steps[0]?.id ?? "complete",
                                "reset",
                              )
                            }
                          >
                            Reset guide
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </>
            ) : (
              <p role="status" className="my-0 text-sm text-muted-foreground">
                Loading local help…
              </p>
            )}
          </div>
        </aside>
      ) : null}
    </div>
  );
}
