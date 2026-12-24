"use client";

import { formatPriceDisplay } from "@sbp/core/catalog";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { PageHeader } from "@/ui/page-header";
import { PublicBrandScope } from "@/ui/public-brand";
import { StatusMessage } from "@/ui/status-message";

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
    <PublicBrandScope className="space-y-6">
      <PageHeader
        title="Book an appointment"
        description="Availability shows the branch pricing mode (fixed, from-price, free or quote-only); no payment is collected on this page and quote-only bookings never initiate an unpriced charge."
        actions={
          <Link
            href="/"
            className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
          >
            Back to home
          </Link>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Find available times</CardTitle>
          <CardDescription>
            Enter the location, service and date from the catalog or a booking link.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="m-0 grid gap-4 sm:grid-cols-2" onSubmit={loadAvailability}>
            <Field label="Location ID" htmlFor="book-location" required>
              <Input
                id="book-location"
                value={query.locationId}
                onChange={(event) => setQuery({ ...query, locationId: event.target.value })}
                required
              />
            </Field>
            <Field label="Service ID" htmlFor="book-service" required>
              <Input
                id="book-service"
                value={query.serviceId}
                onChange={(event) => setQuery({ ...query, serviceId: event.target.value })}
                required
              />
            </Field>
            <Field label="Date" htmlFor="book-date" required>
              <Input
                id="book-date"
                type="date"
                value={query.date}
                onChange={(event) => setQuery({ ...query, date: event.target.value })}
                required
              />
            </Field>
            <div className="flex items-end sm:col-span-2">
              <Button type="submit" disabled={busy}>
                {busy ? "Checking availability…" : "Show available times"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Booking could not be completed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {availability ? (
        <Card>
          <CardHeader>
            <CardTitle>
              Times on {availability.date} ({availability.zone})
            </CardTitle>
            <CardDescription>
              Duration {availability.totalDurationMin} minutes · fee {availability.totalDisplay}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {availability.closure ? (
              <StatusMessage tone="warning">Closed on this date.</StatusMessage>
            ) : null}
            {availability.slots.length === 0 ? (
              <p className="my-0 text-sm text-muted-foreground">
                No available times for this date.
              </p>
            ) : (
              <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
                {availability.slots.map((slot) => (
                  <li
                    key={`${slot.start}-${slot.end}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 p-3"
                  >
                    <span className="font-mono text-sm">
                      {slot.start}–{slot.end}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11 sm:min-h-9"
                      disabled={busy}
                      onClick={() => void reserve(slot)}
                    >
                      Reserve {slot.start}
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <div className="space-y-3 border-t border-border pt-4">
              <h3 className="m-0 text-base font-semibold">Your contact details</h3>
              <p className="my-0 text-xs text-muted-foreground">
                Provide at least a name, email or phone before reserving.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Seats / party size (group appointments)"
                  htmlFor="book-seats"
                  hint="Between 1 and 50 seats."
                >
                  <Input
                    id="book-seats"
                    type="number"
                    min={1}
                    max={50}
                    value={seats}
                    onChange={(event) => setSeats(event.target.value)}
                  />
                </Field>
                <Field label="Name" htmlFor="book-name">
                  <Input
                    id="book-name"
                    value={contact.display}
                    onChange={(event) => setContact({ ...contact, display: event.target.value })}
                  />
                </Field>
                <Field label="Email" htmlFor="book-email">
                  <Input
                    id="book-email"
                    type="email"
                    value={contact.email}
                    onChange={(event) => setContact({ ...contact, email: event.target.value })}
                  />
                </Field>
                <Field label="Phone" htmlFor="book-phone">
                  <Input
                    id="book-phone"
                    type="tel"
                    value={contact.phone}
                    onChange={(event) => setContact({ ...contact, phone: event.target.value })}
                  />
                </Field>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {hold ? (
        <Card role="status">
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              Hold created
              <Badge variant={secondsLeft > 0 ? "warning" : "danger"}>
                Expires in {secondsLeft}s
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="my-0">
              Hold {hold.hold.id} for{" "}
              {hold.hold.allocations.map((allocation) => allocation.resourceName).join(" and ")}.
              Time {new Date(hold.hold.start).toLocaleString()}–
              {new Date(hold.hold.end).toLocaleString()} ({hold.hold.terms.zone}). Fee{" "}
              {formatPriceDisplay(
                hold.hold.terms.fee.pricing,
                hold.hold.terms.fee.amount,
                hold.hold.terms.fee.currency,
              )}{" "}
              ({hold.hold.terms.fee.pricing}). Expires in {secondsLeft}s.
            </p>
            <p className="my-0 text-muted-foreground">
              Policy: free cancellation releases the slot immediately; rescheduling requires an
              available replacement slot.
            </p>
            {secondsLeft > 0 && !booking ? (
              <Button type="button" disabled={busy} onClick={() => void confirmHold()}>
                {busy ? "Confirming…" : "Confirm booking"}
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {booking ? (
        <Card role="status" className="border-success/40">
          <CardHeader>
            <CardTitle>Booking confirmed</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="my-0 text-sm">
              Booking {booking.bookingId} is {booking.status}. Reception sees the same confirmed
              time.
            </p>
          </CardContent>
        </Card>
      ) : null}
    </PublicBrandScope>
  );
}
