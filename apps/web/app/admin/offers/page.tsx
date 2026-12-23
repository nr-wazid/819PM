"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface OfferView {
  id: string;
  code: string;
  kind: "percent" | "fixed";
  amount: number;
  currency: string | null;
  rule: {
    services: string[];
    minSubtotal: number;
    minQuantity: number;
    reservationMinutes: number;
  };
  starts: number;
  ends: number;
  totalLimit: number | null;
  personLimit: number | null;
  archivedAt: number | null;
  state: string;
  revision: number;
  usage: {
    activeReservations: number;
    consumedRedemptions: number;
    remainingTotal: number | null;
  };
}

interface Redemption {
  id: string;
  offerId: string;
  orderKey: string;
  pricingVersion: string;
  subtotal: number;
  discount: number;
  currency: string;
  state: string;
  until: number;
  consumedAt: number | null;
  releasedAt: number | null;
}

interface QuoteOption {
  offerId: string;
  code: string;
  kind: "percent" | "fixed";
  amount: number;
  discount: number;
  currency: string;
  subtotal: number;
  eligibleSubtotal: number;
  eligibleQuantity: number;
  starts: number;
  ends: number;
}

interface Quote {
  basket: {
    lines: Array<{
      serviceId: string;
      locationId: string;
      quantity: number;
      unitAmount: number;
      lineTotal: number;
    }>;
    subtotal: number;
    currency: string;
  };
  best: QuoteOption | null;
  eligible: QuoteOption[];
  exclusions: Array<{ offerId: string; code: string; reason: string }>;
}

function isoToUtcLocal(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16);
}
function utcLocalToMs(value: string): number {
  const trimmed = value.trim();
  return trimmed.length > 0 ? Date.parse(`${trimmed}:00Z`) : Number.NaN;
}
function parseBasket(
  input: string,
): Array<{ serviceId: string; locationId: string; quantity: number }> {
  return input
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [serviceId = "", locationId = "", quantity = "1"] = line
        .split(",")
        .map((part) => part.trim());
      return { serviceId, locationId, quantity: Number(quantity) };
    });
}
async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fallback
  }
  return fallback;
}

export default function OffersAdminPage() {
  const [loading, setLoading] = useState(true);
  const [offers, setOffers] = useState<OfferView[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [createForm, setCreateForm] = useState({
    code: "",
    kind: "percent" as "percent" | "fixed",
    amount: "1250",
    currency: "USD",
    starts: isoToUtcLocal(Date.now()),
    ends: isoToUtcLocal(Date.now() + 24 * 60 * 60_000),
    totalLimit: "",
    personLimit: "",
    services: "",
    minSubtotal: "0",
    minQuantity: "1",
    reservationMinutes: "15",
  });
  const [selected, setSelected] = useState<{ offer: OfferView; redemptions: Redemption[] } | null>(
    null,
  );
  const [basketText, setBasketText] = useState("");
  const [quoteCode, setQuoteCode] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [reserveForm, setReserveForm] = useState({
    offerId: "",
    orderKey: "",
    pricingVersion: "1",
    customerKey: "",
  });
  const [reservation, setReservation] = useState<{
    reservationId: string;
    offerId: string;
    discount: number;
    until: number;
    state: string;
    orderKey: string;
    currency: string;
  } | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/offers", { credentials: "same-origin" });
    if (!response.ok) {
      setError(await errorMessage(response, "Offers could not be loaded."));
      setOffers([]);
      return;
    }
    const data = (await response.json()) as { offers: OfferView[] };
    setOffers(data.offers);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const session = (await (
          await fetch("/api/auth/get-session", { credentials: "same-origin" })
        )
          .json()
          .catch(() => null)) as { user?: unknown } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (!cancelled) await load();
      } catch {
        if (!cancelled) setError("Offers could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function postJson(url: string, body: unknown, method = "POST") {
    return fetch(url, {
      method,
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function createOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const starts = utcLocalToMs(createForm.starts);
      const ends = utcLocalToMs(createForm.ends);
      if (!Number.isFinite(starts) || !Number.isFinite(ends)) {
        setError("Start and end must be YYYY-MM-DDTHH:MM UTC values.");
        return;
      }
      const response = await postJson("/api/v1/offers", {
        code: createForm.code.trim(),
        kind: createForm.kind,
        amount: Number(createForm.amount),
        currency: createForm.currency.trim() || undefined,
        starts,
        ends,
        rule: {
          services: createForm.services
            .split(",")
            .map((service) => service.trim())
            .filter((service) => service.length > 0),
          minSubtotal: Number(createForm.minSubtotal),
          minQuantity: Number(createForm.minQuantity),
          reservationMinutes: Number(createForm.reservationMinutes),
        },
        ...(createForm.totalLimit.trim() ? { totalLimit: Number(createForm.totalLimit) } : {}),
        ...(createForm.personLimit.trim() ? { personLimit: Number(createForm.personLimit) } : {}),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Offer could not be created."));
        return;
      }
      setMessage("Offer created.");
      setCreateForm({ ...createForm, code: "" });
      await load();
    } catch {
      setError("Offer could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function archiveOffer(id: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await postJson(`/api/v1/offers/${encodeURIComponent(id)}/archive`, {});
      if (!response.ok) {
        setError(await errorMessage(response, "Offer could not be archived."));
        return;
      }
      setMessage("Offer archived; redemption history is preserved.");
      await load();
      if (selected?.offer.id === id) await loadDetail(id);
    } catch {
      setError("Offer could not be archived.");
    } finally {
      setBusy(false);
    }
  }

  async function loadDetail(id: string) {
    const response = await fetch(`/api/v1/offers/${encodeURIComponent(id)}`, {
      credentials: "same-origin",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Offer detail could not be loaded."));
      return;
    }
    setSelected((await response.json()) as { offer: OfferView; redemptions: Redemption[] });
  }

  async function runQuote() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const items = parseBasket(basketText);
      const response = await postJson("/api/v1/offers/quote", {
        items,
        ...(quoteCode.trim() ? { code: quoteCode.trim() } : {}),
      });
      if (!response.ok) {
        setQuote(null);
        setError(await errorMessage(response, "Basket quote could not be calculated."));
        return;
      }
      const next = (await response.json()) as Quote;
      setQuote(next);
      if (next.best) {
        setReserveForm((current) => ({
          ...current,
          offerId: next.best?.offerId ?? current.offerId,
        }));
      }
      setMessage("Quote calculated from trusted catalog prices; no reservation was created.");
    } catch {
      setQuote(null);
      setError("Basket quote could not be calculated.");
    } finally {
      setBusy(false);
    }
  }

  async function reserve() {
    if (busy || !reserveForm.offerId) return;
    setBusy(true);
    setError("");
    try {
      const response = await postJson(
        `/api/v1/offers/${encodeURIComponent(reserveForm.offerId)}/reservations`,
        {
          orderKey: reserveForm.orderKey.trim(),
          pricingVersion: reserveForm.pricingVersion.trim(),
          ...(reserveForm.customerKey.trim()
            ? { customerKey: reserveForm.customerKey.trim() }
            : {}),
          items: parseBasket(basketText),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Offer could not be reserved."));
        return;
      }
      const data = (await response.json()) as {
        reservationId: string;
        offerId: string;
        discount: number;
        until: number;
        state: string;
        orderKey: string;
        currency: string;
      };
      setReservation(data);
      setMessage(
        `Reserved ${data.reservationId} for ${data.discount} ${data.currency} minor units.`,
      );
      await load();
    } catch {
      setError("Offer could not be reserved.");
    } finally {
      setBusy(false);
    }
  }

  async function consume() {
    if (busy || !reservation) return;
    setBusy(true);
    setError("");
    try {
      const response = await postJson(
        `/api/v1/offers/reservations/${encodeURIComponent(reservation.reservationId)}/consume`,
        { orderKey: reservation.orderKey },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Reservation could not be consumed."));
        return;
      }
      setMessage("Offer redemption consumed once.");
      setReservation(null);
      await load();
    } catch {
      setError("Reservation could not be consumed.");
    } finally {
      setBusy(false);
    }
  }

  async function release() {
    if (busy || !reservation) return;
    setBusy(true);
    setError("");
    try {
      const response = await postJson(
        `/api/v1/offers/reservations/${encodeURIComponent(reservation.reservationId)}/release`,
        { orderKey: reservation.orderKey },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Reservation could not be released."));
        return;
      }
      setMessage("Offer reservation released; capacity restored.");
      setReservation(null);
      await load();
    } catch {
      setError("Reservation could not be released.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <main>
        <h1>Offers and promotions</h1>
        <p>Loading offers…</p>
      </main>
    );
  }

  return (
    <main>
      <h1>Offers and promotions</h1>
      <p>
        Offers apply trusted catalog prices, enforce window/service/minimum/currency limits, and
        reserve capacity atomically. Percent discounts use basis points with half-up rounding and a
        zero floor. Reservation timestamps below are UTC.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {message ? <p role="status">{message}</p> : null}

      <section>
        <h2>Offers</h2>
        {offers.length === 0 ? <p>No offers configured.</p> : null}
        {offers.map((offer) => (
          <article key={offer.id}>
            <h3>
              {offer.code} ·{" "}
              {offer.kind === "percent" ? `${offer.amount / 100}%` : `${offer.amount} minor`}{" "}
              {offer.currency ?? "any currency"} · {offer.state}
            </h3>
            <p>
              Window {new Date(offer.starts).toISOString()} → {new Date(offer.ends).toISOString()} ·
              services {offer.rule.services.length > 0 ? offer.rule.services.join(", ") : "all"} ·
              min subtotal {offer.rule.minSubtotal} · min qty {offer.rule.minQuantity} · hold{" "}
              {offer.rule.reservationMinutes} min
            </p>
            <p>
              Remaining {offer.usage.remainingTotal ?? "unlimited"} · active reservations{" "}
              {offer.usage.activeReservations} · consumed {offer.usage.consumedRedemptions}
            </p>
            <button type="button" disabled={busy} onClick={() => void loadDetail(offer.id)}>
              Redemption history
            </button>{" "}
            {offer.archivedAt === null ? (
              <button type="button" disabled={busy} onClick={() => void archiveOffer(offer.id)}>
                Archive
              </button>
            ) : null}
          </article>
        ))}
        {selected ? (
          <div>
            <h3>History for {selected.offer.code}</h3>
            {selected.redemptions.length === 0 ? <p>No redemptions yet.</p> : null}
            <ul>
              {selected.redemptions.map((entry) => (
                <li key={entry.id}>
                  {entry.orderKey} · {entry.state} · discount {entry.discount} {entry.currency} ·
                  order key {entry.orderKey} · pricing {entry.pricingVersion} · until{" "}
                  {new Date(entry.until).toISOString()}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section>
        <h2>Create offer</h2>
        <form onSubmit={createOffer}>
          <label htmlFor="offer-code">Code</label>
          <input
            id="offer-code"
            value={createForm.code}
            onChange={(event) => setCreateForm({ ...createForm, code: event.target.value })}
            required
          />
          <label htmlFor="offer-kind">Kind</label>
          <select
            id="offer-kind"
            value={createForm.kind}
            onChange={(event) =>
              setCreateForm({ ...createForm, kind: event.target.value as "percent" | "fixed" })
            }
          >
            <option value="percent">percent (amount = basis points)</option>
            <option value="fixed">fixed minor units</option>
          </select>
          <label htmlFor="offer-amount">Amount</label>
          <input
            id="offer-amount"
            type="number"
            value={createForm.amount}
            onChange={(event) => setCreateForm({ ...createForm, amount: event.target.value })}
            required
          />
          <label htmlFor="offer-currency">Currency (optional for percent)</label>
          <input
            id="offer-currency"
            value={createForm.currency}
            onChange={(event) => setCreateForm({ ...createForm, currency: event.target.value })}
          />
          <label htmlFor="offer-starts">Starts (UTC YYYY-MM-DDTHH:MM)</label>
          <input
            id="offer-starts"
            value={createForm.starts}
            onChange={(event) => setCreateForm({ ...createForm, starts: event.target.value })}
            required
          />
          <label htmlFor="offer-ends">Ends (UTC YYYY-MM-DDTHH:MM)</label>
          <input
            id="offer-ends"
            value={createForm.ends}
            onChange={(event) => setCreateForm({ ...createForm, ends: event.target.value })}
            required
          />
          <label htmlFor="offer-total-limit">Total limit (optional)</label>
          <input
            id="offer-total-limit"
            type="number"
            value={createForm.totalLimit}
            onChange={(event) => setCreateForm({ ...createForm, totalLimit: event.target.value })}
          />
          <label htmlFor="offer-person-limit">Per-customer limit (optional)</label>
          <input
            id="offer-person-limit"
            type="number"
            value={createForm.personLimit}
            onChange={(event) => setCreateForm({ ...createForm, personLimit: event.target.value })}
          />
          <label htmlFor="offer-services">Service IDs (comma separated; blank = all)</label>
          <input
            id="offer-services"
            value={createForm.services}
            onChange={(event) => setCreateForm({ ...createForm, services: event.target.value })}
          />
          <label htmlFor="offer-min-subtotal">Minimum eligible subtotal (minor)</label>
          <input
            id="offer-min-subtotal"
            type="number"
            value={createForm.minSubtotal}
            onChange={(event) => setCreateForm({ ...createForm, minSubtotal: event.target.value })}
          />
          <label htmlFor="offer-min-qty">Minimum eligible quantity</label>
          <input
            id="offer-min-qty"
            type="number"
            value={createForm.minQuantity}
            onChange={(event) => setCreateForm({ ...createForm, minQuantity: event.target.value })}
          />
          <label htmlFor="offer-reservation-min">Reservation hold minutes</label>
          <input
            id="offer-reservation-min"
            type="number"
            value={createForm.reservationMinutes}
            onChange={(event) =>
              setCreateForm({ ...createForm, reservationMinutes: event.target.value })
            }
          />
          <button type="submit" disabled={busy}>
            Create offer
          </button>
        </form>
      </section>

      <section>
        <h2>Basket preview</h2>
        <label htmlFor="offer-basket">
          Basket lines (one per line: serviceId, locationId, quantity)
        </label>
        <textarea
          id="offer-basket"
          value={basketText}
          onChange={(event) => setBasketText(event.target.value)}
          rows={3}
        />
        <label htmlFor="offer-quote-code">Apply code (optional; blank chooses best eligible)</label>
        <input
          id="offer-quote-code"
          value={quoteCode}
          onChange={(event) => setQuoteCode(event.target.value)}
        />
        <button type="button" disabled={busy} onClick={() => void runQuote()}>
          Preview best offer
        </button>
        {quote ? (
          <div>
            <p>
              Trusted subtotal: {quote.basket.subtotal} {quote.basket.currency} (minor units)
            </p>
            <ul>
              {quote.basket.lines.map((line) => (
                <li key={`${line.serviceId}:${line.locationId}`}>
                  {line.serviceId} @ {line.locationId} × {line.quantity} = {line.lineTotal}{" "}
                  {quote.basket.currency}
                </li>
              ))}
            </ul>
            {quote.best ? (
              <p>
                Best offer: {quote.best.code} saves {quote.best.discount} {quote.best.currency}{" "}
                (final {quote.basket.subtotal - quote.best.discount}).
              </p>
            ) : (
              <p>No eligible offer for this basket.</p>
            )}
            {quote.eligible.length > 1 ? (
              <p>
                Other eligible offers:{" "}
                {quote.eligible
                  .slice(1)
                  .map((option) => `${option.code} (${option.discount})`)
                  .join(", ")}
              </p>
            ) : null}
            {quote.exclusions.length > 0 ? (
              <p>
                Excluded:{" "}
                {quote.exclusions.map((entry) => `${entry.code}: ${entry.reason}`).join("; ")}
              </p>
            ) : null}
          </div>
        ) : (
          <p>Enter basket lines to preview savings and exclusions.</p>
        )}
      </section>

      <section>
        <h2>Reserve and settle</h2>
        <label htmlFor="offer-reserve-offer">Offer</label>
        <select
          id="offer-reserve-offer"
          value={reserveForm.offerId}
          onChange={(event) => setReserveForm({ ...reserveForm, offerId: event.target.value })}
        >
          <option value="">Select offer</option>
          {offers.map((offer) => (
            <option key={offer.id} value={offer.id}>
              {offer.code}
            </option>
          ))}
        </select>
        <label htmlFor="offer-order-key">Order key</label>
        <input
          id="offer-order-key"
          value={reserveForm.orderKey}
          onChange={(event) => setReserveForm({ ...reserveForm, orderKey: event.target.value })}
        />
        <label htmlFor="offer-pricing-version">Pricing version</label>
        <input
          id="offer-pricing-version"
          value={reserveForm.pricingVersion}
          onChange={(event) =>
            setReserveForm({ ...reserveForm, pricingVersion: event.target.value })
          }
        />
        <label htmlFor="offer-customer-key">Customer key (optional)</label>
        <input
          id="offer-customer-key"
          value={reserveForm.customerKey}
          onChange={(event) => setReserveForm({ ...reserveForm, customerKey: event.target.value })}
        />
        <button type="button" disabled={busy} onClick={() => void reserve()}>
          Reserve offer
        </button>
        {reservation ? (
          <p>
            Reservation {reservation.reservationId} · {reservation.state} · saves{" "}
            {reservation.discount} {reservation.currency} · until{" "}
            {new Date(reservation.until).toISOString()}{" "}
            <button type="button" disabled={busy} onClick={() => void consume()}>
              Consume
            </button>{" "}
            <button type="button" disabled={busy} onClick={() => void release()}>
              Release
            </button>
          </p>
        ) : null}
      </section>
    </main>
  );
}
