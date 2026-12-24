"use client";

import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { LinkButton } from "@/ui/link-button";
import { PageHeader } from "@/ui/page-header";
import { StatusMessage } from "@/ui/status-message";

interface Appointment {
  id: string;
  serviceId: string;
  serviceTitle: string;
  locationId: string;
  locationName: string;
  zone: string;
  start: number;
  end: number;
  status: string;
  policy: {
    cancellation: string;
    reschedule: string;
    policy: { cancellation: string; reschedule: string; lateFeeMinor: number };
  };
  allocations: Array<{ resourceName: string; resourceKind: string; status: string }>;
  upcoming: boolean;
  canMove: boolean;
  canCancel: boolean;
  cancellationConsequences: string;
  history: Array<{ id: string; seq: number; action: string; createdAt: number }>;
  revision: number;
}
interface MoveSlot {
  start: number;
  end: number;
}
interface Profile {
  linkId: string;
  contactId: string;
  display: string;
  email: string | null;
  phone: string | null;
  pendingCorrection: {
    id: string;
    state: string;
    fields: string[];
    expiresAt: number;
  } | null;
}

async function errorInfo(
  response: Response,
  fallback: string,
): Promise<{ code: string; message: string }> {
  try {
    const body = (await response.json()) as { code?: unknown; message?: unknown };
    return {
      code: typeof body.code === "string" ? body.code : "",
      message:
        typeof body.message === "string" && body.message.length > 0 ? body.message : fallback,
    };
  } catch {
    return { code: "", message: fallback };
  }
}

function formatInZone(epoch: number, zone: string): string {
  try {
    return new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: zone,
    }).format(new Date(epoch));
  } catch {
    return new Date(epoch).toLocaleString();
  }
}

export default function PortalPage() {
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [accessState, setAccessState] = useState<"idle" | "ok" | "required" | "reauth">("idle");
  const [accessMessage, setAccessMessage] = useState("");
  const [items, setItems] = useState<Appointment[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [actionToken, setActionToken] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [moveDates, setMoveDates] = useState<Record<string, string>>({});
  const [moveSlots, setMoveSlots] = useState<Record<string, MoveSlot[]>>({});
  const [cancelReasons, setCancelReasons] = useState<Record<string, string>>({});
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileForm, setProfileForm] = useState({ display: "", email: "", phone: "" });
  const [profileMessage, setProfileMessage] = useState("");
  const [profileError, setProfileError] = useState("");
  const [correctionId, setCorrectionId] = useState("");
  const [correctionToken, setCorrectionToken] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);

  const loadProfile = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/portal/profile", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json()) as { profile: Profile };
      setProfile(data.profile);
      setProfileForm({
        display: data.profile.display,
        email: data.profile.email ?? "",
        phone: data.profile.phone ?? "",
      });
    } catch {
      setProfileError("Profile could not be loaded.");
    }
  }, []);

  const load = useCallback(async (cursor?: string) => {
    try {
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const response = await fetch(`/api/v1/portal/appointments${query}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (response.status === 401 || response.status === 403) {
        const info = await errorInfo(
          response,
          "Sign in and verify your contact to view appointments.",
        );
        if (info.code === "UNAUTHENTICATED") {
          setSignedIn(false);
          return;
        }
        if (info.code === "PORTAL_LINK_REQUIRED") {
          setAccessState("required");
        } else if (
          info.code === "PORTAL_LINK_REVOKED" ||
          info.code === "PORTAL_REVERIFICATION_REQUIRED" ||
          info.code === "FORBIDDEN"
        ) {
          setAccessState("reauth");
        }
        setAccessMessage(info.message);
        return;
      }
      if (!response.ok) {
        const info = await errorInfo(response, "Appointments could not be loaded.");
        setError(info.message);
        return;
      }
      const data = (await response.json()) as { items: Appointment[]; next: string | null };
      setItems((current) => (cursor ? [...current, ...data.items] : data.items));
      setNext(data.next);
      setAccessState("ok");
      setAccessMessage("");
      setError("");
    } catch {
      setError("Appointments could not be loaded. Retry keeps your session.");
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const queryCorrection = params.get("correction") ?? "";
    const queryToken = params.get("token") ?? "";
    if (queryCorrection && queryToken) {
      setCorrectionId(queryCorrection);
      setCorrectionToken(queryToken);
    }
    let cancelled = false;
    async function init() {
      try {
        const response = await fetch("/api/auth/get-session", { credentials: "same-origin" });
        const session = (await response.json().catch(() => null)) as { user?: unknown } | null;
        if (!session?.user) {
          if (!cancelled) setSignedIn(false);
          return;
        }
        if (!cancelled) setSignedIn(true);
        if (!cancelled) await load();
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  useEffect(() => {
    if (accessState === "ok") void loadProfile();
  }, [accessState, loadProfile]);

  async function requestProfileCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !profile) return;
    setBusy(true);
    setProfileError("");
    setProfileMessage("");
    try {
      const changes: Record<string, string> = {};
      if (profileForm.display.trim() && profileForm.display.trim() !== profile.display) {
        changes.display = profileForm.display.trim();
      }
      if (profileForm.email.trim() && profileForm.email.trim() !== (profile.email ?? "")) {
        changes.email = profileForm.email.trim();
      }
      if (profileForm.phone.trim() && profileForm.phone.trim() !== (profile.phone ?? "")) {
        changes.phone = profileForm.phone.trim();
      }
      if (Object.keys(changes).length === 0) {
        setProfileError("Change at least one profile field before requesting verification.");
        return;
      }
      const response = await fetch("/api/v1/portal/profile/corrections", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      });
      if (!response.ok) {
        const info = await errorInfo(response, "Profile correction could not be requested.");
        setProfileError(info.message);
        return;
      }
      const data = (await response.json()) as {
        correction: { id: string; expiresAt: number };
        sentTo: string;
      };
      setProfileMessage(
        `Verification link sent to ${data.sentTo}. Nothing changes until it is verified and it expires at ${new Date(data.correction.expiresAt).toLocaleTimeString()}.`,
      );
      await loadProfile();
    } catch {
      setProfileError("Profile correction could not be requested.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyProfileCorrection() {
    if (verifyBusy || !correctionId || !correctionToken) return;
    setVerifyBusy(true);
    setProfileError("");
    setProfileMessage("");
    try {
      const response = await fetch(
        `/api/v1/portal/profile/corrections/${encodeURIComponent(correctionId)}/verify`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: correctionToken }),
        },
      );
      if (!response.ok) {
        const info = await errorInfo(
          response,
          "Profile correction could not be verified. Sign in and request a fresh change.",
        );
        setProfileError(
          [
            "UNAUTHENTICATED",
            "PORTAL_PROFILE_CORRECTION_EXPIRED",
            "PORTAL_PROFILE_CORRECTION_USED",
          ].includes(info.code)
            ? `${info.message} Use safe sign-in and request a fresh profile verification link.`
            : info.message,
        );
        return;
      }
      const data = (await response.json()) as { profile: Profile };
      setProfile(data.profile);
      setCorrectionId("");
      setCorrectionToken("");
      setProfileMessage(
        "Profile correction verified and applied. Your sign-in email matches the verified contact.",
      );
      await loadProfile();
      await load();
    } catch {
      setProfileError("Profile correction could not be verified.");
    } finally {
      setVerifyBusy(false);
    }
  }

  async function claimLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !actionToken.trim()) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/portal/links/claim", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actionToken: actionToken.trim() }),
      });
      if (!response.ok) {
        const info = await errorInfo(response, "The action link could not be claimed.");
        setError(
          [
            "PORTAL_GRANT_USED",
            "PORTAL_GRANT_EXPIRED",
            "PORTAL_GRANT_REVOKED",
            "PORTAL_GRANT_INVALID",
          ].includes(info.code)
            ? `${info.message} Use safe sign-in or request a fresh action link.`
            : info.message,
        );
        return;
      }
      setActionToken("");
      setMessage("Contact verified. Your appointments are now available.");
      await load();
    } catch {
      setError("The action link could not be claimed.");
    } finally {
      setBusy(false);
    }
  }

  async function findMoves(appointment: Appointment) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const date =
        moveDates[appointment.id] ?? new Date(appointment.start).toISOString().slice(0, 10);
      setMoveDates((current) => ({ ...current, [appointment.id]: date }));
      const response = await fetch(
        `/api/v1/portal/appointments/${encodeURIComponent(appointment.id)}/moves?date=${encodeURIComponent(date)}&stepMin=30`,
        { credentials: "same-origin", cache: "no-store" },
      );
      if (!response.ok) {
        const info = await errorInfo(response, "Available moves could not be loaded.");
        setError(info.message);
        return;
      }
      const data = (await response.json()) as { slots: MoveSlot[] };
      setMoveSlots((current) => ({ ...current, [appointment.id]: data.slots }));
      setMessage(
        data.slots.length > 0
          ? `${data.slots.length} available move time(s) on ${date}.`
          : `No available move times on ${date}.`,
      );
    } catch {
      setError("Available moves could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function moveAppointment(appointment: Appointment, start: number) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/portal/appointments/${encodeURIComponent(appointment.id)}/move`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ start, reason: "Customer portal reschedule" }),
        },
      );
      if (!response.ok) {
        const info = await errorInfo(
          response,
          "Move failed; your original appointment is unchanged.",
        );
        setError(info.message);
        return;
      }
      setMessage("Appointment moved; your itinerary and the staff calendar now match.");
      setMoveSlots((current) => ({ ...current, [appointment.id]: [] }));
      await load();
    } catch {
      setError("Move failed; your original appointment is unchanged.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelAppointment(appointment: Appointment) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const reason = cancelReasons[appointment.id]?.trim();
      const response = await fetch(
        `/api/v1/portal/appointments/${encodeURIComponent(appointment.id)}/cancel`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(reason ? { reason } : {}),
        },
      );
      if (!response.ok) {
        const info = await errorInfo(response, "Cancellation could not be completed.");
        setError(info.message);
        return;
      }
      setMessage("Appointment cancelled and the slot released immediately.");
      await load();
    } catch {
      setError("Cancellation could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          title="Customer portal"
          description="Your appointments, profile, documents, quotes and receipts in one private area."
        />
        <Card>
          <CardContent className="space-y-2 p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading portal…
            </p>
            <p className="my-0 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Link
                href="/portal/documents"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                Documents
              </Link>
              <Link
                href="/portal/quotes"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                Quotes
              </Link>
              <Link
                href="/portal/orders"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                Orders
              </Link>
              <Link
                href="/portal/invoices"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                Invoices
              </Link>
              <Link
                href="/portal/memberships"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                Memberships
              </Link>
              <Link
                href="/referrals"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                Share referrals
              </Link>
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!signedIn) {
    return (
      <div className="mx-auto max-w-2xl space-y-6">
        <PageHeader
          title="Customer portal"
          description="Sign in to view and manage only your own appointments and records."
        />
        <Alert variant="destructive">
          <AlertTitle>Sign in required</AlertTitle>
          <AlertDescription>
            Sign in to view and manage only your own appointments.
          </AlertDescription>
        </Alert>
        <div className="flex flex-wrap gap-2">
          <LinkButton href="/sign-in">Sign in</LinkButton>
          <LinkButton href="/" variant="outline">
            Back to home
          </LinkButton>
        </div>
      </div>
    );
  }

  const upcoming = items.filter((item) => item.upcoming);
  const nextVisit = upcoming[0] ?? null;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Customer portal"
        description="Only your linked contact's appointments are shown. Profile edits, shared files, receipts and public progress are handled separately; internal staff notes are never shown here."
        actions={
          <>
            <LinkButton href="/book">Book an appointment</LinkButton>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Back to home
            </Link>
          </>
        }
      />

      <nav aria-label="Customer record shortcuts" className="flex flex-wrap gap-x-4">
        <Link
          href="/portal/documents"
          className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
        >
          Documents
        </Link>
        <Link
          href="/portal/quotes"
          className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
        >
          Quotes
        </Link>
        <Link
          href="/portal/orders"
          className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
        >
          Orders
        </Link>
        <Link
          href="/portal/invoices"
          className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
        >
          Invoices
        </Link>
        <Link
          href="/portal/memberships"
          className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
        >
          Memberships
        </Link>
        <Link
          href="/referrals"
          className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
        >
          Share referrals
        </Link>
        <Link
          href="/account"
          className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
        >
          Account and devices
        </Link>
      </nav>

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Portal action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <StatusMessage tone="success" title="Portal updated">
          {message}
        </StatusMessage>
      ) : null}
      {accessState === "reauth" || !signedIn ? (
        <Alert variant="warning">
          <AlertTitle>Access needs reauthentication</AlertTitle>
          <AlertDescription>
            Access needs reauthentication: {accessMessage || "Sign in again."}{" "}
            <Link href="/sign-in" className="underline underline-offset-4">
              Sign in again
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}
      {accessState === "required" ? (
        <Alert variant="info">
          <AlertTitle>Verify your contact</AlertTitle>
          <AlertDescription>
            {accessMessage || "Link a verified contact to view appointments."} Use the action token
            provided by the business below.
          </AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Verify a portal action link</CardTitle>
          <CardDescription>
            Use the single-use action token provided by the business to link your contact.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="m-0 grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
            onSubmit={claimLink}
          >
            <Field label="Action token" htmlFor="portal-token" required>
              <Input
                id="portal-token"
                value={actionToken}
                onChange={(event) => setActionToken(event.target.value)}
                required
              />
            </Field>
            <Button type="submit" disabled={busy}>
              {busy ? "Verifying…" : "Verify and link contact"}
            </Button>
          </form>
          <p className="my-2 text-sm text-muted-foreground">
            Action links are single-purpose, expire, and cannot be reused. If a link expired or was
            revoked,{" "}
            <Link href="/sign-in" className="underline underline-offset-4">
              sign in safely
            </Link>{" "}
            and request a fresh link.
          </p>
        </CardContent>
      </Card>

      {accessState === "ok" ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Verified profile</CardTitle>
              <CardDescription>
                Corrections are requests only until verified through the single-use email link. An
                unconfirmed email change never changes this contact or transfers appointment access.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {profile ? (
                <>
                  <p className="my-0 text-sm">
                    Contact {profile.contactId} · current display {profile.display} · email{" "}
                    {profile.email ?? "none"} · phone {profile.phone ?? "none"}
                  </p>
                  {profile.pendingCorrection ? (
                    <Alert variant="warning">
                      <AlertTitle>Pending correction</AlertTitle>
                      <AlertDescription>
                        Pending correction {profile.pendingCorrection.id} for fields{" "}
                        {profile.pendingCorrection.fields.join(", ")}, expires{" "}
                        {new Date(profile.pendingCorrection.expiresAt).toLocaleString()}. Not
                        applied until verified.
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  <form
                    className="m-0 grid gap-4 sm:grid-cols-3"
                    onSubmit={requestProfileCorrection}
                  >
                    <Field label="Display name" htmlFor="profile-display">
                      <Input
                        id="profile-display"
                        value={profileForm.display}
                        onChange={(event) =>
                          setProfileForm({ ...profileForm, display: event.target.value })
                        }
                      />
                    </Field>
                    <Field label="Email" htmlFor="profile-email">
                      <Input
                        id="profile-email"
                        type="email"
                        value={profileForm.email}
                        onChange={(event) =>
                          setProfileForm({ ...profileForm, email: event.target.value })
                        }
                      />
                    </Field>
                    <Field label="Phone" htmlFor="profile-phone">
                      <Input
                        id="profile-phone"
                        type="tel"
                        value={profileForm.phone}
                        onChange={(event) =>
                          setProfileForm({ ...profileForm, phone: event.target.value })
                        }
                      />
                    </Field>
                    <div className="sm:col-span-3">
                      <Button type="submit" disabled={busy}>
                        Request verified profile correction
                      </Button>
                    </div>
                  </form>
                </>
              ) : (
                <p className="my-0 text-sm text-muted-foreground">Profile is loading…</p>
              )}
              {profileError ? (
                <Alert variant="destructive">
                  <AlertTitle>Profile action failed</AlertTitle>
                  <AlertDescription>{profileError}</AlertDescription>
                </Alert>
              ) : null}
              {profileMessage ? (
                <StatusMessage tone="success" title="Profile verification">
                  {profileMessage}
                </StatusMessage>
              ) : null}
            </CardContent>
          </Card>

          {correctionId && correctionToken ? (
            <Card>
              <CardHeader>
                <CardTitle>Verify profile correction</CardTitle>
                <CardDescription>
                  A verification link was opened for correction {correctionId}. Confirm while signed
                  in; the link works once.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  type="button"
                  disabled={verifyBusy}
                  onClick={() => void verifyProfileCorrection()}
                >
                  {verifyBusy ? "Verifying…" : "Verify profile correction"}
                </Button>
              </CardContent>
            </Card>
          ) : null}

          <section aria-labelledby="next-visit-heading">
            <Card>
              <CardHeader>
                <CardTitle id="next-visit-heading">Next visit</CardTitle>
              </CardHeader>
              <CardContent>
                {nextVisit ? (
                  <p className="my-0 text-sm">
                    {nextVisit.serviceTitle} at {nextVisit.locationName} on{" "}
                    {formatInZone(nextVisit.start, nextVisit.zone)} ({nextVisit.zone}) · policy:{" "}
                    {nextVisit.policy.policy.cancellation}
                  </p>
                ) : (
                  <p className="my-0 text-sm text-muted-foreground">
                    No upcoming visits. Your past appointments remain available below.
                  </p>
                )}
              </CardContent>
            </Card>
          </section>

          {items.length === 0 ? (
            <EmptyState
              title="No appointments"
              description="No appointments are linked to this contact yet."
            />
          ) : (
            <ul className="m-0 grid list-none gap-4 p-0">
              {items.map((item) => (
                <li key={item.id}>
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">
                        {item.serviceTitle} · {formatInZone(item.start, item.zone)} –{" "}
                        {formatInZone(item.end, item.zone)} ({item.zone})
                      </CardTitle>
                      <CardDescription>
                        {item.locationName} · {item.status} · revision {item.revision}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      <p className="my-0">
                        Cancellation: {item.policy.policy.cancellation} Reschedule:{" "}
                        {item.policy.policy.reschedule} Late fee:{" "}
                        {item.policy.policy.lateFeeMinor === 0
                          ? "none"
                          : `${item.policy.policy.lateFeeMinor} minor units`}
                      </p>
                      <p className="my-0">Consequences: {item.cancellationConsequences}</p>
                      <p className="my-0">
                        Resources:{" "}
                        {item.allocations
                          .filter((allocation) => allocation.status !== "released")
                          .map(
                            (allocation) => `${allocation.resourceKind}:${allocation.resourceName}`,
                          )
                          .join(", ") || "released"}
                      </p>
                      <div>
                        <h4 className="my-1 text-sm font-semibold">History</h4>
                        <ol className="m-0 grid list-decimal gap-1 pl-5 text-xs">
                          {item.history.map((entry) => (
                            <li key={entry.id}>
                              #{entry.seq} {entry.action} at{" "}
                              {formatInZone(entry.createdAt, item.zone)}
                            </li>
                          ))}
                        </ol>
                      </div>

                      {item.canMove ? (
                        <div className="space-y-3 rounded-lg border border-border bg-background/40 p-3">
                          <Field label="Move date" htmlFor={`move-date-${item.id}`}>
                            <Input
                              id={`move-date-${item.id}`}
                              type="date"
                              value={
                                moveDates[item.id] ??
                                new Date(item.start).toISOString().slice(0, 10)
                              }
                              onChange={(event) =>
                                setMoveDates((current) => ({
                                  ...current,
                                  [item.id]: event.target.value,
                                }))
                              }
                            />
                          </Field>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void findMoves(item)}
                          >
                            Show available moves
                          </Button>
                          {(moveSlots[item.id] ?? []).length > 0 ? (
                            <div className="flex flex-wrap gap-2">
                              {(moveSlots[item.id] ?? []).map((slot) => (
                                <Button
                                  key={slot.start}
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="min-h-11 sm:min-h-9"
                                  disabled={busy}
                                  onClick={() => void moveAppointment(item, slot.start)}
                                >
                                  Move to {formatInZone(slot.start, item.zone)}
                                </Button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {item.canCancel ? (
                        <div className="space-y-3 rounded-lg border border-border bg-background/40 p-3">
                          <Field label="Cancellation reason" htmlFor={`cancel-reason-${item.id}`}>
                            <Input
                              id={`cancel-reason-${item.id}`}
                              value={cancelReasons[item.id] ?? ""}
                              onChange={(event) =>
                                setCancelReasons((current) => ({
                                  ...current,
                                  [item.id]: event.target.value,
                                }))
                              }
                            />
                          </Field>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void cancelAppointment(item)}
                          >
                            Cancel appointment
                          </Button>
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}

          {next ? (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void load(next)}>
              {busy ? "Loading…" : "Load more appointments"}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
