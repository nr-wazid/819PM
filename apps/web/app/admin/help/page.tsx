"use client";

import { BookOpen, CircleHelp } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { PageHeader } from "@/ui/page-header";
import { StatusMessage } from "@/ui/status-message";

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

function routeStatusVariant(status: HelpRouteAuditEntry["status"]) {
  if (status === "ok") return "success" as const;
  if (status === "navigation_missing") return "warning" as const;
  return "danger" as const;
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
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Help center"
        description="Local help articles and guided walkthroughs. Related actions: filtered by current permissions before rendering. Missing translation is labelled separately from localized content. Documented route audit checks every documented route against current admin pages and the live release enabled navigation. Never performs a business action or grants access."
        actions={
          <>
            <Link
              href="/account"
              className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline underline-offset-4"
            >
              Back to account
            </Link>
            <Link
              href="/admin/studio"
              className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline underline-offset-4"
            >
              Studio designs
            </Link>
          </>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Help action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {missingTranslation ? (
        <StatusMessage tone="warning" live="polite">
          Missing translation — showing fallback locale {missingTitle || "en"}.
        </StatusMessage>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CircleHelp aria-hidden="true" className="size-4 text-primary" />
            Find help
          </CardTitle>
          <CardDescription>
            Search by failure context or browse the guides for the current workflow.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="m-0 grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end"
            aria-busy={busy}
            onSubmit={(event) => {
              event.preventDefault();
              void load(context.trim(), locale.trim());
            }}
          >
            <Field label="Failure context or search term" htmlFor="help-context">
              <Input
                id="help-context"
                type="search"
                value={context}
                onChange={(event) => setContext(event.target.value)}
              />
            </Field>
            <Field label="Locale" htmlFor="help-locale">
              <Input
                id="help-locale"
                type="text"
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
              />
            </Field>
            <Button type="submit" disabled={busy}>
              {busy ? "Searching…" : "Search local help"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <section aria-labelledby="help-articles-heading" className="space-y-3">
        <h2 id="help-articles-heading" className="m-0 flex items-center gap-2 text-lg">
          <BookOpen aria-hidden="true" className="size-4 text-muted-foreground" />
          Help articles
        </h2>
        {articles.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No help articles loaded"
            description="Search for a failure context or open a guide to see local documentation."
          />
        ) : (
          <div className="grid gap-3">
            {articles.map((article) => (
              <Card key={article.key}>
                <CardHeader>
                  <CardTitle>{article.title}</CardTitle>
                  {article.missingTranslation ? (
                    <CardDescription>
                      Missing translation for {locale}; showing {article.locale}.
                    </CardDescription>
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-3 text-sm leading-relaxed">
                  <p className="my-0">{article.body}</p>
                  <h4 className="my-0 text-sm font-semibold">Related actions</h4>
                  {article.actions.length > 0 ? (
                    <ul className="m-0 grid list-none gap-1 p-0">
                      {article.actions.map((action) => (
                        <li key={`${action.href}-${action.label}`} className="m-0">
                          <Link
                            href={action.href}
                            className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                          >
                            {action.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="my-0 text-muted-foreground">
                      No permitted or enabled shortcuts for this context.
                    </p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="help-guides-heading" className="space-y-3">
        <h2 id="help-guides-heading" className="m-0 text-lg">
          Guides
        </h2>
        {guides.length === 0 ? (
          <EmptyState
            title="No guides loaded"
            description="Guided walkthroughs appear for the matching failure context after help loads."
          />
        ) : (
          <div className="grid gap-3">
            {guides.map((guide) => {
              const currentStep = guide.progress.completed
                ? null
                : (guide.steps.find((step) => step.id === guide.progress.step) ?? guide.steps[0]);
              return (
                <Card key={guide.key}>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle>{guide.title}</CardTitle>
                      <Badge variant={guide.progress.completed ? "success" : "secondary"}>
                        {guide.progress.completed
                          ? "Completed"
                          : `Current step: ${currentStep?.title ?? guide.progress.step}`}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <ol className="m-0 grid list-decimal gap-2 pl-5 text-sm">
                      {guide.steps.map((step) => (
                        <li key={step.id}>
                          <span className="font-medium">{step.title}</span>: {step.instruction}
                          {step.action ? (
                            <>
                              {" "}
                              <Link
                                href={step.action.href}
                                className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                              >
                                {step.action.label}
                              </Link>
                            </>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                  </CardContent>
                  <CardFooter>
                    {currentStep ? (
                      <Button
                        type="button"
                        disabled={busy}
                        onClick={() => void updateProgress(guide.key, currentStep.id, "advance")}
                      >
                        Verify and advance
                      </Button>
                    ) : null}
                    {currentStep ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void updateProgress(guide.key, currentStep.id, "skip")}
                      >
                        Skip step
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void updateProgress(guide.key, guide.steps[0]?.id ?? "complete", "reset")
                      }
                    >
                      Resume from beginning
                    </Button>
                  </CardFooter>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="help-routes-heading" className="space-y-3">
        <h2 id="help-routes-heading" className="m-0 text-lg">
          Documented route audit
        </h2>
        <Card>
          <CardHeader>
            <CardDescription>
              Every documented help action route is checked against known admin pages and the live
              release&apos;s public routes plus enabled navigation menus. Missing or unlinked routes
              are omitted from related actions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {routeAudit.length > 0 ? (
              <ul className="m-0 grid list-none gap-2 p-0 text-sm">
                {routeAudit.map((entry) => (
                  <li
                    key={`${entry.kind}-${entry.href}`}
                    className="rounded-lg border border-border bg-background/40 p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={routeStatusVariant(entry.status)}>{entry.status}</Badge>
                      <span className="text-muted-foreground">{entry.kind}</span>
                      <span className="font-mono text-xs">{entry.href}</span>
                    </div>
                    <p className="my-1 text-xs text-muted-foreground">
                      {entry.requiredModules.length > 0
                        ? `modules: ${entry.requiredModules.join(", ")}`
                        : ""}
                      {entry.requiredModules.length > 0 && entry.requiredAbilities.length > 0
                        ? " · "
                        : ""}
                      {entry.requiredAbilities.length > 0
                        ? `abilities: ${entry.requiredAbilities.join(", ")}`
                        : ""}
                    </p>
                    <p className="my-0 text-xs text-muted-foreground">
                      sources:{" "}
                      {entry.sources
                        .map(
                          (source) =>
                            `${source.source}:${source.key}${source.locale ? `(${source.locale})` : ""}${source.stepId ? `#${source.stepId}` : ""}`,
                        )
                        .join(", ")}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="my-0 text-sm text-muted-foreground">
                No documented routes available for this context.
              </p>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
