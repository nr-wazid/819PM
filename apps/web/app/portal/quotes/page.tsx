"use client";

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

interface QuoteLine {
  serviceId: string | null;
  locationId: string | null;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  adjustmentMinor: number;
  amountMinor: number;
}
interface QuoteRevision {
  id: string;
  number: number;
  lines: QuoteLine[];
  currency: string;
  totalMinor: number;
  validUntil: number;
  terms: string;
  state: string;
  contentDigest: string;
  templateSnapshot: {
    id: string;
    version: number;
    name: string;
    title: string;
    intro: string;
    footer: string;
  } | null;
  approvalRequirement: string;
}
interface QuoteDecision {
  revisionId: string;
  outcome: string;
  at: number;
  evidenceId: string | null;
}
interface PortalQuote {
  id: string;
  currency: string;
  status: string;
  revisions: QuoteRevision[];
  decisions: QuoteDecision[];
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fallback
  }
  return fallback;
}

export default function PortalQuotesPage() {
  const [loading, setLoading] = useState(true);
  const [quotes, setQuotes] = useState<PortalQuote[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [evidenceId, setEvidenceId] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/portal/quotes", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Quotes could not be loaded."));
      return;
    }
    const body = (await response.json()) as { quotes: PortalQuote[] };
    setQuotes(body.quotes);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        await load();
      } catch {
        if (!cancelled) setError("Quotes could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function decide(revisionId: string, outcome: "accept" | "decline") {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const params = new URLSearchParams(window.location.search);
      const linkRevision = params.get("revision");
      const linkToken = params.get("token");
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (linkRevision === revisionId && linkToken) {
        headers["x-quote-approval-token"] = linkToken;
      }
      const response = await fetch(
        `/api/v1/quote-revisions/${encodeURIComponent(revisionId)}/decision`,
        {
          method: "POST",
          credentials: "same-origin",
          headers,
          body: JSON.stringify({
            outcome,
            ...(evidenceId.trim() ? { evidenceId: evidenceId.trim() } : {}),
          }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "The quote decision failed."));
        return;
      }
      const body = (await response.json()) as { status: string; replayed: boolean };
      setMessage(
        body.replayed
          ? `Receipt: this quote is already ${body.status}.`
          : `Decision recorded: ${body.status}.`,
      );
      await load();
    } catch {
      setError("The quote decision failed. Reload before retrying.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          title="Quote approvals"
          description="Review sent revisions, accept or decline once before expiry."
        />
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading your quotes…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Quote approvals"
        description="Review the current sent revision, compare prior offers and accept or decline once before expiry. Internal notes and other customers' quotes are never shown here."
        actions={
          <>
            <Link
              href="/portal"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Back to portal
            </Link>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Home
            </Link>
          </>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Quote decision failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <StatusMessage tone="success" title="Quote updated">
          {message}
        </StatusMessage>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Approval evidence</CardTitle>
          <CardDescription>
            Requirements: <code>document_evidence</code> needs an accepted document version for your
            contact; <code>signed_document_evidence</code> also needs your signature on that exact
            document version.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Field
            label="Accepted document evidence ID (required when the quote approval requirement asks for it)"
            htmlFor="quote-evidence-id"
          >
            <Input
              id="quote-evidence-id"
              value={evidenceId}
              onChange={(event) => setEvidenceId(event.target.value)}
            />
          </Field>
        </CardContent>
      </Card>

      {quotes.length === 0 && !error ? (
        <EmptyState title="No quotes" description="No quotes sent yet." />
      ) : null}

      {quotes.map((quote) => (
        <section key={quote.id} aria-label={`Quote ${quote.id}`} className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>
                  Quote {quote.id} · {quote.currency}
                </CardTitle>
                <Badge
                  variant={
                    quote.status === "accepted"
                      ? "success"
                      : quote.status === "declined"
                        ? "danger"
                        : "secondary"
                  }
                >
                  {quote.status}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {quote.revisions.map((revision) => {
                const isCurrentSent =
                  revision.id === quote.revisions.find((entry) => entry.state === "sent")?.id &&
                  revision.state === "sent";
                return (
                  <article
                    key={revision.id}
                    className="space-y-3 rounded-lg border border-border bg-background/40 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="m-0 text-base font-semibold">
                        Revision {revision.number} · total {revision.totalMinor} {revision.currency}
                      </h3>
                      <Badge variant={revision.state === "sent" ? "info" : "outline"}>
                        {revision.state}
                      </Badge>
                    </div>
                    <p className="my-0 text-sm text-muted-foreground">
                      {revision.templateSnapshot
                        ? `${revision.templateSnapshot.title} · template ${revision.templateSnapshot.name} v${revision.templateSnapshot.version}`
                        : "Standard proposal"}
                      {revision.templateSnapshot?.intro
                        ? ` · ${revision.templateSnapshot.intro}`
                        : ""}
                    </p>
                    <p className="my-0 text-sm">
                      Approval requirement: {revision.approvalRequirement} ·{" "}
                      <Link
                        href={`/api/v1/portal/quote-revisions/${encodeURIComponent(revision.id)}/pdf`}
                        className="underline underline-offset-4"
                      >
                        Download proposal PDF
                      </Link>
                    </p>
                    <ul className="m-0 grid list-disc gap-1 pl-5 text-sm">
                      {revision.lines.map((line) => (
                        <li
                          key={`${revision.id}-${line.description}-${line.quantity}-${line.unitPriceMinor}-${line.adjustmentMinor}-${line.amountMinor}-${line.serviceId ?? ""}-${line.locationId ?? ""}`}
                        >
                          {line.description} × {line.quantity} @ {line.unitPriceMinor} +{" "}
                          {line.adjustmentMinor} = {line.amountMinor}
                        </li>
                      ))}
                    </ul>
                    <p className="my-0 text-xs text-muted-foreground">
                      Valid until {new Date(revision.validUntil).toLocaleString()} · Terms:{" "}
                      {revision.terms}
                    </p>
                    {revision.templateSnapshot?.footer ? (
                      <p className="my-0 text-xs text-muted-foreground">
                        {revision.templateSnapshot.footer}
                      </p>
                    ) : null}
                    {isCurrentSent ? (
                      <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                        <Button
                          type="button"
                          disabled={busy}
                          onClick={() => void decide(revision.id, "accept")}
                        >
                          Accept revision {revision.number}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void decide(revision.id, "decline")}
                        >
                          Decline revision {revision.number}
                        </Button>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </CardContent>
            <CardFooter className="flex-col items-start gap-2 border-t border-border pt-4">
              <h3 className="m-0 text-base font-semibold">Receipts</h3>
              {quote.decisions.length === 0 ? (
                <p className="my-0 text-sm text-muted-foreground">No decision recorded.</p>
              ) : (
                <ul className="m-0 grid list-disc gap-1 pl-5 text-sm">
                  {quote.decisions.map((decision) => (
                    <li key={decision.revisionId}>
                      {decision.outcome} at {new Date(decision.at).toLocaleString()}
                      {decision.evidenceId ? ` · evidence ${decision.evidenceId}` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </CardFooter>
          </Card>
        </section>
      ))}
    </div>
  );
}
