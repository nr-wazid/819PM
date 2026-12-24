"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface PaymentRefund {
  id: string;
  requestKey: string;
  amountMinor: number;
  state: string;
}
interface PaymentView {
  id: string;
  sourceKey: string;
  purpose: string;
  pricingVersion: string;
  amountMinor: number;
  currency: string;
  state: string;
  reconciliationReason: string | null;
  checkoutExpiresAt: number;
  checkoutExpired: boolean;
  version: number;
  attempts: Array<{ id: string; connectionId: string; providerRef: string | null }>;
  movements: Array<{ id: string; kind: string; amountMinor: number; postedAt: number }>;
  refunds: PaymentRefund[];
  disputes: Array<{
    id: string;
    providerDisputeId: string;
    amountMinor: number;
    state: string;
    reason: string | null;
  }>;
  netMinor: number;
  refundableMinor: number;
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

export default function PaymentsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [payments, setPayments] = useState<PaymentView[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ sourceKey: "", purpose: "", pricingVersion: "" });
  const [refunds, setRefunds] = useState<
    Record<string, { requestKey: string; amountMinor: string }>
  >({});

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/payments", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Payments could not be loaded."));
      return;
    }
    const body = (await response.json()) as { payments: PaymentView[] };
    setPayments(body.payments);
    setError("");
  }, []);
  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const session = (await (
          await fetch("/api/auth/get-session", { credentials: "same-origin" })
        )
          .json()
          .catch(() => null)) as { user?: unknown } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (!cancelled) await load();
      } catch {
        if (!cancelled) setError("Payments could not be loaded.");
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
        setError(await errorMessage(response, "The payment action failed."));
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { checkoutUrl?: string | null };
      setMessage(body.checkoutUrl ? `${success} Hosted link: ${body.checkoutUrl}` : success);
      await load();
    } catch {
      setError("The payment action failed. Retry keeps saved state.");
    } finally {
      setBusy(false);
    }
  }
  async function createPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runAction(
      () =>
        fetch("/api/v1/payments", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(form),
        }),
      "Payment intent created.",
    );
  }
  async function requestRefund(paymentId: string, preview: boolean) {
    const draft = refunds[paymentId] ?? { requestKey: "", amountMinor: "" };
    const amountMinor = Number(draft.amountMinor);
    if (preview) {
      await runAction(
        () =>
          fetch(`/api/v1/payments/${encodeURIComponent(paymentId)}/refund-preview`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ amountMinor }),
          }),
        "Refund preview checked.",
      );
      return;
    }
    await runAction(
      () =>
        fetch(`/api/v1/payments/${encodeURIComponent(paymentId)}/refunds`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ requestKey: draft.requestKey, amountMinor }),
        }),
      "Refund requested.",
    );
  }
  if (loading)
    return (
      <>
        <h1>Payments and deposits</h1>
        <p>
          If the required payment provider connection expires, new payment links are blocked with
          recovery guidance, setup readiness reopens, and existing published pages remain available.
          Renew and test the provider in{" "}
          <a href="/admin/setup#provider-recovery">setup provider recovery</a>.
        </p>
        <p role="status">Loading payments…</p>
      </>
    );
  return (
    <>
      <h1>Payments and deposits</h1>
      <p>
        Create hosted deposit links, reconcile verified provider settlements and reserve refunds
        against settled balances.
      </p>
      <p>
        If the required payment provider connection expires, new payment links are blocked with
        recovery guidance, setup readiness reopens, and existing published pages remain available.
        Renew and test the provider in{" "}
        <a href="/admin/setup#provider-recovery">setup provider recovery</a>.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/orders">Orders</a> ·{" "}
        <a href="/admin/bookings">Bookings</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <section aria-labelledby="payment-create-heading">
        <h2 id="payment-create-heading">Create payment intent</h2>
        <form onSubmit={createPayment}>
          <label>
            Source key
            <input
              required
              value={form.sourceKey}
              onChange={(e) => setForm({ ...form, sourceKey: e.target.value })}
            />
          </label>
          <label>
            Purpose (booking_deposit:&lt;bookingId&gt;, booking_full:&lt;bookingId&gt;,
            order_payment:&lt;orderId&gt; or membership:&lt;planId&gt;:&lt;contactId&gt;)
            <input
              required
              value={form.purpose}
              onChange={(e) => setForm({ ...form, purpose: e.target.value })}
            />
          </label>
          <label>
            Pricing version
            <input
              required
              value={form.pricingVersion}
              onChange={(e) => setForm({ ...form, pricingVersion: e.target.value })}
            />
          </label>
          <button type="submit" disabled={busy}>
            Create payment
          </button>
        </form>
      </section>
      <section aria-labelledby="payment-list-heading">
        <h2 id="payment-list-heading">Payments</h2>
        {payments.length === 0 ? <p>No payments yet.</p> : null}
        {payments.map((payment) => (
          <article key={payment.id} aria-label={`Payment ${payment.id}`}>
            <h3>
              {payment.state} · {payment.amountMinor} {payment.currency}
            </h3>
            <p>
              Purpose {payment.purpose} · pricing {payment.pricingVersion} · source{" "}
              {payment.sourceKey}
            </p>
            <p>
              Net {payment.netMinor} · refundable {payment.refundableMinor} · version{" "}
              {payment.version} · link expires{" "}
              {new Date(payment.checkoutExpiresAt).toLocaleString()}
              {payment.checkoutExpired ? " (expired)" : ""}
            </p>
            {payment.reconciliationReason ? (
              <p role="alert">
                Reconciliation required: <strong>{payment.reconciliationReason}</strong>
              </p>
            ) : null}
            {payment.disputes.length > 0 ? (
              <div>
                <h4>Disputes</h4>
                <ul>
                  {payment.disputes.map((dispute) => (
                    <li key={dispute.id}>
                      {dispute.providerDisputeId} · {dispute.amountMinor} {payment.currency} ·{" "}
                      {dispute.state}
                      {dispute.reason ? ` — ${dispute.reason}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {payment.reconciliationReason ? (
              <p>Reconciliation: {payment.reconciliationReason}</p>
            ) : null}
            <h4>Attempts</h4>
            <ul>
              {payment.attempts.map((attempt) => (
                <li key={attempt.id}>
                  {attempt.connectionId} · {attempt.providerRef ?? "no provider ref"}
                </li>
              ))}
            </ul>
            <h4>Movements</h4>
            <ul>
              {payment.movements.map((movement) => (
                <li key={movement.id}>
                  {movement.kind} {movement.amountMinor} ·{" "}
                  {new Date(movement.postedAt).toLocaleString()}
                </li>
              ))}
            </ul>
            <h4>Refunds</h4>
            <ul>
              {payment.refunds.map((refund) => (
                <li key={refund.id}>
                  {refund.requestKey} · {refund.amountMinor} · {refund.state}
                </li>
              ))}
            </ul>
            <div>
              <label>
                Refund request key
                <input
                  value={refunds[payment.id]?.requestKey ?? ""}
                  onChange={(e) =>
                    setRefunds({
                      ...refunds,
                      [payment.id]: {
                        requestKey: e.target.value,
                        amountMinor: refunds[payment.id]?.amountMinor ?? "",
                      },
                    })
                  }
                />
              </label>
              <label>
                Refund amount
                <input
                  type="number"
                  min={1}
                  value={refunds[payment.id]?.amountMinor ?? ""}
                  onChange={(e) =>
                    setRefunds({
                      ...refunds,
                      [payment.id]: {
                        requestKey: refunds[payment.id]?.requestKey ?? "",
                        amountMinor: e.target.value,
                      },
                    })
                  }
                />
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => void requestRefund(payment.id, true)}
              >
                Preview refund
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void requestRefund(payment.id, false)}
              >
                Request refund
              </button>
            </div>
          </article>
        ))}
      </section>
    </>
  );
}
