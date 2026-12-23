"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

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
}
interface QuoteDecision {
  revisionId: string;
  outcome: string;
  actorKey: string;
  evidenceId: string | null;
  at: number;
}
interface Quote {
  id: string;
  contactId: string;
  contactDisplay: string;
  currency: string;
  status: string;
  currentRevisionId: string | null;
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

function dateTimeValue(value: number): string {
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(value - offset).toISOString().slice(0, 16);
}

export default function QuotesAdminPage() {
  const [loading, setLoading] = useState(true);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [revisionQuoteId, setRevisionQuoteId] = useState("");
  const [form, setForm] = useState({
    contactId: "",
    currency: "USD",
    serviceId: "",
    locationId: "",
    description: "",
    quantity: "1",
    unitPriceMinor: "",
    adjustmentMinor: "0",
    validUntil: "",
    terms: "Valid until the stated expiry date.",
  });

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/quotes", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Quotes could not be loaded."));
      return;
    }
    const body = (await response.json()) as { quotes: Quote[] };
    setQuotes(body.quotes);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: unknown;
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (!cancelled) {
          setForm((current) => ({
            ...current,
            validUntil: current.validUntil || dateTimeValue(Date.now() + 7 * 24 * 60 * 60_000),
          }));
          await load();
        }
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

  async function runAction(action: () => Promise<Response>, success: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await action();
      if (!response.ok) {
        setError(await errorMessage(response, "The quote action failed."));
        return;
      }
      const body = (await response.json().catch(() => ({}))) as {
        approvalPath?: string;
      };
      setMessage(body.approvalPath ? `${success} Approval link: ${body.approvalPath}` : success);
      await load();
    } catch {
      setError("The quote action failed. Retry keeps saved state.");
    } finally {
      setBusy(false);
    }
  }

  async function submitQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = Number(form.quantity);
    const adjustmentMinor = Number(form.adjustmentMinor || "0");
    const line =
      form.serviceId.trim() && form.locationId.trim()
        ? {
            serviceId: form.serviceId.trim(),
            locationId: form.locationId.trim(),
            quantity,
            adjustmentMinor,
          }
        : {
            description: form.description.trim(),
            quantity,
            unitPriceMinor: Number(form.unitPriceMinor),
            adjustmentMinor,
          };
    const validUntil = new Date(form.validUntil).getTime();
    const body = { lines: [line], validUntil, terms: form.terms };
    if (revisionQuoteId.trim()) {
      await runAction(
        () =>
          fetch(`/api/v1/quotes/${encodeURIComponent(revisionQuoteId.trim())}/revisions`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        "Quote revision created.",
      );
      return;
    }
    await runAction(
      () =>
        fetch("/api/v1/quotes", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            contactId: form.contactId,
            currency: form.currency.toUpperCase(),
            ...body,
          }),
        }),
      "Quote created.",
    );
  }

  async function sendRevision(quoteId: string, revisionId: string) {
    await runAction(
      () =>
        fetch(
          `/api/v1/quotes/${encodeURIComponent(quoteId)}/revisions/${encodeURIComponent(revisionId)}/send`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: "{}",
          },
        ),
      "Quote revision sent; previous approval links were superseded.",
    );
  }

  if (loading) {
    return (
      <>
        <h1>Quotes and estimates</h1>
        <p role="status">Loading quotes…</p>
      </>
    );
  }

  return (
    <>
      <h1>Quotes and estimates</h1>
      <p>
        Build server-priced estimates, freeze sent revisions and track recipient decisions. Editing
        the catalog after sending does not change a frozen revision.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/crm">CRM contacts</a> ·{" "}
        <a href="/portal/quotes">Portal quote approvals</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <section aria-labelledby="quote-create-heading">
        <h2 id="quote-create-heading">Create quote or revision</h2>
        <form onSubmit={submitQuote}>
          <label>
            Existing quote ID (leave empty for a new quote)
            <input
              value={revisionQuoteId}
              onChange={(event) => setRevisionQuoteId(event.target.value)}
            />
          </label>
          {!revisionQuoteId.trim() ? (
            <>
              <label>
                Contact ID
                <input
                  required
                  value={form.contactId}
                  onChange={(event) => setForm({ ...form, contactId: event.target.value })}
                />
              </label>
              <label>
                Currency
                <input
                  required
                  maxLength={3}
                  value={form.currency}
                  onChange={(event) => setForm({ ...form, currency: event.target.value })}
                />
              </label>
            </>
          ) : null}
          <label>
            Catalog service ID (optional)
            <input
              value={form.serviceId}
              onChange={(event) => setForm({ ...form, serviceId: event.target.value })}
            />
          </label>
          <label>
            Location ID (required with service)
            <input
              value={form.locationId}
              onChange={(event) => setForm({ ...form, locationId: event.target.value })}
            />
          </label>
          <label>
            Description (custom line)
            <input
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </label>
          <label>
            Quantity
            <input
              type="number"
              min={1}
              required
              value={form.quantity}
              onChange={(event) => setForm({ ...form, quantity: event.target.value })}
            />
          </label>
          <label>
            Unit price minor units (custom line)
            <input
              type="number"
              min={0}
              value={form.unitPriceMinor}
              onChange={(event) => setForm({ ...form, unitPriceMinor: event.target.value })}
            />
          </label>
          <label>
            Adjustment minor units
            <input
              type="number"
              value={form.adjustmentMinor}
              onChange={(event) => setForm({ ...form, adjustmentMinor: event.target.value })}
            />
          </label>
          <label>
            Valid until
            <input
              type="datetime-local"
              required
              value={form.validUntil}
              onChange={(event) => setForm({ ...form, validUntil: event.target.value })}
            />
          </label>
          <label>
            Terms
            <textarea
              required
              rows={3}
              value={form.terms}
              onChange={(event) => setForm({ ...form, terms: event.target.value })}
            />
          </label>
          <button type="submit" disabled={busy}>
            {revisionQuoteId.trim() ? "Create revision" : "Create quote"}
          </button>
        </form>
      </section>
      <section aria-labelledby="quote-list-heading">
        <h2 id="quote-list-heading">Quotes</h2>
        {quotes.length === 0 ? <p>No quotes yet.</p> : null}
        {quotes.map((quote) => (
          <article key={quote.id} aria-label={`Quote for ${quote.contactDisplay}`}>
            <h3>
              {quote.contactDisplay} · {quote.status} · {quote.currency}
            </h3>
            <p>
              Quote {quote.id} · Contact {quote.contactId} · Current revision{" "}
              {quote.currentRevisionId ?? "none"}
            </p>
            {quote.revisions.map((revision) => (
              <div key={revision.id}>
                <p>
                  Revision {revision.number} · {revision.state} · total {revision.totalMinor} ·{" "}
                  {revision.currency} · content {revision.contentDigest.slice(0, 12)}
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
                {revision.state === "draft" ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void sendRevision(quote.id, revision.id)}
                  >
                    Send revision {revision.number}
                  </button>
                ) : null}
              </div>
            ))}
            <h4>Decisions</h4>
            {quote.decisions.length === 0 ? <p>No decision yet.</p> : null}
            <ul>
              {quote.decisions.map((decision) => (
                <li key={decision.revisionId}>
                  {decision.outcome} by {decision.actorKey} at{" "}
                  {new Date(decision.at).toLocaleString()}
                  {decision.evidenceId ? ` · evidence ${decision.evidenceId}` : ""}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </section>
    </>
  );
}
