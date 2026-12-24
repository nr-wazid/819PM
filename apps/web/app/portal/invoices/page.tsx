"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { PageHeader } from "@/ui/page-header";
import { Stat } from "@/ui/stat";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/ui/table";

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
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          title="Invoices and receipts"
          description="Your invoices, balances, corrections and receipts."
        />
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading your invoices…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Invoices and receipts"
        description="Only invoices for your linked contact are shown. Receipts preserve the seller, recipient and line details from when the invoice was issued."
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
          <AlertTitle>Invoices unavailable</AlertTitle>
          <AlertDescription>
            <p className="my-0">{error}</p>
            <div className="mt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-9"
                onClick={() => void load()}
              >
                Retry
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {receipt ? (
        <Card aria-labelledby="portal-receipt-heading">
          <CardHeader>
            <CardTitle id="portal-receipt-heading">Receipt {receipt.number}</CardTitle>
            <CardDescription>Issued {new Date(receipt.createdAt).toLocaleString()}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="m-0 grid gap-2 rounded-lg border border-border bg-background/40 p-3 text-sm sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
              {Object.entries(receipt.snapshot).map(([key, value]) => (
                <div key={key} className="contents">
                  <dt className="font-medium text-muted-foreground">{key}</dt>
                  <dd className="m-0 break-words">
                    {value !== null && typeof value === "object"
                      ? JSON.stringify(value)
                      : String(value ?? "—")}
                  </dd>
                </div>
              ))}
            </dl>
            <details className="rounded-lg border border-border bg-muted/40 px-3 py-2">
              <summary className="flex min-h-11 cursor-pointer select-none items-center text-sm font-medium">
                Receipt snapshot JSON
              </summary>
              <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-surface p-3 font-mono text-xs">
                {JSON.stringify(receipt.snapshot, null, 2)}
              </pre>
            </details>
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => window.print()}>
                Print receipt
              </Button>
              <Button type="button" variant="outline" onClick={() => setReceipt(null)}>
                Back to invoices
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {invoices.length === 0 && !error ? (
        <EmptyState title="No invoices yet" description="No invoices have been issued yet." />
      ) : null}

      {invoices.map((invoice) => (
        <article key={invoice.id} aria-labelledby={`invoice-${invoice.id}-heading`}>
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle id={`invoice-${invoice.id}-heading`}>
                  {invoice.number ? `Invoice ${invoice.number}` : "Invoice"} ·{" "}
                  {STATE_LABELS[invoice.state] ?? invoice.state}
                </CardTitle>
                <Badge
                  variant={
                    invoice.state === "paid"
                      ? "success"
                      : invoice.state === "overdue"
                        ? "danger"
                        : invoice.state === "void"
                          ? "outline"
                          : "secondary"
                  }
                >
                  {STATE_LABELS[invoice.state] ?? invoice.state}
                </Badge>
              </div>
              <CardDescription>
                Due {formatDate(invoice.dueDate)} · {invoice.currency}
                {invoice.state === "overdue" ? " · Payment is overdue" : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <Stat label="Total" value={formatMinor(invoice.totalMinor, invoice.currency)} />
                <Stat
                  label="Payments received (net of refunds)"
                  value={formatMinor(invoice.netPaymentsMinor, invoice.currency)}
                />
                <Stat
                  label="Payment refunds recorded"
                  value={formatMinor(invoice.refundsMinor, invoice.currency)}
                />
                <Stat
                  label="Credits and credit notes"
                  value={formatMinor(invoice.creditsMinor, invoice.currency)}
                />
                <Stat
                  label="Balance due"
                  value={formatMinor(invoice.balanceMinor, invoice.currency)}
                />
              </div>

              <Table label="Invoice lines">
                <TableCaption>Invoice lines</TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>Description</TableHead>
                    <TableHead>Quantity</TableHead>
                    <TableHead>Unit price</TableHead>
                    <TableHead>Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {keyedInvoiceLines(invoice.lines).map(({ key, line }) => (
                    <TableRow key={key}>
                      <TableCell>{line.description}</TableCell>
                      <TableCell>{line.quantity}</TableCell>
                      <TableCell>{formatMinor(line.unitPriceMinor, invoice.currency)}</TableCell>
                      <TableCell>{formatMinor(line.amountMinor, invoice.currency)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              {invoice.sellerSnapshot ? (
                <details className="rounded-lg border border-border bg-muted/40 px-3 py-2">
                  <summary className="flex min-h-11 cursor-pointer select-none items-center text-sm font-medium">
                    Seller details at issue
                  </summary>
                  <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-surface p-3 font-mono text-xs">
                    {JSON.stringify(invoice.sellerSnapshot, null, 2)}
                  </pre>
                </details>
              ) : null}

              <div className="space-y-2">
                <h3 className="m-0 text-base font-semibold">Corrections and adjustments</h3>
                {invoice.credits.length === 0 &&
                invoice.refunds.length === 0 &&
                invoice.adjustments.length === 0 ? (
                  <p className="my-0 text-sm text-muted-foreground">
                    No credits, refunds or adjustments recorded.
                  </p>
                ) : (
                  <ul className="m-0 grid list-disc gap-1 pl-5 text-sm">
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
                        {formatMinor(adjustment.amountMinor, invoice.currency)} ·{" "}
                        {adjustment.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-2">
                <h3 className="m-0 text-base font-semibold">Receipts</h3>
                {invoice.receipts.length === 0 ? (
                  <p className="my-0 text-sm text-muted-foreground">
                    No receipt yet. A receipt appears after a matching payment is applied; pending
                    checkout is not counted as paid.
                  </p>
                ) : null}
                <ul className="m-0 grid list-none gap-2 p-0">
                  {invoice.receipts.map((entry) => (
                    <li key={entry.id}>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busyId === entry.id}
                        onClick={() => void openReceipt(entry.id)}
                      >
                        {busyId === entry.id ? "Loading receipt…" : `View receipt ${entry.number}`}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            </CardContent>
          </Card>
        </article>
      ))}
    </div>
  );
}
