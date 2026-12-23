"use client";

import { useCallback, useEffect, useState } from "react";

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
      <>
        <h1>Quote approvals</h1>
        <p role="status">Loading your quotes…</p>
      </>
    );
  }

  return (
    <>
      <h1>Quote approvals</h1>
      <p>
        Review the current sent revision, compare prior offers and accept or decline once before
        expiry. Internal notes and other customers&apos; quotes are never shown here.
      </p>
      <p>
        <a href="/portal">Back to portal</a> · <a href="/">Home</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <label>
        Accepted document evidence ID (required when the quote approval requirement asks for it)
        <input value={evidenceId} onChange={(event) => setEvidenceId(event.target.value)} />
      </label>
      <p>
        Requirements: <code>document_evidence</code> needs an accepted document version for your
        contact; <code>signed_document_evidence</code> also needs your signature on that exact
        document version.
      </p>
      {quotes.length === 0 && !error ? <p>No quotes sent yet.</p> : null}
      {quotes.map((quote) => (
        <section key={quote.id} aria-label={`Quote ${quote.id}`}>
          <h2>
            Quote {quote.id} · {quote.status} · {quote.currency}
          </h2>
          {quote.revisions.map((revision) => (
            <article key={revision.id}>
              <h3>
                Revision {revision.number} · {revision.state} · total {revision.totalMinor}{" "}
                {revision.currency}
              </h3>
              <p>
                {revision.templateSnapshot
                  ? `${revision.templateSnapshot.title} · template ${revision.templateSnapshot.name} v${revision.templateSnapshot.version}`
                  : "Standard proposal"}
                {revision.templateSnapshot?.intro ? ` · ${revision.templateSnapshot.intro}` : ""}
              </p>
              <p>
                Approval requirement: {revision.approvalRequirement} ·{" "}
                <a href={`/api/v1/portal/quote-revisions/${encodeURIComponent(revision.id)}/pdf`}>
                  Download proposal PDF
                </a>
              </p>
              <ul>
                {revision.lines.map((line) => (
                  <li
                    key={`${revision.id}-${line.description}-${line.quantity}-${line.unitPriceMinor}-${line.adjustmentMinor}-${line.amountMinor}-${line.serviceId ?? ""}-${line.locationId ?? ""}`}
                  >
                    {line.description} × {line.quantity} @ {line.unitPriceMinor} +{" "}
                    {line.adjustmentMinor} = {line.amountMinor}
                  </li>
                ))}
              </ul>
              <p>
                Valid until {new Date(revision.validUntil).toLocaleString()} · Terms:{" "}
                {revision.terms}
              </p>
              {revision.templateSnapshot?.footer ? <p>{revision.templateSnapshot.footer}</p> : null}
              {revision.id === quote.revisions.find((entry) => entry.state === "sent")?.id &&
              revision.state === "sent" ? (
                <div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void decide(revision.id, "accept")}
                  >
                    Accept revision {revision.number}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void decide(revision.id, "decline")}
                  >
                    Decline revision {revision.number}
                  </button>
                </div>
              ) : null}
            </article>
          ))}
          <h3>Receipts</h3>
          {quote.decisions.length === 0 ? <p>No decision recorded.</p> : null}
          <ul>
            {quote.decisions.map((decision) => (
              <li key={decision.revisionId}>
                {decision.outcome} at {new Date(decision.at).toLocaleString()}
                {decision.evidenceId ? ` · evidence ${decision.evidenceId}` : ""}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
