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
  const [submissionKey] = useState(() => crypto.randomUUID());
  const [receiptId, setReceiptId] = useState<string | null>(null);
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
      setMessage("Submission received. A confirmation has been queued for the team.");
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
            Consent choices are recorded independently of service fulfilment. You can change or
            withdraw optional consent at any time on the preferences page.
          </p>
        </section>
      ) : (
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
                  value={typeof answers[field.id] === "string" ? (answers[field.id] as string) : ""}
                  onChange={(event) => setAnswers({ ...answers, [field.id]: event.target.value })}
                  placeholder={field.placeholder}
                />
              ) : field.type === "select" ? (
                <select
                  id={`field-${field.id}`}
                  value={typeof answers[field.id] === "string" ? (answers[field.id] as string) : ""}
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
                  onChange={(event) => setAnswers({ ...answers, [field.id]: event.target.checked })}
                />
              ) : (
                <input
                  id={`field-${field.id}`}
                  type={field.type === "email" ? "email" : field.type === "phone" ? "tel" : "text"}
                  value={typeof answers[field.id] === "string" ? (answers[field.id] as string) : ""}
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
              onClick={() => setStepIndex((index) => Math.min(visibleSteps.length - 1, index + 1))}
            >
              Next
            </button>
          ) : (
            <button type="submit" disabled={busy}>
              Submit enquiry
            </button>
          )}
        </form>
      )}
    </>
  );
}
