"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface OrderMilestone {
  id: string;
  position: number;
  title: string;
  dueAt: number | null;
  customerVisible: boolean;
  required: boolean;
  completedAt: number | null;
}
interface OrderFact {
  id: string;
  seq: number;
  summary: string;
  public: boolean;
  createdAt: number;
}
interface OrderHistory {
  id: string;
  seq: number;
  kind: string;
  fromState: string | null;
  toState: string | null;
  reason: string;
  at: number;
}
interface Order {
  id: string;
  sourceKey: string;
  contactId: string;
  contactDisplay: string;
  assignedUserId: string;
  agreement: Record<string, unknown>;
  state: string;
  checklistId: string | null;
  version: number;
  milestones: OrderMilestone[];
  progressFacts: OrderFact[];
  history: OrderHistory[];
  portalPreview: { milestones: Array<{ id: string; title: string }>; progressFacts: unknown[] };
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

export default function OrdersAdminPage() {
  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    sourceKey: "",
    contactId: "",
    assignedUserId: "",
    checklistId: "",
    milestoneTitles: "Kickoff",
  });
  const [transitionReasons, setTransitionReasons] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/orders", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Service orders could not be loaded."));
      return;
    }
    const body = (await response.json()) as { orders: Order[] };
    setOrders(body.orders);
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
          .catch(() => null)) as { user?: { id?: string } } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (!cancelled) {
          setForm((current) => ({
            ...current,
            assignedUserId: current.assignedUserId || (session.user?.id ?? ""),
          }));
          await load();
        }
      } catch {
        if (!cancelled) setError("Service orders could not be loaded.");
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
        setError(await errorMessage(response, "The order action failed."));
        return;
      }
      setMessage(success);
      await load();
    } catch {
      setError("The order action failed. Retry keeps saved state.");
    } finally {
      setBusy(false);
    }
  }

  async function createOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const milestones = form.milestoneTitles
      .split("\n")
      .map((title) => title.trim())
      .filter((title) => title.length > 0)
      .map((title) => ({ title, required: true, customerVisible: true }));
    await runAction(
      () =>
        fetch("/api/v1/orders", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sourceKey: form.sourceKey,
            contactId: form.contactId,
            assignedUserId: form.assignedUserId,
            agreement: { type: "direct" },
            ...(form.checklistId.trim() ? { checklistId: form.checklistId.trim() } : {}),
            milestones,
          }),
        }),
      "Service order created.",
    );
  }

  async function transition(order: Order, target: string) {
    await runAction(
      () =>
        fetch(`/api/v1/orders/${encodeURIComponent(order.id)}/transitions`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            target,
            ...(transitionReasons[order.id]?.trim()
              ? { reason: transitionReasons[order.id]?.trim() }
              : {}),
          }),
        }),
      `Order moved to ${target}.`,
    );
  }

  async function completeMilestone(order: Order, milestoneId: string) {
    await runAction(
      () =>
        fetch(
          `/api/v1/orders/${encodeURIComponent(order.id)}/milestones/${encodeURIComponent(milestoneId)}/complete`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: "{}",
          },
        ),
      "Milestone completed.",
    );
  }

  if (loading) {
    return (
      <>
        <h1>Service orders</h1>
        <p role="status">Loading service orders…</p>
      </>
    );
  }

  return (
    <>
      <h1>Service orders</h1>
      <p>
        Track service delivery from accepted quotes or direct service. Required milestones and
        document checklists gate completion; private progress notes stay off the customer portal.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/quotes">Quotes</a> ·{" "}
        <a href="/admin/documents">Documents</a> · <a href="/portal/orders">Portal orders</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <section aria-labelledby="order-create-heading">
        <h2 id="order-create-heading">Create direct order</h2>
        <form onSubmit={createOrder}>
          <label>
            Source key
            <input
              required
              value={form.sourceKey}
              onChange={(event) => setForm({ ...form, sourceKey: event.target.value })}
            />
          </label>
          <label>
            Contact ID
            <input
              required
              value={form.contactId}
              onChange={(event) => setForm({ ...form, contactId: event.target.value })}
            />
          </label>
          <label>
            Assigned user ID
            <input
              required
              value={form.assignedUserId}
              onChange={(event) => setForm({ ...form, assignedUserId: event.target.value })}
            />
          </label>
          <label>
            Checklist ID (optional)
            <input
              value={form.checklistId}
              onChange={(event) => setForm({ ...form, checklistId: event.target.value })}
            />
          </label>
          <label>
            Milestones (one title per line)
            <textarea
              rows={3}
              value={form.milestoneTitles}
              onChange={(event) => setForm({ ...form, milestoneTitles: event.target.value })}
            />
          </label>
          <button type="submit" disabled={busy}>
            Create order
          </button>
        </form>
      </section>
      <section aria-labelledby="order-list-heading">
        <h2 id="order-list-heading">Orders</h2>
        {orders.length === 0 ? <p>No service orders yet.</p> : null}
        {orders.map((order) => (
          <article key={order.id} aria-label={`Order ${order.id}`}>
            <h3>
              {order.contactDisplay} · {order.state} · v{order.version}
            </h3>
            <p>
              Order {order.id} · source {order.sourceKey} · assigned {order.assignedUserId}
              {order.checklistId ? ` · checklist ${order.checklistId}` : ""}
            </p>
            <p>Agreement: {JSON.stringify(order.agreement)}</p>
            <h4>Milestones</h4>
            <ul>
              {order.milestones.map((milestone) => (
                <li key={milestone.id}>
                  #{milestone.position + 1} {milestone.title} ·{" "}
                  {milestone.completedAt !== null ? "completed" : "open"} ·{" "}
                  {milestone.required ? "required" : "optional"} ·{" "}
                  {milestone.customerVisible ? "customer visible" : "internal"}
                  {milestone.completedAt === null &&
                  order.state !== "completed" &&
                  order.state !== "cancelled" ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void completeMilestone(order, milestone.id)}
                      >
                        Complete
                      </button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
            <label>
              Transition reason
              <input
                value={transitionReasons[order.id] ?? ""}
                onChange={(event) =>
                  setTransitionReasons({ ...transitionReasons, [order.id]: event.target.value })
                }
              />
            </label>
            <div>
              {order.state === "planned" ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition(order, "active")}
                  >
                    Activate
                  </button>{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition(order, "cancelled")}
                  >
                    Cancel
                  </button>
                </>
              ) : null}
              {order.state === "active" ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition(order, "waiting")}
                  >
                    Wait on customer
                  </button>{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition(order, "completed")}
                  >
                    Complete
                  </button>
                </>
              ) : null}
              {order.state === "waiting" ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition(order, "active")}
                  >
                    Resume
                  </button>{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void transition(order, "completed")}
                  >
                    Complete
                  </button>
                </>
              ) : null}
              {order.state === "completed" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void transition(order, "active")}
                >
                  Reopen
                </button>
              ) : null}
              {order.state === "cancelled" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void transition(order, "planned")}
                >
                  Reopen
                </button>
              ) : null}
            </div>
            <h4>Progress facts</h4>
            <ul>
              {order.progressFacts.map((fact) => (
                <li key={fact.id}>
                  #{fact.seq} {fact.summary} · {fact.public ? "public" : "private staff note"}
                </li>
              ))}
            </ul>
            <h4>Customer preview</h4>
            <p>
              Visible milestones:{" "}
              {order.portalPreview.milestones.map((milestone) => milestone.title).join(", ") ||
                "none"}{" "}
              · public progress facts: {order.portalPreview.progressFacts.length}
            </p>
            <h4>History</h4>
            <ul>
              {order.history.map((entry) => (
                <li key={entry.id}>
                  #{entry.seq} {entry.kind} {entry.fromState ?? "none"} → {entry.toState ?? "none"}
                  {entry.reason ? ` (${entry.reason})` : ""}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </section>
    </>
  );
}
