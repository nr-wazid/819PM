"use client";

import { useParams } from "next/navigation";
import { type FormEvent, useEffect, useMemo, useState } from "react";

interface FormField {
  id: string;
  key: string;
  label: string;
  type: "short_text" | "long_text" | "email" | "phone" | "select" | "checkbox";
  required?: boolean;
  options?: Array<{ value: string; label: string }>;
  placeholder?: string;
  helpText?: string;
  stepId: string;
}
interface FormStep {
  id: string;
  title: string;
  description?: string;
}
interface FormCondition {
  fieldId: string;
  operator: string;
  value?: string;
}
interface PublicForm {
  key: string;
  versionId: string;
  versionNumber: number;
  fields: FormField[];
  steps: FormStep[];
  conditions: Record<string, FormCondition>;
  instrument?: {
    id: string;
    key: string;
    version: number;
    name: string;
    kind: string;
    scale: number | null;
    saveOnSubmission: boolean;
  };
}
interface EvaluationResult {
  instrumentKey: string;
  instrumentVersion: number;
  band: { key: string; label: string; summary: string };
  score: number | null;
  scoreFormatted: string | null;
  scoreUnit: string;
  currency: string | null;
  precision: number;
  rounding: string;
  scoreDisplay: string | null;
  scale: number | null;
  reasons: Array<{ key: string; label: string; value: number; formatted: string; unit: string }>;
  assumptions: string[];
  nextStep: string;
  indicative: boolean;
  routeToHuman: boolean;
}
interface SavedAssessment extends EvaluationResult {
  id: string;
  submissionId: string | null;
}

function isVisible(fieldId: string, form: PublicForm, answers: Record<string, unknown>): boolean {
  const condition = form.conditions[fieldId];
  if (!condition) return true;
  const value = answers[condition.fieldId];
  const answered =
    value !== undefined &&
    value !== null &&
    (typeof value === "string"
      ? value.trim().length > 0
      : Array.isArray(value)
        ? value.length > 0
        : true);
  switch (condition.operator) {
    case "is_answered":
      return answered;
    case "not_answered":
      return !answered;
    case "equals":
      return String(value ?? "") === (condition.value ?? "");
    case "not_equals":
      return String(value ?? "") !== (condition.value ?? "");
    case "includes":
      return Array.isArray(value)
        ? value.map(String).includes(condition.value ?? "")
        : String(value ?? "").includes(condition.value ?? "");
    default:
      return true;
  }
}

export default function PublicFormPage() {
  const params = useParams<{ key: string }>();
  const key = typeof params.key === "string" ? params.key : "";
  const [form, setForm] = useState<PublicForm | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [consents, setConsents] = useState({ marketing: false });
  const [busy, setBusy] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [submissionKey, setSubmissionKey] = useState(() => crypto.randomUUID());
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<EvaluationResult | null>(null);
  const [savedAssessment, setSavedAssessment] = useState<SavedAssessment | null>(null);
  const [trap, setTrap] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch(`/api/v1/public/forms/${encodeURIComponent(key)}`);
        if (!response.ok) {
          if (!cancelled) setError("This form is not available.");
          return;
        }
        const data = (await response.json()) as { form: PublicForm };
        if (!cancelled) setForm(data.form);
      } catch {
        if (!cancelled) setError("This form could not be loaded. Reload to try again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (key) void load();
    return () => {
      cancelled = true;
    };
  }, [key]);

  const visibleIds = useMemo(() => {
    if (!form) return new Set<string>();
    return new Set(
      form.fields.filter((field) => isVisible(field.id, form, answers)).map((field) => field.id),
    );
  }, [form, answers]);
  const visibleSteps = useMemo(
    () =>
      form?.steps.filter((step) =>
        form.fields.some((field) => field.stepId === step.id && visibleIds.has(field.id)),
      ) ?? [],
    [form, visibleIds],
  );
  const currentStep = visibleSteps[stepIndex] ?? visibleSteps[0];

  async function previewResultForForm() {
    if (busy || !form?.instrument) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/public/instruments/${encodeURIComponent(form.instrument.key)}/evaluate`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ version: form.instrument.version, answers }),
        },
      );
      const data = (await response.json().catch(() => null)) as
        | (EvaluationResult & { message?: string })
        | null;
      if (!response.ok) {
        setError(data?.message ?? "Result preview could not be calculated. Check your answers.");
        return;
      }
      setPreviewResult(data);
      setMessage("Indicative preview calculated. It has not been saved.");
    } catch {
      setError("Result preview could not be calculated.");
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setAnswers({});
    setConsents({ marketing: false });
    setStepIndex(0);
    setPreviewResult(null);
    setSavedAssessment(null);
    setReceiptId(null);
    setSubmissionKey(crypto.randomUUID());
    setTrap("");
    setError("");
    setMessage("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !form || !currentStep || stepIndex < visibleSteps.length - 1) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/public/forms/${encodeURIComponent(form.key)}/submissions`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": submissionKey,
          },
          body: JSON.stringify({
            versionId: form.versionId,
            answers,
            consents: [
              { purpose: "marketing_email", channel: "email", granted: consents.marketing },
            ],
            source: {
              pageUrl: `${window.location.origin}${window.location.pathname}`,
              submissionKey,
              ...(trap ? { trap } : {}),
            },
          }),
        },
      );
      const data = (await response.json().catch(() => null)) as {
        code?: string;
        message?: string;
        submissionId?: string | null;
        status?: string;
        assessment?: SavedAssessment;
      } | null;
      if (response.status === 409) {
        setError(
          data?.message ??
            "The form changed or this submission key was used with different answers. Reload and review.",
        );
        return;
      }
      if (!response.ok) {
        setError(
          data?.message ?? "The form could not be submitted. Your answers are still on this page.",
        );
        return;
      }
      setReceiptId(data?.submissionId ?? null);
      setSavedAssessment(data?.assessment ?? null);
      setMessage(
        data?.assessment
          ? "Submission received and assessment saved. A confirmation has been queued for the team."
          : "Submission received. A confirmation has been queued for the team.",
      );
    } catch {
      setError(
        "The connection failed. Keep this page open and retry; the submission is idempotent.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Form</h1>
        <p role="status">Loading form…</p>
      </>
    );
  }
  if (!form || !currentStep) {
    return (
      <>
        <h1>Form</h1>
        <p className="error" role="alert">
          {error || "This form is not available."}
        </p>
        <p>
          <a href="/">Back to home</a>
        </p>
      </>
    );
  }
  const showResult = savedAssessment ?? previewResult;
  const renderResult = (result: EvaluationResult, heading: string) => (
    <section>
      <h2>{heading}</h2>
      <p>
        <strong>{result.band.label}</strong>: {result.band.summary}
      </p>
      {result.scoreFormatted !== null ? (
        <p>
          {result.scoreDisplay ?? result.scoreFormatted}{" "}
          {result.currency ? `(${result.currency})` : result.scoreUnit} · precision{" "}
          {result.precision} · rounding {result.rounding}
          {result.scale !== null ? ` · scale 1–${result.scale}` : ""}.{" "}
          {result.indicative
            ? "This is an indicative estimate, not a diagnosis or guarantee."
            : "This instrument reports an informative result."}
        </p>
      ) : null}
      <h3>Explanation</h3>
      {result.reasons.length === 0 ? (
        <p>No separate reason values are configured.</p>
      ) : (
        <ul>
          {result.reasons.map((reason) => (
            <li key={reason.key}>
              {reason.label}: {reason.formatted} {reason.unit}
            </li>
          ))}
        </ul>
      )}
      {result.assumptions.length > 0 ? (
        <>
          <h3>Assumptions</h3>
          <ul>
            {result.assumptions.map((assumption) => (
              <li key={assumption}>{assumption}</li>
            ))}
          </ul>
        </>
      ) : null}
      <p>Next step: {result.nextStep}</p>
      {result.routeToHuman ? (
        <p>A qualified person should review this result before any decision is made.</p>
      ) : null}
    </section>
  );
  const stepFields = form.fields.filter(
    (field) => field.stepId === currentStep.id && visibleIds.has(field.id),
  );
  return (
    <>
      <h1>Form</h1>
      {receiptId ? (
        <section role="status">
          <h2>Thank you</h2>
          <p>
            Receipt {receiptId}. The team will follow up using the contact details you provided.
          </p>
          <p>
            Consent choices are recorded independently of service fulfilment and your result does
            not depend on marketing consent. You can change or withdraw optional consent at any time
            on the preferences page.
          </p>
          {savedAssessment ? renderResult(savedAssessment, "Saved assessment result") : null}
          <button type="button" onClick={restart}>
            Restart questionnaire
          </button>
        </section>
      ) : (
        <>
          {form.instrument ? (
            <section>
              <h2>{form.instrument.name}</h2>
              <p>
                Version {form.instrument.version} · {form.instrument.kind} questionnaire. Results
                are explanatory and may be indicative; text reasons are shown alongside any score.
              </p>
            </section>
          ) : null}
          {showResult
            ? renderResult(showResult, savedAssessment ? "Saved result" : "Indicative preview")
            : null}
          <form onSubmit={submit}>
            <h2>
              Step {stepIndex + 1} of {visibleSteps.length}: {currentStep.title}
            </h2>
            {currentStep.description ? <p>{currentStep.description}</p> : null}
            {stepFields.map((field) => (
              <div key={field.id}>
                <label htmlFor={`field-${field.id}`}>
                  {field.label}
                  {field.required ? " *" : ""}
                </label>
                {field.type === "long_text" ? (
                  <textarea
                    id={`field-${field.id}`}
                    value={
                      typeof answers[field.id] === "string" ? (answers[field.id] as string) : ""
                    }
                    onChange={(event) => setAnswers({ ...answers, [field.id]: event.target.value })}
                    placeholder={field.placeholder}
                  />
                ) : field.type === "select" ? (
                  <select
                    id={`field-${field.id}`}
                    value={
                      typeof answers[field.id] === "string" ? (answers[field.id] as string) : ""
                    }
                    onChange={(event) => setAnswers({ ...answers, [field.id]: event.target.value })}
                  >
                    <option value="">Choose…</option>
                    {(field.options ?? []).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : field.type === "checkbox" ? (
                  <input
                    id={`field-${field.id}`}
                    type="checkbox"
                    checked={answers[field.id] === true}
                    onChange={(event) =>
                      setAnswers({ ...answers, [field.id]: event.target.checked })
                    }
                  />
                ) : (
                  <input
                    id={`field-${field.id}`}
                    type={
                      field.type === "email" ? "email" : field.type === "phone" ? "tel" : "text"
                    }
                    value={
                      typeof answers[field.id] === "string" ? (answers[field.id] as string) : ""
                    }
                    onChange={(event) => setAnswers({ ...answers, [field.id]: event.target.value })}
                    placeholder={field.placeholder}
                  />
                )}
                {field.helpText ? <p>{field.helpText}</p> : null}
              </div>
            ))}
            {stepIndex === visibleSteps.length - 1 ? (
              <fieldset>
                <legend>Optional consent</legend>
                <label>
                  <input
                    type="checkbox"
                    checked={consents.marketing}
                    onChange={(event) => setConsents({ marketing: event.target.checked })}
                  />{" "}
                  Send marketing emails
                </label>
              </fieldset>
            ) : null}
            <div style={{ display: "none" }} aria-hidden="true">
              <label htmlFor="form-trap">Leave empty</label>
              <input
                id="form-trap"
                value={trap}
                onChange={(event) => setTrap(event.target.value)}
                tabIndex={-1}
                autoComplete="off"
              />
            </div>
            {error ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : null}
            {message ? <p role="status">{message}</p> : null}
            <button
              type="button"
              disabled={stepIndex === 0 || busy}
              onClick={() => setStepIndex((index) => Math.max(0, index - 1))}
            >
              Previous
            </button>{" "}
            {stepIndex < visibleSteps.length - 1 ? (
              <button
                type="button"
                onClick={() =>
                  setStepIndex((index) => Math.min(visibleSteps.length - 1, index + 1))
                }
              >
                Next
              </button>
            ) : (
              <button type="submit" disabled={busy}>
                Submit enquiry
              </button>
            )}{" "}
            {form.instrument ? (
              <button type="button" disabled={busy} onClick={() => void previewResultForForm()}>
                Preview result without saving
              </button>
            ) : null}{" "}
            <button type="button" disabled={busy} onClick={restart}>
              Restart
            </button>
          </form>
        </>
      )}
    </>
  );
}
