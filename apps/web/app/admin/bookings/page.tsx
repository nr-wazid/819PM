"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Allocation {
  resourceId: string;
  resourceName: string;
  resourceKind: string;
  units: number;
  fromUtc: number;
  toUtc: number;
  status: string;
}
interface Booking {
  id: string;
  holdId: string;
  contactId: string;
  serviceId: string;
  locationId: string;
  start: number;
  end: number;
  occupiedFrom: number;
  occupiedTo: number;
  zone: string;
  status: string;
  policy: { fee?: { pricing?: string; amount?: number | null; currency?: string } };
  allocations: Allocation[];
  revision: number;
  createdAt: number;
}
interface HistoryEntry {
  id: string;
  seq: number;
  action: string;
  actorKey: string;
  detail: Record<string, unknown>;
  createdAt: number;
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

export default function BookingsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [selected, setSelected] = useState<{ booking: Booking; history: HistoryEntry[] } | null>(
    null,
  );
  const [moveForm, setMoveForm] = useState({ bookingId: "", start: "", reason: "" });
  const [cancelReason, setCancelReason] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (statusValue: string) => {
    const params = new URLSearchParams();
    if (statusValue !== "all") params.set("status", statusValue);
    const response = await fetch(`/api/v1/bookings?${params.toString()}`, {
      credentials: "same-origin",
    });
    if (response.status === 401) {
      window.location.assign("/sign-in");
      return;
    }
    if (!response.ok) {
      setError(await errorMessage(response, "Bookings could not be loaded."));
      return;
    }
    setBookings(((await response.json()) as { bookings: Booking[] }).bookings);
  }, []);

  const openBooking = useCallback(async (id: string) => {
    const response = await fetch(`/api/v1/bookings/${id}`, { credentials: "same-origin" });
    if (!response.ok) {
      setError(await errorMessage(response, "Booking detail could not be loaded."));
      return;
    }
    const data = (await response.json()) as { booking: Booking; history: HistoryEntry[] };
    setSelected(data);
    setMoveForm({
      bookingId: id,
      start: new Date(data.booking.start).toISOString().slice(0, 16),
      reason: "",
    });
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
        if (!cancelled) await load("all");
      } catch {
        if (!cancelled) setError("Bookings could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function cancelBooking(bookingId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/bookings/${bookingId}/cancel`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(cancelReason.trim() ? { reason: cancelReason } : {}),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Booking could not be cancelled."));
        return;
      }
      setMessage("Booking cancelled and slot released.");
      setCancelReason("");
      await load(statusFilter);
      await openBooking(bookingId);
    } catch {
      setError("Booking could not be cancelled.");
    } finally {
      setBusy(false);
    }
  }

  async function moveBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !moveForm.bookingId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/bookings/${moveForm.bookingId}/move`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          start: new Date(moveForm.start).getTime(),
          ...(moveForm.reason.trim() ? { reason: moveForm.reason } : {}),
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Move failed; the original slot is unchanged."));
        await openBooking(moveForm.bookingId);
        return;
      }
      setMessage("Booking moved atomically to the new slot.");
      await load(statusFilter);
      await openBooking(moveForm.bookingId);
    } catch {
      setError("Move failed; the original slot is unchanged.");
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(bookingId: string, status: "completed" | "no_show") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/bookings/${bookingId}/status`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Booking status could not be changed."));
        return;
      }
      setMessage(`Booking marked ${status}.`);
      await load(statusFilter);
      await openBooking(bookingId);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Bookings</h1>
        <p role="status">Loading bookings…</p>
      </>
    );
  }

  return (
    <>
      <h1>Bookings</h1>
      <p>
        Confirmed appointments with allocated practitioner/room resources, buffers, policy snapshots
        and complete change history.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/account">Account and devices</a> ·{" "}
        <a href="/book">Public booking</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <label htmlFor="booking-status-filter">Status</label>
      <select
        id="booking-status-filter"
        value={statusFilter}
        onChange={(event) => {
          setStatusFilter(event.target.value);
          void load(event.target.value);
        }}
      >
        <option value="all">All</option>
        <option value="confirmed">Confirmed</option>
        <option value="cancelled">Cancelled</option>
        <option value="completed">Completed</option>
        <option value="no_show">No-show</option>
      </select>
      {bookings.length === 0 ? <p>No bookings match this view.</p> : null}
      <ul>
        {bookings.map((booking) => (
          <li key={booking.id}>
            <strong>
              {new Date(booking.start).toLocaleString()} – {new Date(booking.end).toLocaleString()}
            </strong>{" "}
            ({booking.zone}) · {booking.status} · service {booking.serviceId} · location{" "}
            {booking.locationId} · revision {booking.revision} ·{" "}
            {booking.allocations
              .filter((allocation) => allocation.status !== "released")
              .map((allocation) => `${allocation.resourceKind}:${allocation.resourceName}`)
              .join(", ")}{" "}
            <button type="button" onClick={() => void openBooking(booking.id)}>
              Inspect
            </button>{" "}
            {booking.status === "confirmed" ? (
              <button type="button" disabled={busy} onClick={() => void cancelBooking(booking.id)}>
                Cancel
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {selected ? (
        <section>
          <h2>Booking {selected.booking.id}</h2>
          <p>
            Contact {selected.booking.contactId} · policy fee{" "}
            {selected.booking.policy.fee?.pricing ?? "quote"}{" "}
            {selected.booking.policy.fee?.amount ?? ""}{" "}
            {selected.booking.policy.fee?.currency ?? ""}
          </p>
          {selected.booking.status === "confirmed" ? (
            <>
              <label htmlFor="cancel-reason">Cancellation reason</label>
              <input
                id="cancel-reason"
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value)}
              />
              <form onSubmit={moveBooking}>
                <h3>Move</h3>
                <label htmlFor="move-start">New start (local time)</label>
                <input
                  id="move-start"
                  type="datetime-local"
                  value={moveForm.start}
                  onChange={(event) => setMoveForm({ ...moveForm, start: event.target.value })}
                  required
                />
                <label htmlFor="move-reason">Move reason</label>
                <input
                  id="move-reason"
                  value={moveForm.reason}
                  onChange={(event) => setMoveForm({ ...moveForm, reason: event.target.value })}
                />
                <button type="submit" disabled={busy}>
                  Move booking
                </button>
              </form>
              <button
                type="button"
                disabled={busy}
                onClick={() => void setStatus(selected.booking.id, "completed")}
              >
                Mark completed
              </button>{" "}
              <button
                type="button"
                disabled={busy}
                onClick={() => void setStatus(selected.booking.id, "no_show")}
              >
                Mark no-show
              </button>
            </>
          ) : null}
          <h3>History</h3>
          <ol>
            {selected.history.map((entry) => (
              <li key={entry.id}>
                #{entry.seq} {entry.action} by {entry.actorKey} at{" "}
                {new Date(entry.createdAt).toLocaleString()}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </>
  );
}
