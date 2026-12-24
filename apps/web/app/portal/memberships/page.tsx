"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { LinkButton } from "@/ui/link-button";
import { PageHeader } from "@/ui/page-header";
import { Stat } from "@/ui/stat";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/ui/table";

interface Membership {
  id: string;
  contactDisplay: string;
  plan: {
    key: string;
    version: number;
    serviceIds: string[];
    units: number;
    period: { validityDays: number };
  };
  state: string;
  paidUntil: number;
  periods: Array<{
    id: string;
    starts: number;
    ends: number;
    granted: number;
    usedUnits: number;
    remainingUnits: number;
    active: boolean;
  }>;
  currentRemainingUnits: number;
}

function formatTimestamp(value: number): string {
  return Number.isFinite(value) ? new Date(value).toLocaleString() : "—";
}
async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fall back
  }
  return fallback;
}

export default function PortalMembershipsPage() {
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/portal/memberships", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Your memberships could not be loaded."));
      return;
    }
    const body = (await response.json()) as { memberships: Membership[] };
    setMemberships(body.memberships);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: unknown;
        } | null;
        if (!session?.user) {
          return;
        }
        if (!cancelled) setSignedIn(true);
        if (!cancelled) await load();
      } catch {
        if (!cancelled) {
          setError("Your memberships could not be loaded. Retry when the connection returns.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          title="Membership visits"
          description="One-time packages, remaining visits and period breakdowns."
        />
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading your memberships…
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
          title="Membership visits"
          description="Sign in and link your customer contact to see your membership visits."
        />
        <Card>
          <CardContent className="space-y-3 p-5">
            <p className="my-0 text-sm text-muted-foreground">
              Sign in and link your customer contact to see your membership visits.
            </p>
            <div className="flex flex-wrap gap-2">
              <LinkButton href="/sign-in">Sign in</LinkButton>
              <LinkButton href="/" variant="outline">
                Back to home
              </LinkButton>
              <LinkButton href="/portal" variant="outline">
                Customer portal
              </LinkButton>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Membership visits"
        description="Only memberships for your linked contact are shown. Each package lists its included services, remaining visits, validity end date and period breakdown."
        actions={
          <>
            <Link
              href="/portal"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Back to portal
            </Link>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Home
            </Link>
          </>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Memberships unavailable</AlertTitle>
          <AlertDescription>
            <p className="my-0">{error}</p>
            <div className="mt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-9"
                onClick={() => void load()}
              >
                Retry
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {memberships.length === 0 && !error ? (
        <EmptyState
          title="No membership packages"
          description="No membership packages are attached to your contact yet."
        />
      ) : null}

      {memberships.map((membership) => (
        <article key={membership.id} aria-labelledby={`membership-${membership.id}`}>
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle id={`membership-${membership.id}`}>
                  {membership.plan.key} version {membership.plan.version} · {membership.state}
                </CardTitle>
                <Badge
                  variant={
                    membership.state === "active"
                      ? "success"
                      : membership.state === "expired"
                        ? "danger"
                        : "secondary"
                  }
                >
                  {membership.state}
                </Badge>
              </div>
              <CardDescription>
                <strong>One-time package</strong> · no automatic renewal · valid until{" "}
                {formatTimestamp(membership.paidUntil)}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Stat label="Remaining visits" value={membership.currentRemainingUnits} />
                <Stat label="Total visits per period" value={membership.plan.units} />
                <Stat
                  label="Included services"
                  value={
                    <span className="break-words text-base">
                      {membership.plan.serviceIds.join(", ")}
                    </span>
                  }
                />
                <Stat
                  label="Period validity"
                  value={`${membership.plan.period.validityDays} days`}
                />
              </div>
              {membership.periods.length === 0 ? (
                <p className="my-0 text-sm text-muted-foreground">
                  No paid period is recorded yet.
                </p>
              ) : (
                <Table label="Membership periods">
                  <TableCaption>Membership periods</TableCaption>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Starts</TableHead>
                      <TableHead>Ends</TableHead>
                      <TableHead>Granted</TableHead>
                      <TableHead>Used or reserved</TableHead>
                      <TableHead>Remaining</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {membership.periods.map((period) => (
                      <TableRow key={period.id}>
                        <TableCell>{formatTimestamp(period.starts)}</TableCell>
                        <TableCell>{formatTimestamp(period.ends)}</TableCell>
                        <TableCell>{period.granted}</TableCell>
                        <TableCell>{period.usedUnits}</TableCell>
                        <TableCell>{period.remainingUnits}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </article>
      ))}
    </div>
  );
}
