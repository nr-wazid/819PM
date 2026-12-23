"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface ExperimentVariant {
  key: string;
  label: string;
  content: { title: string; body?: string; ctaLabel?: string };
  formId?: string;
  offerId?: string;
  creativeId?: string;
  designRevisionId?: string;
}

interface Experiment {
  id: string;
  name: string;
  target: string;
  kind: string;
  exclusionGroup: string;
  variants: ExperimentVariant[];
  controlKey: string;
  weights: Array<{ key: string; weightBps: number }> | null;
  goal: string | null;
  state: string;
  startAt: number | null;
  endAt: number | null;
  conversionWindowMs: number | null;
  outcome: Record<string, unknown> | null;
  revision: number;
}

interface Preview {
  experimentId: string;
  name: string;
  device: string;
  weightsFrozen: boolean;
  variants: Array<ExperimentVariant & { weightBps: number | null }>;
}

interface Report {
  experimentId: string;
  name: string;
  state: string;
  goal: string | null;
  minSample: number;
  totals: { assigned: number; exposed: number; converted: number };
  variants: Array<{
    key: string;
    label: string;
    weightBps: number;
    assigned: number;
    exposed: number;
    converted: number;
    exposureRateBps: number | null;
    conversionRateBps: number | null;
    insufficientData: boolean;
  }>;
}

function utcLocal(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16);
}
function utcLocalToMs(value: string): number {
  return value.trim().length > 0 ? Date.parse(`${value.trim()}:00Z`) : Number.NaN;
}
async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fallback
  }
  return fallback;
}

const SAMPLE_VARIANTS: ExperimentVariant[] = [
  {
    key: "control",
    label: "Control page",
    content: { title: "Book your visit", body: "Original page copy" },
  },
  {
    key: "variant_b",
    label: "Variant B page",
    content: { title: "Book your visit today", body: "Alternate page copy" },
  },
];

export default function ExperimentsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: "",
    target: "landing",
    kind: "page",
    exclusionGroup: "landing-page",
    controlKey: "control",
    variants: JSON.stringify(SAMPLE_VARIANTS, null, 2),
  });
  const [startForm, setStartForm] = useState({
    experimentId: "",
    weights: JSON.stringify(
      [
        { key: "control", weightBps: 5000 },
        { key: "variant_b", weightBps: 5000 },
      ],
      null,
      2,
    ),
    goal: "form_submission",
    start: utcLocal(Date.now()),
    end: utcLocal(Date.now() + 24 * 60 * 60_000),
    conversionWindowMs: "60000",
  });
  const [endForm, setEndForm] = useState({
    experimentId: "",
    decision: "restore_control",
    variantKey: "",
  });
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [reportId, setReportId] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/experiments", { credentials: "same-origin" });
    if (!response.ok) {
      setError(await errorMessage(response, "Experiments could not be loaded."));
      setExperiments([]);
      return;
    }
    const data = (await response.json()) as { experiments: Experiment[] };
    setExperiments(data.experiments);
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
        if (!cancelled) setError("Experiments could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function postJson(url: string, body: unknown) {
    return fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function createExperiment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    let variants: unknown;
    try {
      variants = JSON.parse(createForm.variants);
    } catch {
      setError("Variants must be valid JSON.");
      setBusy(false);
      return;
    }
    try {
      const response = await postJson("/api/v1/experiments", {
        name: createForm.name.trim(),
        target: createForm.target.trim(),
        kind: createForm.kind,
        exclusionGroup: createForm.exclusionGroup.trim(),
        controlKey: createForm.controlKey.trim() || undefined,
        variants,
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Experiment could not be created."));
        return;
      }
      const data = (await response.json()) as { experiment: Experiment };
      setMessage(`Experiment ${data.experiment.id} created in draft state.`);
      setStartForm({ ...startForm, experimentId: data.experiment.id });
      setReportId(data.experiment.id);
      setCreateForm({ ...createForm, name: "" });
      await load();
    } catch {
      setError("Experiment could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function startExperiment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !startForm.experimentId) return;
    setBusy(true);
    setError("");
    setMessage("");
    let weights: unknown;
    try {
      weights = JSON.parse(startForm.weights);
    } catch {
      setError("Weights must be valid JSON.");
      setBusy(false);
      return;
    }
    const start = utcLocalToMs(startForm.start);
    const end = utcLocalToMs(startForm.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      setError("Start and end must be YYYY-MM-DDTHH:MM UTC values.");
      setBusy(false);
      return;
    }
    try {
      const response = await postJson(
        `/api/v1/experiments/${encodeURIComponent(startForm.experimentId)}/start`,
        {
          weights,
          goal: startForm.goal,
          window: { start, end },
          conversionWindowMs: Number(startForm.conversionWindowMs),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Experiment could not be started."));
        return;
      }
      setMessage("Experiment started; weights are frozen.");
      await load();
    } catch {
      setError("Experiment could not be started.");
    } finally {
      setBusy(false);
    }
  }

  async function endExperiment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !endForm.experimentId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await postJson(
        `/api/v1/experiments/${encodeURIComponent(endForm.experimentId)}/end`,
        {
          decision: endForm.decision,
          ...(endForm.variantKey.trim() ? { variantKey: endForm.variantKey.trim() } : {}),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Experiment could not be ended."));
        return;
      }
      setMessage("Experiment ended.");
      await load();
    } catch {
      setError("Experiment could not be ended.");
    } finally {
      setBusy(false);
    }
  }

  async function runPreview(id: string, device: "desktop" | "mobile") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await postJson(`/api/v1/experiments/${encodeURIComponent(id)}/preview`, {
        device,
      });
      if (!response.ok) {
        setPreview(null);
        setError(await errorMessage(response, "Preview could not be loaded."));
        return;
      }
      setPreview((await response.json()) as Preview);
      setPreviewDevice(device);
      setMessage("Preview rendered without assigning or exposing any participant.");
    } catch {
      setPreview(null);
      setError("Preview could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function loadReport() {
    if (busy || !reportId) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/experiments/${encodeURIComponent(reportId)}/report`, {
        credentials: "same-origin",
      });
      if (!response.ok) {
        setReport(null);
        setError(await errorMessage(response, "Report could not be loaded."));
        return;
      }
      setReport((await response.json()) as Report);
    } catch {
      setReport(null);
      setError("Report could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <main>
        <h1>Experiments</h1>
        <p>Loading experiments…</p>
      </main>
    );
  }

  return (
    <main>
      <h1>Experiments</h1>
      <p>
        Compare page, headline, form and offer variants with frozen 10,000-basis-point weights,
        deterministic consented assignment, separate exposure and conversion accounting, exclusion
        groups, previews without entering the audience, and sample-size-aware reports.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {message ? <p role="status">{message}</p> : null}

      <section>
        <h2>Experiments</h2>
        {experiments.length === 0 ? <p>No experiments configured.</p> : null}
        {experiments.map((experiment) => (
          <article key={experiment.id}>
            <h3>
              {experiment.name} · {experiment.kind} · {experiment.state} · group{" "}
              {experiment.exclusionGroup}
            </h3>
            <p>
              ID {experiment.id} · target {experiment.target} · control {experiment.controlKey} ·
              goal {experiment.goal ?? "not set"}
            </p>
            <p>
              Weights{" "}
              {experiment.weights
                ? experiment.weights.map((entry) => `${entry.key}=${entry.weightBps}`).join(", ")
                : "not frozen"}{" "}
              · window{" "}
              {experiment.startAt !== null && experiment.endAt !== null
                ? `${new Date(experiment.startAt).toISOString()} → ${new Date(experiment.endAt).toISOString()}`
                : "not scheduled"}{" "}
              · conversion window {experiment.conversionWindowMs ?? "—"} ms
            </p>
            <ul>
              {experiment.variants.map((variant) => (
                <li key={variant.key}>
                  {variant.key} · {variant.label} · {variant.content.title}
                  {variant.formId ? ` · form ${variant.formId}` : ""}
                  {variant.offerId ? ` · offer ${variant.offerId}` : ""}
                  {variant.creativeId ? ` · creative ${variant.creativeId}` : ""}
                </li>
              ))}
            </ul>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runPreview(experiment.id, "desktop")}
            >
              Preview desktop
            </button>{" "}
            <button
              type="button"
              disabled={busy}
              onClick={() => void runPreview(experiment.id, "mobile")}
            >
              Preview mobile
            </button>{" "}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setStartForm({ ...startForm, experimentId: experiment.id });
                setEndForm({ ...endForm, experimentId: experiment.id });
                setReportId(experiment.id);
              }}
            >
              Select for start/end/report
            </button>
          </article>
        ))}
      </section>

      <section>
        <h2>Create draft experiment</h2>
        <form onSubmit={createExperiment}>
          <label htmlFor="exp-name">Name</label>
          <input
            id="exp-name"
            value={createForm.name}
            onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })}
            required
          />
          <label htmlFor="exp-target">Target</label>
          <input
            id="exp-target"
            value={createForm.target}
            onChange={(event) => setCreateForm({ ...createForm, target: event.target.value })}
            required
          />
          <label htmlFor="exp-kind">Kind</label>
          <select
            id="exp-kind"
            value={createForm.kind}
            onChange={(event) => setCreateForm({ ...createForm, kind: event.target.value })}
          >
            {["page", "headline", "form", "offer"].map((kind) => (
              <option key={kind} value={kind}>
                {kind}
              </option>
            ))}
          </select>
          <label htmlFor="exp-group">Exclusion group</label>
          <input
            id="exp-group"
            value={createForm.exclusionGroup}
            onChange={(event) =>
              setCreateForm({ ...createForm, exclusionGroup: event.target.value })
            }
            required
          />
          <label htmlFor="exp-control">Control variant key</label>
          <input
            id="exp-control"
            value={createForm.controlKey}
            onChange={(event) => setCreateForm({ ...createForm, controlKey: event.target.value })}
          />
          <label htmlFor="exp-variants">Variants JSON</label>
          <textarea
            id="exp-variants"
            value={createForm.variants}
            onChange={(event) => setCreateForm({ ...createForm, variants: event.target.value })}
            rows={12}
            required
          />
          <button type="submit" disabled={busy}>
            Create draft
          </button>
        </form>
      </section>

      <section>
        <h2>Start experiment</h2>
        <form onSubmit={startExperiment}>
          <label htmlFor="exp-start-id">Experiment ID</label>
          <input
            id="exp-start-id"
            value={startForm.experimentId}
            onChange={(event) => setStartForm({ ...startForm, experimentId: event.target.value })}
            required
          />
          <label htmlFor="exp-weights">Weights JSON (basis points summing to 10000)</label>
          <textarea
            id="exp-weights"
            value={startForm.weights}
            onChange={(event) => setStartForm({ ...startForm, weights: event.target.value })}
            rows={6}
            required
          />
          <label htmlFor="exp-goal">Predefined goal</label>
          <select
            id="exp-goal"
            value={startForm.goal}
            onChange={(event) => setStartForm({ ...startForm, goal: event.target.value })}
          >
            {["form_submission", "booking_confirmed", "offer_redeemed", "funnel_completed"].map(
              (goal) => (
                <option key={goal} value={goal}>
                  {goal}
                </option>
              ),
            )}
          </select>
          <label htmlFor="exp-start">Start (UTC YYYY-MM-DDTHH:MM)</label>
          <input
            id="exp-start"
            value={startForm.start}
            onChange={(event) => setStartForm({ ...startForm, start: event.target.value })}
            required
          />
          <label htmlFor="exp-end">End (UTC YYYY-MM-DDTHH:MM)</label>
          <input
            id="exp-end"
            value={startForm.end}
            onChange={(event) => setStartForm({ ...startForm, end: event.target.value })}
            required
          />
          <label htmlFor="exp-conversion-window">Conversion window ms</label>
          <input
            id="exp-conversion-window"
            type="number"
            value={startForm.conversionWindowMs}
            onChange={(event) =>
              setStartForm({ ...startForm, conversionWindowMs: event.target.value })
            }
            required
          />
          <button type="submit" disabled={busy}>
            Start and freeze weights
          </button>
        </form>
      </section>

      <section>
        <h2>End experiment</h2>
        <form onSubmit={endExperiment}>
          <label htmlFor="exp-end-id">Experiment ID</label>
          <input
            id="exp-end-id"
            value={endForm.experimentId}
            onChange={(event) => setEndForm({ ...endForm, experimentId: event.target.value })}
            required
          />
          <label htmlFor="exp-decision">Decision</label>
          <select
            id="exp-decision"
            value={endForm.decision}
            onChange={(event) => setEndForm({ ...endForm, decision: event.target.value })}
          >
            <option value="restore_control">Restore control</option>
            <option value="release_variant">Release reviewed variant</option>
          </select>
          <label htmlFor="exp-release-key">Variant key (for release_variant)</label>
          <input
            id="exp-release-key"
            value={endForm.variantKey}
            onChange={(event) => setEndForm({ ...endForm, variantKey: event.target.value })}
          />
          <button type="submit" disabled={busy}>
            End experiment
          </button>
        </form>
      </section>

      <section>
        <h2>Preview and report</h2>
        {preview ? (
          <div>
            <p>
              Preview {preview.name} · device {preview.device} · weights{" "}
              {preview.weightsFrozen ? "frozen" : "not frozen"} · no assignment/exposure recorded.
            </p>
            {preview.variants.map((variant) => (
              <article key={variant.key}>
                <h4>
                  {variant.label} ({variant.key}) · weight{" "}
                  {variant.weightBps === null ? "—" : `${variant.weightBps} bps`}
                </h4>
                <p>
                  {variant.content.title} — {variant.content.body ?? ""}
                </p>
              </article>
            ))}
          </div>
        ) : (
          <p>Use Preview desktop/mobile on an experiment.</p>
        )}
        <label htmlFor="exp-report-id">Experiment ID for report</label>
        <input
          id="exp-report-id"
          value={reportId}
          onChange={(event) => setReportId(event.target.value)}
        />
        <button type="button" disabled={busy} onClick={() => void loadReport()}>
          Load report
        </button>
        {report ? (
          <div>
            <p>
              {report.name} · {report.state} · goal {report.goal ?? "—"} · totals assigned{" "}
              {report.totals.assigned}, exposed {report.totals.exposed}, converted{" "}
              {report.totals.converted} · minimum sample {report.minSample}
            </p>
            <table>
              <thead>
                <tr>
                  <th>Variant</th>
                  <th>Weight</th>
                  <th>Assigned</th>
                  <th>Exposed</th>
                  <th>Converted</th>
                  <th>Conversion</th>
                  <th>Data</th>
                </tr>
              </thead>
              <tbody>
                {report.variants.map((variant) => (
                  <tr key={variant.key}>
                    <td>{variant.label}</td>
                    <td>{variant.weightBps}</td>
                    <td>{variant.assigned}</td>
                    <td>{variant.exposed}</td>
                    <td>{variant.converted}</td>
                    <td>
                      {variant.conversionRateBps === null
                        ? "unavailable"
                        : `${variant.conversionRateBps / 100}%`}
                    </td>
                    <td>{variant.insufficientData ? "insufficient data" : "sample sufficient"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>Load a report to compare assigned, exposed and converted counts.</p>
        )}
        <p>Preview device: {previewDevice}</p>
      </section>
    </main>
  );
}
