"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface DocumentVersion {
  id: string;
  number: number;
  filename: string;
  contentType: string;
  size: number;
  state: string;
  reviewReason: string | null;
  createdAt: number;
}
interface DocumentItem {
  id: string;
  label: string;
  required: boolean;
  allowedTypes: string[];
  state: string;
  versions: DocumentVersion[];
}
interface DocumentGrant {
  id: string;
  versionId: string;
  subject: string;
  expiresAt: number;
  revokedAt: number | null;
}
interface DocumentChecklist {
  id: string;
  contactId: string;
  contactDisplay: string;
  ownerUserId: string;
  dueAt: number | null;
  state: string;
  items: DocumentItem[];
  grants: DocumentGrant[];
  createdAt: number;
  updatedAt: number;
  revision: number;
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // use fallback
  }
  return fallback;
}

function dateTimeValue(value: number | null): string {
  if (value === null) return "";
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(value - offset).toISOString().slice(0, 16);
}

export default function DocumentsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [checklists, setChecklists] = useState<DocumentChecklist[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    contactId: "",
    ownerUserId: "",
    dueAt: "",
    labels: "",
  });
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const [grantExpiry, setGrantExpiry] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/document-checklists", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Document checklists could not be loaded."));
      return;
    }
    const body = (await response.json()) as { checklists: DocumentChecklist[] };
    setChecklists(body.checklists);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const response = await fetch("/api/auth/get-session", { credentials: "same-origin" });
        const session = (await response.json().catch(() => null)) as {
          user?: { id?: string };
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (!cancelled) {
          setForm((current) => ({
            ...current,
            ownerUserId: current.ownerUserId || (session.user?.id ?? ""),
          }));
          await load();
        }
      } catch {
        if (!cancelled) setError("Document checklists could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function runAction(action: () => Promise<Response>, success: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await action();
      if (!response.ok) {
        setError(await errorMessage(response, "The document action failed."));
        return;
      }
      setMessage(success);
      await load();
    } catch {
      setError("The document action failed. Retry keeps saved state.");
    } finally {
      setBusy(false);
    }
  }

  async function createChecklist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const labels = form.labels
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const dueAt = form.dueAt ? new Date(form.dueAt).getTime() : null;
    await runAction(
      () =>
        fetch("/api/v1/document-checklists", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            contactId: form.contactId,
            ownerUserId: form.ownerUserId,
            dueAt,
            items: labels.map((label) => ({ label, required: true })),
          }),
        }),
      "Document checklist created.",
    );
  }

  async function review(versionId: string, decision: "accept" | "needs_changes") {
    const reason = reviewReasons[versionId] ?? "";
    await runAction(
      () =>
        fetch(`/api/v1/document-versions/${encodeURIComponent(versionId)}/review`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ decision, reason }),
        }),
      decision === "accept" ? "Document version accepted." : "Correction requested.",
    );
  }

  async function createGrant(checklist: DocumentChecklist, versionId: string) {
    const expiry = grantExpiry[versionId] ?? "";
    const expiresAt = expiry ? new Date(expiry).getTime() : Date.now() + 24 * 60 * 60_000;
    await runAction(
      () =>
        fetch(`/api/v1/document-versions/${encodeURIComponent(versionId)}/grants`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            subject: `contact:${checklist.contactId}`,
            expiresAt,
          }),
        }),
      "Document share grant created.",
    );
  }

  async function revokeGrant(grantId: string) {
    await runAction(
      () =>
        fetch(`/api/v1/document-grants/${encodeURIComponent(grantId)}/revoke`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: "{}",
        }),
      "Document share revoked.",
    );
  }

  if (loading) {
    return (
      <>
        <h1>Documents and checklists</h1>
        <p role="status">Loading document checklists…</p>
      </>
    );
  }

  return (
    <>
      <h1>Documents and checklists</h1>
      <p>
        Request private files from a contact, review scanned versions and manage revocable customer
        downloads. Quarantined files never have a public URL.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/crm">CRM contacts</a> ·{" "}
        <a href="/admin/portal">Portal links</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <section aria-labelledby="document-create-heading">
        <h2 id="document-create-heading">Request documents</h2>
        <form onSubmit={createChecklist}>
          <label>
            Contact ID
            <input
              required
              value={form.contactId}
              onChange={(event) => setForm({ ...form, contactId: event.target.value })}
            />
          </label>
          <label>
            Owner user ID
            <input
              required
              value={form.ownerUserId}
              onChange={(event) => setForm({ ...form, ownerUserId: event.target.value })}
            />
          </label>
          <label>
            Due (optional)
            <input
              type="datetime-local"
              value={form.dueAt}
              onChange={(event) => setForm({ ...form, dueAt: event.target.value })}
            />
          </label>
          <label>
            Required items (one label per line)
            <textarea
              required
              rows={3}
              value={form.labels}
              onChange={(event) => setForm({ ...form, labels: event.target.value })}
            />
          </label>
          <button type="submit" disabled={busy}>
            Create checklist
          </button>
        </form>
      </section>
      <section aria-labelledby="document-list-heading">
        <h2 id="document-list-heading">Checklists</h2>
        {checklists.length === 0 ? <p>No document checklists yet.</p> : null}
        {checklists.map((checklist) => (
          <article key={checklist.id} aria-label={`Checklist for ${checklist.contactDisplay}`}>
            <h3>
              {checklist.contactDisplay} · {checklist.state}
            </h3>
            <p>
              Contact {checklist.contactId} · Owner {checklist.ownerUserId} · Due{" "}
              {dateTimeValue(checklist.dueAt) || "none"}
            </p>
            <ul>
              {checklist.items.map((item) => (
                <li key={item.id}>
                  <p>
                    <strong>{item.label}</strong> · {item.state}
                    {item.required ? " · required" : " · optional"} · allowed{" "}
                    {item.allowedTypes.join(", ")}
                  </p>
                  {item.versions.length === 0 ? <p>No uploads yet (missing).</p> : null}
                  {item.versions.map((version) => (
                    <div key={version.id}>
                      <p>
                        v{version.number} · {version.filename} · {version.contentType} ·{" "}
                        {version.size} bytes · {version.state}
                        {version.reviewReason ? ` · reason: ${version.reviewReason}` : ""}
                      </p>
                      {version.state === "ready_for_review" ? (
                        <div>
                          <input
                            aria-label={`Correction reason for ${version.filename}`}
                            placeholder="Correction reason"
                            value={reviewReasons[version.id] ?? ""}
                            onChange={(event) =>
                              setReviewReasons({
                                ...reviewReasons,
                                [version.id]: event.target.value,
                              })
                            }
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void review(version.id, "accept")}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void review(version.id, "needs_changes")}
                          >
                            Request correction
                          </button>
                        </div>
                      ) : null}
                      {version.state !== "quarantined" ? (
                        <p>
                          <a
                            href={`/api/v1/document-versions/${encodeURIComponent(version.id)}/download`}
                          >
                            Download {version.filename}
                          </a>
                        </p>
                      ) : (
                        <p>Quarantined until inspection completes.</p>
                      )}
                      {version.state !== "quarantined" ? (
                        <div>
                          <label>
                            Share expiry
                            <input
                              type="datetime-local"
                              value={grantExpiry[version.id] ?? ""}
                              onChange={(event) =>
                                setGrantExpiry({
                                  ...grantExpiry,
                                  [version.id]: event.target.value,
                                })
                              }
                            />
                          </label>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void createGrant(checklist, version.id)}
                          >
                            Share with customer
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
            <h4>Share grants</h4>
            {checklist.grants.length === 0 ? <p>No share grants.</p> : null}
            <ul>
              {checklist.grants.map((grant) => (
                <li key={grant.id}>
                  {grant.subject} · expires {dateTimeValue(grant.expiresAt)} ·{" "}
                  {grant.revokedAt !== null ? "revoked" : "active"}
                  {grant.revokedAt === null ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void revokeGrant(grant.id)}
                      >
                        Revoke
                      </button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </section>
    </>
  );
}
