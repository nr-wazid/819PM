"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Ticket {
  id: string;
  locationId: string;
  day: string;
  number: number;
  bookingId: string | null;
  contactId: string | null;
  urgency: number;
  state: string;
  arrivedAt: number;
  calledAt: number | null;
  completedAt: number | null;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface WaitEntry {
  id: string;
  locationId: string;
  serviceId: string;
  contactId: string;
  window: { start: number; end: number };
  joinedAt: number;
  state: string;
  revision: number;
}
interface Invitation {
  id: string;
  entryId: string;
  locationId: string;
  serviceId: string;
  holdId: string;
  ownerKey: string;
  untilAt: number;
  state: string;
  revision: number;
}
interface Snapshot {
  locationId: string;
  day: string;
  version: number;
  tickets: Ticket[];
  waitlist: WaitEntry[];
  invitations: Invitation[];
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

const NEXT_STATES: Record<string, string[]> = {
  waiting: ["called", "skipped", "left"],
  called: ["serving", "completed", "skipped", "left"],
  serving: ["completed", "skipped", "left"],
};

function localInputToUtc(value: string): number {
  return new Date(value).getTime();
}

export default function QueueAdminPage() {
  const [sessionChecked, setSessionChecked] = useState(false);
  const [locationId, setLocationId] = useState("");
  const [loadedLocationId, setLoadedLocationId] = useState("");
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkIn, setCheckIn] = useState({
    bookingId: "",
    contactId: "",
    display: "",
    email: "",
    phone: "",
    urgency: "0",
  });
  const [waitForm, setWaitForm] = useState({
    serviceId: "",
    start: "",
    end: "",
    display: "",
    email: "",
    phone: "",
  });
  const [vacancyForm, setVacancyForm] = useState({ serviceId: "", start: "", end: "" });
  const [checkinLinkBookingId, setCheckinLinkBookingId] = useState("");
  const [checkinLink, setCheckinLink] = useState<{
    grantId: string;
    bookingId: string;
    token: string;
    expiresAt: number;
  } | null>(null);

  const load = useCallback(async (id: string, quiet = false) => {
    if (!id) return;
    try {
      const response = await fetch(`/api/v1/locations/${encodeURIComponent(id)}/queue`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (response.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (response.status === 403) {
        if (!quiet) setError("You do not have access to manage the queue.");
        return;
      }
      if (!response.ok) {
        if (!quiet) setError(await errorMessage(response, "Queue could not be loaded."));
        return;
      }
      setSnapshot((await response.json()) as Snapshot);
      setLoadedLocationId(id);
      if (!quiet) setError("");
    } catch {
      if (!quiet) setError("Queue could not be loaded. Retrying keeps the authoritative state.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const response = await fetch("/api/auth/get-session", { credentials: "same-origin" });
        const session = (await response.json().catch(() => null)) as { user?: unknown } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
      } finally {
        if (!cancelled) setSessionChecked(true);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!loadedLocationId) return;
    const timer = setInterval(() => {
      void load(loadedLocationId, true);
    }, 3000);
    return () => clearInterval(timer);
  }, [loadedLocationId, load]);

  async function startQueue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await load(locationId.trim());
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    if (loadedLocationId) await load(loadedLocationId, true);
  }

  async function callNext() {
    if (!snapshot || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/locations/${encodeURIComponent(snapshot.locationId)}/call-next`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ queueVersion: snapshot.version }),
        },
      );
      if (response.status === 409) {
        setError(
          "Queue changed from another desk; refreshed authoritative state. Review before calling again.",
        );
        await refresh();
        return;
      }
      if (!response.ok) {
        setError(await errorMessage(response, "Call next failed."));
        await refresh();
        return;
      }
      const data = (await response.json()) as { number: number | null };
      setMessage(data.number ? `Now calling ticket #${data.number}.` : "No waiting tickets.");
      await refresh();
    } catch {
      setError("Call next failed; reading authoritative queue again.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function checkInTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!loadedLocationId || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const body: Record<string, unknown> = { urgency: Number(checkIn.urgency) || 0 };
      if (checkIn.bookingId.trim()) body.bookingId = checkIn.bookingId.trim();
      else if (checkIn.contactId.trim()) body.contactId = checkIn.contactId.trim();
      else if (checkIn.display.trim() || checkIn.email.trim() || checkIn.phone.trim()) {
        body.contact = {
          ...(checkIn.display.trim() ? { display: checkIn.display.trim() } : {}),
          ...(checkIn.email.trim() ? { email: checkIn.email.trim() } : {}),
          ...(checkIn.phone.trim() ? { phone: checkIn.phone.trim() } : {}),
        };
      }
      const response = await fetch(
        `/api/v1/locations/${encodeURIComponent(loadedLocationId)}/tickets`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Check-in failed."));
        return;
      }
      const data = (await response.json()) as { ticket: Ticket };
      setMessage(`Ticket #${data.ticket.number} checked in (${data.ticket.state}).`);
      setCheckIn({ bookingId: "", contactId: "", display: "", email: "", phone: "", urgency: "0" });
      await refresh();
    } catch {
      setError("Check-in failed; refresh the authoritative queue and retry.");
    } finally {
      setBusy(false);
    }
  }

  async function createCheckinLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !checkinLinkBookingId.trim()) return;
    setBusy(true);
    setError("");
    setMessage("");
    setCheckinLink(null);
    try {
      const response = await fetch(
        `/api/v1/bookings/${encodeURIComponent(checkinLinkBookingId.trim())}/checkin-link`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ expiresInMinutes: 60 }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Check-in link could not be created."));
        return;
      }
      const data = (await response.json()) as {
        grantId: string;
        bookingId: string;
        actionToken: string;
        expiresAt: number;
      };
      setCheckinLink({
        grantId: data.grantId,
        bookingId: data.bookingId,
        token: data.actionToken,
        expiresAt: data.expiresAt,
      });
      setMessage(`Single-use self check-in link created for booking ${data.bookingId}.`);
    } catch {
      setError("Check-in link could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function recallTicketAction(ticketId: string) {
    if (!snapshot || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/tickets/${encodeURIComponent(ticketId)}/recall`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ queueVersion: snapshot.version }),
      });
      if (response.status === 409) {
        setError("Queue changed; refreshed before recalling the ticket.");
        await refresh();
        return;
      }
      if (!response.ok) {
        setError(await errorMessage(response, "Ticket could not be recalled."));
        await refresh();
        return;
      }
      setMessage(
        "Ticket recalled; called tickets are announced again and skipped tickets rejoin waiting.",
      );
      await refresh();
    } catch {
      setError("Ticket could not be recalled.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function changeTicketState(ticketId: string, state: string) {
    if (!snapshot || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/tickets/${encodeURIComponent(ticketId)}/state`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ state, queueVersion: snapshot.version }),
      });
      if (response.status === 409) {
        setError("Queue changed; refreshed before applying the state change.");
        await refresh();
        return;
      }
      if (!response.ok) {
        setError(await errorMessage(response, "Ticket state could not be changed."));
        await refresh();
        return;
      }
      setMessage(`Ticket moved to ${state}.`);
      await refresh();
    } catch {
      setError("Ticket state could not be changed.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function joinWaitlist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!loadedLocationId || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/public/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          locationId: loadedLocationId,
          serviceId: waitForm.serviceId.trim(),
          contact: {
            ...(waitForm.display.trim() ? { display: waitForm.display.trim() } : {}),
            ...(waitForm.email.trim() ? { email: waitForm.email.trim() } : {}),
            ...(waitForm.phone.trim() ? { phone: waitForm.phone.trim() } : {}),
          },
          window: {
            start: localInputToUtc(waitForm.start),
            end: localInputToUtc(waitForm.end),
          },
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Waitlist entry could not be added."));
        return;
      }
      const data = (await response.json()) as { entry: WaitEntry };
      setMessage(`Waitlist entry ${data.entry.id} added (${data.entry.state}).`);
      setWaitForm({ serviceId: "", start: "", end: "", display: "", email: "", phone: "" });
      await refresh();
    } catch {
      setError("Waitlist entry could not be added.");
    } finally {
      setBusy(false);
    }
  }

  async function offerVacancy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!loadedLocationId || busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/locations/${encodeURIComponent(loadedLocationId)}/vacancy`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            serviceId: vacancyForm.serviceId.trim(),
            start: localInputToUtc(vacancyForm.start),
            end: localInputToUtc(vacancyForm.end),
          }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Vacancy could not be offered."));
        await refresh();
        return;
      }
      const data = (await response.json()) as {
        invitation: Invitation | null;
        expired: number;
      };
      setMessage(
        data.invitation
          ? `Invitation ${data.invitation.id} offered and hold created (${data.expired} expired first).`
          : `No matching waitlist entry; ${data.expired} expired invitations released.`,
      );
      await refresh();
    } catch {
      setError("Vacancy could not be offered.");
    } finally {
      setBusy(false);
    }
  }

  async function respondInvitation(invitation: Invitation, action: "accept" | "decline") {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/waitlist/invitations/${encodeURIComponent(invitation.id)}/${action}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            action === "accept"
              ? { contactProof: invitation.ownerKey, termsVersion: 1 }
              : { contactProof: invitation.ownerKey },
          ),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, `${action} failed for invitation ${invitation.id}.`));
        await refresh();
        return;
      }
      setMessage(
        action === "accept"
          ? `Invitation ${invitation.id} accepted and confirmed as a booking.`
          : `Invitation ${invitation.id} declined and hold released.`,
      );
      await refresh();
    } catch {
      setError("Invitation response failed; reading authoritative queue again.");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  if (!sessionChecked) {
    return (
      <>
        <h1>Queue</h1>
        <p role="status">Loading queue…</p>
      </>
    );
  }

  return (
    <>
      <h1>Queue</h1>
      <p>
        Staff check-in, priority call-next, elapsed time, waitlist invitations and authoritative
        queue state. Overrides are audited.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/account">Account and devices</a> ·{" "}
        <a href="/admin/bookings">Bookings</a> · <a href="/queue">Public display</a> ·{" "}
        <a href="/waitlist">Waitlist</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <form onSubmit={startQueue}>
        <label htmlFor="queue-location">Location ID</label>
        <input
          id="queue-location"
          value={locationId}
          onChange={(event) => setLocationId(event.target.value)}
          required
        />
        <button type="submit" disabled={busy}>
          Open queue
        </button>
      </form>
      {snapshot ? (
        <>
          <p>
            Location {snapshot.locationId} · day {snapshot.day} · version {snapshot.version}
          </p>
          <button type="button" disabled={busy} onClick={() => void callNext()}>
            Call next
          </button>{" "}
          <button type="button" disabled={busy} onClick={() => void refresh()}>
            Refresh now
          </button>
          <h2>Tickets</h2>
          {snapshot.tickets.length === 0 ? <p>No tickets for this day yet.</p> : null}
          <ol>
            {snapshot.tickets.map((ticket) => {
              const transitions = NEXT_STATES[ticket.state] ?? [];
              const elapsed = Math.max(0, Math.floor((now - ticket.arrivedAt) / 1000));
              return (
                <li key={ticket.id}>
                  <strong>#{ticket.number}</strong> {ticket.state} · urgency {ticket.urgency} ·
                  waiting/elapsed {Math.floor(elapsed / 60)}m {elapsed % 60}s
                  {ticket.bookingId ? ` · booking ${ticket.bookingId}` : ""}
                  {ticket.calledAt
                    ? ` · called ${new Date(ticket.calledAt).toLocaleTimeString()}`
                    : ""}{" "}
                  {transitions.map((state) => (
                    <button
                      key={state}
                      type="button"
                      disabled={busy}
                      onClick={() => void changeTicketState(ticket.id, state)}
                    >
                      {state}
                    </button>
                  ))}{" "}
                  {ticket.state === "called" || ticket.state === "skipped" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void recallTicketAction(ticket.id)}
                    >
                      recall
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <h2>Self check-in link</h2>
          <form onSubmit={createCheckinLink}>
            <label htmlFor="checkin-link-booking">Confirmed booking ID</label>
            <input
              id="checkin-link-booking"
              value={checkinLinkBookingId}
              onChange={(event) => setCheckinLinkBookingId(event.target.value)}
              required
            />
            <button type="submit" disabled={busy}>
              Create single-use check-in link
            </button>
          </form>
          {checkinLink ? (
            <p>
              Check-in token for {checkinLink.bookingId} (expires{" "}
              {new Date(checkinLink.expiresAt).toLocaleString()}): <code>{checkinLink.token}</code>{" "}
              ·{" "}
              <a href={`/check-in?token=${encodeURIComponent(checkinLink.token)}`}>
                open self check-in
              </a>
            </p>
          ) : null}
          <h2>Check in</h2>
          <form onSubmit={checkInTicket}>
            <label htmlFor="checkin-booking">Advance booking ID</label>
            <input
              id="checkin-booking"
              value={checkIn.bookingId}
              onChange={(event) => setCheckIn({ ...checkIn, bookingId: event.target.value })}
            />
            <label htmlFor="checkin-contact-id">Or existing contact ID</label>
            <input
              id="checkin-contact-id"
              value={checkIn.contactId}
              onChange={(event) => setCheckIn({ ...checkIn, contactId: event.target.value })}
            />
            <label htmlFor="checkin-name">Walk-in name</label>
            <input
              id="checkin-name"
              value={checkIn.display}
              onChange={(event) => setCheckIn({ ...checkIn, display: event.target.value })}
            />
            <label htmlFor="checkin-email">Walk-in email</label>
            <input
              id="checkin-email"
              type="email"
              value={checkIn.email}
              onChange={(event) => setCheckIn({ ...checkIn, email: event.target.value })}
            />
            <label htmlFor="checkin-phone">Walk-in phone</label>
            <input
              id="checkin-phone"
              type="tel"
              value={checkIn.phone}
              onChange={(event) => setCheckIn({ ...checkIn, phone: event.target.value })}
            />
            <label htmlFor="checkin-urgency">Urgency (0–10)</label>
            <input
              id="checkin-urgency"
              type="number"
              min={0}
              max={10}
              value={checkIn.urgency}
              onChange={(event) => setCheckIn({ ...checkIn, urgency: event.target.value })}
            />
            <button type="submit" disabled={busy}>
              Check in
            </button>
          </form>
          <h2>Waitlist</h2>
          {snapshot.waitlist.length === 0 ? <p>No waitlist entries.</p> : null}
          <ul>
            {snapshot.waitlist.map((entry) => (
              <li key={entry.id}>
                {entry.id} · service {entry.serviceId} · {entry.state} · window{" "}
                {new Date(entry.window.start).toLocaleString()}–
                {new Date(entry.window.end).toLocaleString()}
              </li>
            ))}
          </ul>
          <form onSubmit={joinWaitlist}>
            <label htmlFor="wait-service">Waitlist service ID</label>
            <input
              id="wait-service"
              value={waitForm.serviceId}
              onChange={(event) => setWaitForm({ ...waitForm, serviceId: event.target.value })}
              required
            />
            <label htmlFor="wait-start">Window start</label>
            <input
              id="wait-start"
              type="datetime-local"
              value={waitForm.start}
              onChange={(event) => setWaitForm({ ...waitForm, start: event.target.value })}
              required
            />
            <label htmlFor="wait-end">Window end</label>
            <input
              id="wait-end"
              type="datetime-local"
              value={waitForm.end}
              onChange={(event) => setWaitForm({ ...waitForm, end: event.target.value })}
              required
            />
            <label htmlFor="wait-name">Name</label>
            <input
              id="wait-name"
              value={waitForm.display}
              onChange={(event) => setWaitForm({ ...waitForm, display: event.target.value })}
            />
            <label htmlFor="wait-email">Email</label>
            <input
              id="wait-email"
              type="email"
              value={waitForm.email}
              onChange={(event) => setWaitForm({ ...waitForm, email: event.target.value })}
            />
            <button type="submit" disabled={busy}>
              Add waitlist entry
            </button>
          </form>
          <h2>Offer a vacancy</h2>
          <form onSubmit={offerVacancy}>
            <label htmlFor="vacancy-service">Service ID</label>
            <input
              id="vacancy-service"
              value={vacancyForm.serviceId}
              onChange={(event) =>
                setVacancyForm({ ...vacancyForm, serviceId: event.target.value })
              }
              required
            />
            <label htmlFor="vacancy-start">Vacancy start</label>
            <input
              id="vacancy-start"
              type="datetime-local"
              value={vacancyForm.start}
              onChange={(event) => setVacancyForm({ ...vacancyForm, start: event.target.value })}
              required
            />
            <label htmlFor="vacancy-end">Vacancy end</label>
            <input
              id="vacancy-end"
              type="datetime-local"
              value={vacancyForm.end}
              onChange={(event) => setVacancyForm({ ...vacancyForm, end: event.target.value })}
              required
            />
            <button type="submit" disabled={busy}>
              Offer to next eligible entry
            </button>
          </form>
          <h2>Invitations</h2>
          {snapshot.invitations.length === 0 ? <p>No waitlist invitations.</p> : null}
          <ul>
            {snapshot.invitations.map((invitation) => {
              const left = Math.max(0, Math.floor((invitation.untilAt - now) / 1000));
              return (
                <li key={invitation.id}>
                  {invitation.id} · entry {invitation.entryId} · {invitation.state} · expires{" "}
                  {new Date(invitation.untilAt).toLocaleString()} ({left}s left)
                  {invitation.state === "offered" ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void respondInvitation(invitation, "accept")}
                      >
                        Accept
                      </button>{" "}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void respondInvitation(invitation, "decline")}
                      >
                        Decline
                      </button>
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </>
  );
}
