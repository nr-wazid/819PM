"use client";

import { LogOut, MonitorSmartphone, ShieldAlert, UserRound } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { PageHeader } from "@/ui/page-header";
import { Skeleton } from "@/ui/skeleton";
import { Stat } from "@/ui/stat";

interface SessionItem {
  id: string;
  token: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

interface SessionResponse {
  session: SessionItem;
  user: { id: string; email: string; name: string };
}

interface SessionWarningItem {
  id: string;
  kind: string;
  message: string;
  alertId: string | null;
  createdAt: number;
  acknowledgedAt: number | null;
}

interface InstallationSummary {
  installation: {
    id: string;
    environmentClass: string;
    operatingState: string;
    schemaLevel: number;
    revision: number;
  };
  policyRevision: number;
}

const SHORTCUTS: ReadonlyArray<{ readonly label: string; readonly href: string }> = [
  { label: "Manage two-factor authentication", href: "/account/mfa" },
  { label: "Manage roles and access", href: "/admin/roles" },
  { label: "Business profile and hours", href: "/admin/business" },
  { label: "Localization and translations", href: "/admin/localization" },
  { label: "Media library", href: "/admin/media" },
  { label: "Brand management", href: "/admin/brand" },
  { label: "CMS collections", href: "/admin/cms" },
  { label: "Studio designs", href: "/admin/studio" },
  { label: "Navigation menus", href: "/admin/navigation" },
  { label: "Website releases", href: "/admin/site" },
  { label: "SEO metadata", href: "/admin/seo" },
  { label: "Search", href: "/search" },
  { label: "Maintenance status", href: "/maintenance" },
  { label: "Security alerts", href: "/admin/security" },
  { label: "Developer tools", href: "/admin/developer" },
  { label: "CRM contacts", href: "/admin/crm" },
  { label: "Tasks", href: "/admin/tasks" },
  { label: "Bookings", href: "/admin/bookings" },
  { label: "Documents", href: "/admin/documents" },
  { label: "Quotes", href: "/admin/quotes" },
  { label: "Orders", href: "/admin/orders" },
  { label: "Payments", href: "/admin/payments" },
  { label: "Invoices", href: "/admin/invoices" },
  { label: "Gift cards", href: "/admin/gift-cards" },
  { label: "Loyalty", href: "/admin/loyalty" },
  { label: "Referrals", href: "/admin/referrals" },
  { label: "Memberships", href: "/admin/memberships" },
  { label: "Queue", href: "/admin/queue" },
  { label: "Self check-in", href: "/check-in" },
  { label: "Portal links", href: "/admin/portal" },
  { label: "Customer portal", href: "/portal" },
  { label: "Forms", href: "/admin/forms" },
  { label: "Interactive questionnaires", href: "/admin/interactive" },
  { label: "Resources and roster", href: "/admin/resources" },
  { label: "Tracking links", href: "/admin/links" },
  { label: "Backup and recovery", href: "/admin/backups" },
];

function maskToken(token: string): string {
  return token.length <= 4 ? "••••" : `••••${token.slice(-4)}`;
}

function maskIp(ip: string | null | undefined): string {
  if (!ip) return "not recorded";
  if (ip.includes(".")) {
    const parts = ip.split(".");
    return `${parts[0]}.${parts[1]}.x.x`;
  }
  const parts = ip.split(":");
  return `${parts.slice(0, 2).join(":")}:…`;
}

function maskUserAgent(userAgent: string | null | undefined): string {
  if (!userAgent) return "unknown device";
  if (userAgent.length <= 28) return userAgent;
  return `${userAgent.slice(0, 28)}…`;
}

export default function AccountPage() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<SessionResponse["user"] | null>(null);
  const [currentSessionId, setCurrentSessionId] = useState("");
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [installation, setInstallation] = useState<InstallationSummary | null>(null);
  const [warnings, setWarnings] = useState<SessionWarningItem[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const sessionResponse = await fetch("/api/auth/get-session", {
        credentials: "same-origin",
      });
      if (sessionResponse.status === 401 || sessionResponse.ok === false) {
        window.location.assign("/sign-in");
        return;
      }
      const sessionData = (await sessionResponse.json()) as SessionResponse | null;
      if (!sessionData?.user) {
        window.location.assign("/sign-in");
        return;
      }
      setUser(sessionData.user);
      setCurrentSessionId(sessionData.session.id);

      const installationResponse = await fetch("/api/v1/installation", {
        credentials: "same-origin",
      });
      if (installationResponse.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!installationResponse.ok) {
        setError("Your account does not have access to this installation.");
      } else {
        setInstallation((await installationResponse.json()) as InstallationSummary);
      }

      const listResponse = await fetch("/api/auth/list-sessions", {
        credentials: "same-origin",
      });
      if (listResponse.ok) {
        const listData = (await listResponse.json()) as SessionItem[];
        setSessions(Array.isArray(listData) ? listData : []);
      }

      const warningsResponse = await fetch("/api/v1/security/session-warnings", {
        credentials: "same-origin",
      });
      if (warningsResponse.ok) {
        const warningsData = (await warningsResponse.json()) as {
          warnings?: SessionWarningItem[];
        };
        setWarnings(
          (warningsData.warnings ?? []).filter((warning) => warning.acknowledgedAt === null),
        );
      }
    } catch {
      setError("Account details could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function revokeSession(token: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/revoke-session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ token }),
      });
      if (!response.ok) {
        setError("That device could not be signed out. Try again.");
      } else {
        await load();
      }
    } catch {
      setError("That device could not be signed out. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function acknowledgeWarning(warningId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/security/session-warnings/${encodeURIComponent(warningId)}/acknowledge`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: "{}",
        },
      );
      if (!response.ok) {
        setError("That security warning could not be dismissed. Try again.");
      } else {
        setWarnings((current) => current.filter((warning) => warning.id !== warningId));
      }
    } catch {
      setError("That security warning could not be dismissed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: "{}",
      });
    } finally {
      window.location.assign("/sign-in");
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          title="Account and devices"
          description="Review your sign-in, active devices and workspace shortcuts."
        />
        <Card>
          <CardContent className="space-y-3 p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading account…
            </p>
            <Skeleton className="h-11 w-2/3" />
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Account and devices"
        description={
          user ? (
            <>
              Signed in as <strong>{user.email}</strong>. Review active sessions, security notices
              and installation details.
            </>
          ) : (
            "Review active sessions, security notices and installation details."
          )
        }
        actions={
          <Button type="button" variant="outline" disabled={busy} onClick={() => void signOut()}>
            <LogOut aria-hidden="true" className="size-4" />
            Sign out
          </Button>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Account action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {warnings.length > 0 ? (
        <section aria-labelledby="security-warnings-heading" className="space-y-3">
          <h2 id="security-warnings-heading" className="m-0 flex items-center gap-2 text-lg">
            <ShieldAlert aria-hidden="true" className="size-4 text-warning" />
            Security warnings
          </h2>
          <div className="grid gap-3">
            {warnings.map((warning) => (
              <Card key={warning.id} className="border-warning/40">
                <CardHeader>
                  <CardTitle>Account security notice</CardTitle>
                  <CardDescription>{warning.message}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="my-0 text-xs text-muted-foreground">
                    Recorded: {new Date(warning.createdAt).toLocaleString()}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void acknowledgeWarning(warning.id)}
                  >
                    Dismiss warning
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      ) : null}

      {installation ? (
        <section aria-labelledby="installation-heading" className="space-y-3">
          <h2 id="installation-heading" className="m-0 text-lg">
            Installation
          </h2>
          <Card>
            <CardContent className="grid gap-3 p-5 sm:grid-cols-3">
              <Stat label="Status" value={installation.installation.operatingState} />
              <Stat label="Schema level" value={installation.installation.schemaLevel} />
              <Stat label="Policy revision" value={installation.policyRevision} />
            </CardContent>
            <CardFooter>
              <p className="my-0 text-sm text-muted-foreground">
                Status: {installation.installation.operatingState} · schema level{" "}
                {installation.installation.schemaLevel} · policy revision{" "}
                {installation.policyRevision}
              </p>
            </CardFooter>
          </Card>
        </section>
      ) : null}

      <section aria-labelledby="devices-heading" className="space-y-3">
        <div>
          <h2 id="devices-heading" className="m-0 text-lg">
            Signed-in devices
          </h2>
          <p className="my-1 text-sm text-muted-foreground">
            Tokens and network details are masked.
          </p>
        </div>
        {sessions.length === 0 ? (
          <EmptyState
            icon={MonitorSmartphone}
            title="No active sessions recorded"
            description="Sessions appear here after the next successful sign-in."
          />
        ) : (
          <div className="grid gap-3">
            {sessions.map((session, index) => {
              const isCurrent = session.id === currentSessionId;
              return (
                <Card key={session.id}>
                  <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
                    <CardTitle className="flex items-center gap-2">
                      <MonitorSmartphone
                        aria-hidden="true"
                        className="size-4 text-muted-foreground"
                      />
                      {isCurrent ? "This device" : `Device ${index + 1}`}
                    </CardTitle>
                    {isCurrent ? <Badge variant="success">Current session</Badge> : null}
                  </CardHeader>
                  <CardContent className="space-y-1 text-sm">
                    <p className="my-0">Device: {maskUserAgent(session.userAgent)}</p>
                    <p className="my-0">Network: {maskIp(session.ipAddress)}</p>
                    <p className="my-0 font-mono text-xs">
                      Session reference: {maskToken(session.token)}
                    </p>
                    <p className="my-0">Started: {new Date(session.createdAt).toLocaleString()}</p>
                  </CardContent>
                  {!isCurrent ? (
                    <CardFooter>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void revokeSession(session.token)}
                      >
                        Sign out this device
                      </Button>
                    </CardFooter>
                  ) : null}
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {user ? (
        <section aria-labelledby="shortcuts-heading" className="space-y-3">
          <h2 id="shortcuts-heading" className="m-0 flex items-center gap-2 text-lg">
            <UserRound aria-hidden="true" className="size-4 text-muted-foreground" />
            Workspace shortcuts
          </h2>
          <Card>
            <CardContent className="p-3">
              <ul className="m-0 grid list-none gap-1 p-0 sm:grid-cols-2 lg:grid-cols-3">
                {SHORTCUTS.map((item) => (
                  <li key={item.href} className="m-0">
                    <Link
                      href={item.href}
                      className="flex min-h-11 items-center rounded-lg px-2 text-sm text-foreground underline decoration-border underline-offset-4 transition-colors duration-150 hover:bg-muted hover:text-primary motion-reduce:transition-none"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>
      ) : null}
    </div>
  );
}
