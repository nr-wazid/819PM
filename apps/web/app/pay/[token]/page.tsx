"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

interface PublicPayment {
  paymentId: string;
  purpose: string;
  amountMinor: number;
  currency: string;
  state: string;
  expiresAt: number;
  expired: boolean;
  reconciliationReason: string | null;
}

export default function HostedPaymentPage() {
  const params = useParams<{ token: string }>();
  const [loading, setLoading] = useState(true);
  const [payment, setPayment] = useState<PublicPayment | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const response = await fetch(`/api/v1/public/payments/${encodeURIComponent(params.token)}`, {
      cache: "no-store",
    });
    if (!response.ok) {
      setError("This payment link is unavailable.");
      return;
    }
    const body = (await response.json()) as { payment: PublicPayment };
    setPayment(body.payment);
    setError("");
  }, [params.token]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        await load();
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [load]);

  if (loading)
    return (
      <>
        <h1>Secure deposit payment</h1>
        <p role="status">Loading payment details…</p>
      </>
    );
  return (
    <>
      <h1>Secure deposit payment</h1>
      <p>
        Returning to this page never confirms payment by itself; only the verified provider
        settlement updates the status.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {payment ? (
        <section aria-label="Payment details">
          <h2>
            {payment.amountMinor} {payment.currency} · {payment.state}
          </h2>
          <p>Purpose: {payment.purpose}</p>
          <p>
            Link expires: {new Date(payment.expiresAt).toLocaleString()}
            {payment.expired ? " (expired)" : ""}
          </p>
          {payment.reconciliationReason ? (
            <p>Action required: {payment.reconciliationReason}</p>
          ) : null}
          {payment.state === "pending" && !payment.expired ? (
            <p>Waiting for verified provider confirmation. You may safely reload this page.</p>
          ) : null}
          {payment.state === "pending" && payment.expired ? (
            <p role="alert">
              This payment link has expired. Ask staff to create a new link; refreshing this page
              cannot revive or confirm it.
            </p>
          ) : null}
          {payment.state === "requires_action" ? (
            <p>Additional action or reconciliation is required before the payment can complete.</p>
          ) : null}
          {payment.state === "disputed" ? (
            <p role="alert">
              This payment is under provider dispute review. Staff must reconcile it before any
              refund or further action.
            </p>
          ) : null}
          {payment.state === "settled" ? <p>Payment confirmed.</p> : null}
          {payment.state === "partially_refunded" ? (
            <p>Payment confirmed and partially refunded.</p>
          ) : null}
          {payment.state === "refunded" ? <p>Payment fully refunded.</p> : null}
          <button type="button" onClick={() => void load()}>
            Refresh status
          </button>
        </section>
      ) : null}
    </>
  );
}
