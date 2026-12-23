"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Plan {
  id: string;
  key: string;
  version: number;
  billingMode: string;
  serviceIds: string[];
  units: number;
  period: { kind: string; validityDays: number };
  priceMinor: number;
  currency: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface Usage {
  id: string;
  periodId: string;
  bookingId: string;
  units: number;
  state: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface Period {
  id: string;
  membershipId: string;
  sourceKey: string;
  starts: number;
  ends: number;
  granted: number;
  usedUnits: number;
  remainingUnits: number;
  active: boolean;
  usages: Usage[];
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface Membership {
  id: string;
  contactId: string;
  contactDisplay: string;
  plan: Plan;
  providerRef: string | null;
  state: string;
  paidUntil: number;
  periods: Period[];
  currentRemainingUnits: number;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
interface CatalogServiceOption {
  service: { id: string; title: string; active: boolean };
}

function formatMinor(minor: number, currency: string): string {
  return `${currency} ${Math.trunc(minor / 100).toLocaleString()}.${Math.abs(minor % 100)
    .toString()
    .padStart(2, "0")}`;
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

export default function MembershipsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [services, setServices] = useState<CatalogServiceOption[]>([]);
  const [selected, setSelected] = useState<Membership | null>(null);
  const [error, setError] = useState("");
  const [traceId, setTraceId] = useState("");
  const [message, setMessage] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkoutLink, setCheckoutLink] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [planForm, setPlanForm] = useState({
    key: "five-session-pack",
    version: "1",
    units: "5",
    validityDays: "365",
    priceMinor: "5000",
    currency: "USD",
    serviceIds: [] as string[],
    manualServiceIds: "",
  });
  const [checkoutForm, setCheckoutForm] = useState({
    contactId: "",
    planId: "",
  });
  const [usageForm, setUsageForm] = useState({ bookingId: "", units: "1" });

  const refreshPlans = useCallback(async () => {
    const response = await fetch("/api/v1/memberships/plans", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      const info = await errorInfo(response, "Membership plans could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      return false;
    }
    const body = (await response.json()) as { plans: Plan[] };
    setPlans(body.plans);
    setCheckoutForm((current) =>
      current.planId || body.plans.length === 0
        ? current
        : { ...current, planId: body.plans[0]?.id ?? "" },
    );
    return true;
  }, []);

  const refreshMemberships = useCallback(async () => {
    const response = await fetch("/api/v1/memberships", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      const info = await errorInfo(response, "Memberships could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      return false;
    }
    const body = (await response.json()) as { memberships: Membership[] };
    setMemberships(body.memberships);
    return true;
  }, []);

  const loadMembership = useCallback(async (membershipId: string) => {
    const response = await fetch(`/api/v1/memberships/${encodeURIComponent(membershipId)}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      const info = await errorInfo(response, "Membership detail could not be loaded.");
      setError(info.message);
      setTraceId(info.traceId);
      return false;
    }
    const body = (await response.json()) as { membership: Membership };
    setSelected(body.membership);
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
        const servicesResponse = await fetch("/api/v1/catalog/services", {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (servicesResponse.ok) {
          const body = (await servicesResponse.json()) as { services: CatalogServiceOption[] };
          if (!cancelled) setServices(body.services);
        }
        if (!cancelled) await Promise.all([refreshPlans(), refreshMemberships()]);
      } catch {
        if (!cancelled) {
          setError("Membership data could not be loaded. Check the connection and retry.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [refreshMemberships, refreshPlans]);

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
        const info = await errorInfo(response, "The membership action failed.");
        setError(info.message);
        setTraceId(info.traceId);
        return null;
      }
      setMessage(success);
      return response;
    } catch {
      setError(
        "The membership action failed. Your inputs were kept; retry when the connection returns.",
      );
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const version = Number(planForm.version);
    const units = Number(planForm.units);
    const validityDays = Number(planForm.validityDays);
    const priceMinor = Number(planForm.priceMinor);
    const manualIds = planForm.manualServiceIds
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    const serviceIds = [...new Set([...planForm.serviceIds, ...manualIds])];
    if (!planForm.key.trim()) {
      setFieldError("Enter a plan key using lowercase letters, numbers, hyphens or underscores.");
      return;
    }
    if (!Number.isSafeInteger(version) || version < 1) {
      setFieldError("Plan version must be a positive whole number.");
      return;
    }
    if (!Number.isSafeInteger(units) || units < 1) {
      setFieldError("Included visits must be a positive whole number.");
      return;
    }
    if (!Number.isSafeInteger(validityDays) || validityDays < 1) {
      setFieldError("Validity days must be a positive whole number.");
      return;
    }
    if (!Number.isSafeInteger(priceMinor) || priceMinor < 1) {
      setFieldError("Price must be positive minor units.");
      return;
    }
    if (serviceIds.length === 0) {
      setFieldError("Include at least one service ID in this plan.");
      return;
    }
    const response = await runAction(
      () =>
        fetch("/api/v1/memberships/plans", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            key: planForm.key.trim(),
            version,
            serviceIds,
            units,
            period: { kind: "one_time", validityDays },
            priceMinor,
            currency: planForm.currency.toUpperCase(),
          }),
        }),
      "One-time membership plan version created.",
    );
    if (!response) return;
    setPlanForm((current) => ({
      ...current,
      version: String(Number(current.version) + 1),
      serviceIds: [],
      manualServiceIds: "",
    }));
    await refreshPlans();
  }

  async function createCheckoutLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!checkoutForm.contactId.trim() || !checkoutForm.planId) {
      setFieldError("Enter the buying contact ID and choose a one-time plan version.");
      return;
    }
    const plan = plans.find((item) => item.id === checkoutForm.planId);
    if (!plan) {
      setFieldError("Choose an existing plan version.");
      return;
    }
    const response = await runAction(
      () =>
        fetch("/api/v1/payments", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sourceKey: `membership-checkout:${checkoutForm.planId}:${checkoutForm.contactId.trim()}:${Date.now()}`,
            purpose: `membership:${checkoutForm.planId}:${checkoutForm.contactId.trim()}`,
            pricingVersion: `membership:${plan.priceMinor}:${plan.currency}`,
          }),
        }),
      "Membership checkout link created. The period activates only after verified settlement.",
    );
    if (!response) return;
    const body = (await response.json()) as { checkoutUrl: string | null };
    setCheckoutLink(body.checkoutUrl ?? "");
    setCopyStatus("");
  }

  async function openMembership(membershipId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setTraceId("");
    try {
      await loadMembership(membershipId);
      setUsageForm({ bookingId: "", units: "1" });
    } finally {
      setBusy(false);
    }
  }

  async function submitUsage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const units = Number(usageForm.units);
    if (!usageForm.bookingId.trim()) {
      setFieldError("Enter the confirmed booking ID that will use this membership.");
      return;
    }
    if (!Number.isSafeInteger(units) || units < 1) {
      setFieldError("Units must be a positive whole number.");
      return;
    }
    const response = await runAction(
      () =>
        fetch(`/api/v1/memberships/${encodeURIComponent(selected.id)}/usage`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bookingId: usageForm.bookingId.trim(), units }),
        }),
      "Membership visit reserved for the confirmed booking.",
    );
    if (!response) return;
    const result = (await response.json()) as {
      usageId: string;
      remaining: number;
      state: string;
      replayed: boolean;
    };
    setMessage(
      result.replayed
        ? `Existing reservation ${result.usageId} returned (${result.state}); ${result.remaining} visit${result.remaining === 1 ? "" : "s"} remain.`
        : `Reserved ${units} visit${units === 1 ? "" : "s"} under ${result.usageId}; ${result.remaining} remain.`,
    );
    setUsageForm({ bookingId: "", units: "1" });
    await refreshMemberships();
    await loadMembership(selected.id);
  }

  async function copyCheckoutLink() {
    if (!checkoutLink) return;
    try {
      await navigator.clipboard.writeText(checkoutLink);
      setCopyStatus("Checkout link copied.");
    } catch {
      setCopyStatus("Clipboard unavailable. Select the link and copy it manually.");
    }
  }

  if (loading) {
    return (
      <>
        <h1>Memberships</h1>
        <p role="status">Loading membership plans and memberships…</p>
      </>
    );
  }

  return (
    <>
      <h1>Memberships</h1>
      <p>
        Define immutable one-time visit packages, start a checkout funded by M36 payments, and
        reserve confirmed booking visits atomically against remaining entitlement. Cancelling a
        booking releases its reserved visit once; completing or marking it no-show consumes it.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/bookings">Bookings</a> ·{" "}
        <a href="/admin/payments">Payments</a> · <a href="/admin/catalog">Service catalog</a> ·{" "}
        <a href="/portal/memberships">Portal memberships</a>
      </p>
      {error ? (
        <div className="error" role="alert">
          <p>{error}</p>
          {traceId ? <p>Support trace: {traceId}</p> : null}
          <button
            type="button"
            onClick={() => {
              void refreshPlans();
              void refreshMemberships();
            }}
          >
            Retry loading
          </button>
        </div>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="plans-heading">
        <h2 id="plans-heading">One-time plan versions</h2>
        <p>
          <strong>Billing separation:</strong> these plans are one-time packages with a fixed visit
          count and validity period — no automatic recurring subscription or renewal charge is
          created. Ongoing subscriptions belong to M32.B and are not sold here.
        </p>
        <form onSubmit={submitPlan} noValidate>
          <label>
            Plan key
            <input
              required
              value={planForm.key}
              onChange={(event) => setPlanForm({ ...planForm, key: event.target.value })}
            />
          </label>
          <label>
            Version
            <input
              type="number"
              min={1}
              required
              value={planForm.version}
              onChange={(event) => setPlanForm({ ...planForm, version: event.target.value })}
            />
          </label>
          <label>
            Included visits
            <input
              type="number"
              min={1}
              required
              value={planForm.units}
              onChange={(event) => setPlanForm({ ...planForm, units: event.target.value })}
            />
          </label>
          <label>
            Validity days
            <input
              type="number"
              min={1}
              required
              value={planForm.validityDays}
              onChange={(event) => setPlanForm({ ...planForm, validityDays: event.target.value })}
            />
          </label>
          <label>
            Price (minor units)
            <input
              type="number"
              min={1}
              required
              value={planForm.priceMinor}
              onChange={(event) => setPlanForm({ ...planForm, priceMinor: event.target.value })}
            />
          </label>
          <label>
            Currency
            <input
              maxLength={3}
              pattern="[A-Za-z]{3}"
              required
              value={planForm.currency}
              onChange={(event) => setPlanForm({ ...planForm, currency: event.target.value })}
            />
          </label>
          <fieldset>
            <legend>Included services</legend>
            {services.length > 0 ? (
              services.map(({ service }) => (
                <label key={service.id}>
                  <input
                    type="checkbox"
                    checked={planForm.serviceIds.includes(service.id)}
                    onChange={(event) =>
                      setPlanForm({
                        ...planForm,
                        serviceIds: event.target.checked
                          ? [...planForm.serviceIds, service.id]
                          : planForm.serviceIds.filter((id) => id !== service.id),
                      })
                    }
                  />{" "}
                  {service.title} ({service.id}){service.active ? "" : " — inactive"}
                </label>
              ))
            ) : (
              <p>No catalog services were loaded; enter service IDs below.</p>
            )}
            <label>
              Additional service IDs (comma separated)
              <input
                value={planForm.manualServiceIds}
                onChange={(event) =>
                  setPlanForm({ ...planForm, manualServiceIds: event.target.value })
                }
              />
            </label>
          </fieldset>
          {fieldError ? (
            <p role="alert" id="membership-field-error">
              {fieldError}
            </p>
          ) : null}
          <button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Create one-time plan version"}
          </button>
        </form>
        {plans.length === 0 ? (
          <p>No membership plans yet. Create the first one-time package above.</p>
        ) : (
          <ul>
            {plans.map((plan) => (
              <li key={plan.id}>
                <strong>
                  {plan.key} v{plan.version}
                </strong>{" "}
                · <em>One-time package · no auto-renewal</em> · {plan.units} visits · valid{" "}
                {plan.period.validityDays} days · {formatMinor(plan.priceMinor, plan.currency)} ·
                included services: {plan.serviceIds.length}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="checkout-heading">
        <h2 id="checkout-heading">Start one-time package checkout</h2>
        <p>
          Creates a pending M36 payment intent. The membership and its visit period appear only
          after a verified provider settlement; a browser return never activates it.
        </p>
        <form onSubmit={createCheckoutLink} noValidate>
          <label>
            Buying contact ID
            <input
              required
              value={checkoutForm.contactId}
              onChange={(event) =>
                setCheckoutForm({ ...checkoutForm, contactId: event.target.value })
              }
            />
          </label>
          <label>
            One-time plan version
            <select
              value={checkoutForm.planId}
              onChange={(event) => setCheckoutForm({ ...checkoutForm, planId: event.target.value })}
            >
              <option value="">Choose a plan version…</option>
              {plans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.key} v{plan.version} · {formatMinor(plan.priceMinor, plan.currency)} ·{" "}
                  {plan.units} visits
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy || !checkoutForm.planId}>
            {busy ? "Creating…" : "Create membership checkout link"}
          </button>
        </form>
        {checkoutLink ? (
          <div>
            <p>
              Hosted payment link: <a href={checkoutLink}>{checkoutLink}</a>
            </p>
            <button type="button" onClick={() => void copyCheckoutLink()}>
              Copy checkout link
            </button>
            {copyStatus ? <p role="status">{copyStatus}</p> : null}
          </div>
        ) : null}
      </section>

      <section aria-labelledby="memberships-heading">
        <h2 id="memberships-heading">Memberships</h2>
        {memberships.length === 0 ? (
          <p>No active or historical memberships yet. Verified checkout settlement creates one.</p>
        ) : (
          <ul>
            {memberships.map((membership) => (
              <li key={membership.id}>
                <button
                  type="button"
                  aria-pressed={selected?.id === membership.id}
                  onClick={() => void openMembership(membership.id)}
                >
                  {membership.contactDisplay} · {membership.plan.key} v{membership.plan.version} ·{" "}
                  {membership.state} · {membership.currentRemainingUnits} of {membership.plan.units}{" "}
                  visits remaining · paid until {formatTimestamp(membership.paidUntil)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {selected ? (
        <section aria-labelledby="membership-detail-heading" aria-live="polite">
          <h2 id="membership-detail-heading">
            {selected.contactDisplay} · {selected.plan.key} v{selected.plan.version}
          </h2>
          <p>
            <em>One-time package · no automatic renewal</em> · state{" "}
            <strong>{selected.state}</strong> · end date {formatTimestamp(selected.paidUntil)} ·
            provider reference {selected.providerRef ?? "—"} · revision {selected.revision}
          </p>
          {selected.state === "expired" ? (
            <p role="alert">
              This membership has expired. Payment retry and renewal actions are scheduled for
              M32.B.
            </p>
          ) : null}
          <dl>
            <dt>Included services</dt>
            <dd>{selected.plan.serviceIds.join(", ")}</dd>
            <dt>Total visits per period</dt>
            <dd>{selected.plan.units}</dd>
            <dt>Remaining in current period</dt>
            <dd>
              <strong>{selected.currentRemainingUnits}</strong>
            </dd>
            <dt>Package validity</dt>
            <dd>{selected.plan.period.validityDays} days from activation or prior end</dd>
          </dl>

          <h3>Reserve a confirmed booking visit</h3>
          <form onSubmit={submitUsage} noValidate>
            <label>
              Confirmed booking ID
              <input
                required
                value={usageForm.bookingId}
                onChange={(event) => setUsageForm({ ...usageForm, bookingId: event.target.value })}
              />
            </label>
            <label>
              Visits to reserve
              <input
                type="number"
                min={1}
                max={selected.currentRemainingUnits}
                required
                value={usageForm.units}
                onChange={(event) => setUsageForm({ ...usageForm, units: event.target.value })}
              />
            </label>
            <button type="submit" disabled={busy}>
              {busy ? "Reserving…" : "Reserve visits"}
            </button>
          </form>

          <h3>Periods</h3>
          {selected.periods.length === 0 ? <p>No paid periods yet.</p> : null}
          {selected.periods.map((period) => (
            <article
              key={period.id}
              aria-label={`Period starting ${formatTimestamp(period.starts)}`}
            >
              <h4>
                {formatTimestamp(period.starts)} → {formatTimestamp(period.ends)}{" "}
                {period.active ? "(current)" : "(not current)"}
              </h4>
              <p>
                Granted {period.granted} visits · used/reserved {period.usedUnits} · remaining{" "}
                {period.remainingUnits} · source {period.sourceKey}
              </p>
              {period.usages.length === 0 ? (
                <p>No bookings have reserved this period.</p>
              ) : (
                <table>
                  <caption>Booking entitlement usage for this period</caption>
                  <thead>
                    <tr>
                      <th scope="col">Booking</th>
                      <th scope="col">Visits</th>
                      <th scope="col">State</th>
                      <th scope="col">Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {period.usages.map((usage) => (
                      <tr key={usage.id}>
                        <td>{usage.bookingId}</td>
                        <td>{usage.units}</td>
                        <td>{usage.state}</td>
                        <td>{formatTimestamp(usage.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </article>
          ))}
        </section>
      ) : null}
    </>
  );
}
