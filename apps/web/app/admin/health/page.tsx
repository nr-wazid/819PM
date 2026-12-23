"use client";

import type { HealthCheck, HealthDetailResponse } from "@sbp/contracts";
import { useCallback, useEffect, useState } from "react";

function formatTime(value: number | null): string {
  return value === null ? "never" : new Date(value).toLocaleString();
}

function formatAge(ageMs: number | null): string {
  if (ageMs === null) return "n/a";
  const seconds = Math.floor(ageMs / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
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
    <li key={check.key}>
      <strong>{check.key}</strong> — <strong>{check.state}</strong>
      {check.stale ? " (stale)" : ""} · {check.essential ? "essential" : "optional"}
      <div>
        Observed: {formatTime(check.observedAt)} · age {formatAge(check.ageMs)}
        {check.latencyMs !== null ? ` · latency ${check.latencyMs} ms` : ""}
      </div>
      <div>Detail: {check.detailCode}</div>
      {check.metrics ? (
        <div>
          Metrics:{" "}
          {Object.entries(check.metrics)
            .map(([key, value]) => `${key}: ${String(value)}`)
            .join(" · ")}
        </div>
      ) : null}
      <div>Last successful check: {formatTime(check.lastSuccessAt)}</div>
      {check.oldestDueJob ? (
        <div>
          Oldest due job: {check.oldestDueJob.kind} ({check.oldestDueJob.id}) — due{" "}
          {check.oldestDueJob.ageMs} ms ago
        </div>
      ) : null}
      {check.repairAction ? <div>Repair: {check.repairAction}</div> : null}
      {check.incident ? (
        <div>
          Incident ({check.incident.worst}): opened {formatTime(check.incident.openedAt)} ·{" "}
          {check.incident.restoredAt === null
            ? "open"
            : `restored ${formatTime(check.incident.restoredAt)} after ${check.incident.durationMs} ms`}
        </div>
      ) : null}
    </li>
  );

  if (loading) {
    return (
      <>
        <h1>System health</h1>
        <p role="status">Loading system health…</p>
      </>
    );
  }

  return (
    <>
      <h1>System health</h1>
      <p>
        <a href="/account">Back to account and devices</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" onClick={() => void load()} disabled={busy}>
        Refresh diagnostics
      </button>{" "}
      <button
        type="button"
        className="secondary"
        onClick={() => void runProviderProbes()}
        disabled={busy}
      >
        Run provider probes
      </button>{" "}
      <a href="/api/v1/health/diagnostics">Download diagnostic export</a>
      {data ? (
        <section aria-labelledby="checks-heading">
          <h2 id="checks-heading">Checks at {new Date(data.observedAt).toLocaleString()}</h2>
          <ul className="session-list">{data.checks.map(renderCheck)}</ul>
        </section>
      ) : null}
    </>
  );
}
