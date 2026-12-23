"use client";

import { useEffect, useState } from "react";

interface PublicOffer {
  id: string;
  code: string;
  kind: "percent" | "fixed";
  amount: number;
  currency: string | null;
  rule: { services: string[]; minSubtotal: number; minQuantity: number };
  starts: number;
  ends: number;
}

export default function PublicOffersPage() {
  const [offers, setOffers] = useState<PublicOffer[]>([]);
  const [error, setError] = useState("");
  const [selectedCode, setSelectedCode] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setSelectedCode(new URLSearchParams(window.location.search).get("offer")?.toUpperCase() ?? "");
    fetch("/api/v1/public/offers", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("unavailable");
        const data = (await response.json()) as { offers: PublicOffer[] };
        setOffers(data.offers);
      })
      .catch(() => setError("Current offers are unavailable."))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main>
      <h1>Current offers</h1>
      <p>
        Offers are applied at checkout against trusted catalog prices. Expired, archived or
        ineligible offers cannot claim a discount; enter an offer at checkout or preview a basket in
        the offer tools to see itemized savings and exclusions.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {loading ? <p>Loading offers…</p> : null}
      {!loading && offers.length === 0 && !error ? <p>No active offers right now.</p> : null}
      <ul>
        {offers.map((offer) => (
          <li key={offer.id}>
            <h2>
              {offer.code}
              {selectedCode === offer.code ? " (selected)" : ""}
            </h2>
            <p>
              {offer.kind === "percent"
                ? `${offer.amount / 100}% off eligible services`
                : `${offer.amount} minor units off`}{" "}
              {offer.currency ? `in ${offer.currency}` : "of the basket currency"}
            </p>
            <p>
              {offer.rule.services.length > 0
                ? `Applies to services: ${offer.rule.services.join(", ")}`
                : "Applies to all services"}
              {offer.rule.minSubtotal > 0
                ? ` · minimum eligible subtotal ${offer.rule.minSubtotal}`
                : ""}{" "}
              · minimum quantity {offer.rule.minQuantity}
            </p>
            <p>
              Valid {new Date(offer.starts).toISOString()} → {new Date(offer.ends).toISOString()}
            </p>
          </li>
        ))}
      </ul>
      <p>
        <a href="/book">Continue to booking</a> · <a href="/">Back to home</a>
      </p>
    </main>
  );
}
