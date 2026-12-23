"use client";

import { useCallback, useEffect, useState } from "react";

interface ReferralRule {
  programId: string;
  referrerPoints: number;
  referredPoints: number;
  holdSeconds: number;
  newCustomerOnly: boolean;
  expiresDays: number;
}
interface ReferralInvite {
  id: string;
  referrerContactId: string;
  referrerDisplay: string;
  programId: string;
  linkId: string;
  slug: string;
  url: string;
  until: number;
  rule: ReferralRule;
  active: boolean;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface ReferralSummary {
  contactId: string;
  contactDisplay: string;
  activeProgram: { id: string; version: number } | null;
  rule: ReferralRule | null;
  invites: ReferralInvite[];
  pendingPoints: number;
  grantedPoints: number;
}

function formatHold(seconds: number): string {
  if (seconds === 0) return "rewards grant immediately after conversion";
  if (seconds % 86400 === 0) {
    const days = seconds / 86400;
    return `rewards release after ${days} day${days === 1 ? "" : "s"}`;
  }
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600;
    return `rewards release after ${hours} hour${hours === 1 ? "" : "s"}`;
  }
  return `rewards release after ${seconds} seconds`;
}
function formatTimestamp(value: number): string {
  return Number.isFinite(value) ? new Date(value).toLocaleString() : "—";
}
async function errorInfo(
  response: Response,
  fallback: string,
): Promise<{ message: string; traceId: string }> {
  try {
    const body = (await response.json()) as { message?: unknown; traceId?: unknown };
    return {
      message:
        typeof body.message === "string" && body.message.length > 0 ? body.message : fallback,
      traceId: typeof body.traceId === "string" ? body.traceId : "",
    };
  } catch {
    return { message: fallback, traceId: "" };
  }
}

export default function ReferralsPage() {
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [error, setError] = useState("");
  const [traceId, setTraceId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");

  const loadSummary = useCallback(async () => {
    const response = await fetch("/api/v1/referrals/me", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      const info = await errorInfo(response, "Your referral summary could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      return false;
    }
    setSummary((await response.json()) as ReferralSummary);
    return true;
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
          if (!cancelled) setSignedIn(false);
          return;
        }
        if (!cancelled) setSignedIn(true);
        if (!cancelled) await loadSummary();
      } catch {
        if (!cancelled) {
          setError("Your referral summary could not be loaded. Retry when the connection returns.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [loadSummary]);

  async function createLink() {
    if (!summary?.activeProgram || busy) return;
    setBusy(true);
    setError("");
    setTraceId("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/referrals", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ programId: summary.activeProgram.id }),
      });
      if (!response.ok) {
        const info = await errorInfo(response, "Your referral link could not be created.");
        setError(info.message);
        setTraceId(info.traceId);
        return;
      }
      const result = (await response.json()) as { url: string };
      setMessage(`Referral link ready: ${result.url}`);
      setCopyStatus("");
      await loadSummary();
    } catch {
      setError(
        "Your referral link could not be created. Nothing was sent; retry when the connection returns.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus(`Copied ${url} to the clipboard.`);
    } catch {
      setCopyStatus("Clipboard unavailable. Select the link text and copy it manually.");
    }
  }

  if (loading) {
    return (
      <>
        <h1>Share referrals</h1>
        <p role="status">Loading referral details…</p>
      </>
    );
  }

  if (!signedIn) {
    return (
      <>
        <h1>Share referrals</h1>
        <p>Sign in and link your customer contact to share a referral link.</p>
        <p>
          <a href="/sign-in">Sign in</a> · <a href="/">Back to home</a> ·{" "}
          <a href="/portal">Customer portal</a>
        </p>
      </>
    );
  }

  return (
    <>
      <h1>Share referrals</h1>
      <p>
        Share one referral link with a friend. When their first qualifying purchase is verified,
        your reward and theirs are recorded. You see only your own pending and earned reward totals
        — never another customer's identity, purchase or contact details.
      </p>
      <p>
        <a href="/portal">Customer portal</a> · <a href="/">Back to home</a> ·{" "}
        <a href="/referrals">Referral page</a>
      </p>
      {error ? (
        <div className="error" role="alert">
          <p>{error}</p>
          {traceId ? <p>Support trace: {traceId}</p> : null}
          <button type="button" onClick={() => void loadSummary()}>
            Retry loading
          </button>
        </div>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {copyStatus ? <p role="status">{copyStatus}</p> : null}

      {summary ? (
        <>
          <section aria-labelledby="share-heading">
            <h2 id="share-heading">Your referral link</h2>
            {summary.activeProgram && summary.rule ? (
              <>
                <p>
                  Active program: version {summary.activeProgram.version}. Referrer reward:{" "}
                  {summary.rule.referrerPoints.toLocaleString()} points · referred friend reward:{" "}
                  {summary.rule.referredPoints.toLocaleString()} points ·{" "}
                  {formatHold(summary.rule.holdSeconds)} · link valid for {summary.rule.expiresDays}{" "}
                  day{summary.rule.expiresDays === 1 ? "" : "s"}.
                </p>
                <p>
                  {summary.rule.newCustomerOnly
                    ? "Eligible for new customers only; existing customers and self-referrals do not qualify."
                    : "Eligible for new and existing customers, except self-referrals."}
                </p>
                <button type="button" disabled={busy} onClick={() => void createLink()}>
                  {busy ? "Creating link…" : "Create a new referral link"}
                </button>
              </>
            ) : (
              <p>
                No loyalty program is active right now, so new referral links cannot be created.
                Existing links and reward totals remain visible below.
              </p>
            )}
          </section>

          <section aria-labelledby="totals-heading">
            <h2 id="totals-heading">Your referral rewards</h2>
            <dl>
              <dt>Pending reward points</dt>
              <dd>{summary.pendingPoints.toLocaleString()}</dd>
              <dt>Earned reward points</dt>
              <dd>
                <strong>{summary.grantedPoints.toLocaleString()}</strong>
              </dd>
            </dl>
            <p>
              Pending points are held until the configured reversal period passes after a qualifying
              purchase.
            </p>
          </section>

          <section aria-labelledby="links-heading">
            <h2 id="links-heading">Your referral links</h2>
            {summary.invites.length === 0 ? (
              <p>No referral links yet. Create your first link above.</p>
            ) : (
              <ul>
                {summary.invites.map((invite) => (
                  <li key={invite.id}>
                    <p>
                      <strong>{invite.active ? "Active link" : "Expired link"}</strong> · valid
                      until {formatTimestamp(invite.until)} ·{" "}
                      {invite.rule.referrerPoints.toLocaleString()} points for you,{" "}
                      {invite.rule.referredPoints.toLocaleString()} for your friend
                    </p>
                    <p>
                      <a href={invite.url}>{invite.url}</a>
                    </p>
                    <button type="button" onClick={() => void copyLink(invite.url)}>
                      Copy link
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : (
        <p>Your linked contact needs access to referrals before a share link can be created.</p>
      )}
    </>
  );
}
