"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface FormSummary {
  id: string;
  key: string;
  liveVersionId: string | null;
  revision: number;
}
interface FormVersion {
  id: string;
  formId: string;
  number: number;
  fields: Array<{ id: string; key: string; label: string; type: string; required?: boolean }>;
  steps: Array<{ id: string; title: string }>;
  publishedAt: number | null;
}
interface FormDetail {
  form: FormSummary;
  versions: FormVersion[];
}
interface Submission {
  id: string;
  versionId: string;
  status: string;
  identityStatus: string;
  contactId: string | null;
  reviewId: string | null;
  createdAt: number;
}

const DEFAULT_DEFINITION = JSON.stringify(
  {
    fields: [
      {
        id: "name",
        key: "name",
        label: "Name",
        type: "short_text",
        required: true,
        stepId: "step-1",
      },
      {
        id: "email",
        key: "email",
        label: "Email",
        type: "email",
        required: true,
        stepId: "step-1",
      },
      {
        id: "topic",
        key: "topic",
        label: "Topic",
        type: "select",
        required: true,
        stepId: "step-2",
        options: [
          { value: "facial", label: "Facial" },
          { value: "massage", label: "Massage" },
        ],
      },
      { id: "notes", key: "notes", label: "Notes", type: "long_text", stepId: "step-2" },
    ],
    steps: [
      { id: "step-1", title: "About you" },
      { id: "step-2", title: "Your enquiry" },
    ],
    conditions: {},
    actions: undefined,
  },
  null,
  2,
);

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fallback
  }
  return fallback;
}

export default function FormsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [forms, setForms] = useState<FormSummary[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<FormDetail | null>(null);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [newForm, setNewForm] = useState({ key: "contact-form", definition: DEFAULT_DEFINITION });
  const [versionDefinition, setVersionDefinition] = useState(DEFAULT_DEFINITION);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (selectId?: string) => {
      const response = await fetch("/api/v1/forms", { credentials: "same-origin" });
      if (response.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!response.ok) {
        setError(await errorMessage(response, "Forms could not be loaded."));
        return;
      }
      const data = (await response.json()) as { forms: FormSummary[] };
      setForms(data.forms);
      const nextId = selectId ?? selectedId ?? data.forms[0]?.id ?? "";
      setSelectedId(nextId);
      if (nextId) {
        const detailResponse = await fetch(`/api/v1/forms/${nextId}`, {
          credentials: "same-origin",
        });
        if (detailResponse.ok) setDetail((await detailResponse.json()) as FormDetail);
        const subsResponse = await fetch(`/api/v1/forms/${nextId}/submissions`, {
          credentials: "same-origin",
        });
        if (subsResponse.ok) {
          setSubmissions(
            ((await subsResponse.json()) as { submissions: Submission[] }).submissions,
          );
        }
      } else {
        setDetail(null);
        setSubmissions([]);
      }
    },
    [selectedId],
  );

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
        if (!cancelled) setError("Forms could not be loaded. Check the connection and reload.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function createForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const definition = JSON.parse(newForm.definition) as Record<string, unknown>;
      delete definition.actions;
      const response = await fetch("/api/v1/forms", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: newForm.key, ...definition }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "The form could not be created."));
        return;
      }
      const data = (await response.json()) as { form: FormSummary };
      setMessage(`Form ${data.form.key} created with draft version 1.`);
      await load(data.form.id);
    } catch {
      setError(
        "Definition must be valid JSON with fields, steps, conditions and optional actions.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function createVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selectedId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const definition = JSON.parse(versionDefinition) as Record<string, unknown>;
      delete definition.actions;
      const response = await fetch(`/api/v1/forms/${selectedId}/versions`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(definition),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "The form version could not be created."));
        return;
      }
      const data = (await response.json()) as { version: FormVersion };
      setMessage(`Draft version ${data.version.number} created.`);
      await load(selectedId);
    } catch {
      setError("Version definition must be valid JSON.");
    } finally {
      setBusy(false);
    }
  }

  async function publish(versionId: string) {
    if (busy || !selectedId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/forms/${selectedId}/versions/${versionId}/publish`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (!response.ok) {
        setError(await errorMessage(response, "The form version could not be published."));
        return;
      }
      setMessage(
        "Form version published; outstanding submissions for older versions will conflict.",
      );
      await load(selectedId);
    } catch {
      setError("The form version could not be published.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Forms</h1>
        <p role="status">Loading forms…</p>
      </>
    );
  }

  return (
    <>
      <h1>Forms</h1>
      <p>
        Conditional multi-step forms with server-side visible/required recomputation, idempotent
        submissions, CRM contact/activity actions, consent recording and durable notification
        intents.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/account">Account and devices</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="form-list-heading">
        <h2 id="form-list-heading">Form list</h2>
        {forms.length === 0 ? <p>No forms yet.</p> : null}
        <ul>
          {forms.map((form) => (
            <li key={form.id}>
              <strong>{form.key}</strong> · live {form.liveVersionId ? "published" : "draft"} ·
              revision {form.revision} ·{" "}
              <button type="button" onClick={() => void load(form.id)}>
                Inspect
              </button>
              {form.liveVersionId ? (
                <>
                  {" "}
                  · <a href={`/forms/${form.key}`}>Public form</a>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="create-form-heading">
        <h2 id="create-form-heading">Create form</h2>
        <form onSubmit={createForm}>
          <label htmlFor="form-key">Key</label>
          <input
            id="form-key"
            value={newForm.key}
            onChange={(event) => setNewForm({ ...newForm, key: event.target.value })}
            required
          />
          <label htmlFor="form-definition">Definition JSON</label>
          <textarea
            id="form-definition"
            rows={12}
            value={newForm.definition}
            onChange={(event) => setNewForm({ ...newForm, definition: event.target.value })}
          />
          <button type="submit" disabled={busy}>
            Create form
          </button>
        </form>
      </section>

      {detail ? (
        <section aria-labelledby="versions-heading">
          <h2 id="versions-heading">Versions for {detail.form.key}</h2>
          <ul>
            {detail.versions.map((version) => (
              <li key={version.id}>
                v{version.number} · {version.fields.length} fields · {version.steps.length} steps ·{" "}
                {detail.form.liveVersionId === version.id
                  ? "Live"
                  : version.publishedAt
                    ? "Previously published"
                    : "Draft"}{" "}
                <button
                  type="button"
                  disabled={busy || detail.form.liveVersionId === version.id}
                  onClick={() => void publish(version.id)}
                >
                  Publish
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={createVersion}>
            <label htmlFor="version-definition">New version definition JSON</label>
            <textarea
              id="version-definition"
              rows={10}
              value={versionDefinition}
              onChange={(event) => setVersionDefinition(event.target.value)}
            />
            <button type="submit" disabled={busy}>
              Create new draft version
            </button>
          </form>
          <h3>Submissions</h3>
          <p>
            <a href={`/api/v1/forms/${detail.form.id}/submissions/export.csv`}>
              Export submissions CSV
            </a>
          </p>
          {submissions.length === 0 ? <p>No submissions yet.</p> : null}
          <ul>
            {submissions.map((submission) => (
              <li key={submission.id}>
                <code>{submission.id}</code> · {submission.status} · {submission.identityStatus} ·
                version {submission.versionId} · {new Date(submission.createdAt).toLocaleString()}
                {submission.reviewId ? ` · review ${submission.reviewId}` : ""}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
