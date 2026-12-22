"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface SecurityAlertItem {
  id: string;
  rule: string;
  severity: "info" | "warning" | "critical";
  state: "open" | "acknowledged";
  firstAt: number;
  lastAt: number;
  occurrences: number;
  acknowledgedAt: number | null;
  acknowledgedBy: string | null;
  acknowledgementReason: string | null;
  updatedAt: number;
  revision: number;
}

export default function SecurityPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [alerts, setAlerts] = useState<SecurityAlertItem[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState("");

  const loadAlerts = useCallback(async () => {
    const response = await fetch("/api/v1/security/alerts", { credentials: "same-origin" });
    if (response.status === 401) {
      window.location.assign("/sign-in");
      return;
    }
    if (!response.ok) {
      setAlerts([]);
      setError("You do not have access to review security alerts for this installation.");
      return;
    }
    const data = (await response.json()) as { alerts?: SecurityAlertItem[] };
    setAlerts(data.alerts ?? []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: { email?: string };
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (cancelled) return;
        setEmail(session.user.email ?? "");
        await loadAlerts();
      } catch {
        if (!cancelled) {
          setError("Security alerts could not be loaded. Check the connection and reload.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [loadAlerts]);

  async function acknowledge(event: FormEvent<HTMLFormElement>, alertId: string) {
    event.preventDefault();
    if (busyId) return;
    const form = new FormData(event.currentTarget);
    const reason = String(form.get("reason") ?? "").trim();
    if (!reason) {
      setError("Enter a reason before acknowledging the alert.");
      return;
    }
    setBusyId(alertId);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/security/alerts/${encodeURIComponent(alertId)}/acknowledge`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ reason }),
        },
      );
      if (!response.ok) {
        if (response.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setError("The alert could not be acknowledged. Check your access and try again.");
        return;
      }
      setMessage("Alert acknowledged. The reason is recorded in the audit trail.");
      await loadAlerts();
    } catch {
      setError("The alert could not be acknowledged. Check the connection and try again.");
    } finally {
      setBusyId("");
    }
  }

  if (loading) {
    return (
      <>
        <h1>Security alerts</h1>
        <p role="status">Loading security alerts…</p>
      </>
    );
  }

  return (
    <>
      <h1>Security alerts</h1>
      <p>
        Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a> ·{" "}
        <a href="/admin/roles">Roles and access</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {alerts.length === 0 ? (
        <p>No security alerts recorded.</p>
      ) : (
        <ul className="session-list">
          {alerts.map((alert) => (
            <li key={alert.id}>
              <strong>
                {alert.severity.toUpperCase()} · {alert.rule}
              </strong>
              <div>State: {alert.state}</div>
              <div>Occurrences: {alert.occurrences}</div>
              <div>First seen: {new Date(alert.firstAt).toLocaleString()}</div>
              <div>Last seen: {new Date(alert.lastAt).toLocaleString()}</div>
              {alert.acknowledgedAt ? (
                <div>
                  Acknowledged {new Date(alert.acknowledgedAt).toLocaleString()}:{" "}
                  {alert.acknowledgementReason ?? "no reason recorded"}
                </div>
              ) : (
                <form
                  onSubmit={(event) => void acknowledge(event, alert.id)}
                  aria-busy={busyId === alert.id}
                >
                  <div>
                    <label htmlFor={`alert-reason-${alert.id}`}>Acknowledgement reason</label>
                    <input
                      id={`alert-reason-${alert.id}`}
                      name="reason"
                      type="text"
                      maxLength={500}
                      autoComplete="off"
                      required
                    />
                  </div>
                  <button type="submit" disabled={busyId !== ""}>
                    {busyId === alert.id ? "Acknowledging…" : "Acknowledge alert"}
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
