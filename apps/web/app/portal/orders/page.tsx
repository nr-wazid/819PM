"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { PageHeader } from "@/ui/page-header";

interface PortalMilestone {
  id: string;
  position: number;
  title: string;
  dueAt: number | null;
  completedAt: number | null;
}
interface PortalFact {
  id: string;
  seq: number;
  summary: string;
  createdAt: number;
}
interface PortalQuoteSummary {
  quoteId: string;
  revisionId: string;
  revisionNumber: number;
  totalMinor: number;
  currency: string;
  acceptedAt: number | null;
}
interface PortalOrder {
  id: string;
  state: string;
  version: number;
  quote: PortalQuoteSummary | null;
  milestones: PortalMilestone[];
  progressFacts: PortalFact[];
}

function formatMinor(amount: number): string {
  return (amount / 100).toFixed(2);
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

export default function PortalOrdersPage() {
  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState<PortalOrder[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/portal/orders", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Your service progress could not be loaded."));
      return;
    }
    const body = (await response.json()) as { orders: PortalOrder[] };
    setOrders(body.orders);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        await load();
      } catch {
        if (!cancelled) setError("Your service progress could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <PageHeader
          title="Service progress"
          description="Customer-visible milestones and public progress updates for your orders."
        />
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading service orders…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Service progress"
        description="Only your linked contact's customer-visible milestones and public progress updates are shown. Internal work notes and internal milestones stay private."
        actions={
          <>
            <Link
              href="/portal"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Back to portal
            </Link>
            <Link
              href="/portal/quotes"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Quotes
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
          <AlertTitle>Service progress unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {orders.length === 0 && !error ? (
        <EmptyState title="No active orders" description="No active service orders." />
      ) : null}

      {orders.map((order) => (
        <section key={order.id} aria-label={`Service order ${order.id}`}>
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>
                  Order {order.id} · {order.state}
                </CardTitle>
                <Badge
                  variant={
                    order.state === "completed"
                      ? "success"
                      : order.state === "cancelled"
                        ? "danger"
                        : "secondary"
                  }
                >
                  {order.state}
                </Badge>
              </div>
              {order.quote ? (
                <CardDescription>
                  From accepted quote{" "}
                  <Link href="/portal/quotes" className="underline underline-offset-4">
                    {order.quote.quoteId}
                  </Link>{" "}
                  · revision {order.quote.revisionNumber} · {formatMinor(order.quote.totalMinor)}{" "}
                  {order.quote.currency}
                  {order.quote.acceptedAt !== null
                    ? ` · accepted ${new Date(order.quote.acceptedAt).toLocaleString()}`
                    : ""}
                </CardDescription>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div>
                <h3 className="my-1 text-base font-semibold">Milestones</h3>
                <ul className="m-0 grid list-none gap-2 p-0">
                  {order.milestones.map((milestone) => (
                    <li
                      key={milestone.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 p-3"
                    >
                      <span>
                        {milestone.title} ·{" "}
                        {milestone.completedAt !== null ? "completed" : "pending"}
                        {milestone.dueAt !== null
                          ? ` · due ${new Date(milestone.dueAt).toLocaleDateString()}`
                          : ""}
                      </span>
                      <Badge variant={milestone.completedAt !== null ? "success" : "warning"}>
                        {milestone.completedAt !== null ? "completed" : "pending"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="my-1 text-base font-semibold">Progress updates</h3>
                {order.progressFacts.length === 0 ? (
                  <p className="my-0 text-muted-foreground">No public progress updates yet.</p>
                ) : (
                  <ul className="m-0 grid list-none gap-2 p-0">
                    {order.progressFacts.map((fact) => (
                      <li
                        key={fact.id}
                        className="rounded-lg border border-border bg-background/40 p-3"
                      >
                        #{fact.seq} {fact.summary}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>
        </section>
      ))}
    </div>
  );
}
