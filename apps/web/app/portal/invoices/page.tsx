"use client";

import { useCallback, useEffect, useState } from "react";

interface InvoiceLine {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  amountMinor: number;
}
function keyedInvoiceLines(lines: InvoiceLine[]) {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const base = `${line.description}|${line.quantity}|${line.unitPriceMinor}|${line.amountMinor}`;
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    return { key: `${base}|${occurrence}`, line };
  });
}
interface Receipt {
  id: string;
  number: string;
  snapshot: Record<string, unknown>;
  createdAt: number;
}
interface PortalInvoice {
  id: string;
  number: string | null;
  currency: string;
  lines: InvoiceLine[];
  totalMinor: number;
  dueDate: string;
  state: string;
  balanceMinor: number;
  paymentsMinor: number;
  netPaymentsMinor: number;
  refundsMinor: number;
  creditsMinor: number;
  adjustmentsMinor: number;
  sellerSnapshot: Record<string, unknown> | null;
  issuedAt: number | null;
  credits: Array<{
    id: string;
    number: string;
    amountMinor: number;
    reason: string;
    kind: string;
  }>;
  refunds: Array<{ id: string; amountMinor: number; createdAt: number }>;
  adjustments: Array<{
    id: string;
    number: string;
    amountMinor: number;
    reason: string;
    createdAt: number;
  }>;
  receipts: Receipt[];
  updatedAt: number;
}

const STATE_LABELS: Record<string, string> = {
  draft: "Draft",
  issued: "Issued",
  partial: "Partially paid",
  paid: "Paid",
  overdue: "Overdue",
  credited: "Credited",
  void: "Void",
};

function formatMinor(minor: number, currency: string): string {
  return `${currency} ${Math.trunc(minor / 100).toLocaleString()}.${Math.abs(minor % 100)
    .toString()
    .padStart(2, "0")}`;
}
function formatDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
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

export default function PortalInvoicesPage() {
  const [loading, setLoading] = useState(true);
  const [invoices, setInvoices] = useState<PortalInvoice[]>([]);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/portal/invoices", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Your invoices could not be loaded."));
      return;
    }
    const body = (await response.json()) as { invoices: PortalInvoice[] };
    setInvoices(body.invoices);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        await load();
      } catch {
        if (!cancelled)
          setError("Your invoices could not be loaded. Retry when the connection returns.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function openReceipt(receiptId: string) {
    setBusyId(receiptId);
    setError("");
    try {
      const response = await fetch(`/api/v1/portal/receipts/${encodeURIComponent(receiptId)}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        setError(await errorMessage(response, "That receipt could not be loaded."));
        return;
      }
      const body = (await response.json()) as { receipt: Receipt };
      setReceipt(body.receipt);
    } catch {
      setError("That receipt could not be loaded.");
    } finally {
      setBusyId("");
    }
  }

  if (loading) {
    return (
      <>
        <h1>Invoices and receipts</h1>
        <p role="status">Loading your invoices…</p>
      </>
    );
  }

  return (
    <>
      <h1>Invoices and receipts</h1>
      <p>
        Only invoices for your linked contact are shown. Receipts preserve the seller, recipient and
        line details from when the invoice was issued.
      </p>
      <p>
        <a href="/portal">Back to portal</a> · <a href="/portal/payments">Payments</a> ·{" "}
        <a href="/">Home</a>
      </p>
      {error ? (
        <div className="error" role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => void load()}>
            Retry
          </button>
        </div>
      ) : null}
      {receipt ? (
        <article aria-labelledby="portal-receipt-heading">
          <h2 id="portal-receipt-heading">Receipt {receipt.number}</h2>
          <p>Issued {new Date(receipt.createdAt).toLocaleString()}</p>
          <pre>{JSON.stringify(receipt.snapshot, null, 2)}</pre>
          <button type="button" onClick={() => window.print()}>
            Print receipt
          </button>
          <button type="button" onClick={() => setReceipt(null)}>
            Back to invoices
          </button>
        </article>
      ) : null}
      {invoices.length === 0 && !error ? <p>No invoices have been issued yet.</p> : null}
      {invoices.map((invoice) => (
        <article key={invoice.id} aria-labelledby={`invoice-${invoice.id}-heading`}>
          <h2 id={`invoice-${invoice.id}-heading`}>
            {invoice.number ? `Invoice ${invoice.number}` : "Invoice"} ·{" "}
            {STATE_LABELS[invoice.state] ?? invoice.state}
          </h2>
          <p>
            Due {formatDate(invoice.dueDate)} · {invoice.currency}
            {invoice.state === "overdue" ? " · Payment is overdue" : ""}
          </p>
          <dl>
            <dt>Total</dt>
            <dd>{formatMinor(invoice.totalMinor, invoice.currency)}</dd>
            <dt>Payments received (net of refunds)</dt>
            <dd>{formatMinor(invoice.netPaymentsMinor, invoice.currency)}</dd>
            <dt>Payment refunds recorded</dt>
            <dd>{formatMinor(invoice.refundsMinor, invoice.currency)}</dd>
            <dt>Credits and credit notes</dt>
            <dd>{formatMinor(invoice.creditsMinor, invoice.currency)}</dd>
            <dt>Balance due</dt>
            <dd>
              <strong>{formatMinor(invoice.balanceMinor, invoice.currency)}</strong>
            </dd>
          </dl>
          <table>
            <caption>Invoice lines</caption>
            <thead>
              <tr>
                <th scope="col">Description</th>
                <th scope="col">Quantity</th>
                <th scope="col">Unit price</th>
                <th scope="col">Total</th>
              </tr>
            </thead>
            <tbody>
              {keyedInvoiceLines(invoice.lines).map(({ key, line }) => (
                <tr key={key}>
                  <td>{line.description}</td>
                  <td>{line.quantity}</td>
                  <td>{formatMinor(line.unitPriceMinor, invoice.currency)}</td>
                  <td>{formatMinor(line.amountMinor, invoice.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {invoice.sellerSnapshot ? (
            <details>
              <summary>Seller details at issue</summary>
              <pre>{JSON.stringify(invoice.sellerSnapshot, null, 2)}</pre>
            </details>
          ) : null}
          <h3>Corrections and adjustments</h3>
          {invoice.credits.length === 0 &&
          invoice.refunds.length === 0 &&
          invoice.adjustments.length === 0 ? (
            <p>No credits, refunds or adjustments recorded.</p>
          ) : (
            <ul>
              {invoice.credits.map((credit) => (
                <li key={credit.id}>
                  {credit.kind === "credit_note" ? "Credit note" : "Credit"} {credit.number} ·{" "}
                  {formatMinor(credit.amountMinor, invoice.currency)} · {credit.reason}
                </li>
              ))}
              {invoice.refunds.map((refund) => (
                <li key={refund.id}>
                  Payment refund · {formatMinor(refund.amountMinor, invoice.currency)}
                </li>
              ))}
              {invoice.adjustments.map((adjustment) => (
                <li key={adjustment.id}>
                  Adjustment {adjustment.number} ·{" "}
                  {formatMinor(adjustment.amountMinor, invoice.currency)} · {adjustment.reason}
                </li>
              ))}
            </ul>
          )}
          <h3>Receipts</h3>
          {invoice.receipts.length === 0 ? (
            <p>
              No receipt yet. A receipt appears after a matching payment is applied; pending
              checkout is not counted as paid.
            </p>
          ) : null}
          <ul>
            {invoice.receipts.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  disabled={busyId === entry.id}
                  onClick={() => void openReceipt(entry.id)}
                >
                  {busyId === entry.id ? "Loading receipt…" : `View receipt ${entry.number}`}
                </button>
              </li>
            ))}
          </ul>
        </article>
      ))}
    </>
  );
}
