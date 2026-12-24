"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { NativeSelect } from "@/ui/native-select";
import { PageHeader } from "@/ui/page-header";
import { PublicBrandScope } from "@/ui/public-brand";
import { StatusMessage } from "@/ui/status-message";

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
    <PublicBrandScope className="space-y-6">
      <PageHeader
        title="Catalog"
        description="Public service and menu listing with branch prices, add-ons and duration-aware availability previews. Bookable services link to online booking, quote-priced items show a quote CTA and menu items show their price only; appointment controls are not rendered for non-bookable items."
        actions={
          <>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Home
            </Link>
            <Link
              href="/account"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Account
            </Link>
          </>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Catalog unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardContent className="p-4 sm:p-5">
          <Field label="Branch" htmlFor="public-catalog-location" className="max-w-md">
            <NativeSelect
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
            </NativeSelect>
          </Field>
        </CardContent>
      </Card>

      {catalog ? (
        <div className="space-y-6">
          <div>
            <h2 className="m-0 text-xl font-semibold tracking-tight">{catalog.locationName}</h2>
            <p className="my-1 text-sm text-muted-foreground">Menu and services for this branch.</p>
          </div>
          {catalog.categories.map((category) => (
            <section key={category.id} aria-labelledby={`category-${category.id}`}>
              <Card>
                <CardHeader>
                  <CardTitle id={`category-${category.id}`}>{category.name}</CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="m-0 grid list-none gap-3 p-0">
                    {category.items.map((item) => (
                      <li
                        key={item.serviceId}
                        className="rounded-lg border border-border bg-background/40 p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <h3 className="m-0 text-base font-semibold">{item.title}</h3>
                            <p className="my-1 text-sm">
                              {item.price.display}
                              {item.pricing === "quote" ? " (quote required)" : ""}
                              {item.bookable
                                ? ` · reservable service${item.durationMin ? ` · ${item.durationMin} min base` : ""}`
                                : ""}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {item.pricing === "quote" ? (
                              <Badge variant="warning">Quote required</Badge>
                            ) : (
                              <Badge variant="outline">{item.pricing}</Badge>
                            )}
                            {item.bookable ? (
                              <Badge variant="info">Bookable</Badge>
                            ) : (
                              <Badge>Menu item</Badge>
                            )}
                          </div>
                        </div>
                        {item.extras.length > 0 ? (
                          <p className="my-1 text-xs text-muted-foreground">
                            Add-ons:{" "}
                            {item.extras
                              .map(
                                (extra) =>
                                  `${extra.name} (+${extra.minutes} min, +${(extra.price / 100).toFixed(2)})`,
                              )
                              .join("; ")}
                          </p>
                        ) : null}
                        <div className="mt-3 flex flex-wrap gap-2">
                          {item.bookable ? (
                            <Link
                              href={`/book?location=${encodeURIComponent(catalogLocationId)}&service=${encodeURIComponent(item.serviceId)}`}
                              className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground underline-offset-4 hover:underline"
                            >
                              Book appointment
                            </Link>
                          ) : null}
                          {item.pricing === "quote" ? (
                            quoteContact.email ? (
                              <Link
                                href={`mailto:${quoteContact.email}?subject=${encodeURIComponent(`Quote request: ${item.title}`)}`}
                                className="inline-flex min-h-11 items-center rounded-lg border border-input px-4 text-sm font-medium underline-offset-4 hover:underline"
                              >
                                Request a quote
                              </Link>
                            ) : quoteContact.phone ? (
                              <Link
                                href={`tel:${quoteContact.phone}`}
                                className="inline-flex min-h-11 items-center rounded-lg border border-input px-4 text-sm font-medium underline-offset-4 hover:underline"
                              >
                                Call for a quote
                              </Link>
                            ) : (
                              <Link
                                href="/portal/quotes"
                                className="inline-flex min-h-11 items-center rounded-lg border border-input px-4 text-sm font-medium underline-offset-4 hover:underline"
                              >
                                View quote portal
                              </Link>
                            )
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </section>
          ))}
          {catalog.missingLocations.length > 0 ? (
            <StatusMessage tone="warning">
              Some bookable services are not assigned at this branch.
            </StatusMessage>
          ) : null}

          <section aria-labelledby="availability-heading">
            <Card>
              <CardHeader>
                <CardTitle id="availability-heading">
                  Duration and add-on availability preview
                </CardTitle>
                <CardDescription>
                  Choose a bookable service, date and add-ons to see duration-aware start times.
                  This preview does not reserve an appointment; use the Book appointment links above
                  to continue with M17 booking.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {bookableItems.length === 0 ? (
                  <p className="my-0 text-sm text-muted-foreground">
                    No bookable services at this branch.
                  </p>
                ) : (
                  <form
                    className="m-0 grid gap-4 rounded-lg border border-border bg-background/40 p-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void loadAvailability();
                    }}
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Service" htmlFor="public-catalog-service">
                        <NativeSelect
                          id="public-catalog-service"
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
                        </NativeSelect>
                      </Field>
                      <Field label="Date" htmlFor="public-catalog-date">
                        <Input
                          id="public-catalog-date"
                          type="date"
                          value={availabilityDate}
                          onChange={(event) => setAvailabilityDate(event.target.value)}
                        />
                      </Field>
                    </div>
                    {selectedItem && selectedItem.extras.length > 0 ? (
                      <fieldset className="grid gap-3 rounded-lg border border-border p-3">
                        <legend className="px-1 text-sm font-medium">Add-ons</legend>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {selectedItem.extras.map((extra) => (
                            <Field
                              key={extra.id}
                              label={`${extra.name} (+${extra.minutes} min, +${(extra.price / 100).toFixed(2)})`}
                              htmlFor={`public-catalog-extra-${extra.id}`}
                              hint={`Maximum ${extra.limit}`}
                            >
                              <Input
                                id={`public-catalog-extra-${extra.id}`}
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
                            </Field>
                          ))}
                        </div>
                      </fieldset>
                    ) : null}
                    <div>
                      <Button
                        type="submit"
                        disabled={availabilityBusy || selectedServiceId.length === 0}
                      >
                        {availabilityBusy ? "Checking times…" : "Show available start times"}
                      </Button>
                    </div>
                  </form>
                )}
                {availabilityError ? (
                  <Alert variant="destructive">
                    <AlertTitle>Availability unavailable</AlertTitle>
                    <AlertDescription>{availabilityError}</AlertDescription>
                  </Alert>
                ) : null}
                {availability ? (
                  <div
                    aria-live="polite"
                    className="space-y-2 rounded-lg border border-border bg-background/40 p-4"
                  >
                    <p className="my-0 text-sm font-medium">
                      {availability.title} on {availability.date} ({availability.zone}) · base{" "}
                      {availability.durationMin} min + add-ons {availability.extraMinutes} min ={" "}
                      {availability.totalDurationMin} min · {availability.totalDisplay}
                    </p>
                    {availability.extras.length > 0 ? (
                      <p className="my-0 text-sm text-muted-foreground">
                        Selected add-ons:{" "}
                        {availability.extras
                          .map((extra) => `${extra.name} ×${extra.quantity}`)
                          .join(", ")}
                      </p>
                    ) : null}
                    {!availability.hoursConfigured ? (
                      <p className="my-0 text-sm">
                        Branch hours are not configured yet, so no start times are available.
                      </p>
                    ) : availability.slots.length === 0 ? (
                      <p className="my-0 text-sm">
                        No start time fits this duration on that date
                        {availability.closure ? " (branch closed)" : ""}.
                      </p>
                    ) : (
                      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                        {availability.slots.map((slot) => (
                          <li key={`${slot.start}-${slot.end}`}>
                            <Badge variant="success">
                              {slot.start}–{slot.end}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </section>
        </div>
      ) : (
        <Card>
          <CardContent className="p-5">
            <p className="my-0 text-sm text-muted-foreground">Choose a branch to view the menu.</p>
          </CardContent>
        </Card>
      )}
    </PublicBrandScope>
  );
}
