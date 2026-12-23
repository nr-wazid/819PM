"use client";

import { useEffect, useState } from "react";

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
      <>
        <h1>Business profile</h1>
        <p role="status">Loading business profile…</p>
      </>
    );
  }

  return (
    <>
      <h1>Business profile</h1>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {data?.business ? (
        <section aria-labelledby="business-details">
          <h2 id="business-details">{data.business.name}</h2>
          <p>
            Locale: {data.business.locale} · Currency: {data.business.currency}
          </p>
          <p>
            {data.business.contact.email ? (
              <>
                Email:{" "}
                <a href={`mailto:${data.business.contact.email}`}>{data.business.contact.email}</a>{" "}
                ·{" "}
              </>
            ) : null}
            {data.business.contact.phone ? <>Phone: {data.business.contact.phone} · </> : null}
            {data.business.contact.website ? (
              <a href={data.business.contact.website}>Website</a>
            ) : null}
          </p>
        </section>
      ) : (
        <p>Business profile has not been configured yet.</p>
      )}
      <section aria-labelledby="locations-public-heading">
        <h2 id="locations-public-heading">Locations and hours</h2>
        {(data?.locations ?? []).length === 0 ? <p>No active locations are published.</p> : null}
        <ul className="session-list">
          {(data?.locations ?? []).map((location) => {
            const locationHours = hours[location.id];
            return (
              <li key={location.id}>
                <strong>{location.name}</strong> ({location.zone})
                <div>
                  {location.address.line1}
                  {location.address.line2 ? `, ${location.address.line2}` : ""},{" "}
                  {location.address.city}
                  {location.address.region ? `, ${location.address.region}` : ""}
                  {location.address.postalCode ? ` ${location.address.postalCode}` : ""}
                  {location.address.country ? `, ${location.address.country}` : ""}
                </div>
                {location.address.directions ? (
                  <div>Directions: {location.address.directions}</div>
                ) : null}
                <div>
                  Contact: <ContactLine contact={location.effectiveContact} />
                </div>
                {location.departments.length > 0 ? (
                  <div>
                    Departments:
                    <ul>
                      {location.departments.map((department) => (
                        <li key={department.id}>
                          {department.name}: <ContactLine contact={department.effectiveContact} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {locationHours ? (
                  locationHours.configured ? (
                    <ul>
                      {locationHours.days.map((day) => (
                        <li key={day.date}>
                          {day.date}:{" "}
                          {day.intervals.length > 0
                            ? day.intervals
                                .map((interval) => `${interval.start}–${interval.end}`)
                                .join(", ")
                            : day.exceptionApplied
                              ? "Closed (date exception)"
                              : "Closed"}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>Hours not configured for this location.</p>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
      <p>
        <a href="/account">Account</a>
      </p>
    </>
  );
}
