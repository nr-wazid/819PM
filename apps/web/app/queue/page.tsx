"use client";

import { type FormEvent, useEffect, useState } from "react";

interface Display {
  locationId: string;
  day: string;
  tickets: Array<{ number: number; state: string }>;
}

export default function PublicQueueDisplayPage() {
  const [locationId, setLocationId] = useState("");
  const [activeId, setActiveId] = useState("");
  const [display, setDisplay] = useState<Display | null>(null);
  const [status, setStatus] = useState("Enter a location to show its queue.");
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("locationId");
    if (param) {
      setLocationId(param);
      setActiveId(param);
    }
  }, []);

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    async function refresh() {
      try {
        const response = await fetch(`/api/v1/public/queue/${encodeURIComponent(activeId)}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          if (!cancelled) {
            setConnected(false);
            setStatus("Queue display is reconnecting…");
          }
          return;
        }
        const data = (await response.json()) as Display;
        if (!cancelled) {
          setDisplay(data);
          setConnected(true);
          setStatus("Live authoritative queue display.");
        }
      } catch {
        if (!cancelled) {
          setConnected(false);
          setStatus("Queue display is reconnecting…");
        }
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeId]);

  function openDisplay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = locationId.trim();
    if (!trimmed) return;
    setActiveId(trimmed);
    setDisplay(null);
    setStatus("Loading authoritative queue…");
  }

  return (
    <>
      <h1>Queue display</h1>
      <p>Public display uses ticket numbers and states only.</p>
      <p>
        <a href="/">Back to home</a>
      </p>
      <form onSubmit={openDisplay}>
        <label htmlFor="display-location">Location ID</label>
        <input
          id="display-location"
          value={locationId}
          onChange={(event) => setLocationId(event.target.value)}
          required
        />
        <button type="submit">Show queue</button>
      </form>
      <p role="status">{status}</p>
      {display ? (
        <>
          <p>
            {display.day} · {connected ? "connected" : "reconnecting"}
          </p>
          {display.tickets.length === 0 ? <p>No waiting tickets.</p> : null}
          <ul>
            {display.tickets.map((ticket) => (
              <li key={ticket.number}>
                <strong>#{ticket.number}</strong> · {ticket.state}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}
