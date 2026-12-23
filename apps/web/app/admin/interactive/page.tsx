"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Instrument {
  id: string;
  key: string;
  version: number;
  name: string;
  kind: string;
  formVersionId: string;
  scale: number | null;
  createdAt: number;
}
interface FormVersion {
  id: string;
  number: number;
  publishedAt: number | null;
}
interface Evaluation {
  instrumentKey: string;
  instrumentVersion: number;
  band: { key: string; label: string; summary: string };
  scoreFormatted: string | null;
  scoreUnit: string;
  currency: string | null;
  precision: number;
  rounding: string;
  scoreDisplay: string | null;
  reasons: Array<{ key: string; label: string; formatted: string; unit: string }>;
  assumptions: string[];
  nextStep: string;
  indicative: boolean;
  routeToHuman: boolean;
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

function parseJsonField(raw: string, label: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${label} must be valid JSON.`);
  }
}

export default function InteractiveAdminPage() {
  const [checked, setChecked] = useState(false);
  const [instrumentRef, setInstrumentRef] = useState("");
  const [formId, setFormId] = useState("");
  const [versions, setVersions] = useState<FormVersion[]>([]);
  const [formVersionId, setFormVersionId] = useState("");
  const [keyField, setKeyField] = useState("");
  const [nameField, setNameField] = useState("");
  const [kindField, setKindField] = useState("screening");
  const [scaleField, setScaleField] = useState("");
  const [rulesJson, setRulesJson] = useState("");
  const [outputsJson, setOutputsJson] = useState("");
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [previewVersion, setPreviewVersion] = useState("1");
  const [previewAnswers, setPreviewAnswers] = useState("{}");
  const [preview, setPreview] = useState<Evaluation | null>(null);
  const [reportRef, setReportRef] = useState("");
  const [reportVersion, setReportVersion] = useState("");
  const [report, setReport] = useState<{
    instrumentKey: string;
    instrumentVersion: number;
    kind: string;
    responseCount: number;
    items: Array<{
      key: string;
      label: string;
      validCount: number;
      average: number | null;
      sum: number | null;
      min: number | null;
      max: number | null;
      unit: string;
    }>;
    satisfaction: {
      label: string;
      validCount: number;
      average: number | null;
      percentage: number | null;
    } | null;
    recommendation: {
      label: string;
      validCount: number;
      average: number | null;
      nps: number | null;
      promoters: number;
      passives: number;
      detractors: number;
    } | null;
  } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const loadInstruments = useCallback(async () => {
    const response = await fetch("/api/v1/instruments", { credentials: "same-origin" });
    if (response.status === 401) {
      window.location.assign("/sign-in");
      return;
    }
    if (!response.ok) {
      setError(await errorMessage(response, "Instruments could not be loaded."));
      return;
    }
    const data = (await response.json()) as { instruments: Instrument[] };
    setInstruments(data.instruments);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const response = await fetch("/api/auth/get-session", { credentials: "same-origin" });
        const session = (await response.json().catch(() => null)) as { user?: unknown } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (!cancelled) await loadInstruments();
      } finally {
        if (!cancelled) setChecked(true);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [loadInstruments]);

  async function loadVersions(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !formId.trim()) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/forms/${encodeURIComponent(formId.trim())}`, {
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Form versions could not be loaded."));
        return;
      }
      const data = (await response.json()) as { versions: FormVersion[] };
      setVersions(data.versions);
      const published = data.versions.find((version) => version.publishedAt !== null);
      setFormVersionId(published?.id ?? data.versions[0]?.id ?? "");
      setMessage(`${data.versions.length} form version(s) loaded.`);
    } catch {
      setError("Form versions could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  function instrumentPayload() {
    const scale = scaleField.trim() === "" ? undefined : Number(scaleField);
    if (scale !== undefined && (!Number.isInteger(scale) || scale <= 0)) {
      throw new Error("Scale must be a positive whole number or empty.");
    }
    return {
      name: nameField.trim(),
      kind: kindField,
      formVersionId: formVersionId.trim(),
      rules: parseJsonField(rulesJson, "Rules"),
      outputs: parseJsonField(outputsJson, "Outputs"),
      ...(scale !== undefined ? { scale } : {}),
    };
  }

  async function createInstrument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = instrumentPayload();
      const response = await fetch("/api/v1/instruments", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: keyField.trim(), ...payload }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Instrument could not be created."));
        return;
      }
      const data = (await response.json()) as { instrument: Instrument };
      setMessage(`Instrument ${data.instrument.key} v${data.instrument.version} created.`);
      setInstrumentRef(data.instrument.key);
      await loadInstruments();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Instrument could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function createVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const ref = instrumentRef.trim() || keyField.trim();
    if (!ref) {
      setError("Enter an instrument key or ID before publishing a new version.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = instrumentPayload();
      const response = await fetch(`/api/v1/instruments/${encodeURIComponent(ref)}/versions`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Instrument version could not be created."));
        return;
      }
      const data = (await response.json()) as { instrument: Instrument };
      setMessage(
        `Instrument ${data.instrument.key} v${data.instrument.version} published; earlier results remain reproducible.`,
      );
      await loadInstruments();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Instrument version could not be created.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function evaluatePreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const ref = instrumentRef.trim() || keyField.trim();
    if (!ref) {
      setError("Enter an instrument key or ID to preview.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    setPreview(null);
    try {
      const response = await fetch(`/api/v1/instruments/${encodeURIComponent(ref)}/evaluate`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version: Number(previewVersion),
          answers: parseJsonField(previewAnswers, "Preview answers"),
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Preview evaluation failed; no result was saved."));
        return;
      }
      setPreview((await response.json()) as Evaluation);
      setMessage("Transient preview only: no result was saved and no event was emitted.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Preview evaluation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function loadReport() {
    if (busy) return;
    const ref = reportRef.trim() || instrumentRef.trim() || keyField.trim();
    if (!ref) {
      setError("Enter an instrument key or ID for the report.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    setReport(null);
    try {
      const versionQuery = reportVersion.trim()
        ? `?version=${encodeURIComponent(reportVersion.trim())}`
        : "";
      const response = await fetch(
        `/api/v1/instruments/${encodeURIComponent(ref)}/report${versionQuery}`,
        { credentials: "same-origin" },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Instrument report could not be loaded."));
        return;
      }
      setReport(await response.json());
    } catch {
      setError("Instrument report could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  if (!checked) {
    return (
      <>
        <h1>Interactive questionnaires</h1>
        <p role="status">Loading…</p>
      </>
    );
  }

  return (
    <>
      <h1>Interactive questionnaires</h1>
      <p>
        Versioned instruments bind published M10 form versions to typed rules and explainable output
        bands. Previews are transient; only permitted results on saved submissions are persisted and
        emitted as assessment events. Results are textual and label estimates or screening outcomes
        as indicative.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/account">Account and devices</a> ·{" "}
        <a href="/admin/forms">Forms</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <h2>Form version lookup</h2>
      <form onSubmit={loadVersions}>
        <label htmlFor="interactive-form">Form ID</label>
        <input
          id="interactive-form"
          value={formId}
          onChange={(event) => setFormId(event.target.value)}
          required
        />
        <button type="submit" disabled={busy}>
          Load form versions
        </button>
      </form>
      {versions.length > 0 ? (
        <label htmlFor="interactive-version">
          Published form version
          <select
            id="interactive-version"
            value={formVersionId}
            onChange={(event) => setFormVersionId(event.target.value)}
          >
            {versions.map((version) => (
              <option key={version.id} value={version.id}>
                v{version.number} · {version.id} · {version.publishedAt ? "published" : "draft"}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <label htmlFor="interactive-version-id">Form version ID</label>
          <input
            id="interactive-version-id"
            value={formVersionId}
            onChange={(event) => setFormVersionId(event.target.value)}
            required
          />
        </>
      )}
      <h2>Instrument definition</h2>
      <label htmlFor="interactive-key">Instrument key</label>
      <input
        id="interactive-key"
        value={keyField}
        onChange={(event) => setKeyField(event.target.value)}
      />
      <label htmlFor="interactive-ref">Existing instrument key or ID (new version / preview)</label>
      <input
        id="interactive-ref"
        value={instrumentRef}
        onChange={(event) => setInstrumentRef(event.target.value)}
      />
      <label htmlFor="interactive-name">Name</label>
      <input
        id="interactive-name"
        value={nameField}
        onChange={(event) => setNameField(event.target.value)}
        required
      />
      <label htmlFor="interactive-kind">Kind</label>
      <select
        id="interactive-kind"
        value={kindField}
        onChange={(event) => setKindField(event.target.value)}
      >
        <option value="screening">Screening (indicative)</option>
        <option value="calculator">Calculator (price estimate)</option>
        <option value="quiz">Quiz</option>
        <option value="eligibility">Eligibility branches</option>
        <option value="survey">Survey (satisfaction / recommendation)</option>
      </select>
      <label htmlFor="interactive-scale">Scale (optional)</label>
      <input
        id="interactive-scale"
        type="number"
        min={1}
        max={1000}
        value={scaleField}
        onChange={(event) => setScaleField(event.target.value)}
      />
      <label htmlFor="interactive-rules">
        Rules JSON (typed inputs, expressions, precision, rounding)
      </label>
      <textarea
        id="interactive-rules"
        rows={8}
        value={rulesJson}
        onChange={(event) => setRulesJson(event.target.value)}
        required
      />
      <label htmlFor="interactive-outputs">
        Outputs JSON (ordered bands, reasons, assumptions, next step)
      </label>
      <textarea
        id="interactive-outputs"
        rows={8}
        value={outputsJson}
        onChange={(event) => setOutputsJson(event.target.value)}
        required
      />
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          void createInstrument(new Event("submit") as unknown as FormEvent<HTMLFormElement>)
        }
      >
        Create instrument
      </button>{" "}
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          void createVersion(new Event("submit") as unknown as FormEvent<HTMLFormElement>)
        }
      >
        Publish new version
      </button>
      <h2>Preview evaluation (transient)</h2>
      <form onSubmit={evaluatePreview}>
        <label htmlFor="preview-version">Instrument version</label>
        <input
          id="preview-version"
          type="number"
          min={1}
          value={previewVersion}
          onChange={(event) => setPreviewVersion(event.target.value)}
          required
        />
        <label htmlFor="preview-answers">Answers JSON (field ID keys)</label>
        <textarea
          id="preview-answers"
          rows={5}
          value={previewAnswers}
          onChange={(event) => setPreviewAnswers(event.target.value)}
          required
        />
        <button type="submit" disabled={busy}>
          Preview result without saving
        </button>
      </form>
      {preview ? (
        <section>
          <h2>Preview result</h2>
          <p>
            <strong>{preview.band.label}</strong>: {preview.band.summary}
          </p>
          <p>
            {preview.scoreDisplay ?? preview.scoreFormatted ?? "n/a"}{" "}
            {preview.currency ? "" : preview.scoreUnit} · precision {preview.precision} · rounding{" "}
            {preview.rounding}
            {preview.indicative ? " · indicative result" : ""}
            {preview.routeToHuman ? " · route uncertainty to a human" : ""}
          </p>
          <ul>
            {preview.reasons.map((reason) => (
              <li key={reason.key}>
                {reason.label}: {reason.formatted} {reason.unit}
              </li>
            ))}
          </ul>
          {preview.assumptions.length > 0 ? (
            <p>Assumptions: {preview.assumptions.join("; ")}</p>
          ) : null}
          <p>Next step: {preview.nextStep}</p>
          <button type="button" onClick={() => setPreview(null)}>
            Restart preview
          </button>
        </section>
      ) : null}
      <h2>Survey and outcome report</h2>
      <label htmlFor="report-ref">Instrument key or ID</label>
      <input
        id="report-ref"
        value={reportRef}
        onChange={(event) => setReportRef(event.target.value)}
        placeholder={instrumentRef || "instrument key"}
      />
      <label htmlFor="report-version">Version (optional)</label>
      <input
        id="report-version"
        type="number"
        min={1}
        value={reportVersion}
        onChange={(event) => setReportVersion(event.target.value)}
      />
      <button type="button" disabled={busy} onClick={() => void loadReport()}>
        Load report
      </button>
      {report ? (
        <section>
          <p>
            {report.instrumentKey} v{report.instrumentVersion} ({report.kind}) · valid responses:{" "}
            {report.responseCount}
          </p>
          <ul>
            {report.items.map((item) => (
              <li key={item.key}>
                {item.label}: valid {item.validCount}, average {item.average ?? "n/a"} {item.unit},
                range {item.min ?? "n/a"}–{item.max ?? "n/a"}
              </li>
            ))}
          </ul>
          {report.satisfaction ? (
            <p>
              Satisfaction ({report.satisfaction.label}): valid {report.satisfaction.validCount},
              average {report.satisfaction.average ?? "n/a"}, score{" "}
              {report.satisfaction.percentage ?? "n/a"}%
            </p>
          ) : null}
          {report.recommendation ? (
            <p>
              Recommendation ({report.recommendation.label}): valid{" "}
              {report.recommendation.validCount}, average {report.recommendation.average ?? "n/a"},
              NPS {report.recommendation.nps ?? "n/a"} (promoters {report.recommendation.promoters},
              passives {report.recommendation.passives}, detractors{" "}
              {report.recommendation.detractors})
            </p>
          ) : null}
          <p>Unanswered items are excluded from each denominator.</p>
        </section>
      ) : null}
      <h2>Instruments</h2>
      {instruments.length === 0 ? <p>No instruments configured.</p> : null}
      <ul>
        {instruments.map((instrument) => (
          <li key={instrument.id}>
            {instrument.key} v{instrument.version} · {instrument.name} · {instrument.kind} · form
            version {instrument.formVersionId}
            {instrument.scale ? ` · scale 1–${instrument.scale}` : ""}{" "}
            <button
              type="button"
              onClick={() => {
                setInstrumentRef(instrument.key);
                setPreviewVersion(String(instrument.version));
              }}
            >
              Use for preview
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
