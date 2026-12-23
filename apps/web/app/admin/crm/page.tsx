"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Channel {
  id: string;
  kind: string;
  normalized: string;
  verifiedAt: number | null;
}

interface Contact {
  id: string;
  display: string;
  state: string;
  mergedIntoId: string | null;
  revision: number;
}

interface ContactItem {
  contact: Contact;
  channels: Channel[];
}

interface Lead {
  id: string;
  contactId: string;
  stageId: string;
  source: string;
  score: number;
}

interface Activity {
  id: string;
  contactId: string;
  sourceKey: string;
  kind: string;
  at: number;
  summary: Record<string, unknown>;
}

interface Note {
  id: string;
  authorUserId: string;
  visibility: string;
  body: string;
  createdAt: number;
}

interface ContactDetail {
  contact: Contact;
  channels: Channel[];
  leads: Lead[];
  activities: Activity[];
  notes: Note[];
}

interface Review {
  id: string;
  kind: string;
  status: string;
  candidateContactIds: string[];
  newContactId: string | null;
}

interface Stage {
  id: string;
  pipeline: string;
  label: string;
  position: number;
}

interface RoleStage {
  stage: Stage;
  leads: Lead[];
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

export default function CrmAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [query, setQuery] = useState("");
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [selected, setSelected] = useState<ContactDetail | null>(null);
  const [pipeline, setPipeline] = useState<RoleStage[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [mergeId, setMergeId] = useState<string | null>(null);
  const [enquiry, setEnquiry] = useState({
    display: "",
    email: "",
    phone: "",
    verifiedSubject: "",
    sourceKey: "",
    source: "reception",
  });
  const [note, setNote] = useState({ body: "", visibility: "team" });
  const [merge, setMerge] = useState({ sourceId: "", sourceVersion: "1" });

  const loadContacts = useCallback(async (search: string) => {
    const response = await fetch(
      `/api/v1/contacts${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ""}`,
      { credentials: "same-origin" },
    );
    if (!response.ok) {
      setError(await errorMessage(response, "Contacts could not be loaded."));
      setContacts([]);
      return;
    }
    const data = (await response.json()) as { contacts: ContactItem[] };
    setContacts(data.contacts);
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const [pipelineResponse, reviewResponse] = await Promise.all([
        fetch("/api/v1/crm/pipeline", { credentials: "same-origin" }),
        fetch("/api/v1/crm/reviews?status=open", { credentials: "same-origin" }),
      ]);
      if (!pipelineResponse.ok) {
        setError(await errorMessage(pipelineResponse, "Pipeline could not be loaded."));
        return;
      }
      const pipelineData = (await pipelineResponse.json()) as { stages: RoleStage[] };
      setPipeline(pipelineData.stages);
      if (reviewResponse.ok) {
        const reviewData = (await reviewResponse.json()) as { reviews: Review[] };
        setReviews(reviewData.reviews);
      }
    } catch {
      setError("CRM overview could not be loaded. Check the connection and reload.");
    }
  }, []);

  const openContact = useCallback(async (contactId: string) => {
    setError("");
    const response = await fetch(`/api/v1/contacts/${contactId}`, {
      credentials: "same-origin",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Contact could not be loaded."));
      return;
    }
    setSelected((await response.json()) as ContactDetail);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function initial() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: { email?: string };
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (cancelled) return;
        setEmail(session.user.email ?? "");
        await loadContacts("");
        await loadOverview();
      } catch {
        if (!cancelled) setError("CRM could not be loaded. Check the connection and reload.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void initial();
    return () => {
      cancelled = true;
    };
  }, [loadContacts, loadOverview]);

  async function searchContacts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await loadContacts(query);
    } catch {
      setError("Contacts could not be searched.");
    } finally {
      setBusy(false);
    }
  }

  async function submitEnquiry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    const channels = [];
    if (enquiry.email.trim()) channels.push({ kind: "email", value: enquiry.email.trim() });
    if (enquiry.phone.trim()) channels.push({ kind: "phone", value: enquiry.phone.trim() });
    if (!enquiry.display.trim() && !enquiry.verifiedSubject.trim() && channels.length === 0) {
      setError("Enter a name, verified subject, email or phone for the enquiry.");
      return;
    }
    if (!enquiry.sourceKey.trim()) {
      setError("Enter the enquiry source key so retries stay deduplicated.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/v1/contacts/intake", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          ...(enquiry.display.trim() ? { display: enquiry.display.trim() } : {}),
          ...(enquiry.verifiedSubject.trim()
            ? { verifiedSubject: enquiry.verifiedSubject.trim() }
            : {}),
          ...(channels.length > 0 ? { channels } : {}),
          source: enquiry.source.trim() || "reception",
          activity: { sourceKey: enquiry.sourceKey.trim(), kind: "enquiry" },
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Enquiry could not be recorded."));
        return;
      }
      const data = (await response.json()) as {
        resolution: string;
        contact: Contact;
        reviewId: string | null;
      };
      setMessage(
        data.reviewId
          ? `Enquiry saved (${data.resolution}). A duplicate review ${data.reviewId} needs staff attention; no contact was merged.`
          : `Enquiry saved (${data.resolution}) for contact ${data.contact.id}.`,
      );
      setEnquiry({
        display: "",
        email: "",
        phone: "",
        verifiedSubject: "",
        sourceKey: "",
        source: "reception",
      });
      await loadContacts(query);
      await loadOverview();
      await openContact(data.contact.id);
    } catch {
      setError("Enquiry could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selected) return;
    setError("");
    setMessage("");
    if (!note.body.trim()) {
      setError("Write a note before saving.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/contacts/${selected.contact.id}/notes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ body: note.body.trim(), visibility: note.visibility }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Note could not be saved."));
        return;
      }
      setNote({ body: "", visibility: "team" });
      setMessage("Note saved.");
      await openContact(selected.contact.id);
    } catch {
      setError("Note could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function submitMerge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selected) return;
    setError("");
    setMessage("");
    const version = Number(merge.sourceVersion);
    if (!merge.sourceId.trim() || !Number.isInteger(version) || version < 1) {
      setError("Enter the source contact id and its current revision.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/contacts/${selected.contact.id}/merge`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          sourceId: merge.sourceId.trim(),
          sourceVersion: version,
          choices: { display: "canonical" },
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Contacts could not be merged."));
        return;
      }
      const data = (await response.json()) as {
        mergeId: string;
        canonicalId: string;
        moved: { channels: number; activities: number; leads: number; notes: number };
        consentAdjusted: number;
      };
      setMergeId(data.mergeId);
      setMessage(
        `Merged into ${data.canonicalId}. Moved ${data.moved.channels} channels, ${data.moved.activities} activities, ${data.moved.leads} leads and ${data.moved.notes} notes; ${data.consentAdjusted} consent choices tightened.`,
      );
      setMerge({ sourceId: "", sourceVersion: "1" });
      await loadContacts(query);
      await loadOverview();
      await openContact(data.canonicalId);
    } catch {
      setError("Contacts could not be merged.");
    } finally {
      setBusy(false);
    }
  }

  async function reverseMerge() {
    if (busy || !mergeId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/contacts/merges/${mergeId}/reverse`, {
        method: "POST",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Merge could not be reversed."));
        return;
      }
      setMessage(
        "Merge reversed; aliases and history were restored. Consent choices stay restrictive.",
      );
      setMergeId(null);
      await loadContacts(query);
      await loadOverview();
      if (selected) await openContact(selected.contact.id);
    } catch {
      setError("Merge could not be reversed.");
    } finally {
      setBusy(false);
    }
  }

  async function resolveReview(reviewId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/crm/reviews/${reviewId}/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ status: "dismissed" }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Review could not be resolved."));
        return;
      }
      setMessage("Duplicate review dismissed without merging.");
      await loadOverview();
    } catch {
      setError("Review could not be resolved.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>CRM contacts and enquiries</h1>
        <p role="status">Loading contacts…</p>
      </>
    );
  }

  return (
    <>
      <h1>CRM contacts and enquiries</h1>
      <p>
        Searchable contacts, pipeline, duplicate reviews, timeline and scoped notes for the
        reception team. Signed in as <strong>{email}</strong>.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="status" role="status">
          {message}
        </p>
      ) : null}

      <section aria-labelledby="contact-search-heading">
        <h2 id="contact-search-heading">Search contacts</h2>
        <form onSubmit={searchContacts}>
          <label>
            Name, email, phone or subject
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Returning contact"
            />
          </label>{" "}
          <button type="submit" disabled={busy}>
            Search
          </button>
        </form>
        <ul>
          {contacts.map((item) => (
            <li key={item.contact.id}>
              <strong>{item.contact.display}</strong> · {item.contact.state} · revision{" "}
              {item.contact.revision} ·{" "}
              {item.channels.map((channel) => `${channel.kind}:${channel.normalized}`).join(", ") ||
                "no channels"}{" "}
              <button type="button" onClick={() => void openContact(item.contact.id)}>
                Open timeline
              </button>
            </li>
          ))}
        </ul>
        {contacts.length === 0 ? <p>No contacts match this search.</p> : null}
      </section>

      <section aria-labelledby="record-enquiry-heading">
        <h2 id="record-enquiry-heading">Record an enquiry</h2>
        <form onSubmit={submitEnquiry}>
          <label>
            Display name
            <input
              value={enquiry.display}
              onChange={(event) => setEnquiry({ ...enquiry, display: event.target.value })}
            />
          </label>{" "}
          <label>
            Email
            <input
              value={enquiry.email}
              onChange={(event) => setEnquiry({ ...enquiry, email: event.target.value })}
            />
          </label>{" "}
          <label>
            Phone
            <input
              value={enquiry.phone}
              onChange={(event) => setEnquiry({ ...enquiry, phone: event.target.value })}
            />
          </label>{" "}
          <label>
            Verified subject
            <input
              value={enquiry.verifiedSubject}
              onChange={(event) => setEnquiry({ ...enquiry, verifiedSubject: event.target.value })}
              placeholder="Only when identity was verified"
            />
          </label>{" "}
          <label>
            Source key
            <input
              value={enquiry.sourceKey}
              onChange={(event) => setEnquiry({ ...enquiry, sourceKey: event.target.value })}
              placeholder="Unique form event id"
            />
          </label>{" "}
          <label>
            Source
            <input
              value={enquiry.source}
              onChange={(event) => setEnquiry({ ...enquiry, source: event.target.value })}
            />
          </label>{" "}
          <button type="submit" disabled={busy}>
            Save enquiry
          </button>
        </form>
        <p>
          Sharing a phone or email with an existing contact creates a candidate and review task
          instead of merging people automatically.
        </p>
      </section>

      {selected ? (
        <section aria-labelledby="contact-detail-heading">
          <h2 id="contact-detail-heading">
            {selected.contact.display} ({selected.contact.state})
          </h2>
          <p>
            Contact {selected.contact.id} · revision {selected.contact.revision} ·{" "}
            {selected.channels.map((channel) => `${channel.kind}:${channel.normalized}`).join(", ")}
          </p>
          <h3>Timeline</h3>
          <ol>
            {[...selected.activities]
              .sort((left, right) => left.at - right.at)
              .map((activity) => (
                <li key={activity.id}>
                  {new Date(activity.at).toISOString()} · {activity.kind} · {activity.sourceKey}
                </li>
              ))}
          </ol>
          <h3>Leads</h3>
          <p>
            {selected.leads.length} lead(s) across {pipeline.length} stage(s).
          </p>
          <h3>Scoped notes</h3>
          <ul>
            {selected.notes.map((item) => (
              <li key={item.id}>
                <strong>{item.visibility}</strong>: {item.body}
              </li>
            ))}
          </ul>
          <form onSubmit={addNote}>
            <label>
              Note text
              <textarea
                value={note.body}
                onChange={(event) => setNote({ ...note, body: event.target.value })}
              />
            </label>{" "}
            <label>
              Visibility
              <select
                value={note.visibility}
                onChange={(event) => setNote({ ...note, visibility: event.target.value })}
              >
                <option value="team">Team</option>
                <option value="private">Private to me</option>
              </select>
            </label>{" "}
            <button type="submit" disabled={busy}>
              Save note
            </button>
          </form>
          <h3>Merge duplicate</h3>
          <form onSubmit={submitMerge}>
            <label>
              Source contact id
              <input
                value={merge.sourceId}
                onChange={(event) => setMerge({ ...merge, sourceId: event.target.value })}
              />
            </label>{" "}
            <label>
              Source revision
              <input
                value={merge.sourceVersion}
                onChange={(event) => setMerge({ ...merge, sourceVersion: event.target.value })}
              />
            </label>{" "}
            <button type="submit" disabled={busy}>
              Merge into this contact
            </button>
          </form>
          {mergeId ? (
            <button type="button" onClick={() => void reverseMerge()} disabled={busy}>
              Reverse last merge
            </button>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="pipeline-heading">
        <h2 id="pipeline-heading">Pipeline</h2>
        {pipeline.map((stage) => (
          <div key={stage.stage.id}>
            <h3>
              {stage.stage.label} ({stage.leads.length})
            </h3>
            <ul>
              {stage.leads.map((lead) => (
                <li key={lead.id}>
                  {lead.contactId} · {lead.source} · score {lead.score}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section aria-labelledby="reviews-heading">
        <h2 id="reviews-heading">Duplicate reviews</h2>
        {reviews.length === 0 ? <p>No open duplicate reviews.</p> : null}
        <ul>
          {reviews.map((review) => (
            <li key={review.id}>
              <strong>{review.kind}</strong> · candidate count {review.candidateContactIds.length} ·
              new contact {review.newContactId ?? "n/a"}{" "}
              <button type="button" onClick={() => void resolveReview(review.id)} disabled={busy}>
                Dismiss review
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
