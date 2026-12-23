"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface GiftCardView {
  id: string;
  maskedCode: string;
  suffix: string;
  currency: string;
  state: string;
  expiresAt: number | null;
  sourceKey: string;
  fundingKind: string;
  balanceMinor: number;
  heldMinor: number;
  availableMinor: number;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface GiftCardEntry {
  id: string;
  delta: number;
  reference: string;
  kind: string;
  at: number;
}
interface GiftCardHold {
  id: string;
  orderKey: string;
  amountMinor: number;
  expiresAt: number;
  state: string;
  updatedAt: number;
}
interface GiftCardDetail extends GiftCardView {
  entries: GiftCardEntry[];
  holds: GiftCardHold[];
}

const STATE_LABELS: Record<string, string> = {
  active: "Active",
  empty: "Empty",
  expired: "Expired",
  revoked: "Revoked",
};
const HOLD_STATE_LABELS: Record<string, string> = {
  active: "Reserved",
  captured: "Captured",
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
  if (!Number.isFinite(value)) return "—";
  return new Date(value).toLocaleString();
}
async function errorInfo(
  response: Response,
  fallback: string,
): Promise<{ message: string; traceId: string }> {
  try {
    const body = (await response.json()) as { message?: unknown; traceId?: unknown };
    return {
      message:
        typeof body.message === "string" && body.message.length > 0 ? body.message : fallback,
      traceId: typeof body.traceId === "string" ? body.traceId : "",
    };
  } catch {
    return { message: fallback, traceId: "" };
  }
}

export default function GiftCardsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [cards, setCards] = useState<GiftCardView[]>([]);
  const [selected, setSelected] = useState<GiftCardDetail | null>(null);
  const [stateFilter, setStateFilter] = useState("all");
  const [error, setError] = useState("");
  const [traceId, setTraceId] = useState("");
  const [message, setMessage] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deliveredCode, setDeliveredCode] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [issueForm, setIssueForm] = useState({
    sourceKey: "",
    currency: "USD",
    amountMinor: "",
    expiresOn: "",
    fundingKind: "verified_movement" as "verified_movement" | "adjustment",
    movementId: "",
    adjustmentReason: "",
  });
  const [applicationForm, setApplicationForm] = useState({
    proof: "",
    orderKey: "",
    amountMinor: "",
  });

  const refreshCards = useCallback(async () => {
    const response = await fetch("/api/v1/gift-cards", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      const info = await errorInfo(response, "Gift cards could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      return false;
    }
    const body = (await response.json()) as { cards: GiftCardView[] };
    setCards(body.cards);
    return true;
  }, []);

  const loadCard = useCallback(async (cardId: string) => {
    const response = await fetch(`/api/v1/gift-cards/${encodeURIComponent(cardId)}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      const info = await errorInfo(response, "Gift card detail could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      return false;
    }
    const body = (await response.json()) as { card: GiftCardDetail };
    setSelected(body.card);
    return true;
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
        if (!cancelled) await refreshCards();
      } catch {
        if (!cancelled) setError("Gift cards could not be loaded. Check the connection and retry.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [refreshCards]);

  async function runAction(action: () => Promise<Response>, success: string) {
    if (busy) return null;
    setBusy(true);
    setError("");
    setTraceId("");
    setMessage("");
    setFieldError("");
    try {
      const response = await action();
      if (!response.ok) {
        const info = await errorInfo(response, "The gift card action failed.");
        setError(info.message);
        setTraceId(info.traceId);
        return null;
      }
      setMessage(success);
      return response;
    } catch {
      setError(
        "The gift card action failed. Your inputs were kept; retry when the connection returns.",
      );
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function submitIssue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(issueForm.amountMinor);
    if (!issueForm.sourceKey.trim()) {
      setFieldError("Enter a unique source key for this issuance.");
      return;
    }
    if (!Number.isSafeInteger(amount) || amount < 1) {
      setFieldError("Enter a positive whole amount in minor units.");
      return;
    }
    if (issueForm.fundingKind === "verified_movement" && !issueForm.movementId.trim()) {
      setFieldError("Enter the settled payment movement ID that funds this card.");
      return;
    }
    if (issueForm.fundingKind === "adjustment" && !issueForm.adjustmentReason.trim()) {
      setFieldError("Explain why an authorized adjustment issues this card.");
      return;
    }
    let expiresAt: number | null = null;
    if (issueForm.expiresOn) {
      const parsed = Date.parse(`${issueForm.expiresOn}T23:59:59Z`);
      if (Number.isNaN(parsed) || parsed <= Date.now()) {
        setFieldError("Choose an expiry date in the future, or leave expiry blank.");
        return;
      }
      expiresAt = parsed;
    }
    const body = {
      sourceKey: issueForm.sourceKey.trim(),
      currency: issueForm.currency.toUpperCase(),
      amountMinor: amount,
      expiresAt,
      funding:
        issueForm.fundingKind === "verified_movement"
          ? { kind: "verified_movement", movementId: issueForm.movementId.trim() }
          : { kind: "adjustment", reason: issueForm.adjustmentReason.trim() },
    };
    const response = await runAction(
      () =>
        fetch("/api/v1/gift-cards", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      "Gift card issued.",
    );
    if (!response) return;
    const result = (await response.json()) as { card: GiftCardView; code: string | null };
    setDeliveredCode(result.code);
    setCopyStatus("");
    setIssueForm((current) => ({
      ...current,
      sourceKey: "",
      amountMinor: "",
      expiresOn: "",
      movementId: "",
      adjustmentReason: "",
    }));
    await refreshCards();
    await loadCard(result.card.id);
  }

  async function openCard(cardId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setTraceId("");
    try {
      await loadCard(cardId);
    } finally {
      setBusy(false);
    }
  }

  async function submitApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const amount = Number(applicationForm.amountMinor);
    if (!Number.isSafeInteger(amount) || amount < 1) {
      setFieldError("Enter the amount to reserve from the card in minor units.");
      return;
    }
    if (!applicationForm.proof.trim() || !applicationForm.orderKey.trim()) {
      setFieldError("Enter the full card code and an order reference.");
      return;
    }
    const response = await runAction(
      () =>
        fetch("/api/v1/gift-cards/applications", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            proof: applicationForm.proof.trim(),
            orderKey: applicationForm.orderKey.trim(),
            amountMinor: amount,
          }),
        }),
      "Reservation created. Capture it to post the debit, or release it if the order is interrupted.",
    );
    if (!response) return;
    const result = (await response.json()) as {
      reservationId: string;
      remaining: number;
      state: string;
      replayed: boolean;
    };
    setMessage(
      result.replayed
        ? `Existing reservation ${result.reservationId} (${result.state}) returned; ${formatMinor(result.remaining, selected.currency)} remains available.`
        : `Reservation ${result.reservationId} created for ${formatMinor(amount, selected.currency)}; ${formatMinor(result.remaining, selected.currency)} remains available.`,
    );
    setApplicationForm((current) => ({ ...current, orderKey: "", amountMinor: "" }));
    await refreshCards();
    await loadCard(selected.id);
  }

  async function captureHold(hold: GiftCardHold) {
    if (!selected) return;
    const response = await runAction(
      () =>
        fetch(`/api/v1/gift-cards/reservations/${encodeURIComponent(hold.id)}/capture`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      `Reservation ${hold.id} captured and debit posted.`,
    );
    if (!response) return;
    const result = (await response.json()) as { replayed: boolean; remaining: number };
    if (result.replayed) {
      setMessage(
        `Reservation ${hold.id} was already captured; no extra debit was posted. ${formatMinor(result.remaining, selected.currency)} remains available.`,
      );
    }
    await refreshCards();
    await loadCard(selected.id);
  }

  async function releaseHold(hold: GiftCardHold) {
    if (!selected) return;
    const response = await runAction(
      () =>
        fetch(`/api/v1/gift-cards/reservations/${encodeURIComponent(hold.id)}/release`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      `Reservation ${hold.id} released; reserved value returned to the card once.`,
    );
    if (!response) return;
    const result = (await response.json()) as {
      replayed: boolean;
      state: string;
      remaining: number;
    };
    if (result.replayed) {
      setMessage(
        `Reservation ${hold.id} was already ${result.state}; no extra value was released. ${formatMinor(result.remaining, selected.currency)} remains available.`,
      );
    }
    await refreshCards();
    await loadCard(selected.id);
  }

  async function copyCode() {
    if (!deliveredCode) return;
    try {
      await navigator.clipboard.writeText(deliveredCode);
      setCopyStatus("Copied to clipboard.");
    } catch {
      setCopyStatus("Clipboard unavailable. Select the code and copy it manually.");
    }
  }

  const visibleCards =
    stateFilter === "all" ? cards : cards.filter((card) => card.state === stateFilter);

  if (loading) {
    return (
      <>
        <h1>Gift cards</h1>
        <p role="status">Loading gift cards…</p>
      </>
    );
  }

  return (
    <>
      <h1>Gift cards</h1>
      <p>
        Issue a funded card from a settled payment movement or an explicit authorized adjustment,
        deliver the code once, and apply it to an order with live reservations and append-only
        credit/debit entries.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/invoices">Invoices</a> ·{" "}
        <a href="/admin/payments">Payments</a> · <a href="/gift-cards">Customer balance lookup</a>
      </p>
      {error ? (
        <div className="error" role="alert">
          <p>{error}</p>
          {traceId ? <p>Support trace: {traceId}</p> : null}
          <button type="button" onClick={() => void refreshCards()}>
            Retry loading
          </button>
        </div>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      {deliveredCode ? (
        <section aria-labelledby="delivery-heading">
          <h2 id="delivery-heading">Controlled code delivery</h2>
          <p>
            This full code is shown <strong>once</strong> after issuance and is not stored in
            readable form. Deliver it through a controlled channel now. Support views and future
            reloads show only the masked suffix.
          </p>
          <p>
            <strong>Gift card code:</strong> <code>{deliveredCode}</code>
          </p>
          <button type="button" onClick={() => void copyCode()}>
            Copy code
          </button>{" "}
          <button type="button" onClick={() => setDeliveredCode(null)}>
            I have delivered it — hide code
          </button>
          {copyStatus ? <p role="status">{copyStatus}</p> : null}
        </section>
      ) : null}

      <section aria-labelledby="issue-heading">
        <h2 id="issue-heading">Issue gift card</h2>
        <form onSubmit={submitIssue} noValidate>
          <p>
            Cards are denominated in one currency. Issue against a verified settled payment movement
            so the same funds cannot back more than their captured amount, or record an explicit
            adjustment reason.
          </p>
          <label>
            Unique source key
            <input
              required
              value={issueForm.sourceKey}
              aria-describedby="card-source-help"
              onChange={(event) => setIssueForm({ ...issueForm, sourceKey: event.target.value })}
            />
          </label>
          <small id="card-source-help">
            Reusing the same key returns the existing masked card without reissuing or showing the
            code again.
          </small>
          <label>
            Currency
            <input
              required
              maxLength={3}
              pattern="[A-Za-z]{3}"
              value={issueForm.currency}
              onChange={(event) => setIssueForm({ ...issueForm, currency: event.target.value })}
            />
          </label>
          <label>
            Amount (minor units)
            <input
              type="number"
              min={1}
              required
              value={issueForm.amountMinor}
              onChange={(event) => setIssueForm({ ...issueForm, amountMinor: event.target.value })}
            />
          </label>
          <label>
            Expiry date (optional)
            <input
              type="date"
              value={issueForm.expiresOn}
              aria-describedby="card-expiry-help"
              onChange={(event) => setIssueForm({ ...issueForm, expiresOn: event.target.value })}
            />
          </label>
          <small id="card-expiry-help">
            Leave blank for no expiry. Date-only expiry ends at 23:59:59 UTC on that date.
          </small>
          <label>
            Funding source
            <select
              value={issueForm.fundingKind}
              onChange={(event) =>
                setIssueForm({
                  ...issueForm,
                  fundingKind: event.target.value as "verified_movement" | "adjustment",
                })
              }
            >
              <option value="verified_movement">Settled payment movement</option>
              <option value="adjustment">Authorized adjustment</option>
            </select>
          </label>
          {issueForm.fundingKind === "verified_movement" ? (
            <>
              <label>
                Settled payment movement ID
                <input
                  required
                  value={issueForm.movementId}
                  onChange={(event) =>
                    setIssueForm({ ...issueForm, movementId: event.target.value })
                  }
                />
              </label>
              <small>
                Find movement IDs in <a href="/admin/payments">Payments</a> after settlement.
              </small>
            </>
          ) : (
            <label>
              Adjustment reason
              <textarea
                required
                rows={2}
                value={issueForm.adjustmentReason}
                onChange={(event) =>
                  setIssueForm({ ...issueForm, adjustmentReason: event.target.value })
                }
              />
            </label>
          )}
          {fieldError ? (
            <p role="alert" id="issue-field-error">
              {fieldError}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={busy}
            aria-describedby={fieldError ? "issue-field-error" : undefined}
          >
            {busy ? "Issuing…" : "Issue gift card"}
          </button>
        </form>
      </section>

      <section aria-labelledby="cards-heading">
        <h2 id="cards-heading">Cards</h2>
        <label>
          Filter by status
          <select value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}>
            <option value="all">All statuses</option>
            {Object.entries(STATE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {visibleCards.length === 0 ? (
          <p>
            {cards.length === 0
              ? "No gift cards yet. Issue one above to begin."
              : "No gift cards match this status filter."}
          </p>
        ) : null}
        <ul>
          {visibleCards.map((card) => (
            <li key={card.id}>
              <button
                type="button"
                aria-pressed={selected?.id === card.id}
                onClick={() => void openCard(card.id)}
              >
                {card.maskedCode} · {STATE_LABELS[card.state] ?? card.state} · available{" "}
                {formatMinor(card.availableMinor, card.currency)} · balance{" "}
                {formatMinor(card.balanceMinor, card.currency)} · held{" "}
                {formatMinor(card.heldMinor, card.currency)}
                {card.expiresAt ? ` · expires ${formatTimestamp(card.expiresAt)}` : " · no expiry"}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {selected ? (
        <section aria-labelledby="card-detail-heading" aria-live="polite">
          <h2 id="card-detail-heading">Gift card {selected.maskedCode}</h2>
          <p>
            Status: <strong>{STATE_LABELS[selected.state] ?? selected.state}</strong> ·{" "}
            {selected.currency} ·{" "}
            {selected.fundingKind === "verified_movement"
              ? "funded by settled movement"
              : "authorized adjustment"}{" "}
            · {selected.expiresAt ? `expires ${formatTimestamp(selected.expiresAt)}` : "no expiry"}{" "}
            · source {selected.sourceKey} · revision {selected.revision}
          </p>
          <dl>
            <dt>Balance</dt>
            <dd>{formatMinor(selected.balanceMinor, selected.currency)}</dd>
            <dt>Reserved by active holds</dt>
            <dd>{formatMinor(selected.heldMinor, selected.currency)}</dd>
            <dt>Available to apply</dt>
            <dd>
              <strong>{formatMinor(selected.availableMinor, selected.currency)}</strong>
            </dd>
          </dl>

          <h3>Apply to an order</h3>
          <p>
            Enter the full card code as proof. A reservation deducts available value immediately
            without posting a debit; capture posts exactly one debit, while release returns the
            reserved value once.
          </p>
          <form onSubmit={submitApplication} noValidate>
            <label>
              Full card code
              <input
                required
                autoComplete="off"
                spellCheck={false}
                value={applicationForm.proof}
                onChange={(event) =>
                  setApplicationForm({ ...applicationForm, proof: event.target.value })
                }
              />
            </label>
            <label>
              Order reference
              <input
                required
                value={applicationForm.orderKey}
                onChange={(event) =>
                  setApplicationForm({ ...applicationForm, orderKey: event.target.value })
                }
              />
            </label>
            <label>
              Amount to reserve (minor units)
              <input
                type="number"
                min={1}
                max={selected.availableMinor}
                required
                value={applicationForm.amountMinor}
                onChange={(event) =>
                  setApplicationForm({ ...applicationForm, amountMinor: event.target.value })
                }
              />
            </label>
            <button type="submit" disabled={busy}>
              {busy ? "Reserving…" : "Reserve card value"}
            </button>
          </form>

          <h3>Ledger entries</h3>
          {selected.entries.length === 0 ? <p>No entries recorded.</p> : null}
          <table>
            <caption>Append-only credits, debits and reversals</caption>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Kind</th>
                <th scope="col">Change</th>
                <th scope="col">Reference</th>
              </tr>
            </thead>
            <tbody>
              {selected.entries.map((entry) => (
                <tr key={entry.id}>
                  <td>{formatTimestamp(entry.at)}</td>
                  <td>{entry.kind}</td>
                  <td>
                    {entry.delta > 0 ? "+" : ""}
                    {formatMinor(entry.delta, selected.currency)}
                  </td>
                  <td>{entry.reference}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>Reservations</h3>
          {selected.holds.length === 0 ? <p>No reservations yet.</p> : null}
          {selected.holds.length > 0 ? (
            <table>
              <caption>Order reservations and their current state</caption>
              <thead>
                <tr>
                  <th scope="col">Order reference</th>
                  <th scope="col">Amount</th>
                  <th scope="col">State</th>
                  <th scope="col">Expires</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {selected.holds.map((hold) => (
                  <tr key={hold.id}>
                    <td>{hold.orderKey}</td>
                    <td>{formatMinor(hold.amountMinor, selected.currency)}</td>
                    <td>{HOLD_STATE_LABELS[hold.state] ?? hold.state}</td>
                    <td>{formatTimestamp(hold.expiresAt)}</td>
                    <td>
                      {hold.state === "active" ? (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void captureHold(hold)}
                          >
                            Capture {formatMinor(hold.amountMinor, selected.currency)}
                          </button>{" "}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void releaseHold(hold)}
                          >
                            Release reservation
                          </button>
                        </>
                      ) : (
                        <span>—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
