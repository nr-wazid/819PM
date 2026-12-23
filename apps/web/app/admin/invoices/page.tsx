"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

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
interface Invoice {
  id: string;
  sourceKey: string;
  number: string | null;
  contactId: string;
  contactDisplay: string;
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
  refunds: Array<{
    id: string;
    refundId: string;
    movementId: string;
    amountMinor: number;
    createdAt: number;
  }>;
  adjustments: Array<{
    id: string;
    number: string;
    amountMinor: number;
    reason: string;
    createdAt: number;
  }>;
  reminders: Array<{
    id: string;
    sourceKey: string;
    scheduledFor: number;
    state: string;
    note: string | null;
    sentAt: number | null;
  }>;
  sellerSnapshot: Record<string, unknown> | null;
  recipientSnapshot: Record<string, unknown> | null;
  issuedAt: number | null;
  applications: Array<{ id: string; movementId: string; amountMinor: number }>;
  receipts: Receipt[];
  credits: Array<{
    id: string;
    number: string;
    amountMinor: number;
    reason: string;
    kind: string;
    paymentRefundId: string | null;
  }>;
  revision: number;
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
  const whole = Math.trunc(minor / 100);
  const cents = Math.abs(minor % 100)
    .toString()
    .padStart(2, "0");
  return `${currency} ${whole.toLocaleString()}.${cents}`;
}

function formatDate(value: string): string {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      });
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

export default function InvoicesAdminPage() {
  const [loading, setLoading] = useState(true);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [traceId, setTraceId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [createForm, setCreateForm] = useState({
    sourceKey: "",
    contactId: "",
    currency: "USD",
    dueDate: new Date(Date.now() + 14 * 24 * 60 * 60_000).toISOString().slice(0, 10),
    lines: [{ key: "line-1", description: "", quantity: "1", unitPriceMinor: "" }],
  });
  const nextLineKey = useRef(2);
  const [issueTotal, setIssueTotal] = useState("");
  const [movementId, setMovementId] = useState("");
  const [creditForm, setCreditForm] = useState({ amountMinor: "", reason: "" });
  const [creditNoteForm, setCreditNoteForm] = useState({
    amountMinor: "",
    reason: "",
    paymentId: "",
    refundRequestKey: "",
  });
  const [adjustmentForm, setAdjustmentForm] = useState({
    sourceKey: "",
    amountMinor: "",
    reason: "",
  });
  const [reminderForm, setReminderForm] = useState({
    sourceKey: "",
    scheduledLocal: "",
    note: "",
  });
  const [voidReason, setVoidReason] = useState("");

  const load = useCallback(
    async (stateFilter: string = filter) => {
      const params = new URLSearchParams();
      if (stateFilter !== "all") params.set("state", stateFilter);
      const query = params.toString();
      const response = await fetch(`/api/v1/invoices${query ? `?${query}` : ""}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        const info = await errorInfo(response, "Invoices could not be loaded.");
        setError(info.message);
        setTraceId(info.traceId);
        return;
      }
      const body = (await response.json()) as { invoices: Invoice[] };
      setInvoices(body.invoices);
      setError("");
      setTraceId("");
      if (selected) {
        const refreshed = body.invoices.find((entry) => entry.id === selected.id);
        if (refreshed) {
          setSelected(refreshed);
          setIssueTotal(String(refreshed.totalMinor));
        }
      }
    },
    [filter, selected],
  );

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
        if (!cancelled) await load("all");
      } catch {
        if (!cancelled) setError("Invoices could not be loaded. Check the connection and retry.");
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
    if (busy) return false;
    setBusy(true);
    setError("");
    setFieldError("");
    setTraceId("");
    setMessage("");
    try {
      const response = await action();
      if (!response.ok) {
        const info = await errorInfo(response, "The invoice action failed.");
        setError(info.message);
        setTraceId(info.traceId);
        return false;
      }
      setMessage(success);
      await load();
      return true;
    } catch {
      setError(
        "The invoice action failed. Your saved inputs were kept; retry when the connection returns.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function createInvoice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lines = createForm.lines.map((line, index) => ({ ...line, index }));
    const invalid = lines.find(
      (line) =>
        line.description.trim().length === 0 ||
        !Number.isSafeInteger(Number(line.quantity)) ||
        Number(line.quantity) < 1 ||
        !Number.isSafeInteger(Number(line.unitPriceMinor)) ||
        Number(line.unitPriceMinor) < 0,
    );
    if (invalid) {
      setFieldError(
        `Line ${invalid.index + 1}: enter a description, whole quantity of at least 1 and unit price in minor units.`,
      );
      return;
    }
    const body = {
      sourceKey: createForm.sourceKey.trim(),
      contactId: createForm.contactId.trim(),
      currency: createForm.currency.toUpperCase(),
      dueDate: createForm.dueDate,
      lines: lines.map((line) => ({
        description: line.description.trim(),
        quantity: Number(line.quantity),
        unitPriceMinor: Number(line.unitPriceMinor),
      })),
    };
    const ok = await runAction(
      () =>
        fetch("/api/v1/invoices", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      "Draft invoice created.",
    );
    if (ok) {
      setCreateForm((current) => ({
        ...current,
        sourceKey: "",
        lines: [{ key: "line-1", description: "", quantity: "1", unitPriceMinor: "" }],
      }));
    }
  }

  async function openInvoice(invoiceId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setReceipt(null);
    try {
      const response = await fetch(`/api/v1/invoices/${encodeURIComponent(invoiceId)}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        const info = await errorInfo(response, "Invoice detail could not be loaded.");
        setError(info.message);
        return;
      }
      const body = (await response.json()) as { invoice: Invoice };
      setSelected(body.invoice);
      setIssueTotal(String(body.invoice.totalMinor));
      setMovementId("");
      setCreditForm({ amountMinor: "", reason: "" });
      setCreditNoteForm({ amountMinor: "", reason: "", paymentId: "", refundRequestKey: "" });
      setAdjustmentForm({ sourceKey: "", amountMinor: "", reason: "" });
      setReminderForm({ sourceKey: "", scheduledLocal: "", note: "" });
      setVoidReason("");
    } catch {
      setError("Invoice detail could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function issueCreditNote() {
    if (!selected) return;
    const amountMinor = Number(creditNoteForm.amountMinor);
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || !creditNoteForm.reason.trim()) {
      setFieldError("Credit note needs a positive amount and reason.");
      return;
    }
    const hasPayment = creditNoteForm.paymentId.trim().length > 0;
    const hasRefundKey = creditNoteForm.refundRequestKey.trim().length > 0;
    if (hasPayment !== hasRefundKey) {
      setFieldError("Provide both paymentId and refundRequestKey, or neither.");
      return;
    }
    const ok = await runAction(
      () =>
        fetch(`/api/v1/invoices/${encodeURIComponent(selected.id)}/credit-notes`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            amountMinor,
            reason: creditNoteForm.reason.trim(),
            ...(hasPayment
              ? {
                  paymentId: creditNoteForm.paymentId.trim(),
                  refundRequestKey: creditNoteForm.refundRequestKey.trim(),
                }
              : {}),
          }),
        }),
      "Credit note issued.",
    );
    if (ok) setCreditNoteForm({ amountMinor: "", reason: "", paymentId: "", refundRequestKey: "" });
  }

  async function issueAdjustment() {
    if (!selected) return;
    const amountMinor = Number(adjustmentForm.amountMinor);
    if (
      !adjustmentForm.sourceKey.trim() ||
      !Number.isSafeInteger(amountMinor) ||
      amountMinor === 0 ||
      !adjustmentForm.reason.trim()
    ) {
      setFieldError("Adjustment needs a source key, non-zero whole amount and reason.");
      return;
    }
    const ok = await runAction(
      () =>
        fetch(`/api/v1/invoices/${encodeURIComponent(selected.id)}/adjustments`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sourceKey: adjustmentForm.sourceKey.trim(),
            amountMinor,
            reason: adjustmentForm.reason.trim(),
          }),
        }),
      "Adjustment recorded.",
    );
    if (ok) setAdjustmentForm({ sourceKey: "", amountMinor: "", reason: "" });
  }

  async function scheduleReminder() {
    if (!selected) return;
    const scheduledFor = reminderForm.scheduledLocal
      ? Date.parse(reminderForm.scheduledLocal)
      : Number.NaN;
    if (!reminderForm.sourceKey.trim() || !Number.isFinite(scheduledFor)) {
      setFieldError("Reminder needs a source key and scheduled date/time.");
      return;
    }
    const ok = await runAction(
      () =>
        fetch(`/api/v1/invoices/${encodeURIComponent(selected.id)}/reminders`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sourceKey: reminderForm.sourceKey.trim(),
            scheduledFor,
            ...(reminderForm.note.trim() ? { note: reminderForm.note.trim() } : {}),
          }),
        }),
      "Due reminder scheduled.",
    );
    if (ok) setReminderForm({ sourceKey: "", scheduledLocal: "", note: "" });
  }

  async function cancelReminder(reminderId: string) {
    if (!selected) return;
    await runAction(
      () =>
        fetch(
          `/api/v1/invoices/${encodeURIComponent(selected.id)}/reminders/${encodeURIComponent(reminderId)}/cancel`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: "{}",
          },
        ),
      "Reminder cancelled.",
    );
  }

  async function openReceipt(receiptId: string) {
    try {
      const response = await fetch(`/api/v1/billing/receipts/${encodeURIComponent(receiptId)}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        const info = await errorInfo(response, "Receipt could not be loaded.");
        setError(info.message);
        return;
      }
      const body = (await response.json()) as { receipt: Receipt };
      setReceipt(body.receipt);
    } catch {
      setError("Receipt could not be loaded.");
    }
  }

  const draftTotal = createForm.lines.reduce((sum, line) => {
    const qty = Number(line.quantity);
    const price = Number(line.unitPriceMinor);
    return (
      sum +
      (Number.isFinite(qty) && Number.isFinite(price) && qty >= 0 && price >= 0 ? qty * price : 0)
    );
  }, 0);

  if (loading) {
    return (
      <>
        <h1>Invoices and receipts</h1>
        <p role="status">Loading invoices…</p>
      </>
    );
  }

  return (
    <>
      <h1>Invoices and receipts</h1>
      <p>
        Create an itemized invoice, issue it with a frozen seller/recipient snapshot and reconcile
        settled payment movements into a readable balance and private receipts.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/payments">Payments</a> ·{" "}
        <a href="/admin/orders">Orders</a> · <a href="/portal/invoices">Portal invoices</a>
      </p>
      {error ? (
        <div className="error" role="alert">
          <p>{error}</p>
          {traceId ? <p>Support trace: {traceId}</p> : null}
          <button type="button" onClick={() => void load(filter)}>
            Retry loading
          </button>
        </div>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="invoice-create-heading">
        <h2 id="invoice-create-heading">Create draft invoice</h2>
        <form onSubmit={createInvoice} noValidate>
          <p>All amounts are in minor units; the server recomputes every line and total.</p>
          <label>
            Unique source key
            <input
              required
              value={createForm.sourceKey}
              aria-describedby="source-key-help"
              onChange={(event) => setCreateForm({ ...createForm, sourceKey: event.target.value })}
            />
          </label>
          <small id="source-key-help">
            Reusing the same key returns the existing draft without duplicating it.
          </small>
          <label>
            Contact ID
            <input
              required
              value={createForm.contactId}
              onChange={(event) => setCreateForm({ ...createForm, contactId: event.target.value })}
            />
          </label>
          <label>
            Currency
            <input
              required
              maxLength={3}
              pattern="[A-Za-z]{3}"
              value={createForm.currency}
              onChange={(event) => setCreateForm({ ...createForm, currency: event.target.value })}
            />
          </label>
          <label>
            Due date
            <input
              type="date"
              required
              value={createForm.dueDate}
              onChange={(event) => setCreateForm({ ...createForm, dueDate: event.target.value })}
            />
          </label>
          <fieldset>
            <legend>Invoice lines</legend>
            {createForm.lines.map((line, index) => (
              <fieldset key={line.key}>
                <legend>Invoice line {index + 1}</legend>
                <label>
                  Description
                  <input
                    required
                    value={line.description}
                    onChange={(event) => {
                      const next = [...createForm.lines];
                      next[index] = { ...line, description: event.target.value };
                      setCreateForm({ ...createForm, lines: next });
                    }}
                  />
                </label>
                <label>
                  Quantity
                  <input
                    type="number"
                    min={1}
                    required
                    value={line.quantity}
                    onChange={(event) => {
                      const next = [...createForm.lines];
                      next[index] = { ...line, quantity: event.target.value };
                      setCreateForm({ ...createForm, lines: next });
                    }}
                  />
                </label>
                <label>
                  Unit price (minor units)
                  <input
                    type="number"
                    min={0}
                    required
                    value={line.unitPriceMinor}
                    onChange={(event) => {
                      const next = [...createForm.lines];
                      next[index] = { ...line, unitPriceMinor: event.target.value };
                      setCreateForm({ ...createForm, lines: next });
                    }}
                  />
                </label>
                {createForm.lines.length > 1 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCreateForm({
                        ...createForm,
                        lines: createForm.lines.filter((_, lineIndex) => lineIndex !== index),
                      })
                    }
                  >
                    Remove line {index + 1}
                  </button>
                ) : null}
              </fieldset>
            ))}
            <button
              type="button"
              onClick={() =>
                setCreateForm({
                  ...createForm,
                  lines: [
                    ...createForm.lines,
                    {
                      key: `line-${nextLineKey.current++}`,
                      description: "",
                      quantity: "1",
                      unitPriceMinor: "",
                    },
                  ],
                })
              }
            >
              Add another line
            </button>
          </fieldset>
          {fieldError ? (
            <p role="alert" id="invoice-create-error">
              {fieldError}
            </p>
          ) : null}
          <p>
            Draft total preview:{" "}
            <strong>{formatMinor(draftTotal, createForm.currency.toUpperCase())}</strong> across{" "}
            {createForm.lines.length} line{createForm.lines.length === 1 ? "" : "s"}.
          </p>
          <button
            type="submit"
            disabled={busy}
            aria-describedby={fieldError ? "invoice-create-error" : undefined}
          >
            {busy ? "Creating invoice…" : "Create draft invoice"}
          </button>
        </form>
      </section>

      <section aria-labelledby="invoice-list-heading">
        <h2 id="invoice-list-heading">Invoices</h2>
        <label>
          Filter by status
          <select
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              void load(event.target.value);
            }}
          >
            <option value="all">All statuses</option>
            {Object.entries(STATE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {invoices.length === 0 ? (
          <p>
            {filter === "all"
              ? "No invoices yet. Create a draft invoice above to begin."
              : "No invoices match this status filter."}
          </p>
        ) : null}
        <ul>
          {invoices.map((invoice) => (
            <li key={invoice.id}>
              <button
                type="button"
                aria-pressed={selected?.id === invoice.id}
                onClick={() => void openInvoice(invoice.id)}
              >
                {invoice.number ?? "Unnumbered draft"} · {invoice.contactDisplay} ·{" "}
                {STATE_LABELS[invoice.state] ?? invoice.state} · balance{" "}
                {formatMinor(invoice.balanceMinor, invoice.currency)} · due{" "}
                {formatDate(invoice.dueDate)}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {selected ? (
        <section aria-labelledby="invoice-detail-heading" aria-live="polite">
          <h2 id="invoice-detail-heading">
            {selected.number ? `Invoice ${selected.number}` : "Draft invoice"} ·{" "}
            {selected.contactDisplay}
          </h2>
          <p>
            Status: <strong>{STATE_LABELS[selected.state] ?? selected.state}</strong> · due{" "}
            {formatDate(selected.dueDate)} · {selected.currency} · revision {selected.revision}
          </p>
          <dl>
            <dt>Total</dt>
            <dd>{formatMinor(selected.totalMinor, selected.currency)}</dd>
            <dt>Payments applied (gross)</dt>
            <dd>{formatMinor(selected.paymentsMinor, selected.currency)}</dd>
            <dt>Payment refunds recorded</dt>
            <dd>{formatMinor(selected.refundsMinor, selected.currency)}</dd>
            <dt>Net payments</dt>
            <dd>{formatMinor(selected.netPaymentsMinor, selected.currency)}</dd>
            <dt>Credits and credit notes</dt>
            <dd>{formatMinor(selected.creditsMinor, selected.currency)}</dd>
            <dt>Adjustments</dt>
            <dd>{formatMinor(selected.adjustmentsMinor, selected.currency)}</dd>
            <dt>Outstanding balance</dt>
            <dd>
              <strong>{formatMinor(selected.balanceMinor, selected.currency)}</strong>
            </dd>
          </dl>
          <h3>Line items</h3>
          <table>
            <caption>Frozen invoice lines for {selected.number ?? "draft"}</caption>
            <thead>
              <tr>
                <th scope="col">Description</th>
                <th scope="col">Quantity</th>
                <th scope="col">Unit price</th>
                <th scope="col">Line total</th>
              </tr>
            </thead>
            <tbody>
              {keyedInvoiceLines(selected.lines).map(({ key, line }) => (
                <tr key={key}>
                  <td>{line.description}</td>
                  <td>{line.quantity}</td>
                  <td>{formatMinor(line.unitPriceMinor, selected.currency)}</td>
                  <td>{formatMinor(line.amountMinor, selected.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {selected.state === "draft" ? (
            <div>
              <h3>Issue invoice</h3>
              <p>
                Confirm the expected total. If another tab changed the draft, issuing is refused and
                this form stays open.
              </p>
              <label>
                Expected total (minor units)
                <input
                  type="number"
                  min={1}
                  value={issueTotal}
                  onChange={(event) => setIssueTotal(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () =>
                      fetch(`/api/v1/invoices/${encodeURIComponent(selected.id)}/issue`, {
                        method: "POST",
                        credentials: "same-origin",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({ expectedTotal: Number(issueTotal) }),
                      }),
                    "Invoice issued and numbered.",
                  )
                }
              >
                {busy ? "Issuing…" : "Issue invoice"}
              </button>
            </div>
          ) : (
            <>
              <h3>Issued snapshots</h3>
              <p>Seller: {JSON.stringify(selected.sellerSnapshot)}</p>
              <p>Recipient: {JSON.stringify(selected.recipientSnapshot)}</p>
              {selected.state === "void" ? (
                <p role="status">
                  This invoice is void. It remains visible for history, is hidden from the customer
                  portal and accepts no payments or credits.
                </p>
              ) : null}
              {(selected.state === "issued" || selected.state === "overdue") &&
              selected.paymentsMinor === 0 &&
              selected.creditsMinor === 0 ? (
                <div>
                  <h3>Void unpaid invoice</h3>
                  <p>
                    Voiding is explicit and permanent. Invoices with payments or credits cannot be
                    voided; correct those with a credit instead.
                  </p>
                  <label>
                    Void reason
                    <input
                      value={voidReason}
                      onChange={(event) => setVoidReason(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || voidReason.trim().length === 0}
                    onClick={() =>
                      void runAction(
                        () =>
                          fetch(`/api/v1/invoices/${encodeURIComponent(selected.id)}/void`, {
                            method: "POST",
                            credentials: "same-origin",
                            headers: { "content-type": "application/json" },
                            body: JSON.stringify({ reason: voidReason.trim() }),
                          }),
                        "Invoice voided.",
                      )
                    }
                  >
                    Void unpaid invoice
                  </button>
                </div>
              ) : null}
              <div>
                <h3>Apply settled payment movement</h3>
                <p>
                  Only matching-currency charge movements can be applied. Replaying the same
                  movement returns the same receipt.
                </p>
                <label>
                  Payment movement ID
                  <input
                    value={movementId}
                    onChange={(event) => setMovementId(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  disabled={busy || movementId.trim().length === 0}
                  onClick={() =>
                    void runAction(
                      () =>
                        fetch(`/api/v1/invoices/${encodeURIComponent(selected.id)}/applications`, {
                          method: "POST",
                          credentials: "same-origin",
                          headers: { "content-type": "application/json" },
                          body: JSON.stringify({ movementId: movementId.trim() }),
                        }),
                      "Payment movement applied and receipt created.",
                    )
                  }
                >
                  Apply movement
                </button>
              </div>
              <div>
                <h3>Add credit</h3>
                <p>Credits reduce the balance explicitly and receive their own number.</p>
                <label>
                  Credit amount (minor units)
                  <input
                    type="number"
                    min={1}
                    value={creditForm.amountMinor}
                    onChange={(event) =>
                      setCreditForm({ ...creditForm, amountMinor: event.target.value })
                    }
                  />
                </label>
                <label>
                  Credit reason
                  <input
                    value={creditForm.reason}
                    onChange={(event) =>
                      setCreditForm({ ...creditForm, reason: event.target.value })
                    }
                  />
                </label>
                <button
                  type="button"
                  disabled={
                    busy ||
                    creditForm.reason.trim().length === 0 ||
                    Number(creditForm.amountMinor) < 1
                  }
                  onClick={() =>
                    void runAction(
                      () =>
                        fetch(`/api/v1/invoices/${encodeURIComponent(selected.id)}/credits`, {
                          method: "POST",
                          credentials: "same-origin",
                          headers: { "content-type": "application/json" },
                          body: JSON.stringify({
                            amountMinor: Number(creditForm.amountMinor),
                            reason: creditForm.reason.trim(),
                          }),
                        }),
                      "Credit issued.",
                    )
                  }
                >
                  Issue credit
                </button>
              </div>
              <div>
                <h3>Issue credit note</h3>
                <p>
                  A numbered credit note reduces the balance. Link it to a succeeded M36 payment
                  refund so refund and credit cancel without phantom debt.
                </p>
                <label>
                  Credit note amount (minor units)
                  <input
                    type="number"
                    min={1}
                    value={creditNoteForm.amountMinor}
                    onChange={(event) =>
                      setCreditNoteForm({ ...creditNoteForm, amountMinor: event.target.value })
                    }
                  />
                </label>
                <label>
                  Credit note reason
                  <input
                    value={creditNoteForm.reason}
                    onChange={(event) =>
                      setCreditNoteForm({ ...creditNoteForm, reason: event.target.value })
                    }
                  />
                </label>
                <label>
                  Refund payment ID (optional)
                  <input
                    value={creditNoteForm.paymentId}
                    onChange={(event) =>
                      setCreditNoteForm({ ...creditNoteForm, paymentId: event.target.value })
                    }
                  />
                </label>
                <label>
                  Refund request key (optional)
                  <input
                    value={creditNoteForm.refundRequestKey}
                    onChange={(event) =>
                      setCreditNoteForm({
                        ...creditNoteForm,
                        refundRequestKey: event.target.value,
                      })
                    }
                  />
                </label>
                <button type="button" disabled={busy} onClick={() => void issueCreditNote()}>
                  Issue credit note
                </button>
              </div>
              <div>
                <h3>Record adjustment</h3>
                <p>
                  Positive adjustments increase the amount due; negative adjustments reduce it and
                  cannot take the balance below zero. sourceKey is idempotent.
                </p>
                <label>
                  Adjustment source key
                  <input
                    value={adjustmentForm.sourceKey}
                    onChange={(event) =>
                      setAdjustmentForm({ ...adjustmentForm, sourceKey: event.target.value })
                    }
                  />
                </label>
                <label>
                  Signed adjustment amount (minor units)
                  <input
                    type="number"
                    value={adjustmentForm.amountMinor}
                    onChange={(event) =>
                      setAdjustmentForm({ ...adjustmentForm, amountMinor: event.target.value })
                    }
                  />
                </label>
                <label>
                  Adjustment reason
                  <input
                    value={adjustmentForm.reason}
                    onChange={(event) =>
                      setAdjustmentForm({ ...adjustmentForm, reason: event.target.value })
                    }
                  />
                </label>
                <button type="button" disabled={busy} onClick={() => void issueAdjustment()}>
                  Record adjustment
                </button>
              </div>
              <div>
                <h3>Schedule due reminder</h3>
                <label>
                  Reminder source key
                  <input
                    value={reminderForm.sourceKey}
                    onChange={(event) =>
                      setReminderForm({ ...reminderForm, sourceKey: event.target.value })
                    }
                  />
                </label>
                <label>
                  Scheduled for
                  <input
                    type="datetime-local"
                    value={reminderForm.scheduledLocal}
                    onChange={(event) =>
                      setReminderForm({ ...reminderForm, scheduledLocal: event.target.value })
                    }
                  />
                </label>
                <label>
                  Internal note (optional)
                  <input
                    value={reminderForm.note}
                    onChange={(event) =>
                      setReminderForm({ ...reminderForm, note: event.target.value })
                    }
                  />
                </label>
                <button type="button" disabled={busy} onClick={() => void scheduleReminder()}>
                  Schedule reminder
                </button>
                {selected.reminders.length > 0 ? (
                  <ul>
                    {selected.reminders.map((reminder) => (
                      <li key={reminder.id}>
                        {reminder.sourceKey} · {reminder.state} · scheduled{" "}
                        {new Date(reminder.scheduledFor).toLocaleString()}
                        {reminder.sentAt
                          ? ` · sent ${new Date(reminder.sentAt).toLocaleString()}`
                          : ""}
                        {reminder.note ? ` · ${reminder.note}` : ""}{" "}
                        {reminder.state === "scheduled" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void cancelReminder(reminder.id)}
                          >
                            Cancel reminder
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No due reminders scheduled.</p>
                )}
              </div>
              <h3>Correction history</h3>
              {selected.credits.length === 0 &&
              selected.refunds.length === 0 &&
              selected.adjustments.length === 0 ? (
                <p>No credits, refunds or adjustments recorded.</p>
              ) : (
                <ul>
                  {selected.credits.map((credit) => (
                    <li key={credit.id}>
                      {credit.kind === "credit_note" ? "Credit note" : "Credit"} {credit.number} ·{" "}
                      {formatMinor(credit.amountMinor, selected.currency)} · {credit.reason}
                      {credit.paymentRefundId ? ` · refund ${credit.paymentRefundId}` : ""}
                    </li>
                  ))}
                  {selected.refunds.map((refund) => (
                    <li key={refund.id}>
                      Payment refund recorded · {formatMinor(refund.amountMinor, selected.currency)}{" "}
                      · refund {refund.refundId}
                    </li>
                  ))}
                  {selected.adjustments.map((adjustment) => (
                    <li key={adjustment.id}>
                      Adjustment {adjustment.number} ·{" "}
                      {formatMinor(adjustment.amountMinor, selected.currency)} · {adjustment.reason}
                    </li>
                  ))}
                </ul>
              )}
              <h3>Receipts</h3>
              {selected.receipts.length === 0 ? <p>No payments have been applied yet.</p> : null}
              <ul>
                {selected.receipts.map((entry) => (
                  <li key={entry.id}>
                    <button type="button" onClick={() => void openReceipt(entry.id)}>
                      View receipt {entry.number}
                    </button>
                  </li>
                ))}
              </ul>
              {receipt ? (
                <article aria-label={`Receipt ${receipt.number}`}>
                  <h4>Receipt {receipt.number}</h4>
                  <p>Issued {new Date(receipt.createdAt).toLocaleString()}</p>
                  <pre>{JSON.stringify(receipt.snapshot, null, 2)}</pre>
                  <button type="button" onClick={() => window.print()}>
                    Print receipt
                  </button>
                  <button type="button" onClick={() => setReceipt(null)}>
                    Close receipt
                  </button>
                </article>
              ) : null}
            </>
          )}
        </section>
      ) : null}
    </>
  );
}
