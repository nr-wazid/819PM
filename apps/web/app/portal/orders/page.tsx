"use client";

import { useCallback, useEffect, useState } from "react";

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
interface PortalOrder {
  id: string;
  state: string;
  version: number;
  milestones: PortalMilestone[];
  progressFacts: PortalFact[];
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
      <>
        <h1>Service progress</h1>
        <p role="status">Loading service orders…</p>
      </>
    );
  }

  return (
    <>
      <h1>Service progress</h1>
      <p>
        Only your linked contact&apos;s customer-visible milestones and public progress updates are
        shown. Internal work notes and internal milestones stay private.
      </p>
      <p>
        <a href="/portal">Back to portal</a> · <a href="/portal/quotes">Quotes</a> ·{" "}
        <a href="/">Home</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {orders.length === 0 && !error ? <p>No active service orders.</p> : null}
      {orders.map((order) => (
        <section key={order.id} aria-label={`Service order ${order.id}`}>
          <h2>
            Order {order.id} · {order.state}
          </h2>
          <h3>Milestones</h3>
          <ul>
            {order.milestones.map((milestone) => (
              <li key={milestone.id}>
                {milestone.title} · {milestone.completedAt !== null ? "completed" : "pending"}
                {milestone.dueAt !== null
                  ? ` · due ${new Date(milestone.dueAt).toLocaleDateString()}`
                  : ""}
              </li>
            ))}
          </ul>
          <h3>Progress updates</h3>
          {order.progressFacts.length === 0 ? <p>No public progress updates yet.</p> : null}
          <ul>
            {order.progressFacts.map((fact) => (
              <li key={fact.id}>
                #{fact.seq} {fact.summary}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
