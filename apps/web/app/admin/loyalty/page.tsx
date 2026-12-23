"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Program {
  id: string;
  version: number;
  earnRules: { spendMinor: number; points: number; currency?: string | null };
  expiry: { mode: "never" } | { mode: "days"; days: number };
  active: boolean;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface Reward {
  id: string;
  programId: string;
  cost: number;
  benefit: { label: string; description?: string };
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface PointsEntry {
  id: string;
  programId: string;
  programVersion: number;
  change: number;
  kind: string;
  sourceKey: string;
  expiresAt: number | null;
  reversesId: string | null;
  rewardId: string | null;
  reason: string | null;
  at: number;
  balanceAfter: number;
}
interface Ledger {
  contactId: string;
  contactDisplay: string;
  activeProgram: Program | null;
  balance: number;
  earnedPoints: number;
  redeemedPoints: number;
  reversedPoints: number;
  adjustedPoints: number;
  expiringPoints: number;
  availablePoints: number;
  deficit: boolean;
  entries: PointsEntry[];
  rewards: Reward[];
}
interface QualificationPreview {
  orderId: string;
  qualifies: boolean;
  reason: string;
  points: number;
  programVersion: number | null;
}

const REASON_LABELS: Record<string, string> = {
  qualifies: "Qualifies — completed order earns points.",
  order_not_completed: "The order is not completed yet.",
  no_active_program: "No loyalty program is active.",
  missing_order_total: "The order has no frozen total to evaluate.",
  invalid_order_terms: "The order total or currency snapshot is invalid.",
  currency_mismatch: "The order currency does not match the program currency.",
  below_threshold: "The order total is below the earning threshold.",
};

function formatPoints(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toLocaleString()} pt${Math.abs(value) === 1 ? "" : "s"}`;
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

export default function LoyaltyAdminPage() {
  const [loading, setLoading] = useState(true);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [ledgerContactId, setLedgerContactId] = useState("");
  const [qualification, setQualification] = useState<QualificationPreview | null>(null);
  const [error, setError] = useState("");
  const [traceId, setTraceId] = useState("");
  const [message, setMessage] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [busy, setBusy] = useState(false);
  const [programForm, setProgramForm] = useState({
    version: "1",
    spendMinor: "100",
    points: "1",
    currency: "USD",
    expiryMode: "never" as "never" | "days",
    expiryDays: "365",
  });
  const [rewardForm, setRewardForm] = useState({
    programId: "",
    cost: "500",
    label: "",
    description: "",
  });
  const [adjustmentForm, setAdjustmentForm] = useState({
    sourceKey: "",
    points: "",
    reason: "",
  });
  const [redeemSourceKey, setRedeemSourceKey] = useState("");
  const [orderId, setOrderId] = useState("");

  const clearFeedback = () => {
    setError("");
    setTraceId("");
    setMessage("");
    setFieldError("");
  };

  const refreshPrograms = useCallback(async () => {
    const response = await fetch("/api/v1/loyalty/programs", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      const info = await errorInfo(response, "Loyalty programs could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      return;
    }
    const body = (await response.json()) as { programs: Program[] };
    setPrograms(body.programs);
    const active = body.programs.find((program) => program.active);
    setRewardForm((current) =>
      current.programId || !active ? current : { ...current, programId: active.id },
    );
  }, []);

  const refreshRewards = useCallback(async () => {
    const response = await fetch("/api/v1/loyalty/rewards", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      const info = await errorInfo(response, "Loyalty rewards could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      return;
    }
    const body = (await response.json()) as { rewards: Reward[] };
    setRewards(body.rewards);
  }, []);

  const loadLedger = useCallback(async (contactId: string) => {
    const trimmed = contactId.trim();
    if (!trimmed) {
      setFieldError("Enter a contact ID to load its loyalty ledger.");
      return false;
    }
    const response = await fetch(`/api/v1/loyalty/contacts/${encodeURIComponent(trimmed)}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      const info = await errorInfo(response, "The loyalty ledger could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      setLedger(null);
      return false;
    }
    const body = (await response.json()) as Ledger;
    setLedger(body);
    setLedgerContactId(body.contactId);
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
          window.location.assign("/sign-in");
          return;
        }
        if (!cancelled) {
          await Promise.all([refreshPrograms(), refreshRewards()]);
        }
      } catch {
        if (!cancelled) {
          setError("Loyalty data could not be loaded. Check the connection and retry.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [refreshPrograms, refreshRewards]);

  async function runAction(action: () => Promise<Response>, success: string) {
    if (busy) return null;
    setBusy(true);
    clearFeedback();
    try {
      const response = await action();
      if (!response.ok) {
        const info = await errorInfo(response, "The loyalty action failed.");
        setError(info.message);
        setTraceId(info.traceId);
        return null;
      }
      setMessage(success);
      return response;
    } catch {
      setError(
        "The loyalty action failed. Your inputs were kept; retry when the connection returns.",
      );
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function submitProgram(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const version = Number(programForm.version);
    const spendMinor = Number(programForm.spendMinor);
    const points = Number(programForm.points);
    const days = Number(programForm.expiryDays);
    if (!Number.isSafeInteger(version) || version < 1) {
      setFieldError("Program version must be a positive whole number.");
      return;
    }
    if (
      !Number.isSafeInteger(spendMinor) ||
      spendMinor < 1 ||
      !Number.isSafeInteger(points) ||
      points < 1
    ) {
      setFieldError("Spend threshold and points must be positive whole numbers.");
      return;
    }
    const currency = programForm.currency.trim().toUpperCase();
    if (currency && !/^[A-Z]{3}$/.test(currency)) {
      setFieldError("Program currency must be three letters, or blank for any currency.");
      return;
    }
    if (programForm.expiryMode === "days" && (!Number.isSafeInteger(days) || days < 1)) {
      setFieldError("Expiry days must be a positive whole number.");
      return;
    }
    const response = await runAction(
      () =>
        fetch("/api/v1/loyalty/programs", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            version,
            earnRules: { spendMinor, points, ...(currency ? { currency } : {}) },
            expiry: programForm.expiryMode === "days" ? { mode: "days", days } : { mode: "never" },
          }),
        }),
      "Program version created. Activate it to start earning.",
    );
    if (!response) return;
    const body = (await response.json()) as { program: Program };
    setProgramForm((current) => ({
      ...current,
      version: String(Number(current.version) + 1),
    }));
    await refreshPrograms();
    setRewardForm((current) =>
      current.programId ? current : { ...current, programId: body.program.id },
    );
  }

  async function activateProgram(programId: string) {
    const response = await runAction(
      () =>
        fetch(`/api/v1/loyalty/programs/${encodeURIComponent(programId)}/activate`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      "Program version activated.",
    );
    if (!response) return;
    await refreshPrograms();
    if (ledger) await loadLedger(ledger.contactId);
  }

  async function submitReward(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cost = Number(rewardForm.cost);
    if (!rewardForm.programId) {
      setFieldError("Create and choose a program version for this reward.");
      return;
    }
    if (!Number.isSafeInteger(cost) || cost < 1) {
      setFieldError("Reward cost must be a positive whole number of points.");
      return;
    }
    if (!rewardForm.label.trim()) {
      setFieldError("Enter a short reward label.");
      return;
    }
    const response = await runAction(
      () =>
        fetch("/api/v1/loyalty/rewards", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            programId: rewardForm.programId,
            cost,
            benefit: {
              label: rewardForm.label.trim(),
              ...(rewardForm.description.trim()
                ? { description: rewardForm.description.trim() }
                : {}),
            },
          }),
        }),
      "Reward added to the program.",
    );
    if (!response) return;
    setRewardForm((current) => ({ ...current, cost: "", label: "", description: "" }));
    await refreshRewards();
    if (ledger) await loadLedger(ledger.contactId);
  }

  async function submitLedgerLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    clearFeedback();
    setQualification(null);
    try {
      await loadLedger(ledgerContactId);
    } catch {
      setError("The loyalty ledger could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function submitAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ledger) return;
    const points = Number(adjustmentForm.points);
    if (!adjustmentForm.sourceKey.trim()) {
      setFieldError("Enter a unique source key for this adjustment.");
      return;
    }
    if (!Number.isSafeInteger(points) || points === 0) {
      setFieldError("Adjustment points must be a non-zero whole number.");
      return;
    }
    if (!adjustmentForm.reason.trim()) {
      setFieldError("Record why this staff adjustment is being made.");
      return;
    }
    const response = await runAction(
      () =>
        fetch(`/api/v1/loyalty/contacts/${encodeURIComponent(ledger.contactId)}/adjustments`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sourceKey: adjustmentForm.sourceKey.trim(),
            points,
            reason: adjustmentForm.reason.trim(),
          }),
        }),
      "Staff adjustment recorded with its reason.",
    );
    if (!response) return;
    setAdjustmentForm({ sourceKey: "", points: "", reason: "" });
    await loadLedger(ledger.contactId);
  }

  async function redeemReward(reward: Reward) {
    if (!ledger) return;
    if (!redeemSourceKey.trim()) {
      setFieldError("Enter an idempotent redemption source key before redeeming a reward.");
      return;
    }
    const response = await runAction(
      () =>
        fetch(`/api/v1/loyalty/rewards/${encodeURIComponent(reward.id)}/redeem`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            contactId: ledger.contactId,
            sourceKey: redeemSourceKey.trim(),
          }),
        }),
      `Redeemed: ${reward.benefit.label}.`,
    );
    if (!response) return;
    const body = (await response.json()) as { replayed: boolean; balance: number };
    setMessage(
      body.replayed
        ? `That redemption was already recorded; balance stays ${body.balance.toLocaleString()} points.`
        : `Redeemed ${reward.benefit.label}; balance is now ${body.balance.toLocaleString()} points.`,
    );
    setRedeemSourceKey("");
    await loadLedger(ledger.contactId);
  }

  async function submitQualification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!orderId.trim()) {
      setFieldError("Enter an order ID to explain qualification.");
      return;
    }
    const response = await runAction(
      () =>
        fetch("/api/v1/loyalty/qualification-preview", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ orderId: orderId.trim() }),
        }),
      "Qualification checked.",
    );
    if (!response) return;
    setQualification((await response.json()) as QualificationPreview);
  }

  if (loading) {
    return (
      <>
        <h1>Loyalty points</h1>
        <p role="status">Loading loyalty programs and rewards…</p>
      </>
    );
  }

  return (
    <>
      <h1>Loyalty points</h1>
      <p>
        Configure versioned earn rules and rewards, explain order qualification, inspect each
        customer's append-only points ledger and redeem rewards once. Points are never treated as
        cash; deficits after refunds block further redemption until covered.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/orders">Orders</a> ·{" "}
        <a href="/admin/payments">Payments</a> · <a href="/admin/crm">CRM contacts</a>
      </p>
      {error ? (
        <div className="error" role="alert">
          <p>{error}</p>
          {traceId ? <p>Support trace: {traceId}</p> : null}
          <button
            type="button"
            onClick={() => {
              void refreshPrograms();
              void refreshRewards();
              if (ledgerContactId.trim()) void loadLedger(ledgerContactId);
            }}
          >
            Retry loading
          </button>
        </div>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="programs-heading">
        <h2 id="programs-heading">Program versions</h2>
        <p>
          Earning entries retain the program version active when they were earned. A new version
          changes future earning only; activate one version at a time.
        </p>
        <form onSubmit={submitProgram} noValidate>
          <label>
            Version number
            <input
              type="number"
              min={1}
              required
              value={programForm.version}
              onChange={(event) => setProgramForm({ ...programForm, version: event.target.value })}
            />
          </label>
          <label>
            Spend per point unit (minor units)
            <input
              type="number"
              min={1}
              required
              value={programForm.spendMinor}
              onChange={(event) =>
                setProgramForm({ ...programForm, spendMinor: event.target.value })
              }
            />
          </label>
          <label>
            Points awarded per unit
            <input
              type="number"
              min={1}
              required
              value={programForm.points}
              onChange={(event) => setProgramForm({ ...programForm, points: event.target.value })}
            />
          </label>
          <label>
            Qualifying currency (optional)
            <input
              maxLength={3}
              pattern="[A-Za-z]{3}"
              value={programForm.currency}
              aria-describedby="program-currency-help"
              onChange={(event) => setProgramForm({ ...programForm, currency: event.target.value })}
            />
          </label>
          <small id="program-currency-help">
            Leave blank to accept any order currency; otherwise only matching completed orders earn.
          </small>
          <label>
            Expiry policy
            <select
              value={programForm.expiryMode}
              onChange={(event) =>
                setProgramForm({
                  ...programForm,
                  expiryMode: event.target.value as "never" | "days",
                })
              }
            >
              <option value="never">Never expires</option>
              <option value="days">Expires after days</option>
            </select>
          </label>
          {programForm.expiryMode === "days" ? (
            <label>
              Days until expiry
              <input
                type="number"
                min={1}
                required
                value={programForm.expiryDays}
                onChange={(event) =>
                  setProgramForm({ ...programForm, expiryDays: event.target.value })
                }
              />
            </label>
          ) : null}
          {fieldError ? (
            <p role="alert" id="loyalty-field-error">
              {fieldError}
            </p>
          ) : null}
          <button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Create program version"}
          </button>
        </form>
        {programs.length === 0 ? (
          <p>No program versions yet. Create the first version above.</p>
        ) : null}
        <ul>
          {programs.map((program) => (
            <li key={program.id}>
              <strong>Version {program.version}</strong>{" "}
              {program.active ? "(active)" : "(inactive)"} — earn{" "}
              {program.earnRules.points.toLocaleString()} point
              {program.earnRules.points === 1 ? "" : "s"} per{" "}
              {program.earnRules.spendMinor.toLocaleString()} minor units
              {program.earnRules.currency
                ? ` in ${program.earnRules.currency}`
                : " in any currency"}{" "}
              · expiry{" "}
              {program.expiry.mode === "days"
                ? `${program.expiry.days} days after earning`
                : "never"}{" "}
              · updated {formatTimestamp(program.updatedAt)}{" "}
              {!program.active ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void activateProgram(program.id)}
                >
                  Activate version {program.version}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="rewards-heading">
        <h2 id="rewards-heading">Rewards</h2>
        <form onSubmit={submitReward} noValidate>
          <label>
            Program version
            <select
              value={rewardForm.programId}
              onChange={(event) => setRewardForm({ ...rewardForm, programId: event.target.value })}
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
          <label>
            Cost in points
            <input
              type="number"
              min={1}
              required
              value={rewardForm.cost}
              onChange={(event) => setRewardForm({ ...rewardForm, cost: event.target.value })}
            />
          </label>
          <label>
            Reward label
            <input
              required
              value={rewardForm.label}
              onChange={(event) => setRewardForm({ ...rewardForm, label: event.target.value })}
            />
          </label>
          <label>
            Description (optional)
            <textarea
              rows={2}
              value={rewardForm.description}
              onChange={(event) =>
                setRewardForm({ ...rewardForm, description: event.target.value })
              }
            />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Add reward"}
          </button>
        </form>
        {rewards.length === 0 ? (
          <p>No rewards configured yet.</p>
        ) : (
          <ul>
            {rewards.map((reward) => (
              <li key={reward.id}>
                <strong>{reward.benefit.label}</strong> · {reward.cost.toLocaleString()} points ·
                program{" "}
                {programs.find((program) => program.id === reward.programId)?.version ?? "?"}
                {reward.benefit.description ? ` — ${reward.benefit.description}` : ""}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="ledger-heading">
        <h2 id="ledger-heading">Customer ledger</h2>
        <form onSubmit={submitLedgerLookup} noValidate>
          <label>
            Contact ID
            <input
              required
              value={ledgerContactId}
              onChange={(event) => setLedgerContactId(event.target.value)}
            />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "Loading…" : "Load ledger"}
          </button>
        </form>
        {ledger ? (
          <>
            <h3>
              {ledger.contactDisplay} · {ledger.balance.toLocaleString()} points
            </h3>
            {ledger.activeProgram ? (
              <p>
                Active program: version {ledger.activeProgram.version} · earn{" "}
                {ledger.activeProgram.earnRules.points} per{" "}
                {ledger.activeProgram.earnRules.spendMinor} minor units
                {ledger.activeProgram.earnRules.currency
                  ? ` in ${ledger.activeProgram.earnRules.currency}`
                  : " in any currency"}
                .
              </p>
            ) : (
              <p>No loyalty program is active, so completed orders earn nothing.</p>
            )}
            {ledger.deficit ? (
              <p role="alert">
                This account is in deficit by {Math.abs(ledger.balance).toLocaleString()} points
                after a reversal. Redemption is blocked until the balance is covered.
              </p>
            ) : null}
            <dl>
              <dt>Available points</dt>
              <dd>
                <strong>{ledger.availablePoints.toLocaleString()}</strong>
              </dd>
              <dt>Balance including deficit</dt>
              <dd>{ledger.balance.toLocaleString()}</dd>
              <dt>Earned</dt>
              <dd>{ledger.earnedPoints.toLocaleString()}</dd>
              <dt>Redeemed</dt>
              <dd>{ledger.redeemedPoints.toLocaleString()}</dd>
              <dt>Reversed</dt>
              <dd>{ledger.reversedPoints.toLocaleString()}</dd>
              <dt>Staff adjustments</dt>
              <dd>{ledger.adjustedPoints.toLocaleString()}</dd>
              <dt>Expiring points</dt>
              <dd>{ledger.expiringPoints.toLocaleString()}</dd>
            </dl>

            <h4>Redeem a reward</h4>
            <label>
              Redemption source key
              <input
                value={redeemSourceKey}
                aria-describedby="redeem-source-help"
                onChange={(event) => setRedeemSourceKey(event.target.value)}
              />
            </label>
            <small id="redeem-source-help">
              Reusing the same key returns the original redemption without spending points twice.
            </small>
            {ledger.rewards.length === 0 ? (
              <p>No rewards are configured for the active program.</p>
            ) : (
              <ul>
                {ledger.rewards.map((reward) => {
                  const enough = !ledger.deficit && ledger.balance >= reward.cost;
                  return (
                    <li key={reward.id}>
                      <strong>{reward.benefit.label}</strong> · {reward.cost.toLocaleString()}{" "}
                      points
                      {reward.benefit.description ? ` — ${reward.benefit.description}` : ""}{" "}
                      <button
                        type="button"
                        disabled={busy || !enough}
                        onClick={() => void redeemReward(reward)}
                      >
                        {ledger.deficit
                          ? "Blocked by deficit"
                          : enough
                            ? `Redeem ${reward.benefit.label}`
                            : `Need ${(reward.cost - ledger.balance).toLocaleString()} more points`}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <h4>Staff adjustment</h4>
            <form onSubmit={submitAdjustment} noValidate>
              <label>
                Adjustment source key
                <input
                  required
                  value={adjustmentForm.sourceKey}
                  onChange={(event) =>
                    setAdjustmentForm({ ...adjustmentForm, sourceKey: event.target.value })
                  }
                />
              </label>
              <label>
                Points change (negative removes points)
                <input
                  type="number"
                  required
                  value={adjustmentForm.points}
                  onChange={(event) =>
                    setAdjustmentForm({ ...adjustmentForm, points: event.target.value })
                  }
                />
              </label>
              <label>
                Reason
                <input
                  required
                  value={adjustmentForm.reason}
                  onChange={(event) =>
                    setAdjustmentForm({ ...adjustmentForm, reason: event.target.value })
                  }
                />
              </label>
              <button type="submit" disabled={busy}>
                Record adjustment
              </button>
            </form>

            <h4>Points ledger</h4>
            {ledger.entries.length === 0 ? (
              <p>No points entries yet.</p>
            ) : (
              <table>
                <caption>Append-only points entries for {ledger.contactDisplay}</caption>
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Change</th>
                    <th scope="col">Balance after</th>
                    <th scope="col">Program</th>
                    <th scope="col">Source / reason</th>
                    <th scope="col">Expires</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.entries.map((entry) => (
                    <tr key={entry.id}>
                      <td>{formatTimestamp(entry.at)}</td>
                      <td>{entry.kind}</td>
                      <td>{formatPoints(entry.change)}</td>
                      <td>{entry.balanceAfter.toLocaleString()}</td>
                      <td>v{entry.programVersion}</td>
                      <td>
                        {entry.sourceKey}
                        {entry.reason ? ` — ${entry.reason}` : ""}
                        {entry.reversesId ? ` (reverses ${entry.reversesId})` : ""}
                      </td>
                      <td>{entry.expiresAt ? formatTimestamp(entry.expiresAt) : "Never"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        ) : (
          <p>Load a contact ID above to review points, rewards and expiry.</p>
        )}
      </section>

      <section aria-labelledby="qualification-heading">
        <h2 id="qualification-heading">Explain order qualification</h2>
        <p>
          Completed orders award points automatically from the active program. Use this check to
          explain why an order did or did not qualify.
        </p>
        <form onSubmit={submitQualification} noValidate>
          <label>
            Order ID
            <input required value={orderId} onChange={(event) => setOrderId(event.target.value)} />
          </label>
          <button type="submit" disabled={busy}>
            Check qualification
          </button>
        </form>
        {qualification ? (
          <div role="status">
            <p>
              Order {qualification.orderId}:{" "}
              <strong>
                {qualification.qualifies
                  ? `qualifies for ${qualification.points.toLocaleString()} points`
                  : "does not qualify"}
              </strong>
              .
            </p>
            <p>
              {REASON_LABELS[qualification.reason] ?? qualification.reason}
              {qualification.programVersion
                ? ` Program version: ${qualification.programVersion}.`
                : ""}
            </p>
          </div>
        ) : null}
      </section>
    </>
  );
}
