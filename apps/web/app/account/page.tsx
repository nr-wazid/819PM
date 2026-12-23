"use client";

import { useCallback, useEffect, useState } from "react";

interface SessionItem {
  id: string;
  token: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

interface SessionResponse {
  session: SessionItem;
  user: { id: string; email: string; name: string };
}

interface SessionWarningItem {
  id: string;
  kind: string;
  message: string;
  alertId: string | null;
  createdAt: number;
  acknowledgedAt: number | null;
}

interface InstallationSummary {
  installation: {
    id: string;
    environmentClass: string;
    operatingState: string;
    schemaLevel: number;
    revision: number;
  };
  policyRevision: number;
}

function maskToken(token: string): string {
  return token.length <= 4 ? "••••" : `••••${token.slice(-4)}`;
}

function maskIp(ip: string | null | undefined): string {
  if (!ip) return "not recorded";
  if (ip.includes(".")) {
    const parts = ip.split(".");
    return `${parts[0]}.${parts[1]}.x.x`;
  }
  const parts = ip.split(":");
  return `${parts.slice(0, 2).join(":")}:…`;
}

function maskUserAgent(userAgent: string | null | undefined): string {
  if (!userAgent) return "unknown device";
  if (userAgent.length <= 28) return userAgent;
  return `${userAgent.slice(0, 28)}…`;
}

export default function AccountPage() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<SessionResponse["user"] | null>(null);
  const [currentSessionId, setCurrentSessionId] = useState("");
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [installation, setInstallation] = useState<InstallationSummary | null>(null);
  const [warnings, setWarnings] = useState<SessionWarningItem[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const sessionResponse = await fetch("/api/auth/get-session", {
        credentials: "same-origin",
      });
      if (sessionResponse.status === 401 || sessionResponse.ok === false) {
        window.location.assign("/sign-in");
        return;
      }
      const sessionData = (await sessionResponse.json()) as SessionResponse | null;
      if (!sessionData?.user) {
        window.location.assign("/sign-in");
        return;
      }
      setUser(sessionData.user);
      setCurrentSessionId(sessionData.session.id);

      const installationResponse = await fetch("/api/v1/installation", {
        credentials: "same-origin",
      });
      if (installationResponse.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!installationResponse.ok) {
        setError("Your account does not have access to this installation.");
      } else {
        setInstallation((await installationResponse.json()) as InstallationSummary);
      }

      const listResponse = await fetch("/api/auth/list-sessions", {
        credentials: "same-origin",
      });
      if (listResponse.ok) {
        const listData = (await listResponse.json()) as SessionItem[];
        setSessions(Array.isArray(listData) ? listData : []);
      }

      const warningsResponse = await fetch("/api/v1/security/session-warnings", {
        credentials: "same-origin",
      });
      if (warningsResponse.ok) {
        const warningsData = (await warningsResponse.json()) as {
          warnings?: SessionWarningItem[];
        };
        setWarnings(
          (warningsData.warnings ?? []).filter((warning) => warning.acknowledgedAt === null),
        );
      }
    } catch {
      setError("Account details could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function revokeSession(token: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/revoke-session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ token }),
      });
      if (!response.ok) {
        setError("That device could not be signed out. Try again.");
      } else {
        await load();
      }
    } catch {
      setError("That device could not be signed out. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function acknowledgeWarning(warningId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/security/session-warnings/${encodeURIComponent(warningId)}/acknowledge`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: "{}",
        },
      );
      if (!response.ok) {
        setError("That security warning could not be dismissed. Try again.");
      } else {
        setWarnings((current) => current.filter((warning) => warning.id !== warningId));
      }
    } catch {
      setError("That security warning could not be dismissed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: "{}",
      });
    } finally {
      window.location.assign("/sign-in");
    }
  }

  if (loading) {
    return (
      <>
        <h1>Account and devices</h1>
        <p role="status">Loading account…</p>
      </>
    );
  }

  return (
    <>
      <h1>Account and devices</h1>
      {user ? (
        <p>
          Signed in as <strong>{user.email}</strong>.{" "}
          <a href="/account/mfa">Manage two-factor authentication</a> ·{" "}
          <a href="/admin/roles">Manage roles and access</a> ·{" "}
          <a href="/admin/business">Business profile and hours</a> ·{" "}
          <a href="/admin/localization">Localization and translations</a> ·{" "}
          <a href="/admin/media">Media library</a> · <a href="/admin/brand">Brand management</a> ·{" "}
          <a href="/admin/cms">CMS collections</a> · <a href="/admin/studio">Studio designs</a> ·{" "}
          <a href="/admin/navigation">Navigation menus</a> ·{" "}
          <a href="/admin/site">Website releases</a> · <a href="/admin/seo">SEO metadata</a> ·{" "}
          <a href="/search">Search</a> · <a href="/maintenance">Maintenance status</a> ·{" "}
          <a href="/admin/security">Security alerts</a> ·{" "}
          <a href="/admin/developer">Developer tools</a> · <a href="/admin/crm">CRM contacts</a> ·{" "}
          <a href="/admin/tasks">Tasks</a> · <a href="/admin/bookings">Bookings</a> ·{" "}
          <a href="/admin/documents">Documents</a> · <a href="/admin/quotes">Quotes</a> ·{" "}
          <a href="/admin/orders">Orders</a> · <a href="/admin/payments">Payments</a> ·{" "}
          <a href="/admin/invoices">Invoices</a> · <a href="/admin/gift-cards">Gift cards</a> ·{" "}
          <a href="/admin/loyalty">Loyalty</a> · <a href="/admin/referrals">Referrals</a> ·{" "}
          <a href="/admin/memberships">Memberships</a> · <a href="/admin/queue">Queue</a> ·{" "}
          <a href="/check-in">Self check-in</a> · <a href="/admin/portal">Portal links</a> ·{" "}
          <a href="/portal">Customer portal</a> · <a href="/admin/forms">Forms</a> ·{" "}
          <a href="/admin/interactive">Interactive questionnaires</a> ·{" "}
          <a href="/admin/resources">Resources and roster</a> ·{" "}
          <a href="/admin/links">Tracking links</a> ·{" "}
          <a href="/admin/backups">Backup and recovery</a>
        </p>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {warnings.length > 0 ? (
        <section aria-labelledby="security-warnings-heading">
          <h2 id="security-warnings-heading">Security warnings</h2>
          <ul className="session-list">
            {warnings.map((warning) => (
              <li key={warning.id}>
                <strong>Account security notice</strong>
                <div>{warning.message}</div>
                <div>Recorded: {new Date(warning.createdAt).toLocaleString()}</div>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void acknowledgeWarning(warning.id)}
                >
                  Dismiss warning
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {installation ? (
        <section aria-labelledby="installation-heading">
          <h2 id="installation-heading">Installation</h2>
          <p>
            Status: {installation.installation.operatingState} · schema level{" "}
            {installation.installation.schemaLevel} · policy revision {installation.policyRevision}
          </p>
        </section>
      ) : null}
      <section aria-labelledby="devices-heading">
        <h2 id="devices-heading">Signed-in devices</h2>
        <p>Tokens and network details are masked.</p>
        <ul className="session-list">
          {sessions.map((session, index) => {
            const isCurrent = session.id === currentSessionId;
            return (
              <li key={session.id}>
                <strong>{isCurrent ? "This device" : `Device ${index + 1}`}</strong>
                <div>Device: {maskUserAgent(session.userAgent)}</div>
                <div>Network: {maskIp(session.ipAddress)}</div>
                <div>Session reference: {maskToken(session.token)}</div>
                <div>Started: {new Date(session.createdAt).toLocaleString()}</div>
                {!isCurrent ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void revokeSession(session.token)}
                  >
                    Sign out this device
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
      <button type="button" disabled={busy} onClick={() => void signOut()}>
        Sign out
      </button>
    </>
  );
}
