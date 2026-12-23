"use client";

import { useCallback, useEffect, useState } from "react";

interface Membership {
  id: string;
  contactDisplay: string;
  plan: {
    key: string;
    version: number;
    serviceIds: string[];
    units: number;
    period: { validityDays: number };
  };
  state: string;
  paidUntil: number;
  periods: Array<{
    id: string;
    starts: number;
    ends: number;
    granted: number;
    usedUnits: number;
    remainingUnits: number;
    active: boolean;
  }>;
  currentRemainingUnits: number;
}

function formatTimestamp(value: number): string {
  return Number.isFinite(value) ? new Date(value).toLocaleString() : "—";
}
async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fall back
  }
  return fallback;
}

export default function PortalMembershipsPage() {
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/portal/memberships", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Your memberships could not be loaded."));
      return;
    }
    const body = (await response.json()) as { memberships: Membership[] };
    setMemberships(body.memberships);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: unknown;
        } | null;
        if (!session?.user) {
          return;
        }
        if (!cancelled) setSignedIn(true);
        if (!cancelled) await load();
      } catch {
        if (!cancelled) {
          setError("Your memberships could not be loaded. Retry when the connection returns.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  if (loading) {
    return (
      <>
        <h1>Membership visits</h1>
        <p role="status">Loading your memberships…</p>
      </>
    );
  }

  if (!signedIn) {
    return (
      <>
        <h1>Membership visits</h1>
        <p>Sign in and link your customer contact to see your membership visits.</p>
        <p>
          <a href="/sign-in">Sign in</a> · <a href="/">Back to home</a> ·{" "}
          <a href="/portal">Customer portal</a>
        </p>
      </>
    );
  }

  return (
    <>
      <h1>Membership visits</h1>
      <p>
        Only memberships for your linked contact are shown. Each package lists its included
        services, remaining visits, validity end date and period breakdown.
      </p>
      <p>
        <a href="/portal">Back to portal</a> · <a href="/">Home</a>
      </p>
      {error ? (
        <div className="error" role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => void load()}>
            Retry
          </button>
        </div>
      ) : null}
      {memberships.length === 0 && !error ? (
        <p>No membership packages are attached to your contact yet.</p>
      ) : null}
      {memberships.map((membership) => (
        <article key={membership.id} aria-labelledby={`membership-${membership.id}`}>
          <h2 id={`membership-${membership.id}`}>
            {membership.plan.key} version {membership.plan.version} · {membership.state}
          </h2>
          <p>
            <strong>One-time package</strong> · no automatic renewal · valid until{" "}
            {formatTimestamp(membership.paidUntil)}
          </p>
          <dl>
            <dt>Remaining visits</dt>
            <dd>
              <strong>{membership.currentRemainingUnits}</strong>
            </dd>
            <dt>Total visits per period</dt>
            <dd>{membership.plan.units}</dd>
            <dt>Included services</dt>
            <dd>{membership.plan.serviceIds.join(", ")}</dd>
            <dt>Period validity</dt>
            <dd>{membership.plan.period.validityDays} days</dd>
          </dl>
          {membership.periods.length === 0 ? (
            <p>No paid period is recorded yet.</p>
          ) : (
            <table>
              <caption>Membership periods</caption>
              <thead>
                <tr>
                  <th scope="col">Starts</th>
                  <th scope="col">Ends</th>
                  <th scope="col">Granted</th>
                  <th scope="col">Used or reserved</th>
                  <th scope="col">Remaining</th>
                </tr>
              </thead>
              <tbody>
                {membership.periods.map((period) => (
                  <tr key={period.id}>
                    <td>{formatTimestamp(period.starts)}</td>
                    <td>{formatTimestamp(period.ends)}</td>
                    <td>{period.granted}</td>
                    <td>{period.usedUnits}</td>
                    <td>{period.remainingUnits}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </article>
      ))}
    </>
  );
}
