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
  scope: string;
  note: string | null;
  revokedAt: number | null;
}
interface DocumentReminder {
  id: string;
  sourceKey: string;
  scheduledFor: number;
  state: string;
  note: string | null;
  sentAt: number | null;
}
interface DocumentSignature {
  id: string;
  versionId: string;
  signerSubject: string;
  signerUserId: string;
  digest: string;
  statement: string;
  evidence: Record<string, unknown>;
  signedAt: number;
  createdAt: number;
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
  reminders: DocumentReminder[];
  signatures: DocumentSignature[];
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
  const [focusedChecklistId, setFocusedChecklistId] = useState("");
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
  const [grantSubject, setGrantSubject] = useState<Record<string, string>>({});
  const [grantNote, setGrantNote] = useState<Record<string, string>>({});
  const [reminderForms, setReminderForms] = useState<
    Record<string, { sourceKey: string; scheduledLocal: string; note: string }>
  >({});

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

  async function runAction(action: () => Promise<Response>, success: string): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await action();
      if (!response.ok) {
        setError(await errorMessage(response, "The document action failed."));
        return false;
      }
      setMessage(success);
      await load();
      return true;
    } catch {
      setError("The document action failed. Retry keeps saved state.");
      return false;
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
    const subject = grantSubject[versionId]?.trim() || `contact:${checklist.contactId}`;
    await runAction(
      () =>
        fetch(`/api/v1/document-versions/${encodeURIComponent(versionId)}/grants`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            subject,
            expiresAt,
            scope: "download",
            ...(grantNote[versionId]?.trim() ? { note: grantNote[versionId]?.trim() } : {}),
          }),
        }),
      "Document share grant created.",
    );
  }

  async function scheduleReminder(checklist: DocumentChecklist) {
    const draft = reminderForms[checklist.id] ?? {
      sourceKey: "",
      scheduledLocal: "",
      note: "",
    };
    const scheduledFor = draft.scheduledLocal ? Date.parse(draft.scheduledLocal) : Number.NaN;
    if (!draft.sourceKey.trim() || !Number.isFinite(scheduledFor)) {
      setError("Reminder needs sourceKey and a scheduled date/time.");
      return;
    }
    const ok = await runAction(
      () =>
        fetch(`/api/v1/document-checklists/${encodeURIComponent(checklist.id)}/reminders`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sourceKey: draft.sourceKey.trim(),
            scheduledFor,
            ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
          }),
        }),
      "Deadline reminder scheduled.",
    );
    if (ok) {
      setReminderForms({
        ...reminderForms,
        [checklist.id]: { sourceKey: "", scheduledLocal: "", note: "" },
      });
    }
  }

  async function cancelReminder(checklistId: string, reminderId: string) {
    await runAction(
      () =>
        fetch(
          `/api/v1/document-checklists/${encodeURIComponent(checklistId)}/reminders/${encodeURIComponent(reminderId)}/cancel`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: "{}",
          },
        ),
      "Deadline reminder cancelled.",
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

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("checklist");
    if (requested && requested.trim().length > 0) setFocusedChecklistId(requested.trim());
  }, []);

  const focusedChecklist =
    focusedChecklistId.length > 0
      ? (checklists.find((checklist) => checklist.id === focusedChecklistId) ?? null)
      : null;
  const visibleChecklists =
    focusedChecklistId.length > 0 ? (focusedChecklist ? [focusedChecklist] : []) : checklists;
  function showAllChecklists() {
    setFocusedChecklistId("");
    window.history.replaceState(null, "", "/admin/documents");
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
        Signature evidence is bound to one immutable version and digest. A replacement upload is
        always a new quarantine/review cycle and never inherits an earlier signature.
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
        {focusedChecklistId.length > 0 ? (
          <div role="status">
            {focusedChecklist ? (
              <p>
                Showing the checklist linked from your search or reference ({focusedChecklist.id}).
                Contact {focusedChecklist.contactId}.
              </p>
            ) : (
              <p>The linked checklist was not found in your permitted checklists.</p>
            )}
            <button type="button" className="secondary" onClick={showAllChecklists}>
              Show all checklists
            </button>
          </div>
        ) : null}
        {checklists.length === 0 ? <p>No document checklists yet.</p> : null}
        {visibleChecklists.map((checklist) => (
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
                          <label>
                            Share subject (contact ID; defaults to checklist contact)
                            <input
                              placeholder={`contact:${checklist.contactId}`}
                              value={grantSubject[version.id] ?? ""}
                              onChange={(event) =>
                                setGrantSubject({
                                  ...grantSubject,
                                  [version.id]: event.target.value,
                                })
                              }
                            />
                          </label>
                          <label>
                            Share note (optional)
                            <input
                              value={grantNote[version.id] ?? ""}
                              onChange={(event) =>
                                setGrantNote({ ...grantNote, [version.id]: event.target.value })
                              }
                            />
                          </label>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void createGrant(checklist, version.id)}
                          >
                            Share scoped download
                          </button>
                        </div>
                      ) : null}
                      {checklist.signatures
                        .filter((signature) => signature.versionId === version.id)
                        .map((signature) => (
                          <div key={signature.id}>
                            <p>
                              <strong>Signed</strong> by {signature.signerSubject} at{" "}
                              {dateTimeValue(signature.signedAt)} · assurance{" "}
                              {String(signature.evidence.assurance ?? "standard")} · method{" "}
                              {String(signature.evidence.method ?? "portal_explicit_intent")}
                            </p>
                            <p>
                              Statement: {signature.statement} · digest {signature.digest} ·
                              evidence digest{" "}
                              {String(signature.evidence.evidenceDigest ?? "not recorded")}
                            </p>
                          </div>
                        ))}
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
                  {grant.subject} · scope {grant.scope} · expires {dateTimeValue(grant.expiresAt)} ·{" "}
                  {grant.revokedAt !== null ? "revoked" : "active"}
                  {grant.note ? ` · ${grant.note}` : ""}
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
            <h4>Deadline reminders</h4>
            {checklist.dueAt === null ? (
              <p>Set a checklist deadline to enable reminders.</p>
            ) : (
              <>
                {checklist.reminders.length === 0 ? <p>No reminders scheduled.</p> : null}
                <ul>
                  {checklist.reminders.map((reminder) => (
                    <li key={reminder.id}>
                      {reminder.sourceKey} · {reminder.state} · scheduled{" "}
                      {dateTimeValue(reminder.scheduledFor)}
                      {reminder.sentAt ? ` · sent ${dateTimeValue(reminder.sentAt)}` : ""}
                      {reminder.note ? ` · ${reminder.note}` : ""}{" "}
                      {reminder.state === "scheduled" ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void cancelReminder(checklist.id, reminder.id)}
                        >
                          Cancel reminder
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                <label>
                  Reminder source key
                  <input
                    value={reminderForms[checklist.id]?.sourceKey ?? ""}
                    onChange={(event) =>
                      setReminderForms({
                        ...reminderForms,
                        [checklist.id]: {
                          sourceKey: event.target.value,
                          scheduledLocal: reminderForms[checklist.id]?.scheduledLocal ?? "",
                          note: reminderForms[checklist.id]?.note ?? "",
                        },
                      })
                    }
                  />
                </label>
                <label>
                  Reminder scheduled for
                  <input
                    type="datetime-local"
                    value={reminderForms[checklist.id]?.scheduledLocal ?? ""}
                    onChange={(event) =>
                      setReminderForms({
                        ...reminderForms,
                        [checklist.id]: {
                          sourceKey: reminderForms[checklist.id]?.sourceKey ?? "",
                          scheduledLocal: event.target.value,
                          note: reminderForms[checklist.id]?.note ?? "",
                        },
                      })
                    }
                  />
                </label>
                <label>
                  Reminder note (optional)
                  <input
                    value={reminderForms[checklist.id]?.note ?? ""}
                    onChange={(event) =>
                      setReminderForms({
                        ...reminderForms,
                        [checklist.id]: {
                          sourceKey: reminderForms[checklist.id]?.sourceKey ?? "",
                          scheduledLocal: reminderForms[checklist.id]?.scheduledLocal ?? "",
                          note: event.target.value,
                        },
                      })
                    }
                  />
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void scheduleReminder(checklist)}
                >
                  Schedule deadline reminder
                </button>
              </>
            )}
          </article>
        ))}
      </section>
    </>
  );
}
