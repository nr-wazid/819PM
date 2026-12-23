"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Appointment {
  id: string;
  serviceId: string;
  serviceTitle: string;
  locationId: string;
  locationName: string;
  zone: string;
  start: number;
  end: number;
  status: string;
  policy: {
    cancellation: string;
    reschedule: string;
    policy: { cancellation: string; reschedule: string; lateFeeMinor: number };
  };
  allocations: Array<{ resourceName: string; resourceKind: string; status: string }>;
  upcoming: boolean;
  canMove: boolean;
  canCancel: boolean;
  cancellationConsequences: string;
  history: Array<{ id: string; seq: number; action: string; createdAt: number }>;
  revision: number;
}
interface MoveSlot {
  start: number;
  end: number;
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

function formatInZone(epoch: number, zone: string): string {
  try {
    return new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: zone,
    }).format(new Date(epoch));
  } catch {
    return new Date(epoch).toLocaleString();
  }
}

export default function PortalPage() {
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [accessState, setAccessState] = useState<"idle" | "ok" | "required" | "reauth">("idle");
  const [accessMessage, setAccessMessage] = useState("");
  const [items, setItems] = useState<Appointment[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [actionToken, setActionToken] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [moveDates, setMoveDates] = useState<Record<string, string>>({});
  const [moveSlots, setMoveSlots] = useState<Record<string, MoveSlot[]>>({});
  const [cancelReasons, setCancelReasons] = useState<Record<string, string>>({});

  const load = useCallback(async (cursor?: string) => {
    try {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const response = await fetch(`/api/v1/portal/appointments${query}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (response.status === 401 || response.status === 403) {
        const info = await errorInfo(
          response,
          "Sign in and verify your contact to view appointments.",
        );
        if (info.code === "UNAUTHENTICATED") {
          setSignedIn(false);
          return;
        }
        if (info.code === "PORTAL_LINK_REQUIRED") {
          setAccessState("required");
        } else if (
          info.code === "PORTAL_LINK_REVOKED" ||
          info.code === "PORTAL_REVERIFICATION_REQUIRED" ||
          info.code === "FORBIDDEN"
        ) {
          setAccessState("reauth");
        }
        setAccessMessage(info.message);
        return;
      }
      if (!response.ok) {
        const info = await errorInfo(response, "Appointments could not be loaded.");
        setError(info.message);
        return;
      }
      const data = (await response.json()) as { items: Appointment[]; next: string | null };
      setItems((current) => (cursor ? [...current, ...data.items] : data.items));
      setNext(data.next);
      setAccessState("ok");
      setAccessMessage("");
      setError("");
    } catch {
      setError("Appointments could not be loaded. Retry keeps your session.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const response = await fetch("/api/auth/get-session", { credentials: "same-origin" });
        const session = (await response.json().catch(() => null)) as { user?: unknown } | null;
        if (!session?.user) {
          if (!cancelled) setSignedIn(false);
          return;
        }
        if (!cancelled) setSignedIn(true);
        if (!cancelled) await load();
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function claimLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !actionToken.trim()) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/portal/links/claim", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actionToken: actionToken.trim() }),
      });
      if (!response.ok) {
        const info = await errorInfo(response, "The action link could not be claimed.");
        setError(
          [
            "PORTAL_GRANT_USED",
            "PORTAL_GRANT_EXPIRED",
            "PORTAL_GRANT_REVOKED",
            "PORTAL_GRANT_INVALID",
          ].includes(info.code)
            ? `${info.message} Use safe sign-in or request a fresh action link.`
            : info.message,
        );
        return;
      }
      setActionToken("");
      setMessage("Contact verified. Your appointments are now available.");
      await load();
    } catch {
      setError("The action link could not be claimed.");
    } finally {
      setBusy(false);
    }
  }

  async function findMoves(appointment: Appointment) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const date =
        moveDates[appointment.id] ?? new Date(appointment.start).toISOString().slice(0, 10);
      setMoveDates((current) => ({ ...current, [appointment.id]: date }));
      const response = await fetch(
        `/api/v1/portal/appointments/${encodeURIComponent(appointment.id)}/moves?date=${encodeURIComponent(date)}&stepMin=30`,
        { credentials: "same-origin", cache: "no-store" },
      );
      if (!response.ok) {
        const info = await errorInfo(response, "Available moves could not be loaded.");
        setError(info.message);
        return;
      }
      const data = (await response.json()) as { slots: MoveSlot[] };
      setMoveSlots((current) => ({ ...current, [appointment.id]: data.slots }));
      setMessage(
        data.slots.length > 0
          ? `${data.slots.length} available move time(s) on ${date}.`
          : `No available move times on ${date}.`,
      );
    } catch {
      setError("Available moves could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function moveAppointment(appointment: Appointment, start: number) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/portal/appointments/${encodeURIComponent(appointment.id)}/move`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ start, reason: "Customer portal reschedule" }),
        },
      );
      if (!response.ok) {
        const info = await errorInfo(
          response,
          "Move failed; your original appointment is unchanged.",
        );
        setError(info.message);
        return;
      }
      setMessage("Appointment moved; your itinerary and the staff calendar now match.");
      setMoveSlots((current) => ({ ...current, [appointment.id]: [] }));
      await load();
    } catch {
      setError("Move failed; your original appointment is unchanged.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelAppointment(appointment: Appointment) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const reason = cancelReasons[appointment.id]?.trim();
      const response = await fetch(
        `/api/v1/portal/appointments/${encodeURIComponent(appointment.id)}/cancel`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(reason ? { reason } : {}),
        },
      );
      if (!response.ok) {
        const info = await errorInfo(response, "Cancellation could not be completed.");
        setError(info.message);
        return;
      }
      setMessage("Appointment cancelled and the slot released immediately.");
      await load();
    } catch {
      setError("Cancellation could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Customer portal</h1>
        <p role="status">Loading portal…</p>
      </>
    );
  }

  if (!signedIn) {
    return (
      <>
        <h1>Customer portal</h1>
        <p role="alert">Sign in to view and manage only your own appointments.</p>
        <p>
          <a href="/sign-in">Sign in</a> · <a href="/">Back to home</a>
        </p>
      </>
    );
  }

  const upcoming = items.filter((item) => item.upcoming);
  const nextVisit = upcoming[0] ?? null;

  return (
    <>
      <h1>Customer portal</h1>
      <p>
        Only your linked contact&apos;s appointments are shown. Profile edits, shared files,
        receipts and public progress are handled separately; internal staff notes are never shown
        here.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/book">Book an appointment</a> ·{" "}
        <a href="/account">Account and devices</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {accessState === "reauth" || !signedIn ? (
        <p>
          Access needs reauthentication: {accessMessage || "Sign in again."}{" "}
          <a href="/sign-in">Sign in again</a>
        </p>
      ) : null}
      {accessState === "required" ? (
        <p>
          {accessMessage || "Link a verified contact to view appointments."} Use the action token
          provided by the business below.
        </p>
      ) : null}
      <h2>Verify a portal action link</h2>
      <form onSubmit={claimLink}>
        <label htmlFor="portal-token">Action token</label>
        <input
          id="portal-token"
          value={actionToken}
          onChange={(event) => setActionToken(event.target.value)}
          required
        />
        <button type="submit" disabled={busy}>
          Verify and link contact
        </button>
      </form>
      <p>
        Action links are single-purpose, expire, and cannot be reused. If a link expired or was
        revoked, <a href="/sign-in">sign in safely</a> and request a fresh link.
      </p>
      {accessState === "ok" ? (
        <>
          <h2>Next visit</h2>
          {nextVisit ? (
            <p>
              {nextVisit.serviceTitle} at {nextVisit.locationName} on{" "}
              {formatInZone(nextVisit.start, nextVisit.zone)} ({nextVisit.zone}) · policy:{" "}
              {nextVisit.policy.policy.cancellation}
            </p>
          ) : (
            <p>No upcoming visits. Your past appointments remain available below.</p>
          )}
          {items.length === 0 ? <p>No appointments are linked to this contact yet.</p> : null}
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <h3>
                  {item.serviceTitle} · {formatInZone(item.start, item.zone)} –{" "}
                  {formatInZone(item.end, item.zone)} ({item.zone})
                </h3>
                <p>
                  {item.locationName} · {item.status} · revision {item.revision}
                </p>
                <p>
                  Cancellation: {item.policy.policy.cancellation} Reschedule:{" "}
                  {item.policy.policy.reschedule} Late fee:{" "}
                  {item.policy.policy.lateFeeMinor === 0
                    ? "none"
                    : `${item.policy.policy.lateFeeMinor} minor units`}
                </p>
                <p>Consequences: {item.cancellationConsequences}</p>
                <p>
                  Resources:{" "}
                  {item.allocations
                    .filter((allocation) => allocation.status !== "released")
                    .map((allocation) => `${allocation.resourceKind}:${allocation.resourceName}`)
                    .join(", ") || "released"}
                </p>
                <h4>History</h4>
                <ol>
                  {item.history.map((entry) => (
                    <li key={entry.id}>
                      #{entry.seq} {entry.action} at {formatInZone(entry.createdAt, item.zone)}
                    </li>
                  ))}
                </ol>
                {item.canMove ? (
                  <>
                    <label htmlFor={`move-date-${item.id}`}>Move date</label>
                    <input
                      id={`move-date-${item.id}`}
                      type="date"
                      value={moveDates[item.id] ?? new Date(item.start).toISOString().slice(0, 10)}
                      onChange={(event) =>
                        setMoveDates((current) => ({
                          ...current,
                          [item.id]: event.target.value,
                        }))
                      }
                    />
                    <button type="button" disabled={busy} onClick={() => void findMoves(item)}>
                      Show available moves
                    </button>{" "}
                    {(moveSlots[item.id] ?? []).map((slot) => (
                      <button
                        key={slot.start}
                        type="button"
                        disabled={busy}
                        onClick={() => void moveAppointment(item, slot.start)}
                      >
                        Move to {formatInZone(slot.start, item.zone)}
                      </button>
                    ))}
                  </>
                ) : null}{" "}
                {item.canCancel ? (
                  <>
                    <label htmlFor={`cancel-reason-${item.id}`}>Cancellation reason</label>
                    <input
                      id={`cancel-reason-${item.id}`}
                      value={cancelReasons[item.id] ?? ""}
                      onChange={(event) =>
                        setCancelReasons((current) => ({
                          ...current,
                          [item.id]: event.target.value,
                        }))
                      }
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void cancelAppointment(item)}
                    >
                      Cancel appointment
                    </button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          {next ? (
            <button type="button" disabled={busy} onClick={() => void load(next)}>
              Load more appointments
            </button>
          ) : null}
        </>
      ) : null}
    </>
  );
}
