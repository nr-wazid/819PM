"use client";

import { formatPriceDisplay } from "@sbp/core/catalog";
import { type FormEvent, useEffect, useState } from "react";

interface Slot {
  start: string;
  end: string;
  startMinute: number;
  endMinute: number;
}
interface Availability {
  locationId: string;
  serviceId: string;
  date: string;
  zone: string;
  totalDurationMin: number;
  totalDisplay: string;
  closure: boolean;
  slots: Slot[];
}
interface Hold {
  id: string;
  start: number;
  end: number;
  occupiedFrom: number;
  occupiedTo: number;
  expiresAt: number;
  state: string;
  terms: {
    durationMinutes: number;
    zone: string;
    fee: {
      pricing: "fixed" | "starting" | "free" | "quote";
      amount: number | null;
      currency: string;
    };
  };
  allocations: Array<{ resourceId: string; resourceName: string; resourceKind: string }>;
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

export default function BookPage() {
  const [query, setQuery] = useState({ locationId: "", serviceId: "", date: "" });
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [contact, setContact] = useState({ display: "", email: "", phone: "" });
  const [seats, setSeats] = useState("1");
  const [hold, setHold] = useState<{ hold: Hold; ownerKey: string } | null>(null);
  const [booking, setBooking] = useState<{ bookingId: string; status: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setQuery((current) => ({
      locationId: params.get("location") ?? current.locationId,
      serviceId: params.get("service") ?? current.serviceId,
      date: params.get("date") ?? current.date,
    }));
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  async function loadAvailability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setAvailability(null);
    setHold(null);
    setBooking(null);
    try {
      const params = new URLSearchParams(query);
      const response = await fetch(`/api/v1/public/booking/availability?${params.toString()}`);
      if (!response.ok) {
        setError(await errorMessage(response, "Availability could not be loaded."));
        return;
      }
      setAvailability((await response.json()) as Availability);
    } catch {
      setError("Availability could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function reserve(slot: Slot) {
    if (busy || !availability) return;
    if (!contact.display && !contact.email && !contact.phone) {
      setError("Provide a name, email or phone before reserving.");
      return;
    }
    setBusy(true);
    setError("");
    setBooking(null);
    try {
      const [h, m] = slot.start.split(":").map(Number);
      const day = new Date(`${availability.date}T00:00:00Z`);
      const start = Date.UTC(
        day.getUTCFullYear(),
        day.getUTCMonth(),
        day.getUTCDate(),
        h ?? 0,
        m ?? 0,
      );
      const idempotencyKey = crypto.randomUUID();
      const response = await fetch("/api/v1/public/booking/holds", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
        body: JSON.stringify({
          locationId: availability.locationId,
          serviceId: availability.serviceId,
          start,
          seats: Math.max(1, Math.min(50, Number(seats) || 1)),
          contact: {
            ...(contact.display.trim() ? { display: contact.display } : {}),
            ...(contact.email.trim() ? { email: contact.email } : {}),
            ...(contact.phone.trim() ? { phone: contact.phone } : {}),
          },
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "That slot is no longer available; refresh times."));
        return;
      }
      setHold((await response.json()) as { hold: Hold; ownerKey: string });
    } catch {
      setError("Reservation could not be started. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmHold() {
    if (busy || !hold) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/holds/${hold.hold.id}/confirm`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contactProof: hold.ownerKey,
          termsVersion:
            hold.hold.terms && "termsVersion" in hold.hold.terms
              ? ((hold.hold.terms as { termsVersion?: number }).termsVersion ?? 1)
              : 1,
        }),
      });
      if (!response.ok) {
        setError(
          await errorMessage(
            response,
            "Confirmation was not possible; refreshed times may be needed.",
          ),
        );
        return;
      }
      setBooking((await response.json()) as { bookingId: string; status: string });
    } catch {
      setError("Confirmation failed. Retry with the same hold; replay is idempotent.");
    } finally {
      setBusy(false);
    }
  }

  const secondsLeft = hold ? Math.max(0, Math.floor((hold.hold.expiresAt - now) / 1000)) : 0;

  return (
    <>
      <h1>Book an appointment</h1>
      <p>
        <a href="/">Back to home</a>
      </p>
      <p>
        Availability shows the branch pricing mode (fixed, from-price, free or quote-only); no
        payment is collected on this page and quote-only bookings never initiate an unpriced charge.
      </p>
      <form onSubmit={loadAvailability}>
        <label htmlFor="book-location">Location ID</label>
        <input
          id="book-location"
          value={query.locationId}
          onChange={(event) => setQuery({ ...query, locationId: event.target.value })}
          required
        />
        <label htmlFor="book-service">Service ID</label>
        <input
          id="book-service"
          value={query.serviceId}
          onChange={(event) => setQuery({ ...query, serviceId: event.target.value })}
          required
        />
        <label htmlFor="book-date">Date</label>
        <input
          id="book-date"
          type="date"
          value={query.date}
          onChange={(event) => setQuery({ ...query, date: event.target.value })}
          required
        />
        <button type="submit" disabled={busy}>
          Show available times
        </button>
      </form>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {availability ? (
        <section>
          <h2>
            Times on {availability.date} ({availability.zone})
          </h2>
          <p>
            Duration {availability.totalDurationMin} minutes · fee {availability.totalDisplay}
          </p>
          {availability.closure ? <p>Closed on this date.</p> : null}
          {availability.slots.length === 0 ? <p>No available times for this date.</p> : null}
          <ul>
            {availability.slots.map((slot) => (
              <li key={`${slot.start}-${slot.end}`}>
                {slot.start}–{slot.end}{" "}
                <button type="button" disabled={busy} onClick={() => void reserve(slot)}>
                  Reserve {slot.start}
                </button>
              </li>
            ))}
          </ul>
          <h3>Your contact details</h3>
          <label htmlFor="book-seats">Seats / party size (group appointments)</label>
          <input
            id="book-seats"
            type="number"
            min={1}
            max={50}
            value={seats}
            onChange={(event) => setSeats(event.target.value)}
          />
          <label htmlFor="book-name">Name</label>
          <input
            id="book-name"
            value={contact.display}
            onChange={(event) => setContact({ ...contact, display: event.target.value })}
          />
          <label htmlFor="book-email">Email</label>
          <input
            id="book-email"
            type="email"
            value={contact.email}
            onChange={(event) => setContact({ ...contact, email: event.target.value })}
          />
          <label htmlFor="book-phone">Phone</label>
          <input
            id="book-phone"
            type="tel"
            value={contact.phone}
            onChange={(event) => setContact({ ...contact, phone: event.target.value })}
          />
        </section>
      ) : null}
      {hold ? (
        <section role="status">
          <h2>Hold created</h2>
          <p>
            Hold {hold.hold.id} for{" "}
            {hold.hold.allocations.map((allocation) => allocation.resourceName).join(" and ")}. Time{" "}
            {new Date(hold.hold.start).toLocaleString()}–{new Date(hold.hold.end).toLocaleString()}{" "}
            ({hold.hold.terms.zone}). Fee{" "}
            {formatPriceDisplay(
              hold.hold.terms.fee.pricing,
              hold.hold.terms.fee.amount,
              hold.hold.terms.fee.currency,
            )}{" "}
            ({hold.hold.terms.fee.pricing}). Expires in {secondsLeft}s.
          </p>
          <p>
            Policy: free cancellation releases the slot immediately; rescheduling requires an
            available replacement slot.
          </p>
          {secondsLeft > 0 && !booking ? (
            <button type="button" disabled={busy} onClick={() => void confirmHold()}>
              Confirm booking
            </button>
          ) : null}
        </section>
      ) : null}
      {booking ? (
        <section role="status">
          <h2>Booking confirmed</h2>
          <p>
            Booking {booking.bookingId} is {booking.status}. Reception sees the same confirmed time.
          </p>
        </section>
      ) : null}
    </>
  );
}
