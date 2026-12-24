"use client";

import type { HealthCheck, HealthDetailResponse } from "@sbp/contracts";
import { Activity, Download, RefreshCw, Stethoscope } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge, type BadgeProps } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/ui/card";
import { LinkButton } from "@/ui/link-button";
import { PageHeader } from "@/ui/page-header";

function formatTime(value: number | null): string {
  return value === null ? "never" : new Date(value).toLocaleString();
}

function formatAge(ageMs: number | null): string {
  if (ageMs === null) return "n/a";
  const seconds = Math.floor(ageMs / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function stateVariant(state: string): BadgeProps["variant"] {
  const normalized = state.toLowerCase();
  if (normalized.includes("ok") || normalized.includes("healthy") || normalized.includes("up")) {
    return "success";
  }
  if (
    normalized.includes("degrad") ||
    normalized.includes("warn") ||
    normalized.includes("stale")
  ) {
    return "warning";
  }
  if (normalized.includes("down") || normalized.includes("fail") || normalized.includes("error")) {
    return "danger";
  }
  return "default";
}

export default function HealthPage() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<HealthDetailResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/health/detail", { credentials: "same-origin" });
      if (response.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!response.ok) {
        setError("You do not have access to system health diagnostics.");
        return;
      }
      setData((await response.json()) as HealthDetailResponse);
      setError("");
    } catch {
      setError("System health diagnostics could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function runProviderProbes() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/health/provider-probes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: "{}",
      });
      if (!response.ok) {
        setError("Provider probes could not be run. Check your access and try again.");
      } else {
        await load();
      }
    } catch {
      setError("Provider probes could not be run. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const renderCheck = (check: HealthCheck) => (
    <li key={check.key} className="m-0">
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="flex flex-wrap items-center gap-2 font-mono text-sm">
            {check.key}
            <Badge variant={stateVariant(check.state)}>{check.state}</Badge>
            {check.stale ? <Badge variant="warning">stale</Badge> : null}
            <Badge variant="outline">{check.essential ? "essential" : "optional"}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p className="my-0">
            Observed: {formatTime(check.observedAt)} · age {formatAge(check.ageMs)}
            {check.latencyMs !== null ? ` · latency ${check.latencyMs} ms` : ""}
          </p>
          <p className="my-0">Detail: {check.detailCode}</p>
          {check.metrics ? (
            <p className="my-0 font-mono text-xs text-muted-foreground">
              Metrics:{" "}
              {Object.entries(check.metrics)
                .map(([key, value]) => `${key}: ${String(value)}`)
                .join(" · ")}
            </p>
          ) : null}
          <p className="my-0">Last successful check: {formatTime(check.lastSuccessAt)}</p>
          {check.oldestDueJob ? (
            <p className="my-0">
              Oldest due job: {check.oldestDueJob.kind} ({check.oldestDueJob.id}) — due{" "}
              {check.oldestDueJob.ageMs} ms ago
            </p>
          ) : null}
          {check.repairAction ? <p className="my-0">Repair: {check.repairAction}</p> : null}
          {check.incident ? (
            <p className="my-0">
              Incident ({check.incident.worst}): opened {formatTime(check.incident.openedAt)} ·{" "}
              {check.incident.restoredAt === null
                ? "open"
                : `restored ${formatTime(check.incident.restoredAt)} after ${check.incident.durationMs} ms`}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </li>
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          title="System health"
          description="Readiness, provider probes, jobs and incident diagnostics for this installation."
        />
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading system health…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="System health"
        description="Readiness, provider probes, jobs and incident diagnostics for this installation."
        actions={
          <>
            <Button type="button" onClick={() => void load()} disabled={busy}>
              <RefreshCw aria-hidden="true" className="size-4" />
              Refresh diagnostics
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void runProviderProbes()}
              disabled={busy}
            >
              <Stethoscope aria-hidden="true" className="size-4" />
              Run provider probes
            </Button>
            <LinkButton href="/api/v1/health/diagnostics" variant="outline">
              <Download aria-hidden="true" className="size-4" />
              Download diagnostic export
            </LinkButton>
          </>
        }
      >
        <p className="my-1 text-sm text-muted-foreground">
          <a
            href="/account"
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            Back to account and devices
          </a>
        </p>
      </PageHeader>

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Diagnostics unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {data ? (
        <section aria-labelledby="checks-heading" className="space-y-3">
          <h2 id="checks-heading" className="m-0 flex items-center gap-2 text-lg">
            <Activity aria-hidden="true" className="size-4 text-muted-foreground" />
            Checks at {new Date(data.observedAt).toLocaleString()}
          </h2>
          <ul className="m-0 grid list-none gap-3 p-0">{data.checks.map(renderCheck)}</ul>
        </section>
      ) : null}
    </div>
  );
}
