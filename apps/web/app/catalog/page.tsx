"use client";

import { useCallback, useEffect, useState } from "react";

interface PublicExtra {
  id: string;
  name: string;
  price: number;
  minutes: number;
  limit: number;
}

interface PublicItem {
  serviceId: string;
  title: string;
  pricing: string;
  bookable: boolean;
  durationMin: number | null;
  price: { display: string; amount: number | null; currency: string | null };
  extras: PublicExtra[];
  bookingAction: null;
}

interface PublicCategory {
  id: string;
  name: string;
  items: PublicItem[];
}

interface Availability {
  title: string;
  date: string;
  zone: string;
  hoursConfigured: boolean;
  exceptionApplied: boolean;
  closure: boolean;
  durationMin: number;
  extraMinutes: number;
  totalDurationMin: number;
  totalDisplay: string;
  extras: Array<{
    id: string;
    name: string;
    quantity: number;
    totalMinutes: number;
    totalPrice: number;
  }>;
  slots: Array<{ start: string; end: string }>;
}

interface PublicCatalog {
  locationId: string;
  locationName: string;
  categories: PublicCategory[];
  missingLocations: string[];
}

interface PublicContact {
  email?: string;
  phone?: string;
}

interface PublicBusinessResponse {
  business?: { contact?: PublicContact } | null;
  locations?: Array<{
    id: string;
    name: string;
    effectiveContact?: PublicContact;
  }>;
}

export default function PublicCatalogPage() {
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [locationId, setLocationId] = useState("");
  const [contactsByLocation, setContactsByLocation] = useState<Record<string, PublicContact>>({});
  const [businessContact, setBusinessContact] = useState<PublicContact>({});
  const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
  const [error, setError] = useState("");
  const [availabilityDate, setAvailabilityDate] = useState(new Date().toISOString().slice(0, 10));
  const [selectedServiceId, setSelectedServiceId] = useState("");
  const [extraQuantities, setExtraQuantities] = useState<Record<string, number>>({});
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [availabilityError, setAvailabilityError] = useState("");
  const [availabilityBusy, setAvailabilityBusy] = useState(false);

  const loadCatalog = useCallback(async (targetLocationId: string) => {
    if (!targetLocationId) return;
    setError("");
    const query = new URLSearchParams(window.location.search);
    const locale = query.get("locale") ?? "en";
    const requestedService = query.get("service") ?? "";
    try {
      const response = await fetch(
        `/api/v1/public/catalog?location=${encodeURIComponent(targetLocationId)}&locale=${encodeURIComponent(locale)}`,
      );
      if (!response.ok) {
        setError("Catalog is unavailable for that branch.");
        setCatalog(null);
        return;
      }
      const loaded = (await response.json()) as PublicCatalog;
      setCatalog(loaded);
      const hasRequestedService = loaded.categories.some((category) =>
        category.items.some((item) => item.serviceId === requestedService),
      );
      setSelectedServiceId(hasRequestedService ? requestedService : "");
      setExtraQuantities({});
      setAvailability(null);
      setAvailabilityError("");
    } catch {
      setError("Catalog could not be loaded.");
    }
  }, []);

  async function loadAvailability() {
    if (!catalog || selectedServiceId.length === 0) return;
    setAvailabilityBusy(true);
    setAvailabilityError("");
    setAvailability(null);
    try {
      const response = await fetch("/api/v1/public/catalog/availability", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          locationId: catalog.locationId,
          serviceId: selectedServiceId,
          date: availabilityDate,
          extras: Object.entries(extraQuantities)
            .filter(([, quantity]) => quantity > 0)
            .map(([extraId, quantity]) => ({ extraId, quantity })),
          stepMin: 30,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setAvailabilityError(body?.message ?? "Availability could not be resolved.");
        return;
      }
      setAvailability((await response.json()) as Availability);
    } catch {
      setAvailabilityError("Availability could not be resolved.");
    } finally {
      setAvailabilityBusy(false);
    }
  }

  useEffect(() => {
    async function load() {
      try {
        const response = await fetch("/api/v1/public/business");
        if (!response.ok) return;
        const data = (await response.json()) as PublicBusinessResponse;
        const active = data.locations ?? [];
        setLocations(active);
        setBusinessContact(data.business?.contact ?? {});
        setContactsByLocation(
          Object.fromEntries(
            active.map((location) => [location.id, location.effectiveContact ?? {}]),
          ),
        );
        const requestedLocation = new URLSearchParams(window.location.search).get("location");
        const first =
          active.find((location) => location.id === requestedLocation)?.id ?? active[0]?.id ?? "";
        setLocationId(first);
        if (first) await loadCatalog(first);
      } catch {
        setError("Catalog could not be loaded.");
      }
    }
    void load();
  }, [loadCatalog]);

  const bookableItems: PublicItem[] = (catalog?.categories ?? [])
    .flatMap((category) => category.items)
    .filter((item) => item.bookable && item.durationMin !== null);
  const selectedItem = bookableItems.find((item) => item.serviceId === selectedServiceId) ?? null;
  const quoteContact = contactsByLocation[locationId] ?? businessContact;
  const catalogLocationId = catalog?.locationId ?? locationId;

  return (
    <>
      <h1>Catalog</h1>
      <p>
        Public service and menu listing with branch prices, add-ons and duration-aware availability
        previews. Bookable services link to online booking, quote-priced items show a quote CTA and
        menu items show their price only; appointment controls are not rendered for non-bookable
        items.
      </p>
      <p>
        <a href="/">Home</a> · <a href="/account">Account</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <label htmlFor="public-catalog-location">Branch</label>
      <select
        id="public-catalog-location"
        value={locationId}
        onChange={(event) => {
          setLocationId(event.target.value);
          void loadCatalog(event.target.value);
        }}
      >
        {locations.map((location) => (
          <option key={location.id} value={location.id}>
            {location.name}
          </option>
        ))}
      </select>
      {catalog ? (
        <div>
          <h2>{catalog.locationName}</h2>
          {catalog.categories.map((category) => (
            <section key={category.id}>
              <h3>{category.name}</h3>
              <ul>
                {category.items.map((item) => (
                  <li key={item.serviceId}>
                    <strong>{item.title}</strong> — {item.price.display}
                    {item.pricing === "quote" ? " (quote required)" : ""}
                    {item.bookable
                      ? ` · reservable service${item.durationMin ? ` · ${item.durationMin} min base` : ""}`
                      : ""}
                    {item.bookable ? (
                      <>
                        {" · "}
                        <a
                          href={`/book?location=${encodeURIComponent(catalogLocationId)}&service=${encodeURIComponent(item.serviceId)}`}
                        >
                          Book appointment
                        </a>
                      </>
                    ) : null}
                    {item.pricing === "quote" ? (
                      <>
                        {" · "}
                        {quoteContact.email ? (
                          <a
                            href={`mailto:${quoteContact.email}?subject=${encodeURIComponent(`Quote request: ${item.title}`)}`}
                          >
                            Request a quote
                          </a>
                        ) : quoteContact.phone ? (
                          <a href={`tel:${quoteContact.phone}`}>Call for a quote</a>
                        ) : (
                          <a href="/portal/quotes">View quote portal</a>
                        )}
                      </>
                    ) : null}
                    {item.extras.length > 0 ? (
                      <div>
                        Add-ons:{" "}
                        {item.extras
                          .map(
                            (extra) =>
                              `${extra.name} (+${extra.minutes} min, +${(extra.price / 100).toFixed(2)})`,
                          )
                          .join("; ")}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {catalog.missingLocations.length > 0 ? (
            <p>Some bookable services are not assigned at this branch.</p>
          ) : null}
          <section aria-labelledby="availability-heading">
            <h2 id="availability-heading">Duration and add-on availability preview</h2>
            <p>
              Choose a bookable service, date and add-ons to see duration-aware start times. This
              preview does not reserve an appointment; use the Book appointment links above to
              continue with M17 booking.
            </p>
            {bookableItems.length === 0 ? <p>No bookable services at this branch.</p> : null}
            {bookableItems.length > 0 ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void loadAvailability();
                }}
              >
                <label>
                  Service
                  <select
                    value={selectedServiceId}
                    onChange={(event) => {
                      setSelectedServiceId(event.target.value);
                      setExtraQuantities({});
                      setAvailability(null);
                    }}
                  >
                    <option value="">Choose a bookable service</option>
                    {bookableItems.map((item) => (
                      <option key={item.serviceId} value={item.serviceId}>
                        {item.title} ({item.durationMin} min)
                      </option>
                    ))}
                  </select>
                </label>{" "}
                <label>
                  Date
                  <input
                    type="date"
                    value={availabilityDate}
                    onChange={(event) => setAvailabilityDate(event.target.value)}
                  />
                </label>{" "}
                {selectedItem && selectedItem.extras.length > 0 ? (
                  <fieldset>
                    <legend>Add-ons</legend>
                    {selectedItem.extras.map((extra) => (
                      <label key={extra.id}>
                        {extra.name} (+{extra.minutes} min, +{(extra.price / 100).toFixed(2)})
                        <input
                          type="number"
                          min={0}
                          max={extra.limit}
                          value={extraQuantities[extra.id] ?? 0}
                          onChange={(event) =>
                            setExtraQuantities({
                              ...extraQuantities,
                              [extra.id]: Number(event.target.value),
                            })
                          }
                        />
                      </label>
                    ))}
                  </fieldset>
                ) : null}
                <button type="submit" disabled={availabilityBusy || selectedServiceId.length === 0}>
                  Show available start times
                </button>
              </form>
            ) : null}
            {availabilityError ? (
              <p className="error" role="alert">
                {availabilityError}
              </p>
            ) : null}
            {availability ? (
              <div>
                <p>
                  {availability.title} on {availability.date} ({availability.zone}) · base{" "}
                  {availability.durationMin} min + add-ons {availability.extraMinutes} min ={" "}
                  {availability.totalDurationMin} min · {availability.totalDisplay}
                </p>
                {availability.extras.length > 0 ? (
                  <p>
                    Selected add-ons:{" "}
                    {availability.extras
                      .map((extra) => `${extra.name} ×${extra.quantity}`)
                      .join(", ")}
                  </p>
                ) : null}
                {!availability.hoursConfigured ? (
                  <p>Branch hours are not configured yet, so no start times are available.</p>
                ) : availability.slots.length === 0 ? (
                  <p>
                    No start time fits this duration on that date
                    {availability.closure ? " (branch closed)" : ""}.
                  </p>
                ) : (
                  <ul>
                    {availability.slots.map((slot) => (
                      <li key={`${slot.start}-${slot.end}`}>
                        {slot.start}–{slot.end}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </section>
        </div>
      ) : (
        <p>Choose a branch to view the menu.</p>
      )}
    </>
  );
}
