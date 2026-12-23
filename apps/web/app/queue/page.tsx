"use client";

import { type FormEvent, useEffect, useState } from "react";

interface QueueLocation {
  locationId: string;
  locationName: string;
  day: string;
  tickets: Array<{ number: number; state: string }>;
}

export default function PublicQueueDisplayPage() {
  const [locationIds, setLocationIds] = useState("");
  const [activeIds, setActiveIds] = useState("");
  const [locations, setLocations] = useState<QueueLocation[]>([]);
  const [status, setStatus] = useState("Enter a location to show its queue.");
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const param = params.get("locationIds") ?? params.get("locationId");
    if (param) {
      setLocationIds(param);
      setActiveIds(param);
    }
  }, []);

  useEffect(() => {
    if (!activeIds) return;
    let cancelled = false;
    async function refresh() {
      try {
        const response = await fetch(
          `/api/v1/public/queue-branch?locationIds=${encodeURIComponent(activeIds)}`,
          { cache: "no-store" },
        );
        if (!response.ok) {
          if (!cancelled) {
            setConnected(false);
            setStatus("Queue display is reconnecting…");
          }
          return;
        }
        const data = (await response.json()) as { locations: QueueLocation[] };
        if (!cancelled) {
          setLocations(data.locations);
          setConnected(true);
          setStatus(
            data.locations.length > 1
              ? "Live authoritative branch queue display."
              : "Live authoritative queue display.",
          );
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
  }, [activeIds]);

  function openDisplay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = locationIds
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .join(",");
    if (!normalized) return;
    setLocationIds(normalized);
    setActiveIds(normalized);
    setLocations([]);
    setStatus("Loading authoritative queue…");
  }

  return (
    <>
      <h1>Queue display</h1>
      <p>
        Public display uses ticket numbers and states only. Enter one location or comma-separated
        location IDs for a branch display.
      </p>
      <p>
        <a href="/">Back to home</a>
      </p>
      <form onSubmit={openDisplay}>
        <label htmlFor="display-location">
          Location ID(s) — comma-separated for branch display
        </label>
        <input
          id="display-location"
          value={locationIds}
          onChange={(event) => setLocationIds(event.target.value)}
          required
        />
        <button type="submit">Show queue</button>
      </form>
      <p role="status">{status}</p>
      {locations.map((location) => (
        <section key={location.locationId}>
          <h2>
            {location.locationName} · {location.day} · {connected ? "connected" : "reconnecting"}
          </h2>
          {location.tickets.length === 0 ? <p>No waiting tickets.</p> : null}
          <ul>
            {location.tickets.map((ticket) => (
              <li key={ticket.number}>
                <strong>#{ticket.number}</strong> · {ticket.state}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
