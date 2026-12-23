"use client";

import { type FormEvent, useState } from "react";

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fallback
  }
  return fallback;
}

export default function WaitlistPage() {
  const [joinForm, setJoinForm] = useState({
    locationId: "",
    serviceId: "",
    start: "",
    end: "",
    display: "",
    email: "",
    phone: "",
  });
  const [invitationId, setInvitationId] = useState("");
  const [contactProof, setContactProof] = useState("");
  const [termsVersion, setTermsVersion] = useState("1");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/public/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          locationId: joinForm.locationId.trim(),
          serviceId: joinForm.serviceId.trim(),
          contact: {
            ...(joinForm.display.trim() ? { display: joinForm.display.trim() } : {}),
            ...(joinForm.email.trim() ? { email: joinForm.email.trim() } : {}),
            ...(joinForm.phone.trim() ? { phone: joinForm.phone.trim() } : {}),
          },
          window: {
            start: new Date(joinForm.start).getTime(),
            end: new Date(joinForm.end).getTime(),
          },
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Waitlist entry could not be created."));
        return;
      }
      const data = (await response.json()) as { entry: { id: string; state: string } };
      setMessage(`Waitlist entry ${data.entry.id} is ${data.entry.state}.`);
    } catch {
      setError("Waitlist entry could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function respond(action: "accept" | "decline") {
    if (busy || !invitationId.trim()) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/waitlist/invitations/${encodeURIComponent(invitationId.trim())}/${action}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            action === "accept"
              ? { contactProof: contactProof.trim(), termsVersion: Number(termsVersion) }
              : { contactProof: contactProof.trim() },
          ),
        },
      );
      if (!response.ok) {
        setError(
          await errorMessage(
            response,
            action === "accept"
              ? "Invitation could not be accepted; it may have expired."
              : "Invitation could not be declined; it may have expired.",
          ),
        );
        return;
      }
      if (action === "accept") {
        const data = (await response.json()) as { bookingId: string; status: string };
        setMessage(`Invitation accepted. Booking ${data.bookingId} is ${data.status}.`);
      } else {
        const data = (await response.json()) as { invitation: { state: string } };
        setMessage(`Invitation ${data.invitation.state}; the held slot was released.`);
      }
    } catch {
      setError("Invitation response failed; read the authoritative queue and retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Waitlist</h1>
      <p>
        Join the waitlist for a window. If a matching slot opens, you receive a real expiring hold
        that you can accept or decline.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/book">Book an appointment</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <h2>Join the waitlist</h2>
      <form onSubmit={join}>
        <label htmlFor="waitlist-location">Location ID</label>
        <input
          id="waitlist-location"
          value={joinForm.locationId}
          onChange={(event) => setJoinForm({ ...joinForm, locationId: event.target.value })}
          required
        />
        <label htmlFor="waitlist-service">Service ID</label>
        <input
          id="waitlist-service"
          value={joinForm.serviceId}
          onChange={(event) => setJoinForm({ ...joinForm, serviceId: event.target.value })}
          required
        />
        <label htmlFor="waitlist-start">Earliest time</label>
        <input
          id="waitlist-start"
          type="datetime-local"
          value={joinForm.start}
          onChange={(event) => setJoinForm({ ...joinForm, start: event.target.value })}
          required
        />
        <label htmlFor="waitlist-end">Latest time</label>
        <input
          id="waitlist-end"
          type="datetime-local"
          value={joinForm.end}
          onChange={(event) => setJoinForm({ ...joinForm, end: event.target.value })}
          required
        />
        <label htmlFor="waitlist-name">Name</label>
        <input
          id="waitlist-name"
          value={joinForm.display}
          onChange={(event) => setJoinForm({ ...joinForm, display: event.target.value })}
        />
        <label htmlFor="waitlist-email">Email</label>
        <input
          id="waitlist-email"
          type="email"
          value={joinForm.email}
          onChange={(event) => setJoinForm({ ...joinForm, email: event.target.value })}
        />
        <label htmlFor="waitlist-phone">Phone</label>
        <input
          id="waitlist-phone"
          type="tel"
          value={joinForm.phone}
          onChange={(event) => setJoinForm({ ...joinForm, phone: event.target.value })}
        />
        <button type="submit" disabled={busy}>
          Join waitlist
        </button>
      </form>
      <h2>Respond to an invitation</h2>
      <p>
        Invitations expire and release the held slot. Use the invitation ID and contact proof from
        your invitation; an expired invitation cannot be accepted.
      </p>
      <label htmlFor="invitation-id">Invitation ID</label>
      <input
        id="invitation-id"
        value={invitationId}
        onChange={(event) => setInvitationId(event.target.value)}
        required
      />
      <label htmlFor="invitation-proof">Contact proof</label>
      <input
        id="invitation-proof"
        value={contactProof}
        onChange={(event) => setContactProof(event.target.value)}
        required
      />
      <label htmlFor="invitation-terms">Terms version</label>
      <input
        id="invitation-terms"
        type="number"
        min={1}
        value={termsVersion}
        onChange={(event) => setTermsVersion(event.target.value)}
      />
      <button type="button" disabled={busy} onClick={() => void respond("accept")}>
        Accept invitation
      </button>{" "}
      <button type="button" disabled={busy} onClick={() => void respond("decline")}>
        Decline invitation
      </button>
    </>
  );
}
