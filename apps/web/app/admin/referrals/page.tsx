"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Program {
  id: string;
  version: number;
  active: boolean;
}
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
interface ReferralReward {
  id: string;
  attributionId: string;
  side: string;
  points: number;
  state: string;
  pointsEntryId: string | null;
  releaseAt: number | null;
  grantedAt: number | null;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface ReferralAttribution {
  id: string;
  inviteId: string;
  referrerContactId: string;
  referrerDisplay: string;
  referredContactId: string;
  referredDisplay: string;
  campaignKey: string;
  state: string;
  conflictReason: string | null;
  qualifyingKind: string;
  qualifyingId: string;
  rewards: ReferralReward[];
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface Overview {
  invites: ReferralInvite[];
  attributions: ReferralAttribution[];
}

const REASON_LABELS: Record<string, string> = {
  self_referral: "Self-referral — the same canonical customer is on both sides.",
  existing_customer: "Existing customer — the referred contact predates the invite.",
  invite_expired: "Invite expired before the qualifying purchase was verified.",
};

function formatTimestamp(value: number | null): string {
  return value !== null && Number.isFinite(value) ? new Date(value).toLocaleString() : "—";
}
function formatHoldDays(holdSeconds: number): string {
  const days = holdSeconds / 86400;
  return Number.isInteger(days) ? `${days} day${days === 1 ? "" : "s"}` : `${holdSeconds} seconds`;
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

export default function ReferralsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [overview, setOverview] = useState<Overview>({ invites: [], attributions: [] });
  const [error, setError] = useState("");
  const [traceId, setTraceId] = useState("");
  const [message, setMessage] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [ruleForm, setRuleForm] = useState({
    programId: "",
    referrerPoints: "500",
    referredPoints: "250",
    holdDays: "7",
    newCustomerOnly: true,
    expiresDays: "30",
  });
  const [conversionForm, setConversionForm] = useState({
    inviteId: "",
    referredContactId: "",
    qualifyingKind: "order" as "order" | "payment",
    qualifyingId: "",
  });

  const refreshOverview = useCallback(async () => {
    const response = await fetch("/api/v1/referrals", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      const info = await errorInfo(response, "Referral overview could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      return false;
    }
    setOverview((await response.json()) as Overview);
    return true;
  }, []);

  const loadRule = useCallback(async (programId: string) => {
    const response = await fetch(
      `/api/v1/referrals/programs/${encodeURIComponent(programId)}/rule`,
      { credentials: "same-origin", cache: "no-store" },
    );
    if (!response.ok) {
      const info = await errorInfo(response, "Referral rule could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      return;
    }
    const body = (await response.json()) as { rule: ReferralRule };
    setRuleForm((current) => ({
      ...current,
      programId,
      referrerPoints: String(body.rule.referrerPoints),
      referredPoints: String(body.rule.referredPoints),
      holdDays: String(body.rule.holdSeconds / 86400),
      newCustomerOnly: body.rule.newCustomerOnly,
      expiresDays: String(body.rule.expiresDays),
    }));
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
          window.location.assign("/sign-in");
          return;
        }
        const programsResponse = await fetch("/api/v1/loyalty/programs", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (programsResponse.ok) {
          const body = (await programsResponse.json()) as { programs: Program[] };
          if (!cancelled) {
            setPrograms(body.programs);
            const active = body.programs.find((program) => program.active) ?? body.programs[0];
            if (active) await loadRule(active.id);
          }
        }
        if (!cancelled) await refreshOverview();
      } catch {
        if (!cancelled) {
          setError("Referral data could not be loaded. Check the connection and retry.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [loadRule, refreshOverview]);

  async function runAction(action: () => Promise<Response>, success: string) {
    if (busy) return null;
    setBusy(true);
    setError("");
    setTraceId("");
    setFieldError("");
    setMessage("");
    try {
      const response = await action();
      if (!response.ok) {
        const info = await errorInfo(response, "The referral action failed.");
        setError(info.message);
        setTraceId(info.traceId);
        return null;
      }
      setMessage(success);
      return response;
    } catch {
      setError(
        "The referral action failed. Your inputs were kept; retry when the connection returns.",
      );
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function submitRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const referrerPoints = Number(ruleForm.referrerPoints);
    const referredPoints = Number(ruleForm.referredPoints);
    const holdDays = Number(ruleForm.holdDays);
    const expiresDays = Number(ruleForm.expiresDays);
    if (!ruleForm.programId) {
      setFieldError("Choose a loyalty program version first.");
      return;
    }
    if (
      !Number.isSafeInteger(referrerPoints) ||
      referrerPoints < 1 ||
      !Number.isSafeInteger(referredPoints) ||
      referredPoints < 1
    ) {
      setFieldError("Referrer and referred rewards must be positive whole points.");
      return;
    }
    if (!Number.isFinite(holdDays) || holdDays < 0 || holdDays > 365) {
      setFieldError("Hold period must be between 0 and 365 days.");
      return;
    }
    if (!Number.isSafeInteger(expiresDays) || expiresDays < 1 || expiresDays > 365) {
      setFieldError("Invite validity must be between 1 and 365 days.");
      return;
    }
    const response = await runAction(
      () =>
        fetch(`/api/v1/referrals/programs/${encodeURIComponent(ruleForm.programId)}/rule`, {
          method: "PUT",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            referrerPoints,
            referredPoints,
            holdDays,
            newCustomerOnly: ruleForm.newCustomerOnly,
            expiresDays,
          }),
        }),
      "Referral rule saved. Existing invites keep their frozen rule.",
    );
    if (response) await loadRule(ruleForm.programId);
  }

  async function submitConversion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !conversionForm.inviteId.trim() ||
      !conversionForm.referredContactId.trim() ||
      !conversionForm.qualifyingId.trim()
    ) {
      setFieldError("Provide the invite ID, referred contact ID and qualifying record ID.");
      return;
    }
    const response = await runAction(
      () =>
        fetch("/api/v1/referrals/conversions", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            inviteId: conversionForm.inviteId.trim(),
            referredContactId: conversionForm.referredContactId.trim(),
            qualifying:
              conversionForm.qualifyingKind === "order"
                ? { kind: "order", orderId: conversionForm.qualifyingId.trim() }
                : { kind: "payment", paymentId: conversionForm.qualifyingId.trim() },
          }),
        }),
      "Referral conversion verified.",
    );
    if (!response) return;
    const result = (await response.json()) as {
      attribution: ReferralAttribution;
      replayed: boolean;
    };
    setMessage(
      result.replayed
        ? `Existing attribution ${result.attribution.id} returned (${result.attribution.state}); no duplicate reward was created.`
        : result.attribution.state === "rejected"
          ? `Referral rejected: ${REASON_LABELS[result.attribution.conflictReason ?? ""] ?? result.attribution.conflictReason ?? "not eligible"}.`
          : `Referral qualified with ${result.attribution.rewards.length} reward record${result.attribution.rewards.length === 1 ? "" : "s"}.`,
    );
    setConversionForm((current) => ({ ...current, qualifyingId: "" }));
    await refreshOverview();
  }

  async function releaseRewards(attributionId: string) {
    const response = await runAction(
      () =>
        fetch(`/api/v1/referrals/attributions/${encodeURIComponent(attributionId)}/release`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      "Held referral rewards released once.",
    );
    if (response) await refreshOverview();
  }

  async function copyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus(`Copied ${url}`);
    } catch {
      setCopyStatus("Clipboard unavailable. Select the link text and copy it manually.");
    }
  }

  if (loading) {
    return (
      <>
        <h1>Referrals</h1>
        <p role="status">Loading referral rules, invites and conversions…</p>
      </>
    );
  }

  return (
    <>
      <h1>Referrals</h1>
      <p>
        Configure frozen per-program referral rewards, inspect customer share links, verify a
        qualifying completed order or settled order payment, review conflict reasons and release
        held rewards once the configured reversal period has passed.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/loyalty">Loyalty</a> ·{" "}
        <a href="/admin/orders">Orders</a> · <a href="/admin/payments">Payments</a> ·{" "}
        <a href="/admin/crm">CRM contacts</a>
      </p>
      {error ? (
        <div className="error" role="alert">
          <p>{error}</p>
          {traceId ? <p>Support trace: {traceId}</p> : null}
          <button type="button" onClick={() => void refreshOverview()}>
            Retry loading
          </button>
        </div>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {copyStatus ? <p role="status">{copyStatus}</p> : null}

      <section aria-labelledby="rule-heading">
        <h2 id="rule-heading">Referral reward rule</h2>
        <p>
          Rules are stored per loyalty program version and copied into each new invite. Changing a
          rule affects future invites only; existing invites keep their frozen points, hold period
          and validity.
        </p>
        <form onSubmit={submitRule} noValidate>
          <label>
            Program version
            <select
              value={ruleForm.programId}
              onChange={(event) => void loadRule(event.target.value)}
            >
              <option value="">Choose a version…</option>
              {programs.map((program) => (
                <option key={program.id} value={program.id}>
                  Version {program.version}
                  {program.active ? " (active)" : ""}
                </option>
              ))}
            </select>
          </label>
          {programs.length === 0 ? (
            <p>
              No loyalty program exists yet. <a href="/admin/loyalty">Create one in Loyalty</a>{" "}
              first.
            </p>
          ) : null}
          <label>
            Referrer reward points
            <input
              type="number"
              min={1}
              required
              value={ruleForm.referrerPoints}
              onChange={(event) => setRuleForm({ ...ruleForm, referrerPoints: event.target.value })}
            />
          </label>
          <label>
            Referred friend reward points
            <input
              type="number"
              min={1}
              required
              value={ruleForm.referredPoints}
              onChange={(event) => setRuleForm({ ...ruleForm, referredPoints: event.target.value })}
            />
          </label>
          <label>
            Reversal hold period (days; 0 grants immediately, decimals allowed for a shorter
            operational hold)
            <input
              type="number"
              min={0}
              max={365}
              step="any"
              required
              value={ruleForm.holdDays}
              onChange={(event) => setRuleForm({ ...ruleForm, holdDays: event.target.value })}
            />
          </label>
          <label>
            Invite validity (days)
            <input
              type="number"
              min={1}
              max={365}
              required
              value={ruleForm.expiresDays}
              onChange={(event) => setRuleForm({ ...ruleForm, expiresDays: event.target.value })}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={ruleForm.newCustomerOnly}
              onChange={(event) =>
                setRuleForm({ ...ruleForm, newCustomerOnly: event.target.checked })
              }
            />{" "}
            New customers only (exclude contacts created before the invite)
          </label>
          {fieldError ? (
            <p role="alert" id="referral-field-error">
              {fieldError}
            </p>
          ) : null}
          <button type="submit" disabled={busy || !ruleForm.programId}>
            {busy ? "Saving…" : "Save referral rule"}
          </button>
        </form>
      </section>

      <section aria-labelledby="conversion-heading">
        <h2 id="conversion-heading">Verify referral conversion</h2>
        <p>
          Verify a qualifying completed order or settled order payment for the referred contact. The
          first eligible attribution per referred contact and program is kept; repeated callbacks
          return the existing attribution and rewards without duplicating either side.
        </p>
        <form onSubmit={submitConversion} noValidate>
          <label>
            Invite ID
            <input
              required
              value={conversionForm.inviteId}
              onChange={(event) =>
                setConversionForm({ ...conversionForm, inviteId: event.target.value })
              }
            />
          </label>
          <label>
            Referred contact ID
            <input
              required
              value={conversionForm.referredContactId}
              onChange={(event) =>
                setConversionForm({ ...conversionForm, referredContactId: event.target.value })
              }
            />
          </label>
          <label>
            Qualifying record kind
            <select
              value={conversionForm.qualifyingKind}
              onChange={(event) =>
                setConversionForm({
                  ...conversionForm,
                  qualifyingKind: event.target.value as "order" | "payment",
                })
              }
            >
              <option value="order">Completed order</option>
              <option value="payment">Settled order payment</option>
            </select>
          </label>
          <label>
            {conversionForm.qualifyingKind === "order" ? "Order ID" : "Payment ID"}
            <input
              required
              value={conversionForm.qualifyingId}
              onChange={(event) =>
                setConversionForm({ ...conversionForm, qualifyingId: event.target.value })
              }
            />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "Verifying…" : "Verify conversion"}
          </button>
        </form>
      </section>

      <section aria-labelledby="attributions-heading">
        <h2 id="attributions-heading">Attributions and rewards</h2>
        {overview.attributions.length === 0 ? <p>No referral conversions recorded yet.</p> : null}
        <ul>
          {overview.attributions.map((attribution) => {
            const hasHeld = attribution.rewards.some((reward) => reward.state === "held");
            return (
              <li key={attribution.id}>
                <p>
                  <strong>
                    {attribution.referrerDisplay} → {attribution.referredDisplay}
                  </strong>{" "}
                  · state <strong>{attribution.state}</strong> · {attribution.campaignKey} ·{" "}
                  {attribution.qualifyingKind} {attribution.qualifyingId} · invite{" "}
                  {attribution.inviteId} · {formatTimestamp(attribution.createdAt)}
                </p>
                {attribution.conflictReason ? (
                  <p>
                    Conflict reason: <strong>{attribution.conflictReason}</strong> —{" "}
                    {REASON_LABELS[attribution.conflictReason] ?? "not eligible"}
                  </p>
                ) : null}
                {attribution.rewards.length > 0 ? (
                  <ul>
                    {attribution.rewards.map((reward) => (
                      <li key={reward.id}>
                        {reward.side}: {reward.points.toLocaleString()} points · {reward.state}
                        {reward.releaseAt ? ` · releases ${formatTimestamp(reward.releaseAt)}` : ""}
                        {reward.grantedAt ? ` · granted ${formatTimestamp(reward.grantedAt)}` : ""}
                        {reward.pointsEntryId ? ` · points entry ${reward.pointsEntryId}` : ""}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No rewards created for this attribution.</p>
                )}
                {hasHeld ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void releaseRewards(attribution.id)}
                  >
                    Release held rewards
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="invites-heading">
        <h2 id="invites-heading">Customer referral links</h2>
        {overview.invites.length === 0 ? (
          <p>No customer referral links yet. Linked customers create them from `/referrals`.</p>
        ) : null}
        <ul>
          {overview.invites.map((invite) => (
            <li key={invite.id}>
              <p>
                <strong>{invite.referrerDisplay}</strong> · {invite.active ? "active" : "expired"} ·
                invite {invite.id} · valid until {formatTimestamp(invite.until)} · rule{" "}
                {invite.rule.referrerPoints.toLocaleString()}/
                {invite.rule.referredPoints.toLocaleString()} points · hold{" "}
                {formatHoldDays(invite.rule.holdSeconds)} · validity {invite.rule.expiresDays} days
                · {invite.rule.newCustomerOnly ? "new customers only" : "all customers"}
              </p>
              <p>
                <a href={invite.url}>{invite.url}</a>{" "}
                <button type="button" onClick={() => void copyUrl(invite.url)}>
                  Copy share URL
                </button>
              </p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
