"use client";

import { type FormEvent, useEffect, useState } from "react";

interface Ticket {
  id: string;
  number: number;
  state: string;
  locationId: string;
  day: string;
  arrivedAt: number;
}

async function errorInfo(
  response: Response,
  fallback: string,
): Promise<{ code: string; message: string }> {
  try {
    const body = (await response.json()) as { code?: unknown; message?: unknown };
    return {
      code: typeof body.code === "string" ? body.code : "",
      message:
        typeof body.message === "string" && body.message.length > 0 ? body.message : fallback,
    };
  } catch {
    return { code: "", message: fallback };
  }
}

export default function SelfCheckinPage() {
  const [token, setToken] = useState("");
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [error, setError] = useState("");
  const [help, setHelp] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("token");
    if (param) setToken(param);
  }, []);

  async function checkIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !token.trim()) return;
    setBusy(true);
    setError("");
    setHelp("");
    setTicket(null);
    try {
      const response = await fetch("/api/v1/public/queue/check-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actionToken: token.trim() }),
      });
      if (!response.ok) {
        const info = await errorInfo(response, "Self check-in could not be completed.");
        setError(info.message);
        if (
          [
            "QUEUE_CHECKIN_USED",
            "QUEUE_CHECKIN_EXPIRED",
            "QUEUE_CHECKIN_REVOKED",
            "QUEUE_CHECKIN_INVALID",
          ].includes(info.code)
        ) {
          setHelp(
            "This link is single-use and cannot open a second ticket. Ask reception to check you in or issue a fresh link.",
          );
        }
        return;
      }
      const data = (await response.json()) as { ticket: Ticket; version: number };
      setTicket(data.ticket);
    } catch {
      setError("Self check-in could not be completed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Self check-in</h1>
      <p>
        Enter the single-use check-in token from your booking message. Using it creates one queue
        ticket; an old or reused link cannot open a second ticket.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/book">Book an appointment</a>
      </p>
      <form onSubmit={checkIn}>
        <label htmlFor="checkin-token">Check-in action token</label>
        <input
          id="checkin-token"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          required
        />
        <button type="submit" disabled={busy}>
          {busy ? "Checking in…" : "Check in now"}
        </button>
      </form>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {help ? <p>{help}</p> : null}
      {ticket ? (
        <section role="status">
          <h2>You are checked in</h2>
          <p>
            Ticket <strong>#{ticket.number}</strong> at location {ticket.locationId} is{" "}
            {ticket.state} for {ticket.day}.
          </p>
          <p>Reception sees the same ticket; watch the public queue display for your number.</p>
        </section>
      ) : null}
    </>
  );
}
