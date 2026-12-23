"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Business {
  name: string;
  locale: string;
  currency: string;
  contact: { email?: string; phone?: string; website?: string };
}

interface Location {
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
  active: boolean;
  hoursVersion: number;
}

interface Interval {
  start: string;
  end: string;
}
interface WeekDay {
  weekday: number;
  intervals: Interval[];
}
interface ExceptionRow {
  day: string;
  intervals: Interval[];
}
interface HoursConfig {
  location: Location;
  zone: string;
  version: number;
  week: WeekDay[];
  exceptions: ExceptionRow[];
}
interface Preview {
  date: string;
  time: string;
  zone: string;
  status: "open" | "closed" | "not_configured";
  reason: string;
  intervals: Interval[];
  exceptionApplied: boolean;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function parseIntervals(text: string): Interval[] | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return [];
  const result: Interval[] = [];
  for (const part of trimmed.split(/[,\n]+/)) {
    const value = part.trim();
    const match = /^([0-2]\d:[0-5]\d)-([0-2]\d:[0-5]\d)$/.exec(value);
    if (!match) return null;
    result.push({ start: match[1]!, end: match[2]! });
  }
  return result;
}
function formatIntervals(intervals: readonly Interval[]): string {
  return intervals.map((interval) => `${interval.start}-${interval.end}`).join(", ");
}

export default function BusinessAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [business, setBusiness] = useState<Business | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [weekText, setWeekText] = useState<string[]>(Array(7).fill(""));
  const [exceptions, setExceptions] = useState<Array<{ id: string; day: string; text: string }>>(
    [],
  );
  const [zone, setZone] = useState("UTC");
  const [copyFrom, setCopyFrom] = useState(1);
  const [copyTo, setCopyTo] = useState(2);
  const [previewDate, setPreviewDate] = useState("");
  const [previewTime, setPreviewTime] = useState("10:00");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const sessionResponse = await fetch("/api/auth/get-session", { credentials: "same-origin" });
      const session = (await sessionResponse.json().catch(() => null)) as {
        user?: { email?: string };
      } | null;
      if (!session?.user) {
        window.location.assign("/sign-in");
        return;
      }
      setEmail(session.user.email ?? "");
      const response = await fetch("/api/v1/business", { credentials: "same-origin" });
      if (response.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!response.ok) {
        setError("You do not have access to edit the business profile.");
        return;
      }
      const data = (await response.json()) as { business: Business | null; locations: Location[] };
      setBusiness(data.business);
      setLocations(data.locations);
      if (!selectedId && data.locations[0]) {
        setSelectedId(data.locations[0].id);
        setZone(data.locations[0].zone);
      }
    } catch {
      setError("Business profile could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  const loadHours = useCallback(async (locationId: string) => {
    if (!locationId) return;
    try {
      const response = await fetch(`/api/v1/locations/${encodeURIComponent(locationId)}/hours`, {
        credentials: "same-origin",
      });
      if (!response.ok) return;
      const data = (await response.json()) as HoursConfig;
      const nextWeek = Array(7).fill("");
      for (const day of data.week) nextWeek[day.weekday] = formatIntervals(day.intervals);
      setWeekText(nextWeek);
      setExceptions(
        data.exceptions.map((exception) => ({
          id: crypto.randomUUID(),
          day: exception.day,
          text: formatIntervals(exception.intervals),
        })),
      );
      setZone(data.zone);
    } catch {
      setError("Location hours could not be loaded.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (selectedId) void loadHours(selectedId);
  }, [selectedId, loadHours]);

  async function saveBusiness(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    const contact: Business["contact"] = {};
    const contactEmail = String(form.get("contactEmail") ?? "").trim();
    const phone = String(form.get("contactPhone") ?? "").trim();
    const website = String(form.get("contactWebsite") ?? "").trim();
    if (contactEmail) contact.email = contactEmail;
    if (phone) contact.phone = phone;
    if (website) contact.website = website;
    try {
      const response = await fetch("/api/v1/business", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          name: String(form.get("name") ?? ""),
          locale: String(form.get("locale") ?? ""),
          currency: String(form.get("currency") ?? "").toUpperCase(),
          contact,
        }),
      });
      if (!response.ok) {
        setError("Business profile could not be saved. Check the fields and try again.");
        return;
      }
      const data = (await response.json()) as { business: Business | null };
      setBusiness(data.business);
      setMessage("Business profile saved.");
    } catch {
      setError("Business profile could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function createLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    const address = {
      line1: String(form.get("line1") ?? ""),
      line2: String(form.get("line2") ?? "").trim() || undefined,
      city: String(form.get("city") ?? ""),
      region: String(form.get("region") ?? "").trim() || undefined,
      postalCode: String(form.get("postalCode") ?? "").trim() || undefined,
      country: String(form.get("country") ?? "").trim() || undefined,
      directions: String(form.get("directions") ?? "").trim() || undefined,
    };
    try {
      const response = await fetch("/api/v1/locations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          name: String(form.get("name") ?? ""),
          zone: String(form.get("zone") ?? ""),
          address,
        }),
      });
      if (!response.ok) {
        setError("Location could not be created. Check the address and time zone.");
        return;
      }
      const created = ((await response.json()) as { location: Location }).location;
      setLocations((current) => [...current, created]);
      setSelectedId(created.id);
      setMessage(`Location ${created.name} created.`);
    } catch {
      setError("Location could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveHours(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selectedId) return;
    setBusy(true);
    setError("");
    setMessage("");
    const week: WeekDay[] = [];
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const intervals = parseIntervals(weekText[weekday] ?? "");
      if (intervals === null) {
        setError(`Use HH:MM-HH:MM intervals separated by commas for ${WEEKDAYS[weekday]}.`);
        setBusy(false);
        return;
      }
      week.push({ weekday, intervals });
    }
    const exceptionRows: ExceptionRow[] = [];
    for (const row of exceptions) {
      const intervals = parseIntervals(row.text);
      if (!row.day || intervals === null) {
        setError(
          "Each date exception needs a YYYY-MM-DD date and valid HH:MM-HH:MM intervals (empty closes the date).",
        );
        setBusy(false);
        return;
      }
      exceptionRows.push({ day: row.day, intervals });
    }
    try {
      const response = await fetch(`/api/v1/locations/${encodeURIComponent(selectedId)}/hours`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ week, exceptions: exceptionRows, zone }),
      });
      if (!response.ok) {
        setError("Hours could not be saved. Check for overlaps, invalid dates or time zone.");
        return;
      }
      const saved = (await response.json()) as { version: number; conflicts: unknown[] };
      setMessage(`Hours saved as version ${saved.version}.`);
      await loadHours(selectedId);
      setLocations((current) =>
        current.map((location) =>
          location.id === selectedId ? { ...location, hoursVersion: saved.version } : location,
        ),
      );
    } catch {
      setError("Hours could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function archiveLocation(location: Location) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/locations/${encodeURIComponent(location.id)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ active: !location.active }),
      });
      if (!response.ok) {
        setError("Location could not be updated.");
        return;
      }
      const updated = ((await response.json()) as { location: Location }).location;
      setLocations((current) =>
        current.map((candidate) => (candidate.id === updated.id ? updated : candidate)),
      );
      setMessage(
        updated.active ? "Location re-enabled." : "Location archived; history remains readable.",
      );
    } catch {
      setError("Location could not be updated. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function runPreview() {
    if (!selectedId || busy) return;
    setBusy(true);
    setError("");
    try {
      const query = new URLSearchParams();
      if (previewDate) query.set("date", previewDate);
      if (previewTime) query.set("time", previewTime);
      const response = await fetch(
        `/api/v1/public/locations/${encodeURIComponent(selectedId)}/preview?${query.toString()}`,
      );
      if (!response.ok) {
        setPreview(null);
        setError("Preview failed. Check date and time format.");
        return;
      }
      setPreview((await response.json()) as Preview);
    } catch {
      setPreview(null);
      setError("Preview failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Business profile and hours</h1>
        <p role="status">Loading business profile…</p>
      </>
    );
  }

  const selected = locations.find((location) => location.id === selectedId) ?? null;

  return (
    <>
      <h1>Business profile and hours</h1>
      <p>
        Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a> ·{" "}
        <a href="/business">Public business page</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="profile-heading">
        <h2 id="profile-heading">Business profile</h2>
        <form onSubmit={saveBusiness} aria-busy={busy}>
          <div>
            <label htmlFor="business-name">Business name</label>
            <input
              id="business-name"
              name="name"
              type="text"
              defaultValue={business?.name ?? ""}
              required
            />
          </div>
          <div>
            <label htmlFor="business-locale">Locale</label>
            <input
              id="business-locale"
              name="locale"
              type="text"
              defaultValue={business?.locale ?? "en-US"}
              required
            />
          </div>
          <div>
            <label htmlFor="business-currency">Currency (ISO code)</label>
            <input
              id="business-currency"
              name="currency"
              type="text"
              maxLength={3}
              defaultValue={business?.currency ?? "USD"}
              required
            />
          </div>
          <div>
            <label htmlFor="contact-email">Contact email (optional)</label>
            <input
              id="contact-email"
              name="contactEmail"
              type="email"
              defaultValue={business?.contact.email ?? ""}
            />
          </div>
          <div>
            <label htmlFor="contact-phone">Contact phone (optional)</label>
            <input
              id="contact-phone"
              name="contactPhone"
              type="tel"
              defaultValue={business?.contact.phone ?? ""}
            />
          </div>
          <div>
            <label htmlFor="contact-website">Website (optional)</label>
            <input
              id="contact-website"
              name="contactWebsite"
              type="url"
              defaultValue={business?.contact.website ?? ""}
            />
          </div>
          <button type="submit" disabled={busy}>
            Save business profile
          </button>
        </form>
      </section>

      <section aria-labelledby="locations-heading">
        <h2 id="locations-heading">Locations</h2>
        <ul className="session-list">
          {locations.map((location) => (
            <li key={location.id}>
              <strong>{location.name}</strong> ({location.zone}) ·{" "}
              {location.active ? "active" : "archived"}
              <div>
                {location.address.line1}, {location.address.city}
                {location.address.region ? `, ${location.address.region}` : ""}
              </div>
              {location.address.directions ? (
                <div>Directions: {location.address.directions}</div>
              ) : null}
              <button
                type="button"
                className="secondary"
                onClick={() => setSelectedId(location.id)}
              >
                Edit hours
              </button>{" "}
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void archiveLocation(location)}
              >
                {location.active ? "Archive location" : "Re-enable location"}
              </button>
            </li>
          ))}
        </ul>
        <h3>Add a location</h3>
        <form onSubmit={createLocation} aria-busy={busy}>
          <div>
            <label htmlFor="location-name">Location name</label>
            <input id="location-name" name="name" type="text" required />
          </div>
          <div>
            <label htmlFor="location-line1">Address line 1</label>
            <input id="location-line1" name="line1" type="text" required />
          </div>
          <div>
            <label htmlFor="location-line2">Address line 2 (optional)</label>
            <input id="location-line2" name="line2" type="text" />
          </div>
          <div>
            <label htmlFor="location-city">City</label>
            <input id="location-city" name="city" type="text" required />
          </div>
          <div>
            <label htmlFor="location-region">Region (optional)</label>
            <input id="location-region" name="region" type="text" />
          </div>
          <div>
            <label htmlFor="location-postal">Postal code (optional)</label>
            <input id="location-postal" name="postalCode" type="text" />
          </div>
          <div>
            <label htmlFor="location-country">Country (optional)</label>
            <input id="location-country" name="country" type="text" />
          </div>
          <div>
            <label htmlFor="location-directions">Directions (optional)</label>
            <input id="location-directions" name="directions" type="text" />
          </div>
          <div>
            <label htmlFor="location-zone">Named time zone (IANA)</label>
            <input id="location-zone" name="zone" type="text" defaultValue="UTC" required />
          </div>
          <button type="submit" disabled={busy}>
            Create location
          </button>
        </form>
      </section>

      {selected ? (
        <section aria-labelledby="hours-heading">
          <h2 id="hours-heading">Hours for {selected.name}</h2>
          <p>
            Use 24-hour HH:MM intervals separated by commas (for example 09:00-12:00, 13:00-17:00).
            An end before the start crosses midnight and renders on both local dates. Leave a day
            blank when closed.
          </p>
          <form onSubmit={saveHours} aria-busy={busy}>
            <div>
              <label htmlFor="hours-zone">Time zone (IANA)</label>
              <input
                id="hours-zone"
                type="text"
                value={zone}
                onChange={(event) => setZone(event.target.value)}
                required
              />
            </div>
            <div>
              <label htmlFor="copy-from">Copy day</label>
              <select
                id="copy-from"
                value={copyFrom}
                onChange={(event) => setCopyFrom(Number(event.target.value))}
              >
                {WEEKDAYS.map((label, index) => (
                  <option key={label} value={index}>
                    {label}
                  </option>
                ))}
              </select>{" "}
              <select
                aria-label="Copy to day"
                value={copyTo}
                onChange={(event) => setCopyTo(Number(event.target.value))}
              >
                {WEEKDAYS.map((label, index) => (
                  <option key={label} value={index}>
                    {label}
                  </option>
                ))}
              </select>{" "}
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  setWeekText((current) =>
                    current.map((value, index) =>
                      index === copyTo ? (current[copyFrom] ?? "") : value,
                    ),
                  )
                }
              >
                Copy day hours
              </button>
            </div>
            {WEEKDAYS.map((label, index) => (
              <div key={label}>
                <label htmlFor={`week-${index}`}>{label}</label>
                <input
                  id={`week-${index}`}
                  type="text"
                  placeholder="closed"
                  value={weekText[index] ?? ""}
                  onChange={(event) =>
                    setWeekText((current) =>
                      current.map((value, dayIndex) =>
                        dayIndex === index ? event.target.value : value,
                      ),
                    )
                  }
                />
              </div>
            ))}
            <h3>Holiday and date exceptions</h3>
            <p>
              An exception replaces that date&apos;s weekly hours. Leave intervals empty to close
              the date.
            </p>
            {exceptions.map((row, index) => (
              <div key={row.id}>
                <label htmlFor={`exception-day-${row.id}`}>Exception date {index + 1}</label>
                <input
                  id={`exception-day-${row.id}`}
                  type="date"
                  value={row.day}
                  onChange={(event) =>
                    setExceptions((current) =>
                      current.map((candidate) =>
                        candidate.id === row.id
                          ? { ...candidate, day: event.target.value }
                          : candidate,
                      ),
                    )
                  }
                />
                <label htmlFor={`exception-text-${row.id}`}>Intervals (empty = closed)</label>
                <input
                  id={`exception-text-${row.id}`}
                  type="text"
                  value={row.text}
                  onChange={(event) =>
                    setExceptions((current) =>
                      current.map((candidate) =>
                        candidate.id === row.id
                          ? { ...candidate, text: event.target.value }
                          : candidate,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    setExceptions((current) =>
                      current.filter((candidate) => candidate.id !== row.id),
                    )
                  }
                >
                  Remove exception
                </button>
              </div>
            ))}
            <button
              type="button"
              className="secondary"
              onClick={() =>
                setExceptions((current) => [
                  ...current,
                  { id: crypto.randomUUID(), day: "", text: "" },
                ])
              }
            >
              Add date exception
            </button>
            <button type="submit" disabled={busy}>
              Save weekly hours
            </button>
          </form>

          <h3>Public preview</h3>
          <div>
            <label htmlFor="preview-date">Preview date</label>
            <input
              id="preview-date"
              type="date"
              value={previewDate}
              onChange={(event) => setPreviewDate(event.target.value)}
            />
            <label htmlFor="preview-time">Preview time</label>
            <input
              id="preview-time"
              type="time"
              value={previewTime}
              onChange={(event) => setPreviewTime(event.target.value)}
            />
            <button type="button" disabled={busy} onClick={() => void runPreview()}>
              Public preview
            </button>
          </div>
          {preview ? (
            <div aria-live="polite">
              <p>
                <strong>{preview.status}</strong> · {preview.reason} · {preview.date} {preview.time}{" "}
                ({preview.zone})
              </p>
              <p>
                Intervals:{" "}
                {preview.intervals.length > 0
                  ? preview.intervals
                      .map((interval) => `${interval.start}–${interval.end}`)
                      .join(", ")
                  : preview.status === "not_configured"
                    ? "Hours have not been configured for this location."
                    : "Closed"}
              </p>
              {preview.exceptionApplied ? <p>Date exception applied.</p> : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
