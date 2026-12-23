"use client";

import { useCallback, useEffect, useState } from "react";

interface PublicCategory {
  id: string;
  name: string;
  items: Array<{
    serviceId: string;
    title: string;
    pricing: string;
    bookable: boolean;
    price: { display: string; amount: number | null };
    bookingAction: null;
  }>;
}

interface PublicCatalog {
  locationId: string;
  locationName: string;
  categories: PublicCategory[];
  missingLocations: string[];
}

export default function PublicCatalogPage() {
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [locationId, setLocationId] = useState("");
  const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
  const [error, setError] = useState("");

  const loadCatalog = useCallback(async (targetLocationId: string) => {
    if (!targetLocationId) return;
    setError("");
    try {
      const response = await fetch(
        `/api/v1/public/catalog?location=${encodeURIComponent(targetLocationId)}&locale=en`,
      );
      if (!response.ok) {
        setError("Catalog is unavailable for that branch.");
        setCatalog(null);
        return;
      }
      setCatalog((await response.json()) as PublicCatalog);
    } catch {
      setError("Catalog could not be loaded.");
    }
  }, []);

  useEffect(() => {
    async function load() {
      try {
        const response = await fetch("/api/v1/public/business");
        if (!response.ok) return;
        const data = (await response.json()) as {
          locations?: Array<{ id: string; name: string }>;
        };
        const active = data.locations ?? [];
        setLocations(active);
        const first = active[0]?.id ?? "";
        setLocationId(first);
        if (first) await loadCatalog(first);
      } catch {
        setError("Catalog could not be loaded.");
      }
    }
    void load();
  }, [loadCatalog]);

  return (
    <>
      <h1>Catalog</h1>
      <p>
        Public service and menu listing with branch prices. Menu items show their price only;
        appointment controls are not rendered for non-bookable items.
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
                    {item.bookable ? ` · ${item.price.display ? "reservable service" : ""}` : ""}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {catalog.missingLocations.length > 0 ? (
            <p>Some bookable services are not assigned at this branch.</p>
          ) : null}
        </div>
      ) : (
        <p>Choose a branch to view the menu.</p>
      )}
    </>
  );
}
