"use client";

import { useCallback, useEffect, useState } from "react";

interface DiagnosticFinding {
  id: string;
  category: "contrast" | "alt_text" | "focus" | "performance";
  rule: string;
  severity: "info" | "warning" | "error";
  subject: string;
  nodeId: string | null;
  message: string;
  detail: Record<string, unknown>;
}

interface ManualCheck {
  releaseId: string;
  key: string;
  label: string;
  status: "pending" | "passed" | "failed";
  note: string | null;
  updatedAt: number;
  updatedByUserId: string | null;
}

interface DiagnosticsState {
  releaseId: string | null;
  generation: number;
  latestRun: {
    id: string;
    releaseId: string;
    generation: number;
    summary: {
      total: number;
      errors: number;
      warnings: number;
      infos: number;
      byCategory: { contrast: number; alt_text: number; focus: number; performance: number };
    };
    createdAt: number;
  } | null;
  findings: DiagnosticFinding[];
  manualChecks: ManualCheck[];
  manualPending: number;
  manualFailed: number;
  manualPassed: number;
  manualComplete: boolean;
}

export default function SiteDiagnosticsPanel() {
  const [diagnostics, setDiagnostics] = useState<DiagnosticsState | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/site/diagnostics", {
        credentials: "same-origin",
      });
      if (response.ok) {
        setDiagnostics((await response.json()) as DiagnosticsState);
      }
    } catch {
      setError("Website diagnostics could not be loaded.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function runDiagnostics() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/site/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({}),
      });
      const data = (await response.json().catch(() => null)) as
        | DiagnosticsState
        | { message?: string }
        | null;
      if (!response.ok) {
        setError((data as { message?: string } | null)?.message ?? "Diagnostics failed.");
        return;
      }
      setDiagnostics(data as DiagnosticsState);
      setMessage("Automated diagnostics completed; manual keyboard checks are still required.");
    } catch {
      setError("Diagnostics could not run. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function updateManualCheck(key: string, label: string, status: ManualCheck["status"]) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/site/diagnostics/manual/${encodeURIComponent(key)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          status,
          ...(notes[key] !== undefined
            ? { note: notes[key].trim().length > 0 ? notes[key] : null }
            : {}),
        }),
      });
      const data = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) {
        setError(data?.message ?? "Manual check could not be saved.");
        return;
      }
      setMessage(`Manual check ${label} marked ${status}.`);
      await load();
    } catch {
      setError("Manual check could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="site-diagnostics-heading">
      <h2 id="site-diagnostics-heading">Automated and manual diagnostics</h2>
      <p>
        Automated contrast, alt text, focus and performance findings are advisory. Manual keyboard
        checks are required alongside automated findings and are never replaced by this scan.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <button type="button" disabled={busy} onClick={() => void runDiagnostics()}>
        Run automated diagnostics
      </button>{" "}
      <button type="button" className="secondary" disabled={busy} onClick={() => void load()}>
        Refresh diagnostics
      </button>
      {diagnostics?.latestRun ? (
        <div>
          <p>
            Latest run {diagnostics.latestRun.id} · release {diagnostics.latestRun.releaseId} ·
            generation {diagnostics.latestRun.generation} · {diagnostics.latestRun.summary.total}{" "}
            finding(s) ({diagnostics.latestRun.summary.errors} errors,{" "}
            {diagnostics.latestRun.summary.warnings} warnings) · contrast{" "}
            {diagnostics.latestRun.summary.byCategory.contrast}, alt text{" "}
            {diagnostics.latestRun.summary.byCategory.alt_text}, focus{" "}
            {diagnostics.latestRun.summary.byCategory.focus}, performance{" "}
            {diagnostics.latestRun.summary.byCategory.performance}
          </p>
          <h3>Automated findings</h3>
          {diagnostics.findings.length > 0 ? (
            <ul>
              {diagnostics.findings.map((finding) => (
                <li key={finding.id}>
                  [{finding.severity}] {finding.category}/{finding.rule}: {finding.message} (
                  {finding.subject}
                  {finding.nodeId ? ` · node ${finding.nodeId}` : ""})
                </li>
              ))}
            </ul>
          ) : (
            <p>No automated findings in this run.</p>
          )}
        </div>
      ) : (
        <p>No diagnostics run for the live site yet.</p>
      )}
      <h3>Manual keyboard checks</h3>
      {diagnostics && diagnostics.manualChecks.length > 0 ? (
        <>
          <p>
            {diagnostics.manualPassed} passed · {diagnostics.manualFailed} failed ·{" "}
            {diagnostics.manualPending} pending ·{" "}
            {diagnostics.manualComplete ? "complete" : "incomplete"}
          </p>
          <ul>
            {diagnostics.manualChecks.map((check) => (
              <li key={check.key}>
                <strong>{check.label}</strong> · status {check.status}
                {check.note ? ` · note: ${check.note}` : ""}{" "}
                <label htmlFor={`manual-note-${check.key}`}>Note</label>
                <input
                  id={`manual-note-${check.key}`}
                  type="text"
                  maxLength={500}
                  value={notes[check.key] ?? check.note ?? ""}
                  onChange={(event) =>
                    setNotes((current) => ({ ...current, [check.key]: event.target.value }))
                  }
                />{" "}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void updateManualCheck(check.key, check.label, "passed")}
                >
                  Mark passed
                </button>{" "}
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void updateManualCheck(check.key, check.label, "failed")}
                >
                  Mark failed
                </button>{" "}
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void updateManualCheck(check.key, check.label, "pending")}
                >
                  Reset pending
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>Run diagnostics to initialize the required manual keyboard checks.</p>
      )}
    </section>
  );
}
