"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface FunnelStep {
  key: string;
  label: string;
  kind: string;
  source: string;
  optional?: boolean;
  next?: string[];
}

interface FunnelVersion {
  id: string;
  key: string;
  version: number;
  steps: FunnelStep[];
  goal: string;
  inactivityMin: number;
  createdAt: number;
}

interface FunnelSummary {
  key: string;
  versions: FunnelVersion[];
}

interface FunnelReport {
  key: string;
  versionId: string;
  version: number;
  window: { from: number; to: number };
  denominator: number;
  completed: number;
  abandoned: number;
  active: number;
  completionBps: number | null;
  steps: Array<{
    stepKey: string;
    label: string;
    kind: string;
    source: string;
    optional: boolean;
    reached: number;
    dropOff: number;
    conversionBps: number | null;
  }>;
  privacy: {
    journeys: number;
    correlatedJourneys: number;
    pageFacts: number;
    verifiedEntityFacts: number;
    totalFacts: number;
  };
}

const SAMPLE_STEPS: FunnelStep[] = [
  { key: "landing", label: "Landing page", kind: "page", source: "/landing" },
  { key: "enquiry", label: "Enquiry submitted", kind: "form_submission", source: "contact_form" },
  { key: "booking", label: "Booking", kind: "booking", source: "*", optional: true },
  { key: "confirmation", label: "Confirmation", kind: "confirmation", source: "*", next: [] },
];

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fallback
  }
  return fallback;
}

export default function FunnelsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [funnels, setFunnels] = useState<FunnelSummary[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    key: "lead_to_booking",
    goal: "confirmation",
    inactivityMin: "30",
    steps: JSON.stringify(SAMPLE_STEPS, null, 2),
  });
  const [reportForm, setReportForm] = useState({ key: "", versionId: "", from: "", to: "" });
  const [report, setReport] = useState<FunnelReport | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/funnels", { credentials: "same-origin" });
    if (!response.ok) {
      setError(await errorMessage(response, "Funnels could not be loaded."));
      setFunnels([]);
      return;
    }
    const data = (await response.json()) as { funnels: FunnelSummary[] };
    setFunnels(data.funnels);
    setReportForm((current) =>
      current.key.length === 0 && data.funnels[0]
        ? { ...current, key: data.funnels[0].key }
        : current,
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const session = (await (
          await fetch("/api/auth/get-session", { credentials: "same-origin" })
        )
          .json()
          .catch(() => null)) as { user?: unknown } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (!cancelled) await load();
      } catch {
        if (!cancelled) setError("Funnels could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function createVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    let steps: unknown;
    try {
      steps = JSON.parse(form.steps);
    } catch {
      setError("Steps must be valid JSON.");
      setBusy(false);
      return;
    }
    try {
      const response = await fetch(
        `/api/v1/funnels/${encodeURIComponent(form.key.trim())}/versions`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            steps,
            goal: form.goal.trim(),
            inactivityMin: Number(form.inactivityMin),
          }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Funnel version could not be published."));
        return;
      }
      const data = (await response.json()) as { version: FunnelVersion };
      setMessage(`Published ${data.version.key} version ${data.version.version}.`);
      setReportForm((current) => ({
        ...current,
        key: data.version.key,
        versionId: data.version.id,
      }));
      await load();
    } catch {
      setError("Funnel version could not be published.");
    } finally {
      setBusy(false);
    }
  }

  async function loadReport() {
    if (busy || !reportForm.key.trim()) return;
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (reportForm.versionId.trim()) params.set("versionId", reportForm.versionId.trim());
      if (reportForm.from.trim()) params.set("from", reportForm.from.trim());
      if (reportForm.to.trim()) params.set("to", reportForm.to.trim());
      const query = params.toString();
      const response = await fetch(
        `/api/v1/funnels/${encodeURIComponent(reportForm.key.trim())}/report${query ? `?${query}` : ""}`,
        { credentials: "same-origin" },
      );
      if (!response.ok) {
        setReport(null);
        setError(await errorMessage(response, "Funnel report could not be loaded."));
        return;
      }
      setReport((await response.json()) as FunnelReport);
      setMessage("Funnel report loaded.");
    } catch {
      setError("Funnel report could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <main>
        <h1>Funnels</h1>
        <p>Loading funnels…</p>
      </main>
    );
  }

  return (
    <main>
      <h1>Funnels</h1>
      <p>
        Publish versioned funnel graphs connecting landing pages, verified form submissions, booking
        and confirmation facts. Journeys pin the latest version at first fact; only verified
        entities advance them, late facts can correct abandonment, and reports show step drop-off
        with explicit denominator, window and privacy coverage.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {message ? <p role="status">{message}</p> : null}

      <section>
        <h2>Published versions</h2>
        {funnels.length === 0 ? <p>No funnels published.</p> : null}
        {funnels.map((funnel) => (
          <article key={funnel.key}>
            <h3>{funnel.key}</h3>
            {funnel.versions.map((version) => (
              <div key={version.id}>
                <p>
                  v{version.version} · goal {version.goal} · inactivity {version.inactivityMin} min
                  · ID {version.id}
                </p>
                <ol>
                  {version.steps.map((step) => (
                    <li key={step.key}>
                      {step.label} ({step.key}) · {step.kind} · source {step.source}
                      {step.optional ? " · optional" : ""}
                      {step.next && step.next.length > 0
                        ? ` → ${step.next.join(", ")}`
                        : " · terminal"}
                    </li>
                  ))}
                </ol>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    setReportForm({ ...reportForm, key: funnel.key, versionId: version.id })
                  }
                >
                  Select for report
                </button>
              </div>
            ))}
          </article>
        ))}
      </section>

      <section>
        <h2>Publish version</h2>
        <form onSubmit={createVersion}>
          <label htmlFor="funnel-key">Key</label>
          <input
            id="funnel-key"
            value={form.key}
            onChange={(event) => setForm({ ...form, key: event.target.value })}
            required
          />
          <label htmlFor="funnel-goal">Goal step key</label>
          <input
            id="funnel-goal"
            value={form.goal}
            onChange={(event) => setForm({ ...form, goal: event.target.value })}
            required
          />
          <label htmlFor="funnel-inactivity">Inactivity minutes</label>
          <input
            id="funnel-inactivity"
            type="number"
            value={form.inactivityMin}
            onChange={(event) => setForm({ ...form, inactivityMin: event.target.value })}
            required
          />
          <label htmlFor="funnel-steps">Steps JSON (key,label,kind,source,optional,next)</label>
          <textarea
            id="funnel-steps"
            value={form.steps}
            onChange={(event) => setForm({ ...form, steps: event.target.value })}
            rows={14}
            required
          />
          <button type="submit" disabled={busy}>
            Publish funnel version
          </button>
        </form>
        <p>
          Broken transitions, cycles, unreachable steps or dead ends are rejected with the failing
          step/key details.
        </p>
      </section>

      <section>
        <h2>Report</h2>
        <label htmlFor="funnel-report-key">Funnel key</label>
        <input
          id="funnel-report-key"
          value={reportForm.key}
          onChange={(event) => setReportForm({ ...reportForm, key: event.target.value })}
        />
        <label htmlFor="funnel-report-version">Version ID (optional; blank = latest)</label>
        <input
          id="funnel-report-version"
          value={reportForm.versionId}
          onChange={(event) => setReportForm({ ...reportForm, versionId: event.target.value })}
        />
        <label htmlFor="funnel-report-from">From epoch ms (optional)</label>
        <input
          id="funnel-report-from"
          value={reportForm.from}
          onChange={(event) => setReportForm({ ...reportForm, from: event.target.value })}
        />
        <label htmlFor="funnel-report-to">To epoch ms (optional)</label>
        <input
          id="funnel-report-to"
          value={reportForm.to}
          onChange={(event) => setReportForm({ ...reportForm, to: event.target.value })}
        />
        <button type="button" disabled={busy} onClick={() => void loadReport()}>
          Load report
        </button>
        {report ? (
          <div>
            <h3>
              {report.key} v{report.version} · {new Date(report.window.from).toISOString()} →{" "}
              {new Date(report.window.to).toISOString()}
            </h3>
            <p>
              Journey denominator {report.denominator} · completed {report.completed} · abandoned{" "}
              {report.abandoned} · active {report.active} · completion{" "}
              {report.completionBps === null ? "unknown" : `${report.completionBps / 100}%`}
            </p>
            <table>
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Kind</th>
                  <th>Reached</th>
                  <th>Drop-off</th>
                  <th>Conversion</th>
                </tr>
              </thead>
              <tbody>
                {report.steps.map((step) => (
                  <tr key={step.stepKey}>
                    <td>
                      {step.label}
                      {step.optional ? " (optional)" : ""}
                    </td>
                    <td>{step.kind}</td>
                    <td>{step.reached}</td>
                    <td>{step.dropOff}</td>
                    <td>
                      {step.conversionBps === null ? "unknown" : `${step.conversionBps / 100}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Privacy coverage: {report.privacy.correlatedJourneys}/{report.privacy.journeys}{" "}
              correlated journeys · {report.privacy.verifiedEntityFacts} verified entity facts ·{" "}
              {report.privacy.pageFacts} page facts · {report.privacy.totalFacts} total facts.
            </p>
          </div>
        ) : (
          <p>Load a report to view entry, completion and drop-off per step.</p>
        )}
      </section>
    </main>
  );
}
