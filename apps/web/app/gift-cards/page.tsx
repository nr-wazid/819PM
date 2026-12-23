"use client";

import { type FormEvent, useMemo, useState } from "react";

interface PublicGiftCard {
  maskedCode: string;
  suffix: string;
  currency: string;
  state: string;
  expiresAt: number | null;
  balanceMinor: number;
  heldMinor: number;
  availableMinor: number;
  entries: Array<{ kind: string; delta: number; at: number }>;
  holds: Array<{ amountMinor: number; expiresAt: number; state: string }>;
}

const STATE_LABELS: Record<string, string> = {
  active: "Active",
  empty: "Empty",
  expired: "Expired",
  revoked: "Revoked",
};
const HOLD_STATE_LABELS: Record<string, string> = {
  active: "Reserved for an order",
  captured: "Spent",
  released: "Released",
  expired: "Expired",
};

function formatMinor(minor: number, currency: string): string {
  const sign = minor < 0 ? "-" : "";
  const absolute = Math.abs(minor);
  return `${sign}${currency} ${Math.trunc(absolute / 100).toLocaleString()}.${(absolute % 100)
    .toString()
    .padStart(2, "0")}`;
}
function formatTimestamp(value: number): string {
  return Number.isFinite(value) ? new Date(value).toLocaleString() : "—";
}
function keyed<T>(items: T[], describe: (item: T) => string) {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = describe(item);
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    return { key: `${base}|${occurrence}`, item };
  });
}

export default function GiftCardLookupPage() {
  const [proof, setProof] = useState("");
  const [preview, setPreview] = useState<PublicGiftCard | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState("");

  const keyedEntries = useMemo(
    () =>
      preview ? keyed(preview.entries, (entry) => `${entry.kind}|${entry.delta}|${entry.at}`) : [],
    [preview],
  );
  const keyedHolds = useMemo(
    () =>
      preview
        ? keyed(preview.holds, (hold) => `${hold.amountMinor}|${hold.expiresAt}|${hold.state}`)
        : [],
    [preview],
  );

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = proof.trim();
    if (value.length < 8) {
      setFieldError("Enter the full gift card code from the recipient's card or message.");
      return;
    }
    if (busy) return;
    setBusy(true);
    setFieldError("");
    setError("");
    setPreview(null);
    try {
      const response = await fetch("/api/v1/public/gift-cards/lookup", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proof: value }),
      });
      if (!response.ok) {
        let message = "That gift card code could not be found.";
        try {
          const body = (await response.json()) as { message?: unknown };
          if (typeof body.message === "string" && body.message.length > 0) {
            message = body.message;
          }
        } catch {
          // use generic message
        }
        setError(message);
        return;
      }
      const body = (await response.json()) as { card: PublicGiftCard };
      setPreview(body.card);
      setProof("");
    } catch {
      setError(
        "Gift card lookup failed. Your code was not sent anywhere else; retry when the connection returns.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Gift card balance</h1>
      <p>
        Enter the full gift card code to preview its masked identity, remaining amount and history.
        The code is sent only for this lookup and is never placed in the page address.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/gift-cards">Manage gift cards</a>
      </p>
      <form onSubmit={lookup} noValidate>
        <label>
          Full gift card code
          <input
            required
            autoComplete="off"
            spellCheck={false}
            value={proof}
            aria-describedby={fieldError ? "lookup-code-error" : "lookup-code-help"}
            onChange={(event) => setProof(event.target.value)}
          />
        </label>
        <small id="lookup-code-help">
          Format like GC-XXXX-XXXX-XXXX-XXXX-XXXX. Spaces and case are ignored.
        </small>
        {fieldError ? (
          <p role="alert" id="lookup-code-error">
            {fieldError}
          </p>
        ) : null}
        <button type="submit" disabled={busy}>
          {busy ? "Checking card…" : "Show card balance"}
        </button>
      </form>

      {error ? (
        <div className="error" role="alert">
          <p>{error}</p>
          <p>The code field was kept so you can check it and retry.</p>
          <button type="button" onClick={() => setError("")}>
            Dismiss
          </button>
        </div>
      ) : null}

      {preview ? (
        <section aria-labelledby="preview-heading" aria-live="polite">
          <h2 id="preview-heading">Gift card {preview.maskedCode}</h2>
          <p>
            Status: <strong>{STATE_LABELS[preview.state] ?? preview.state}</strong> ·{" "}
            {preview.currency}
            {preview.expiresAt
              ? ` · expires ${formatTimestamp(preview.expiresAt)}`
              : " · no expiry"}
          </p>
          <dl>
            <dt>Card balance</dt>
            <dd>{formatMinor(preview.balanceMinor, preview.currency)}</dd>
            <dt>Reserved for active orders</dt>
            <dd>{formatMinor(preview.heldMinor, preview.currency)}</dd>
            <dt>Available to use</dt>
            <dd>
              <strong>{formatMinor(preview.availableMinor, preview.currency)}</strong>
            </dd>
          </dl>
          {preview.state === "expired" ? (
            <p role="status">This card has expired and cannot be applied to an order.</p>
          ) : null}
          {preview.state === "empty" ? (
            <p role="status">This card balance is fully spent.</p>
          ) : null}

          <h3>Activity</h3>
          {preview.entries.length === 0 ? <p>No activity yet.</p> : null}
          {preview.entries.length > 0 ? (
            <table>
              <caption>Masked card history</caption>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Type</th>
                  <th scope="col">Change</th>
                </tr>
              </thead>
              <tbody>
                {keyedEntries.map(({ key, item }) => (
                  <tr key={key}>
                    <td>{formatTimestamp(item.at)}</td>
                    <td>{item.kind}</td>
                    <td>
                      {item.delta > 0 ? "+" : ""}
                      {formatMinor(item.delta, preview.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}

          <h3>Order reservations</h3>
          {preview.holds.length === 0 ? <p>No order reservations.</p> : null}
          {preview.holds.length > 0 ? (
            <table>
              <caption>Reservations using this card</caption>
              <thead>
                <tr>
                  <th scope="col">Amount</th>
                  <th scope="col">State</th>
                  <th scope="col">Expires</th>
                </tr>
              </thead>
              <tbody>
                {keyedHolds.map(({ key, item }) => (
                  <tr key={key}>
                    <td>{formatMinor(item.amountMinor, preview.currency)}</td>
                    <td>{HOLD_STATE_LABELS[item.state] ?? item.state}</td>
                    <td>{formatTimestamp(item.expiresAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          <button type="button" onClick={() => setPreview(null)}>
            Look up another card
          </button>
        </section>
      ) : null}
    </>
  );
}
