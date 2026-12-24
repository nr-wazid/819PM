"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Channel {
  id: string;
  kind: string;
  normalized: string;
  verifiedAt: number | null;
}

interface Tag {
  id: string;
  contactId: string;
  label: string;
  normalized: string;
  createdAt: number;
}

interface Contact {
  id: string;
  display: string;
  state: string;
  mergedIntoId: string | null;
  fields: Record<string, unknown>;
  revision: number;
}

interface ContactItem {
  contact: Contact;
  channels: Channel[];
  tags: Tag[];
}

interface TagSummary {
  label: string;
  normalized: string;
  contactCount: number;
}

interface ImportRowOutcome {
  rowNumber: number;
  rowKey: string;
  outcome: string;
  reason: string | null;
  contactId: string | null;
  reviewId: string | null;
  channelsAdded: number;
  tagsAdded: number;
  fieldsChanged: number;
}

interface ImportResult {
  runId: string;
  replayed: boolean;
  totalRows: number;
  created: number;
  updated: number;
  candidates: number;
  skipped: number;
  errors: number;
  rows: ImportRowOutcome[];
}

interface BulkOutcome {
  targetId: string;
  outcome: string;
  reason: string | null;
  contactId: string | null;
  tagsAdded: number;
  tagsRemoved: number;
  fieldsChanged: number;
}

interface BulkResult {
  runId: string;
  replayed: boolean;
  updated: number;
  skipped: number;
  tagsAdded: number;
  tagsRemoved: number;
  fieldsChanged: number;
  outcomes: BulkOutcome[];
}

interface BulkPreview {
  wouldUpdate: number;
  skipped: number;
  outcomes: BulkOutcome[];
}

interface ExportSummary {
  rowCount: number;
  maskedFields: string[];
  scope: string;
  contactIds: string[];
}

interface Lead {
  id: string;
  contactId: string;
  stageId: string;
  source: string;
  score: number;
  assignedUserId: string | null;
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
  tags: Tag[];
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

interface ScoreRule {
  id: string;
  label: string;
  metric: string;
  comparator: string;
  value: string;
  points: number;
  enabled: boolean;
  revision: number;
}

interface SegmentSummary {
  segment: {
    id: string;
    label: string;
    rules: Record<string, unknown>;
    revision: number;
  };
  memberCount: number;
}

interface SegmentMembers {
  segment: SegmentSummary["segment"];
  members: ContactItem[];
  count: number;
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

function splitList(value: string): string[] {
  return value
    .split(/[\n,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export default function CrmAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [query, setQuery] = useState("");
  const [tagQuery, setTagQuery] = useState("");
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [tagSummary, setTagSummary] = useState<TagSummary[]>([]);
  const [selected, setSelected] = useState<ContactDetail | null>(null);
  const [pipeline, setPipeline] = useState<RoleStage[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [mergeId, setMergeId] = useState<string | null>(null);
  const [importForm, setImportForm] = useState({
    idempotencyKey: "",
    rows: "",
  });
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [exportTag, setExportTag] = useState("");
  const [exportSummary, setExportSummary] = useState<ExportSummary | null>(null);
  const [bulkForm, setBulkForm] = useState({
    idempotencyKey: "",
    targetIds: "",
    addTags: "",
    removeTags: "",
    fields: "",
  });
  const [bulkPreview, setBulkPreview] = useState<BulkPreview | null>(null);
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
  const [tagLabel, setTagLabel] = useState("");
  const [fieldEdit, setFieldEdit] = useState("{}");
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
  const [scoreRules, setScoreRules] = useState<ScoreRule[]>([]);
  const [segments, setSegments] = useState<SegmentSummary[]>([]);
  const [segmentMembers, setSegmentMembers] = useState<SegmentMembers | null>(null);
  const [stageForm, setStageForm] = useState({ pipeline: "default", label: "", position: "" });
  const [stageEdit, setStageEdit] = useState({ id: "", label: "", position: "" });
  const [leadAction, setLeadAction] = useState({
    leadId: "",
    stageId: "",
    assignedUserId: "",
  });
  const [ruleForm, setRuleForm] = useState({
    label: "",
    metric: "activity_count",
    comparator: "gte",
    value: "1",
    points: "10",
    enabled: true,
  });
  const [segmentForm, setSegmentForm] = useState({
    label: "",
    rules: '{"minScore":10}',
  });

  const loadContacts = useCallback(async (search: string, tag = "") => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("q", search.trim());
    if (tag.trim()) params.set("tag", tag.trim());
    const suffix = params.toString();
    const response = await fetch(`/api/v1/contacts${suffix ? `?${suffix}` : ""}`, {
      credentials: "same-origin",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Contacts could not be loaded."));
      setContacts([]);
      return;
    }
    const data = (await response.json()) as { contacts: ContactItem[] };
    setContacts(data.contacts);
  }, []);

  const loadTagSummary = useCallback(async () => {
    const response = await fetch("/api/v1/crm/tags", { credentials: "same-origin" });
    if (!response.ok) {
      setTagSummary([]);
      return;
    }
    const data = (await response.json()) as { tags: TagSummary[] };
    setTagSummary(data.tags);
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const [pipelineResponse, reviewResponse, rulesResponse, segmentsResponse] = await Promise.all(
        [
          fetch("/api/v1/crm/pipeline", { credentials: "same-origin" }),
          fetch("/api/v1/crm/reviews?status=open", { credentials: "same-origin" }),
          fetch("/api/v1/crm/score-rules", { credentials: "same-origin" }),
          fetch("/api/v1/crm/segments", { credentials: "same-origin" }),
        ],
      );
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
      if (rulesResponse.ok) {
        const rulesData = (await rulesResponse.json()) as { rules: ScoreRule[] };
        setScoreRules(rulesData.rules);
      }
      if (segmentsResponse.ok) {
        const segmentsData = (await segmentsResponse.json()) as {
          segments: SegmentSummary[];
        };
        setSegments(segmentsData.segments);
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
    const detail = (await response.json()) as ContactDetail;
    setSelected(detail);
    setFieldEdit(JSON.stringify(detail.contact.fields ?? {}, null, 2));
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
        await Promise.all([loadContacts(""), loadOverview(), loadTagSummary()]);
        const queryContact = new URLSearchParams(window.location.search).get("contact");
        if (queryContact) await openContact(queryContact);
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
  }, [loadContacts, loadOverview, loadTagSummary, openContact]);

  async function searchContacts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await loadContacts(query, tagQuery);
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

  async function createStage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const position =
        stageForm.position.trim().length > 0 ? Number(stageForm.position) : undefined;
      const response = await fetch("/api/v1/crm/stages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          pipeline: stageForm.pipeline.trim() || "default",
          label: stageForm.label.trim(),
          ...(position !== undefined ? { position } : {}),
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Stage could not be created."));
        return;
      }
      const data = (await response.json()) as { stage: Stage };
      setMessage(`Stage ${data.stage.label} created at position ${data.stage.position}.`);
      setStageForm({ pipeline: stageForm.pipeline || "default", label: "", position: "" });
      await loadOverview();
    } catch {
      setError("Stage could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function updateStage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || stageEdit.id.trim().length === 0) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const position =
        stageEdit.position.trim().length > 0 ? Number(stageEdit.position) : undefined;
      const response = await fetch(`/api/v1/crm/stages/${encodeURIComponent(stageEdit.id)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          ...(stageEdit.label.trim().length > 0 ? { label: stageEdit.label.trim() } : {}),
          ...(position !== undefined ? { position } : {}),
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Stage could not be updated."));
        return;
      }
      setMessage("Stage updated; leads keep their stage ID and see the new label/position.");
      setStageEdit({ id: "", label: "", position: "" });
      await loadOverview();
    } catch {
      setError("Stage could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteStage(stageId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/crm/stages/${encodeURIComponent(stageId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Stage could not be deleted."));
        return;
      }
      setMessage("Empty stage deleted.");
      await loadOverview();
    } catch {
      setError("Stage could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  async function submitLeadAction(path: "stage" | "assign") {
    if (busy || leadAction.leadId.trim().length === 0) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/crm/leads/${encodeURIComponent(leadAction.leadId.trim())}/${path}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(
            path === "stage"
              ? { stageId: leadAction.stageId.trim() }
              : {
                  assignedUserId:
                    leadAction.assignedUserId.trim().length > 0
                      ? leadAction.assignedUserId.trim()
                      : null,
                },
          ),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Lead could not be updated."));
        return;
      }
      setMessage(
        path === "stage"
          ? "Lead moved to the selected stage."
          : "Lead reassigned; the previous restricted assignee no longer sees this contact or lead.",
      );
      await loadOverview();
      await loadContacts(query);
    } catch {
      setError("Lead could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function createScoreRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/crm/score-rules", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          label: ruleForm.label.trim(),
          metric: ruleForm.metric,
          comparator: ruleForm.comparator,
          value: ruleForm.value.trim(),
          points: Number(ruleForm.points),
          enabled: ruleForm.enabled,
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Scoring rule could not be created."));
        return;
      }
      const data = (await response.json()) as {
        rule: ScoreRule;
        rescoredLeadCount: number;
      };
      setMessage(
        `Scoring rule ${data.rule.label} saved; ${data.rescoredLeadCount} lead(s) rescored.`,
      );
      setRuleForm({ ...ruleForm, label: "" });
      await loadOverview();
    } catch {
      setError("Scoring rule could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteScoreRule(ruleId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/crm/score-rules/${encodeURIComponent(ruleId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Scoring rule could not be deleted."));
        return;
      }
      const data = (await response.json()) as { rescoredLeadCount: number };
      setMessage(`Scoring rule deleted; ${data.rescoredLeadCount} lead(s) rescored.`);
      await loadOverview();
    } catch {
      setError("Scoring rule could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  async function createSegment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      let rules: unknown;
      try {
        rules = JSON.parse(segmentForm.rules);
      } catch {
        setError("Segment rules must be valid JSON.");
        return;
      }
      const response = await fetch("/api/v1/crm/segments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ label: segmentForm.label.trim(), rules }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Segment could not be created."));
        return;
      }
      setMessage("Dynamic segment created; members are evaluated when viewed.");
      setSegmentForm({ label: "", rules: '{"minScore":10}' });
      await loadOverview();
    } catch {
      setError("Segment could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function viewSegmentMembers(segmentId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/crm/segments/${encodeURIComponent(segmentId)}/members`,
        {
          credentials: "same-origin",
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Segment members could not be loaded."));
        return;
      }
      setSegmentMembers((await response.json()) as SegmentMembers);
    } catch {
      setError("Segment members could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteSegment(segmentId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/crm/segments/${encodeURIComponent(segmentId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Segment could not be deleted."));
        return;
      }
      setMessage("Segment deleted.");
      setSegmentMembers((current) => (current?.segment.id === segmentId ? null : current));
      await loadOverview();
    } catch {
      setError("Segment could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  async function submitImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      let rows: unknown;
      try {
        rows = JSON.parse(importForm.rows);
      } catch {
        setError("Import rows must be a valid JSON array.");
        return;
      }
      if (!Array.isArray(rows)) {
        setError("Import rows must be a JSON array.");
        return;
      }
      const response = await fetch("/api/v1/crm/contacts/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          idempotencyKey: importForm.idempotencyKey.trim(),
          rows,
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Contacts could not be imported."));
        return;
      }
      const result = (await response.json()) as ImportResult;
      setImportResult(result);
      setMessage(
        `Import ${result.replayed ? "replayed" : "saved"}: ${result.created} created, ${result.updated} updated, ${result.candidates} candidate(s), ${result.skipped} skipped, ${result.errors} error(s).`,
      );
      await loadContacts(query, tagQuery);
      await loadTagSummary();
      await loadOverview();
    } catch {
      setError("Contacts could not be imported.");
    } finally {
      setBusy(false);
    }
  }

  async function runExport() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const params = new URLSearchParams();
      if (exportTag.trim()) params.set("tag", exportTag.trim());
      const suffix = params.toString();
      const response = await fetch(`/api/v1/crm/contacts/export${suffix ? `?${suffix}` : ""}`, {
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Contacts could not be exported."));
        return;
      }
      const data = (await response.json()) as {
        rowCount: number;
        maskedFields: string[];
        scope: string;
        rows: Array<{ contactId: string }>;
      };
      setExportSummary({
        rowCount: data.rowCount,
        maskedFields: data.maskedFields,
        scope: data.scope,
        contactIds: data.rows.map((row) => row.contactId),
      });
      setMessage(
        `Exported ${data.rowCount} contact(s) for ${data.scope} scope; ${data.maskedFields.length} masked field key(s) omitted.`,
      );
    } catch {
      setError("Contacts could not be exported.");
    } finally {
      setBusy(false);
    }
  }

  function buildBulkChanges() {
    const addTags = splitList(bulkForm.addTags);
    const removeTags = splitList(bulkForm.removeTags);
    let fields: Record<string, unknown> | undefined;
    if (bulkForm.fields.trim().length > 0) {
      try {
        const parsed = JSON.parse(bulkForm.fields) as unknown;
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          setError("Bulk custom fields must be a JSON object.");
          return null;
        }
        fields = parsed as Record<string, unknown>;
      } catch {
        setError("Bulk custom fields must be valid JSON.");
        return null;
      }
    }
    if (addTags.length === 0 && removeTags.length === 0 && fields === undefined) {
      setError("Provide tags to add/remove or custom fields for the bulk change.");
      return null;
    }
    return {
      ...(addTags.length > 0 ? { addTags } : {}),
      ...(removeTags.length > 0 ? { removeTags } : {}),
      ...(fields !== undefined ? { fields } : {}),
    };
  }

  async function previewBulkChanges() {
    if (busy) return;
    const changes = buildBulkChanges();
    if (!changes) return;
    const targetIds = splitList(bulkForm.targetIds);
    if (targetIds.length === 0) {
      setError("Provide at least one target contact id for the bulk preview.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/crm/contacts/bulk/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ targetIds, changes }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Bulk preview could not be computed."));
        return;
      }
      const data = (await response.json()) as BulkPreview;
      setBulkPreview(data);
      setBulkResult(null);
      setMessage(
        `Bulk preview: ${data.wouldUpdate} target(s) would update, ${data.skipped} would skip.`,
      );
    } catch {
      setError("Bulk preview could not be computed.");
    } finally {
      setBusy(false);
    }
  }

  async function applyBulkChanges() {
    if (busy) return;
    if (bulkForm.idempotencyKey.trim().length === 0) {
      setError("Enter a bulk idempotency key so retries stay deduplicated.");
      return;
    }
    const changes = buildBulkChanges();
    if (!changes) return;
    const targetIds = splitList(bulkForm.targetIds);
    if (targetIds.length === 0) {
      setError("Provide at least one target contact id.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/crm/contacts/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          idempotencyKey: bulkForm.idempotencyKey.trim(),
          targetIds,
          changes,
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Bulk changes could not be applied."));
        return;
      }
      const data = (await response.json()) as BulkResult;
      setBulkResult(data);
      setBulkPreview(null);
      setMessage(
        `Bulk ${data.replayed ? "replayed" : "applied"}: ${data.updated} updated, ${data.skipped} skipped.`,
      );
      await loadContacts(query, tagQuery);
      await loadTagSummary();
      await loadOverview();
      if (selected) await openContact(selected.contact.id);
    } catch {
      setError("Bulk changes could not be applied.");
    } finally {
      setBusy(false);
    }
  }

  async function addContactTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selected) return;
    if (tagLabel.trim().length === 0) {
      setError("Enter a tag label.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/contacts/${encodeURIComponent(selected.contact.id)}/tags`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ label: tagLabel.trim() }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Tag could not be added."));
        return;
      }
      setTagLabel("");
      setMessage("Tag saved on contact.");
      await openContact(selected.contact.id);
      await loadContacts(query, tagQuery);
      await loadTagSummary();
    } catch {
      setError("Tag could not be added.");
    } finally {
      setBusy(false);
    }
  }

  async function removeContactTag(label: string) {
    if (busy || !selected) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/contacts/${encodeURIComponent(selected.contact.id)}/tags/${encodeURIComponent(label)}`,
        { method: "DELETE", credentials: "same-origin" },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Tag could not be removed."));
        return;
      }
      setMessage("Tag removed from contact.");
      await openContact(selected.contact.id);
      await loadContacts(query, tagQuery);
      await loadTagSummary();
    } catch {
      setError("Tag could not be removed.");
    } finally {
      setBusy(false);
    }
  }

  async function saveContactFields(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selected) return;
    let fields: Record<string, unknown>;
    try {
      const parsed = JSON.parse(fieldEdit) as unknown;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        setError("Custom fields must be a JSON object.");
        return;
      }
      fields = parsed as Record<string, unknown>;
    } catch {
      setError("Custom fields must be valid JSON.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/contacts/${encodeURIComponent(selected.contact.id)}/fields`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ fields }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Custom fields could not be saved."));
        return;
      }
      const data = (await response.json()) as {
        changedFieldCount: number;
        revision: number;
      };
      setMessage(
        `Custom fields saved (${data.changedFieldCount} changed, revision ${data.revision}).`,
      );
      await openContact(selected.contact.id);
      await loadContacts(query, tagQuery);
    } catch {
      setError("Custom fields could not be saved.");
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
          <label>
            Tag filter
            <input
              value={tagQuery}
              onChange={(event) => setTagQuery(event.target.value)}
              placeholder="exact tag label"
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
              · tags {item.tags.length > 0 ? item.tags.map((tag) => tag.label).join(", ") : "none"}{" "}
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
          <h3>Tags and custom fields</h3>
          <ul>
            {selected.tags.length === 0 ? <li>No tags on this contact.</li> : null}
            {selected.tags.map((tag) => (
              <li key={tag.id}>
                {tag.label}{" "}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void removeContactTag(tag.label)}
                >
                  Remove tag
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={addContactTag}>
            <label>
              Add tag
              <input
                value={tagLabel}
                onChange={(event) => setTagLabel(event.target.value)}
                placeholder="Tag label"
              />
            </label>{" "}
            <button type="submit" disabled={busy || tagLabel.trim().length === 0}>
              Save tag
            </button>
          </form>
          <p>
            Custom fields: <code>{JSON.stringify(selected.contact.fields ?? {})}</code>
          </p>
          <form onSubmit={saveContactFields}>
            <label>
              Custom fields JSON
              <textarea
                value={fieldEdit}
                onChange={(event) => setFieldEdit(event.target.value)}
                rows={3}
              />
            </label>{" "}
            <button type="submit" disabled={busy}>
              Save custom fields
            </button>
          </form>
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
                  Lead {lead.id} · contact {lead.contactId} · {lead.source} · score {lead.score} ·
                  assigned {lead.assignedUserId ?? "unassigned"}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section aria-labelledby="crm-config-heading">
        <h2 id="crm-config-heading">Stages, scoring, assignment, segments and private notes</h2>
        <h3>Configurable stages</h3>
        <ul>
          {pipeline.map((item) => (
            <li key={item.stage.id}>
              {item.stage.pipeline} / {item.stage.label} (position {item.stage.position}, rev{" "}
              {item.stage.position}) · stage {item.stage.id}{" "}
              <button
                type="button"
                disabled={busy || item.leads.length > 0}
                onClick={() => void deleteStage(item.stage.id)}
              >
                Delete empty stage
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={createStage}>
          <label>
            Pipeline
            <input
              value={stageForm.pipeline}
              onChange={(event) => setStageForm({ ...stageForm, pipeline: event.target.value })}
            />
          </label>{" "}
          <label>
            New stage label
            <input
              value={stageForm.label}
              onChange={(event) => setStageForm({ ...stageForm, label: event.target.value })}
            />
          </label>{" "}
          <label>
            Position (optional)
            <input
              value={stageForm.position}
              onChange={(event) => setStageForm({ ...stageForm, position: event.target.value })}
            />
          </label>{" "}
          <button type="submit" disabled={busy || stageForm.label.trim().length === 0}>
            Create stage
          </button>
        </form>
        <form onSubmit={updateStage}>
          <label>
            Stage ID to edit
            <input
              value={stageEdit.id}
              onChange={(event) => setStageEdit({ ...stageEdit, id: event.target.value })}
            />
          </label>{" "}
          <label>
            New label
            <input
              value={stageEdit.label}
              onChange={(event) => setStageEdit({ ...stageEdit, label: event.target.value })}
            />
          </label>{" "}
          <label>
            New position
            <input
              value={stageEdit.position}
              onChange={(event) => setStageEdit({ ...stageEdit, position: event.target.value })}
            />
          </label>{" "}
          <button type="submit" disabled={busy || stageEdit.id.trim().length === 0}>
            Update stage
          </button>
        </form>
        <h3>Lead stage and staff assignment</h3>
        <p>
          Assigning a lead also sets its contact owner. Restricted staff at the{" "}
          <code>assigned</code> scope lose access immediately after reassignment.
        </p>
        <label>
          Lead ID
          <input
            value={leadAction.leadId}
            onChange={(event) => setLeadAction({ ...leadAction, leadId: event.target.value })}
          />
        </label>{" "}
        <label>
          Stage ID
          <input
            value={leadAction.stageId}
            onChange={(event) => setLeadAction({ ...leadAction, stageId: event.target.value })}
          />
        </label>{" "}
        <button
          type="button"
          disabled={
            busy || leadAction.leadId.trim().length === 0 || leadAction.stageId.trim().length === 0
          }
          onClick={() => void submitLeadAction("stage")}
        >
          Move lead stage
        </button>{" "}
        <label>
          Assigned user ID (blank to unassign)
          <input
            value={leadAction.assignedUserId}
            onChange={(event) =>
              setLeadAction({ ...leadAction, assignedUserId: event.target.value })
            }
          />
        </label>{" "}
        <button
          type="button"
          disabled={busy || leadAction.leadId.trim().length === 0}
          onClick={() => void submitLeadAction("assign")}
        >
          Assign lead
        </button>
        <h3>Lead scoring rules</h3>
        <ul>
          {scoreRules.map((rule) => (
            <li key={rule.id}>
              <strong>{rule.label}</strong> · {rule.metric} {rule.comparator} {rule.value} · +
              {rule.points} points · {rule.enabled ? "enabled" : "disabled"} · rev {rule.revision}{" "}
              <button type="button" disabled={busy} onClick={() => void deleteScoreRule(rule.id)}>
                Delete rule
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={createScoreRule}>
          <label>
            Rule label
            <input
              value={ruleForm.label}
              onChange={(event) => setRuleForm({ ...ruleForm, label: event.target.value })}
            />
          </label>{" "}
          <label>
            Metric
            <select
              value={ruleForm.metric}
              onChange={(event) => setRuleForm({ ...ruleForm, metric: event.target.value })}
            >
              <option value="activity_count">activity_count</option>
              <option value="channel_count">channel_count</option>
              <option value="source">source</option>
              <option value="activity_kind">activity_kind</option>
            </select>
          </label>{" "}
          <label>
            Comparator
            <select
              value={ruleForm.comparator}
              onChange={(event) => setRuleForm({ ...ruleForm, comparator: event.target.value })}
            >
              <option value="gte">gte</option>
              <option value="eq">eq</option>
              <option value="contains">contains</option>
            </select>
          </label>{" "}
          <label>
            Value
            <input
              value={ruleForm.value}
              onChange={(event) => setRuleForm({ ...ruleForm, value: event.target.value })}
            />
          </label>{" "}
          <label>
            Points
            <input
              value={ruleForm.points}
              onChange={(event) => setRuleForm({ ...ruleForm, points: event.target.value })}
            />
          </label>{" "}
          <label>
            <input
              type="checkbox"
              checked={ruleForm.enabled}
              onChange={(event) => setRuleForm({ ...ruleForm, enabled: event.target.checked })}
            />
            Enabled
          </label>{" "}
          <button type="submit" disabled={busy || ruleForm.label.trim().length === 0}>
            Create scoring rule
          </button>
        </form>
        <h3>Dynamic segments</h3>
        <ul>
          {segments.map((item) => (
            <li key={item.segment.id}>
              <strong>{item.segment.label}</strong> · {item.memberCount} member(s) · rules{" "}
              <code>{JSON.stringify(item.segment.rules)}</code> · rev {item.segment.revision}{" "}
              <button
                type="button"
                disabled={busy}
                onClick={() => void viewSegmentMembers(item.segment.id)}
              >
                View members
              </button>{" "}
              <button
                type="button"
                disabled={busy}
                onClick={() => void deleteSegment(item.segment.id)}
              >
                Delete segment
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={createSegment}>
          <label>
            Segment label
            <input
              value={segmentForm.label}
              onChange={(event) => setSegmentForm({ ...segmentForm, label: event.target.value })}
            />
          </label>{" "}
          <label>
            Rules JSON
            <textarea
              value={segmentForm.rules}
              onChange={(event) => setSegmentForm({ ...segmentForm, rules: event.target.value })}
              rows={3}
            />
          </label>{" "}
          <button type="submit" disabled={busy || segmentForm.label.trim().length === 0}>
            Create dynamic segment
          </button>
        </form>
        {segmentMembers ? (
          <div>
            <h4>
              Members of {segmentMembers.segment.label} ({segmentMembers.count})
            </h4>
            <ul>
              {segmentMembers.members.map((item) => (
                <li key={item.contact.id}>
                  {item.contact.display} ({item.contact.state}) · {item.contact.id}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p>
          Private notes are visible only to their author; team notes remain visible to staff with
          access to the contact. Restricted staff only see contacts and leads assigned to them.
        </p>
      </section>

      <section aria-labelledby="import-export-heading">
        <h2 id="import-export-heading">Import and export contacts</h2>
        <h3>Import multiple channels, tags and custom fields</h3>
        <form onSubmit={submitImport}>
          <label>
            Import idempotency key
            <input
              value={importForm.idempotencyKey}
              onChange={(event) =>
                setImportForm({ ...importForm, idempotencyKey: event.target.value })
              }
              placeholder="Reuse to replay the same import safely"
            />
          </label>{" "}
          <label>
            Import rows JSON
            <textarea
              value={importForm.rows}
              onChange={(event) => setImportForm({ ...importForm, rows: event.target.value })}
              rows={4}
              placeholder='[{"display":"Contact name","channels":[{"kind":"email","value":"..."}],"tags":["..."],"fields":{"tier":"gold"}}]'
            />
          </label>{" "}
          <button type="submit" disabled={busy || importForm.idempotencyKey.trim().length === 0}>
            Import contacts
          </button>
        </form>
        {importResult ? (
          <div>
            <p>
              Import run {importResult.runId}
              {importResult.replayed ? " (replayed)" : ""}: {importResult.totalRows} row(s),{" "}
              {importResult.created} created, {importResult.updated} updated,{" "}
              {importResult.candidates} candidate(s), {importResult.skipped} skipped,{" "}
              {importResult.errors} error(s).
            </p>
            <ul>
              {importResult.rows.map((row) => (
                <li key={`${row.rowNumber}-${row.rowKey}`}>
                  Row {row.rowNumber} ({row.rowKey}): {row.outcome}
                  {row.reason ? ` · ${row.reason}` : ""}
                  {row.contactId ? ` · contact ${row.contactId}` : ""}
                  {row.reviewId ? ` · review ${row.reviewId}` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <h3>Export channels, tags and custom fields</h3>
        <label>
          Tag filter for export
          <input
            value={exportTag}
            onChange={(event) => setExportTag(event.target.value)}
            placeholder="Leave blank for all accessible contacts"
          />
        </label>{" "}
        <button type="button" onClick={() => void runExport()} disabled={busy}>
          Export contacts
        </button>{" "}
        <a
          href={`/api/v1/crm/contacts/export${
            exportTag.trim() ? `?tag=${encodeURIComponent(exportTag.trim())}` : ""
          }`}
          download
        >
          Download JSON export
        </a>
        {exportSummary ? (
          <div>
            <p>
              Exported {exportSummary.rowCount} contact(s) in {exportSummary.scope} scope. Omitted
              masked field keys: {exportSummary.maskedFields.join(", ") || "none"}.
            </p>
            <p>Contact ids: {exportSummary.contactIds.join(", ") || "none"}</p>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="bulk-heading">
        <h2 id="bulk-heading">Bulk changes with preview and audited skips</h2>
        <p>
          Each target is rechecked for access and current state. Skipped targets are audited and
          reported per row; reuse the idempotency key to replay safely.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void previewBulkChanges();
          }}
        >
          <label>
            Target contact ids (one per line or comma separated)
            <textarea
              value={bulkForm.targetIds}
              onChange={(event) => setBulkForm({ ...bulkForm, targetIds: event.target.value })}
              rows={2}
            />
          </label>{" "}
          <label>
            Tags to add
            <input
              value={bulkForm.addTags}
              onChange={(event) => setBulkForm({ ...bulkForm, addTags: event.target.value })}
              placeholder="vip, follow-up"
            />
          </label>{" "}
          <label>
            Tags to remove
            <input
              value={bulkForm.removeTags}
              onChange={(event) => setBulkForm({ ...bulkForm, removeTags: event.target.value })}
              placeholder="cold"
            />
          </label>{" "}
          <label>
            Custom fields JSON (null clears a field)
            <textarea
              value={bulkForm.fields}
              onChange={(event) => setBulkForm({ ...bulkForm, fields: event.target.value })}
              rows={2}
              placeholder='{"tier":"gold","legacy":null}'
            />
          </label>{" "}
          <label>
            Bulk idempotency key
            <input
              value={bulkForm.idempotencyKey}
              onChange={(event) => setBulkForm({ ...bulkForm, idempotencyKey: event.target.value })}
            />
          </label>{" "}
          <button type="submit" disabled={busy}>
            Preview bulk changes
          </button>{" "}
          <button type="button" onClick={() => void applyBulkChanges()} disabled={busy}>
            Apply bulk changes
          </button>
        </form>
        {bulkPreview ? (
          <div>
            <p>
              Preview: {bulkPreview.wouldUpdate} would update; {bulkPreview.skipped} would skip.
            </p>
            <ul>
              {bulkPreview.outcomes.map((entry) => (
                <li key={entry.targetId}>
                  {entry.targetId}: {entry.outcome}
                  {entry.reason ? ` · ${entry.reason}` : ""} · +{entry.tagsAdded} tag(s), -
                  {entry.tagsRemoved} tag(s), {entry.fieldsChanged} field(s)
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {bulkResult ? (
          <div>
            <p>
              Bulk run {bulkResult.runId}
              {bulkResult.replayed ? " (replayed)" : ""}: {bulkResult.updated} updated,{" "}
              {bulkResult.skipped} skipped, +{bulkResult.tagsAdded} tag(s), -
              {bulkResult.tagsRemoved} tag(s), {bulkResult.fieldsChanged} field change(s).
            </p>
            <ul>
              {bulkResult.outcomes.map((entry) => (
                <li key={entry.targetId}>
                  {entry.targetId}: {entry.outcome}
                  {entry.reason ? ` · ${entry.reason}` : ""}
                  {entry.contactId ? ` · contact ${entry.contactId}` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="tags-heading">
        <h2 id="tags-heading">Tags</h2>
        {tagSummary.length === 0 ? <p>No tags on accessible contacts yet.</p> : null}
        <ul>
          {tagSummary.map((tag) => (
            <li key={tag.normalized}>
              <strong>{tag.label}</strong> · {tag.contactCount} contact(s)
            </li>
          ))}
        </ul>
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
