"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/ui/card";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { LinkButton } from "@/ui/link-button";
import { NativeSelect } from "@/ui/native-select";
import { PageHeader } from "@/ui/page-header";
import { StatusMessage } from "@/ui/status-message";

interface Contact {
  email?: string;
  phone?: string;
  website?: string;
}

interface Business {
  name: string;
  locale: string;
  currency: string;
  contact: Contact;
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
  contact: Contact;
  effectiveContact: Contact;
  active: boolean;
  hoursVersion: number;
}

interface Department {
  id: string;
  locationId: string;
  name: string;
  contact: Contact;
  effectiveContact: Contact;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

function buildContact(email: string, phone: string, website: string): Contact {
  const contact: Contact = {};
  const trimmedEmail = email.trim();
  const trimmedPhone = phone.trim();
  const trimmedWebsite = website.trim();
  if (trimmedEmail) contact.email = trimmedEmail;
  if (trimmedPhone) contact.phone = trimmedPhone;
  if (trimmedWebsite) contact.website = trimmedWebsite;
  return contact;
}

function formatContact(contact: Contact): string {
  const parts: string[] = [];
  if (contact.email) parts.push(contact.email);
  if (contact.phone) parts.push(contact.phone);
  if (contact.website) parts.push(contact.website);
  return parts.length > 0 ? parts.join(" · ") : "none";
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
  const [departments, setDepartments] = useState<Department[]>([]);
  const [locationContact, setLocationContact] = useState({ email: "", phone: "", website: "" });
  const [newDepartment, setNewDepartment] = useState({
    name: "",
    email: "",
    phone: "",
    website: "",
  });
  const [editingDepartment, setEditingDepartment] = useState<{
    id: string;
    name: string;
    email: string;
    phone: string;
    website: string;
  } | null>(null);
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

  const loadDepartments = useCallback(async (locationId: string) => {
    if (!locationId) {
      setDepartments([]);
      return;
    }
    try {
      const response = await fetch(
        `/api/v1/locations/${encodeURIComponent(locationId)}/departments`,
        { credentials: "same-origin" },
      );
      if (!response.ok) {
        setDepartments([]);
        return;
      }
      const data = (await response.json()) as { departments: Department[] };
      setDepartments(data.departments);
    } catch {
      setDepartments([]);
    }
  }, []);

  useEffect(() => {
    const selectedLocation = locations.find((location) => location.id === selectedId) ?? null;
    setLocationContact({
      email: selectedLocation?.contact.email ?? "",
      phone: selectedLocation?.contact.phone ?? "",
      website: selectedLocation?.contact.website ?? "",
    });
    setEditingDepartment(null);
  }, [selectedId, locations]);

  useEffect(() => {
    if (selectedId) void loadDepartments(selectedId);
  }, [selectedId, loadDepartments]);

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
          contact: buildContact(
            String(form.get("contactEmail") ?? ""),
            String(form.get("contactPhone") ?? ""),
            String(form.get("contactWebsite") ?? ""),
          ),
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
      const saved = (await response.json()) as {
        version: number;
        conflicts: Array<{ kind: string; reference: string }>;
      };
      setMessage(
        saved.conflicts.length > 0
          ? `Hours saved as version ${saved.version}. Flagged ${saved.conflicts.length} future appointment(s) for staff review: ${saved.conflicts.map((conflict) => conflict.reference).join(", ")}.`
          : `Hours saved as version ${saved.version}.`,
      );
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

  async function saveLocationContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selectedId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/locations/${encodeURIComponent(selectedId)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          contact: buildContact(
            locationContact.email,
            locationContact.phone,
            locationContact.website,
          ),
        }),
      });
      if (!response.ok) {
        setError(
          "Location contact overrides could not be saved. Check the channels and try again.",
        );
        return;
      }
      const updated = ((await response.json()) as { location: Location }).location;
      setLocations((current) =>
        current.map((candidate) => (candidate.id === updated.id ? updated : candidate)),
      );
      setMessage("Location contact overrides saved.");
    } catch {
      setError(
        "Location contact overrides could not be saved. Check the connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function addDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selectedId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/locations/${encodeURIComponent(selectedId)}/departments`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            name: newDepartment.name,
            contact: buildContact(newDepartment.email, newDepartment.phone, newDepartment.website),
          }),
        },
      );
      if (!response.ok) {
        setError(
          "Department could not be created. Check the name (unique per location) and channels.",
        );
        return;
      }
      const created = ((await response.json()) as { department: Department }).department;
      setDepartments((current) =>
        [...current, created].sort((left, right) => left.name.localeCompare(right.name)),
      );
      setNewDepartment({ name: "", email: "", phone: "", website: "" });
      setMessage(`Department ${created.name} created.`);
    } catch {
      setError("Department could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveDepartmentEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !editingDepartment) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/departments/${encodeURIComponent(editingDepartment.id)}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            name: editingDepartment.name,
            contact: buildContact(
              editingDepartment.email,
              editingDepartment.phone,
              editingDepartment.website,
            ),
          }),
        },
      );
      if (!response.ok) {
        setError(
          "Department could not be updated. Check the name (unique per location) and channels.",
        );
        return;
      }
      const updated = ((await response.json()) as { department: Department }).department;
      setDepartments((current) =>
        current
          .map((candidate) => (candidate.id === updated.id ? updated : candidate))
          .sort((left, right) => left.name.localeCompare(right.name)),
      );
      setEditingDepartment(null);
      setMessage(`Department ${updated.name} updated.`);
    } catch {
      setError("Department could not be updated. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          title="Business profile and hours"
          description="Manage the public business profile, branch locations, contacts, departments and opening hours."
        />
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading business profile…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const selected = locations.find((location) => location.id === selectedId) ?? null;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Business profile and hours"
        description={
          <>
            Signed in as <strong>{email}</strong>. Manage the public business profile, branch
            locations, contacts, departments and opening hours.
          </>
        }
        actions={
          <>
            <LinkButton href="/account" variant="outline">
              Back to account
            </LinkButton>
            <LinkButton href="/business" variant="outline">
              Public business page
            </LinkButton>
          </>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Business profile action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <StatusMessage tone="success" title="Saved">
          {message}
        </StatusMessage>
      ) : null}

      <section aria-labelledby="profile-heading">
        <Card>
          <CardHeader>
            <CardTitle id="profile-heading">Business profile</CardTitle>
            <CardDescription>
              Public contact details, locale and display currency for the business.
            </CardDescription>
          </CardHeader>
          <form className="m-0 grid gap-4" onSubmit={saveBusiness} aria-busy={busy}>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <Field label="Business name" htmlFor="business-name" required>
                <Input
                  id="business-name"
                  name="name"
                  type="text"
                  defaultValue={business?.name ?? ""}
                  required
                />
              </Field>
              <Field
                label="Locale"
                htmlFor="business-locale"
                required
                hint="Locale tag used for formatting, for example en-US."
              >
                <Input
                  id="business-locale"
                  name="locale"
                  type="text"
                  defaultValue={business?.locale ?? "en-US"}
                  required
                />
              </Field>
              <Field
                label="Currency (ISO code)"
                htmlFor="business-currency"
                required
                hint="Three-letter ISO code, for example USD."
              >
                <Input
                  id="business-currency"
                  name="currency"
                  type="text"
                  maxLength={3}
                  defaultValue={business?.currency ?? "USD"}
                  required
                />
              </Field>
              <Field label="Contact email (optional)" htmlFor="contact-email">
                <Input
                  id="contact-email"
                  name="contactEmail"
                  type="email"
                  defaultValue={business?.contact.email ?? ""}
                />
              </Field>
              <Field label="Contact phone (optional)" htmlFor="contact-phone">
                <Input
                  id="contact-phone"
                  name="contactPhone"
                  type="tel"
                  defaultValue={business?.contact.phone ?? ""}
                />
              </Field>
              <Field label="Website (optional)" htmlFor="contact-website">
                <Input
                  id="contact-website"
                  name="contactWebsite"
                  type="url"
                  defaultValue={business?.contact.website ?? ""}
                />
              </Field>
            </CardContent>
            <CardFooter>
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save business profile"}
              </Button>
            </CardFooter>
          </form>
        </Card>
      </section>

      <section aria-labelledby="locations-heading">
        <Card>
          <CardHeader>
            <CardTitle id="locations-heading">Locations</CardTitle>
            <CardDescription>
              Branches published on the public website. Hours, contacts and departments are managed
              per location.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {locations.length === 0 ? (
              <p className="my-0 text-sm text-muted-foreground">No locations recorded yet.</p>
            ) : (
              <ul className="m-0 grid list-none gap-3 p-0">
                {locations.map((location) => (
                  <li
                    key={location.id}
                    className="rounded-lg border border-border bg-background/40 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="m-0 text-base font-semibold">
                          {location.name}{" "}
                          <span className="font-normal text-muted-foreground">
                            ({location.zone})
                          </span>
                        </h3>
                        <p className="my-1 text-sm text-muted-foreground">
                          {location.address.line1}, {location.address.city}
                          {location.address.region ? `, ${location.address.region}` : ""}
                        </p>
                      </div>
                      <Badge variant={location.active ? "success" : "warning"}>
                        {location.active ? "active" : "archived"}
                      </Badge>
                    </div>
                    {location.address.directions ? (
                      <p className="my-1 text-sm">Directions: {location.address.directions}</p>
                    ) : null}
                    <p className="my-1 text-sm">
                      Effective contact: {formatContact(location.effectiveContact)}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setSelectedId(location.id)}
                      >
                        Edit hours
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void archiveLocation(location)}
                      >
                        {location.active ? "Archive location" : "Re-enable location"}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className="border-t border-border pt-4">
              <h3 className="m-0 text-base font-semibold">Add a location</h3>
              <form className="m-0 mt-3 grid gap-4" onSubmit={createLocation} aria-busy={busy}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Location name" htmlFor="location-name" required>
                    <Input id="location-name" name="name" type="text" required />
                  </Field>
                  <Field label="Named time zone (IANA)" htmlFor="location-zone" required>
                    <Input id="location-zone" name="zone" type="text" defaultValue="UTC" required />
                  </Field>
                  <Field label="Address line 1" htmlFor="location-line1" required>
                    <Input id="location-line1" name="line1" type="text" required />
                  </Field>
                  <Field label="Address line 2 (optional)" htmlFor="location-line2">
                    <Input id="location-line2" name="line2" type="text" />
                  </Field>
                  <Field label="City" htmlFor="location-city" required>
                    <Input id="location-city" name="city" type="text" required />
                  </Field>
                  <Field label="Region (optional)" htmlFor="location-region">
                    <Input id="location-region" name="region" type="text" />
                  </Field>
                  <Field label="Postal code (optional)" htmlFor="location-postal">
                    <Input id="location-postal" name="postalCode" type="text" />
                  </Field>
                  <Field label="Country (optional)" htmlFor="location-country">
                    <Input id="location-country" name="country" type="text" />
                  </Field>
                </div>
                <Field label="Directions (optional)" htmlFor="location-directions">
                  <Input id="location-directions" name="directions" type="text" />
                </Field>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Contact email override (optional)" htmlFor="location-contact-email">
                    <Input id="location-contact-email" name="contactEmail" type="email" />
                  </Field>
                  <Field label="Contact phone override (optional)" htmlFor="location-contact-phone">
                    <Input id="location-contact-phone" name="contactPhone" type="tel" />
                  </Field>
                  <Field label="Website override (optional)" htmlFor="location-contact-website">
                    <Input id="location-contact-website" name="contactWebsite" type="url" />
                  </Field>
                </div>
                <div>
                  <Button type="submit" disabled={busy}>
                    {busy ? "Creating…" : "Create location"}
                  </Button>
                </div>
              </form>
            </div>
          </CardContent>
        </Card>
      </section>

      {selected ? (
        <section aria-labelledby="location-contact-heading">
          <Card>
            <CardHeader>
              <CardTitle id="location-contact-heading">
                Contact and departments for {selected.name}
              </CardTitle>
              <CardDescription>
                Location contact overrides inherit from the business profile when blank.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {!selected.active ? (
                <Alert variant="warning">
                  <AlertTitle>Location archived</AlertTitle>
                  <AlertDescription>
                    This location is archived. Historical contact overrides and departments remain
                    readable; re-enable the location to edit them.
                  </AlertDescription>
                </Alert>
              ) : null}

              <div className="space-y-3">
                <h3 className="m-0 text-base font-semibold">Location contact overrides</h3>
                <p className="my-0 text-sm text-muted-foreground">
                  Leave a channel blank to inherit the business contact. Effective contact:{" "}
                  {formatContact(selected.effectiveContact)}
                </p>
                <form className="m-0 grid gap-4" onSubmit={saveLocationContact} aria-busy={busy}>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Location override email (optional)" htmlFor="override-email">
                      <Input
                        id="override-email"
                        type="email"
                        value={locationContact.email}
                        disabled={!selected.active}
                        onChange={(event) =>
                          setLocationContact((current) => ({
                            ...current,
                            email: event.target.value,
                          }))
                        }
                      />
                    </Field>
                    <Field label="Location override phone (optional)" htmlFor="override-phone">
                      <Input
                        id="override-phone"
                        type="tel"
                        value={locationContact.phone}
                        disabled={!selected.active}
                        onChange={(event) =>
                          setLocationContact((current) => ({
                            ...current,
                            phone: event.target.value,
                          }))
                        }
                      />
                    </Field>
                    <Field label="Location override website (optional)" htmlFor="override-website">
                      <Input
                        id="override-website"
                        type="url"
                        value={locationContact.website}
                        disabled={!selected.active}
                        onChange={(event) =>
                          setLocationContact((current) => ({
                            ...current,
                            website: event.target.value,
                          }))
                        }
                      />
                    </Field>
                  </div>
                  <div>
                    <Button type="submit" disabled={busy || !selected.active}>
                      Save location contact overrides
                    </Button>
                  </div>
                </form>
              </div>

              <div className="space-y-3 border-t border-border pt-4">
                <h3 className="m-0 text-base font-semibold">Departments</h3>
                {departments.length === 0 ? (
                  <p className="my-0 text-sm text-muted-foreground">
                    No departments recorded for this location.
                  </p>
                ) : null}
                <ul className="m-0 grid list-none gap-3 p-0">
                  {departments.map((department) => (
                    <li
                      key={department.id}
                      className="rounded-lg border border-border bg-background/40 p-4"
                    >
                      <strong>{department.name}</strong> · effective contact:{" "}
                      {formatContact(department.effectiveContact)}
                      <div className="text-sm text-muted-foreground">
                        Override channels: {formatContact(department.contact)}
                      </div>
                      {selected.active ? (
                        <div className="mt-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              setEditingDepartment({
                                id: department.id,
                                name: department.name,
                                email: department.contact.email ?? "",
                                phone: department.contact.phone ?? "",
                                website: department.contact.website ?? "",
                              })
                            }
                          >
                            Edit department
                          </Button>
                        </div>
                      ) : null}
                      {editingDepartment?.id === department.id ? (
                        <form
                          className="m-0 mt-3 grid gap-4 border-t border-border pt-3"
                          onSubmit={saveDepartmentEdit}
                          aria-busy={busy}
                        >
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                              label="Department name"
                              htmlFor={`edit-department-name-${department.id}`}
                              required
                            >
                              <Input
                                id={`edit-department-name-${department.id}`}
                                type="text"
                                value={editingDepartment.name}
                                onChange={(event) =>
                                  setEditingDepartment((current) =>
                                    current ? { ...current, name: event.target.value } : current,
                                  )
                                }
                                required
                              />
                            </Field>
                            <Field
                              label="Override email (optional)"
                              htmlFor={`edit-department-email-${department.id}`}
                            >
                              <Input
                                id={`edit-department-email-${department.id}`}
                                type="email"
                                value={editingDepartment.email}
                                onChange={(event) =>
                                  setEditingDepartment((current) =>
                                    current ? { ...current, email: event.target.value } : current,
                                  )
                                }
                              />
                            </Field>
                            <Field
                              label="Override phone (optional)"
                              htmlFor={`edit-department-phone-${department.id}`}
                            >
                              <Input
                                id={`edit-department-phone-${department.id}`}
                                type="tel"
                                value={editingDepartment.phone}
                                onChange={(event) =>
                                  setEditingDepartment((current) =>
                                    current ? { ...current, phone: event.target.value } : current,
                                  )
                                }
                              />
                            </Field>
                            <Field
                              label="Override website (optional)"
                              htmlFor={`edit-department-website-${department.id}`}
                            >
                              <Input
                                id={`edit-department-website-${department.id}`}
                                type="url"
                                value={editingDepartment.website}
                                onChange={(event) =>
                                  setEditingDepartment((current) =>
                                    current ? { ...current, website: event.target.value } : current,
                                  )
                                }
                              />
                            </Field>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button type="submit" disabled={busy}>
                              Save department
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setEditingDepartment(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </form>
                      ) : null}
                    </li>
                  ))}
                </ul>

                {selected.active ? (
                  <form
                    className="m-0 grid gap-4 border-t border-border pt-4"
                    onSubmit={addDepartment}
                    aria-busy={busy}
                  >
                    <h4 className="my-0 text-sm font-semibold">Add a department</h4>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Department name" htmlFor="new-department-name" required>
                        <Input
                          id="new-department-name"
                          type="text"
                          value={newDepartment.name}
                          onChange={(event) =>
                            setNewDepartment((current) => ({
                              ...current,
                              name: event.target.value,
                            }))
                          }
                          required
                        />
                      </Field>
                      <Field label="Override email (optional)" htmlFor="new-department-email">
                        <Input
                          id="new-department-email"
                          type="email"
                          value={newDepartment.email}
                          onChange={(event) =>
                            setNewDepartment((current) => ({
                              ...current,
                              email: event.target.value,
                            }))
                          }
                        />
                      </Field>
                      <Field label="Override phone (optional)" htmlFor="new-department-phone">
                        <Input
                          id="new-department-phone"
                          type="tel"
                          value={newDepartment.phone}
                          onChange={(event) =>
                            setNewDepartment((current) => ({
                              ...current,
                              phone: event.target.value,
                            }))
                          }
                        />
                      </Field>
                      <Field label="Override website (optional)" htmlFor="new-department-website">
                        <Input
                          id="new-department-website"
                          type="url"
                          value={newDepartment.website}
                          onChange={(event) =>
                            setNewDepartment((current) => ({
                              ...current,
                              website: event.target.value,
                            }))
                          }
                        />
                      </Field>
                    </div>
                    <div>
                      <Button type="submit" disabled={busy}>
                        Add department
                      </Button>
                    </div>
                  </form>
                ) : null}
              </div>
            </CardContent>
          </Card>
        </section>
      ) : null}

      {selected ? (
        <section aria-labelledby="hours-heading">
          <Card>
            <CardHeader>
              <CardTitle id="hours-heading">Hours for {selected.name}</CardTitle>
              <CardDescription>
                Use 24-hour HH:MM intervals separated by commas (for example 09:00-12:00,
                13:00-17:00). An end before the start crosses midnight and renders on both local
                dates. Leave a day blank when closed.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <form className="m-0 grid gap-4" onSubmit={saveHours} aria-busy={busy}>
                <Field label="Time zone (IANA)" htmlFor="hours-zone" required>
                  <Input
                    id="hours-zone"
                    type="text"
                    value={zone}
                    onChange={(event) => setZone(event.target.value)}
                    required
                  />
                </Field>

                <div className="rounded-lg border border-border bg-background/40 p-3">
                  <p className="my-0 mb-2 text-sm font-medium">Copy hours between days</p>
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label="Copy day" htmlFor="copy-from" className="min-w-40 flex-1">
                      <NativeSelect
                        id="copy-from"
                        value={copyFrom}
                        onChange={(event) => setCopyFrom(Number(event.target.value))}
                      >
                        {WEEKDAYS.map((label, index) => (
                          <option key={label} value={index}>
                            {label}
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                    <Field label="Copy to day" htmlFor="copy-to" className="min-w-40 flex-1">
                      <NativeSelect
                        id="copy-to"
                        value={copyTo}
                        onChange={(event) => setCopyTo(Number(event.target.value))}
                      >
                        {WEEKDAYS.map((label, index) => (
                          <option key={label} value={index}>
                            {label}
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setWeekText((current) =>
                          current.map((value, index) =>
                            index === copyTo ? (current[copyFrom] ?? "") : value,
                          ),
                        )
                      }
                    >
                      Copy day hours
                    </Button>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  {WEEKDAYS.map((label, index) => (
                    <Field key={label} label={label} htmlFor={`week-${index}`}>
                      <Input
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
                    </Field>
                  ))}
                </div>

                <div className="space-y-3 border-t border-border pt-4">
                  <h3 className="m-0 text-base font-semibold">Holiday and date exceptions</h3>
                  <p className="my-0 text-sm text-muted-foreground">
                    An exception replaces that date&apos;s weekly hours. Leave intervals empty to
                    close the date.
                  </p>
                  <div className="grid gap-3">
                    {exceptions.map((row, index) => (
                      <div
                        key={row.id}
                        className="grid gap-3 rounded-lg border border-border bg-background/40 p-3 sm:grid-cols-[auto_1fr_1fr_auto] sm:items-end"
                      >
                        <Field
                          label={`Exception date ${index + 1}`}
                          htmlFor={`exception-day-${row.id}`}
                        >
                          <Input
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
                        </Field>
                        <Field
                          label="Intervals (empty = closed)"
                          htmlFor={`exception-text-${row.id}`}
                        >
                          <Input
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
                        </Field>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            setExceptions((current) =>
                              current.filter((candidate) => candidate.id !== row.id),
                            )
                          }
                        >
                          Remove exception
                        </Button>
                      </div>
                    ))}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setExceptions((current) => [
                        ...current,
                        { id: crypto.randomUUID(), day: "", text: "" },
                      ])
                    }
                  >
                    Add date exception
                  </Button>
                </div>

                <div>
                  <Button type="submit" disabled={busy}>
                    {busy ? "Saving…" : "Save weekly hours"}
                  </Button>
                </div>
              </form>

              <div className="space-y-3 border-t border-border pt-4">
                <h3 className="m-0 text-base font-semibold">Public preview</h3>
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="Preview date" htmlFor="preview-date" className="min-w-40 flex-1">
                    <Input
                      id="preview-date"
                      type="date"
                      value={previewDate}
                      onChange={(event) => setPreviewDate(event.target.value)}
                    />
                  </Field>
                  <Field label="Preview time" htmlFor="preview-time" className="min-w-32 flex-1">
                    <Input
                      id="preview-time"
                      type="time"
                      value={previewTime}
                      onChange={(event) => setPreviewTime(event.target.value)}
                    />
                  </Field>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void runPreview()}
                  >
                    Public preview
                  </Button>
                </div>
                {preview ? (
                  <div
                    aria-live="polite"
                    className="rounded-lg border border-border bg-background/40 p-4 text-sm"
                  >
                    <p className="my-0">
                      <strong>{preview.status}</strong> · {preview.reason} · {preview.date}{" "}
                      {preview.time} ({preview.zone})
                    </p>
                    <p className="my-1">
                      Intervals:{" "}
                      {preview.intervals.length > 0
                        ? preview.intervals
                            .map((interval) => `${interval.start}–${interval.end}`)
                            .join(", ")
                        : preview.status === "not_configured"
                          ? "Hours have not been configured for this location."
                          : "Closed"}
                    </p>
                    {preview.exceptionApplied ? (
                      <p className="my-0">Date exception applied.</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>
        </section>
      ) : null}
    </div>
  );
}
