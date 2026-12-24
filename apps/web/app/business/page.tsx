"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { PageHeader } from "@/ui/page-header";
import { PublicBrandScope } from "@/ui/public-brand";
import { Skeleton } from "@/ui/skeleton";

interface Contact {
  email?: string;
  phone?: string;
  website?: string;
}

function ContactLine({ contact }: { contact: Contact }) {
  if (!contact.email && !contact.phone && !contact.website) return <span>No contact channels</span>;
  return (
    <span>
      {contact.email ? (
        <>
          Email: <a href={`mailto:${contact.email}`}>{contact.email}</a>
        </>
      ) : null}
      {contact.email && (contact.phone || contact.website) ? " · " : null}
      {contact.phone ? <>Phone: {contact.phone}</> : null}
      {contact.phone && contact.website ? " · " : null}
      {contact.website ? <a href={contact.website}>Website</a> : null}
    </span>
  );
}

interface PublicBusiness {
  business: {
    name: string;
    locale: string;
    currency: string;
    contact: Contact;
  } | null;
  locations: Array<{
    id: string;
    name: string;
    address: {
      line1: string;
      line2?: string;
      city: string;
      region?: string;
      postalCode?: string;
      country?: string;
      directions?: string;
    };
    zone: string;
    effectiveContact: Contact;
    active: boolean;
    departments: Array<{
      id: string;
      name: string;
      effectiveContact: Contact;
    }>;
  }>;
}

interface LocationPublicHours {
  version: number;
  zone: string;
  configured: boolean;
  days: Array<{
    date: string;
    weekday: number;
    exceptionApplied: boolean;
    closure: boolean;
    intervals: Array<{ start: string; end: string }>;
  }>;
}

export default function PublicBusinessPage() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PublicBusiness | null>(null);
  const [hours, setHours] = useState<Record<string, LocationPublicHours>>({});
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const response = await fetch("/api/v1/public/business");
        if (!response.ok) {
          setError("Business information is unavailable.");
          return;
        }
        const result = (await response.json()) as PublicBusiness;
        setData(result);
        const loaded: Record<string, LocationPublicHours> = {};
        for (const location of result.locations) {
          const hoursResponse = await fetch(
            `/api/v1/public/locations/${encodeURIComponent(location.id)}/hours?days=7`,
          );
          if (hoursResponse.ok)
            loaded[location.id] = (await hoursResponse.json()) as LocationPublicHours;
        }
        setHours(loaded);
      } catch {
        setError("Business information could not be loaded.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  if (loading) {
    return (
      <PublicBrandScope className="space-y-6">
        <PageHeader
          title="Business profile"
          description="Contact details, locations, departments and opening hours."
        />
        <Card>
          <CardContent className="space-y-3 p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading business profile…
            </p>
            <Skeleton className="h-11 w-2/3" />
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      </PublicBrandScope>
    );
  }

  return (
    <PublicBrandScope className="space-y-6">
      <PageHeader
        title="Business profile"
        description="Published business details, locations, departments, contact channels and opening hours."
        actions={
          <Link
            href="/account"
            className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
          >
            Account
          </Link>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Business profile unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {data?.business ? (
        <section aria-labelledby="business-details">
          <Card>
            <CardHeader>
              <CardTitle id="business-details">{data.business.name}</CardTitle>
              <CardDescription>
                Locale: {data.business.locale} · Currency: {data.business.currency}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              {data.business.contact.email ? (
                <Link
                  href={`mailto:${data.business.contact.email}`}
                  className="inline-flex min-h-11 items-center underline underline-offset-4"
                >
                  Email: {data.business.contact.email}
                </Link>
              ) : null}
              {data.business.contact.phone ? (
                <span>Phone: {data.business.contact.phone}</span>
              ) : null}
              {data.business.contact.website ? (
                <Link
                  href={data.business.contact.website}
                  className="inline-flex min-h-11 items-center underline underline-offset-4"
                >
                  Website
                </Link>
              ) : null}
            </CardContent>
          </Card>
        </section>
      ) : (
        <EmptyState
          title="Business profile not configured"
          description="Business profile has not been configured yet."
        />
      )}

      <section aria-labelledby="locations-public-heading" className="space-y-3">
        <h2 id="locations-public-heading" className="m-0 text-xl font-semibold tracking-tight">
          Locations and hours
        </h2>
        {(data?.locations ?? []).length === 0 ? (
          <EmptyState
            title="No active locations"
            description="No active locations are published."
          />
        ) : (
          <div className="grid gap-4">
            {(data?.locations ?? []).map((location) => {
              const locationHours = hours[location.id];
              return (
                <Card key={location.id}>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle>{location.name}</CardTitle>
                      <Badge variant="outline">Timezone: {location.zone}</Badge>
                    </div>
                    <CardDescription>
                      {location.address.line1}
                      {location.address.line2 ? `, ${location.address.line2}` : ""},{" "}
                      {location.address.city}
                      {location.address.region ? `, ${location.address.region}` : ""}
                      {location.address.postalCode ? ` ${location.address.postalCode}` : ""}
                      {location.address.country ? `, ${location.address.country}` : ""}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    {location.address.directions ? (
                      <p className="my-0">Directions: {location.address.directions}</p>
                    ) : null}
                    <p className="my-0">
                      Contact: <ContactLine contact={location.effectiveContact} />
                    </p>
                    {location.departments.length > 0 ? (
                      <div>
                        <p className="my-1 font-medium">Departments</p>
                        <ul className="m-0 grid list-disc gap-1 pl-5">
                          {location.departments.map((department) => (
                            <li key={department.id}>
                              {department.name}:{" "}
                              <ContactLine contact={department.effectiveContact} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {locationHours ? (
                      locationHours.configured ? (
                        <div>
                          <p className="my-1 font-medium">Upcoming hours</p>
                          <ul className="m-0 grid list-none gap-1 p-0">
                            {locationHours.days.map((day) => (
                              <li
                                key={day.date}
                                className="flex flex-wrap justify-between gap-2 rounded-md border border-border bg-background/40 px-2 py-1"
                              >
                                <span className="font-mono text-xs">{day.date}</span>
                                <span>
                                  {day.intervals.length > 0
                                    ? day.intervals
                                        .map((interval) => `${interval.start}–${interval.end}`)
                                        .join(", ")
                                    : day.exceptionApplied
                                      ? "Closed (date exception)"
                                      : "Closed"}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        <p className="my-0 text-muted-foreground">
                          Hours not configured for this location.
                        </p>
                      )
                    ) : null}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </PublicBrandScope>
  );
}
