"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface QuoteLine {
  serviceId: string | null;
  locationId: string | null;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  adjustmentMinor: number;
  amountMinor: number;
}
interface QuoteTemplateSnapshot {
  id: string;
  version: number;
  name: string;
  title: string;
  intro: string;
  footer: string;
}
interface QuoteRevision {
  id: string;
  number: number;
  lines: QuoteLine[];
  currency: string;
  totalMinor: number;
  validUntil: number;
  terms: string;
  state: string;
  contentDigest: string;
  templateId: string | null;
  templateSnapshot: QuoteTemplateSnapshot | null;
  approvalRequirement: string;
}
interface QuoteTemplate {
  id: string;
  name: string;
  title: string;
  intro: string;
  footer: string;
  defaultTerms: string;
  validityDays: number;
  approvalRequirement: string;
  version: number;
}
interface QuoteDecision {
  revisionId: string;
  outcome: string;
  actorKey: string;
  evidenceId: string | null;
  at: number;
}
interface Quote {
  id: string;
  contactId: string;
  contactDisplay: string;
  currency: string;
  status: string;
  currentRevisionId: string | null;
  revisions: QuoteRevision[];
  decisions: QuoteDecision[];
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

function dateTimeValue(value: number): string {
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(value - offset).toISOString().slice(0, 16);
}

export default function QuotesAdminPage() {
  const [loading, setLoading] = useState(true);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [templates, setTemplates] = useState<QuoteTemplate[]>([]);
  const [editingTemplateId, setEditingTemplateId] = useState("");
  const [templateForm, setTemplateForm] = useState({
    name: "",
    title: "",
    intro: "",
    footer: "",
    defaultTerms: "Valid until the stated expiry date.",
    validityDays: "14",
    approvalRequirement: "none",
  });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [revisionQuoteId, setRevisionQuoteId] = useState("");
  const [form, setForm] = useState({
    contactId: "",
    currency: "USD",
    templateId: "",
    approvalRequirement: "",
    serviceId: "",
    locationId: "",
    description: "",
    quantity: "1",
    unitPriceMinor: "",
    adjustmentMinor: "0",
    validUntil: "",
    terms: "Valid until the stated expiry date.",
  });

  const load = useCallback(async () => {
    const [response, templateResponse] = await Promise.all([
      fetch("/api/v1/quotes", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/v1/quote-templates", { credentials: "same-origin", cache: "no-store" }),
    ]);
    if (!response.ok) {
      setError(await errorMessage(response, "Quotes could not be loaded."));
      return;
    }
    if (!templateResponse.ok) {
      setError(await errorMessage(templateResponse, "Proposal templates could not be loaded."));
      return;
    }
    const body = (await response.json()) as { quotes: Quote[] };
    const templateBody = (await templateResponse.json()) as { templates: QuoteTemplate[] };
    setQuotes(body.quotes);
    setTemplates(templateBody.templates);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: unknown;
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (!cancelled) {
          setForm((current) => ({
            ...current,
            validUntil: current.validUntil || dateTimeValue(Date.now() + 7 * 24 * 60 * 60_000),
          }));
          await load();
        }
      } catch {
        if (!cancelled) setError("Quotes could not be loaded.");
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
        setError(await errorMessage(response, "The quote action failed."));
        return false;
      }
      const body = (await response.json().catch(() => ({}))) as {
        approvalPath?: string;
      };
      setMessage(body.approvalPath ? `${success} Approval link: ${body.approvalPath}` : success);
      await load();
      return true;
    } catch {
      setError("The quote action failed. Retry keeps saved state.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = {
      name: templateForm.name,
      title: templateForm.title,
      intro: templateForm.intro,
      footer: templateForm.footer,
      defaultTerms: templateForm.defaultTerms,
      validityDays: Number(templateForm.validityDays),
      approvalRequirement: templateForm.approvalRequirement,
    };
    const editing = editingTemplateId.trim().length > 0;
    const ok = await runAction(
      () =>
        fetch(
          editing
            ? `/api/v1/quote-templates/${encodeURIComponent(editingTemplateId)}`
            : "/api/v1/quote-templates",
          {
            method: editing ? "PUT" : "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          },
        ),
      editing ? "Proposal template updated as a new version." : "Proposal template created.",
    );
    if (ok) {
      setEditingTemplateId("");
      setTemplateForm({
        name: "",
        title: "",
        intro: "",
        footer: "",
        defaultTerms: "Valid until the stated expiry date.",
        validityDays: "14",
        approvalRequirement: "none",
      });
    }
  }

  function editTemplate(template: QuoteTemplate) {
    setEditingTemplateId(template.id);
    setTemplateForm({
      name: template.name,
      title: template.title,
      intro: template.intro,
      footer: template.footer,
      defaultTerms: template.defaultTerms,
      validityDays: String(template.validityDays),
      approvalRequirement: template.approvalRequirement,
    });
    setMessage(
      `Editing ${template.name} (current version ${template.version}). Saving creates version ${template.version + 1}.`,
    );
  }

  function chooseTemplate(templateId: string) {
    const template = templates.find((entry) => entry.id === templateId);
    setForm((current) => {
      if (!template) return { ...current, templateId };
      return {
        ...current,
        templateId,
        terms: template.defaultTerms,
        validUntil: dateTimeValue(Date.now() + template.validityDays * 86_400_000),
        approvalRequirement: "",
      };
    });
  }

  async function submitQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = Number(form.quantity);
    const adjustmentMinor = Number(form.adjustmentMinor || "0");
    const line =
      form.serviceId.trim() && form.locationId.trim()
        ? {
            serviceId: form.serviceId.trim(),
            locationId: form.locationId.trim(),
            quantity,
            adjustmentMinor,
          }
        : {
            description: form.description.trim(),
            quantity,
            unitPriceMinor: Number(form.unitPriceMinor),
            adjustmentMinor,
          };
    const validUntil = new Date(form.validUntil).getTime();
    const body = {
      lines: [line],
      validUntil,
      terms: form.terms,
      ...(form.templateId ? { templateId: form.templateId } : {}),
      ...(form.approvalRequirement ? { approvalRequirement: form.approvalRequirement } : {}),
    };
    if (revisionQuoteId.trim()) {
      await runAction(
        () =>
          fetch(`/api/v1/quotes/${encodeURIComponent(revisionQuoteId.trim())}/revisions`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        "Quote revision created.",
      );
      return;
    }
    await runAction(
      () =>
        fetch("/api/v1/quotes", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            contactId: form.contactId,
            currency: form.currency.toUpperCase(),
            ...body,
          }),
        }),
      "Quote created.",
    );
  }

  async function sendRevision(quoteId: string, revisionId: string) {
    await runAction(
      () =>
        fetch(
          `/api/v1/quotes/${encodeURIComponent(quoteId)}/revisions/${encodeURIComponent(revisionId)}/send`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: "{}",
          },
        ),
      "Quote revision sent; previous approval links were superseded.",
    );
  }

  if (loading) {
    return (
      <>
        <h1>Quotes and estimates</h1>
        <p role="status">Loading quotes…</p>
        <p>
          Quote-priced catalog services require an explicit unit price; fixed, free and starting
          catalog lines use the branch offering amount (starting lines may override it).
        </p>
      </>
    );
  }

  return (
    <>
      <h1>Quotes and estimates</h1>
      <p>
        Build server-priced estimates, freeze sent revisions and track recipient decisions. Editing
        the catalog after sending does not change a frozen revision. Quote-priced catalog services
        require an explicit unit price; no zero is inferred from a missing price.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/admin/crm">CRM contacts</a> ·{" "}
        <a href="/portal/quotes">Portal quote approvals</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <section aria-labelledby="quote-templates-heading">
        <h2 id="quote-templates-heading">Proposal templates</h2>
        <p>
          Templates freeze their version, title, intro, footer and default approval requirement into
          each revision. Updating a template creates a new version without changing prior revisions.
        </p>
        {templates.length === 0 ? <p>No proposal templates yet.</p> : null}
        <ul>
          {templates.map((template) => (
            <li key={template.id}>
              {template.name} · version {template.version} · {template.title} · validity{" "}
              {template.validityDays} days · approval {template.approvalRequirement}{" "}
              <button type="button" disabled={busy} onClick={() => editTemplate(template)}>
                Edit template
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={submitTemplate}>
          <label>
            Template name
            <input
              required
              value={templateForm.name}
              onChange={(event) => setTemplateForm({ ...templateForm, name: event.target.value })}
            />
          </label>
          <label>
            Proposal title
            <input
              required
              value={templateForm.title}
              onChange={(event) => setTemplateForm({ ...templateForm, title: event.target.value })}
            />
          </label>
          <label>
            Intro text
            <textarea
              rows={2}
              value={templateForm.intro}
              onChange={(event) => setTemplateForm({ ...templateForm, intro: event.target.value })}
            />
          </label>
          <label>
            Footer text
            <textarea
              rows={2}
              value={templateForm.footer}
              onChange={(event) => setTemplateForm({ ...templateForm, footer: event.target.value })}
            />
          </label>
          <label>
            Default terms
            <textarea
              required
              rows={3}
              value={templateForm.defaultTerms}
              onChange={(event) =>
                setTemplateForm({ ...templateForm, defaultTerms: event.target.value })
              }
            />
          </label>
          <label>
            Default validity days
            <input
              type="number"
              min={1}
              max={365}
              required
              value={templateForm.validityDays}
              onChange={(event) =>
                setTemplateForm({ ...templateForm, validityDays: event.target.value })
              }
            />
          </label>
          <label>
            Default approval requirement
            <select
              value={templateForm.approvalRequirement}
              onChange={(event) =>
                setTemplateForm({ ...templateForm, approvalRequirement: event.target.value })
              }
            >
              <option value="none">No evidence required</option>
              <option value="document_evidence">Accepted document evidence</option>
              <option value="signed_document_evidence">
                Accepted document evidence with signature
              </option>
            </select>
          </label>
          <button type="submit" disabled={busy}>
            {editingTemplateId ? "Save new template version" : "Create template"}
          </button>
          {editingTemplateId ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEditingTemplateId("");
                setTemplateForm({
                  name: "",
                  title: "",
                  intro: "",
                  footer: "",
                  defaultTerms: "Valid until the stated expiry date.",
                  validityDays: "14",
                  approvalRequirement: "none",
                });
              }}
            >
              Cancel template edit
            </button>
          ) : null}
        </form>
      </section>
      <section aria-labelledby="quote-create-heading">
        <h2 id="quote-create-heading">Create quote or revision</h2>
        <form onSubmit={submitQuote}>
          <label>
            Existing quote ID (leave empty for a new quote)
            <input
              value={revisionQuoteId}
              onChange={(event) => setRevisionQuoteId(event.target.value)}
            />
          </label>
          {!revisionQuoteId.trim() ? (
            <>
              <label>
                Contact ID
                <input
                  required
                  value={form.contactId}
                  onChange={(event) => setForm({ ...form, contactId: event.target.value })}
                />
              </label>
              <label>
                Currency
                <input
                  required
                  maxLength={3}
                  value={form.currency}
                  onChange={(event) => setForm({ ...form, currency: event.target.value })}
                />
              </label>
            </>
          ) : null}
          <label>
            Proposal template (optional)
            <select
              value={form.templateId}
              onChange={(event) => chooseTemplate(event.target.value)}
            >
              <option value="">No template (blank proposal)</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name} · version {template.version} · {template.approvalRequirement}
                </option>
              ))}
            </select>
          </label>
          <label>
            Approval requirement override
            <select
              value={form.approvalRequirement}
              onChange={(event) => setForm({ ...form, approvalRequirement: event.target.value })}
            >
              <option value="">Use template or default requirement</option>
              <option value="none">No evidence required</option>
              <option value="document_evidence">Accepted document evidence</option>
              <option value="signed_document_evidence">
                Accepted document evidence with signature
              </option>
            </select>
          </label>
          <label>
            Catalog service ID (optional)
            <input
              value={form.serviceId}
              onChange={(event) => setForm({ ...form, serviceId: event.target.value })}
            />
          </label>
          <label>
            Location ID (required with service)
            <input
              value={form.locationId}
              onChange={(event) => setForm({ ...form, locationId: event.target.value })}
            />
          </label>
          <label>
            Description (custom line)
            <input
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </label>
          <label>
            Quantity
            <input
              type="number"
              min={1}
              required
              value={form.quantity}
              onChange={(event) => setForm({ ...form, quantity: event.target.value })}
            />
          </label>
          <label>
            Unit price minor units (required for quote-priced catalog lines; optional starting
            override)
            <input
              type="number"
              min={0}
              value={form.unitPriceMinor}
              onChange={(event) => setForm({ ...form, unitPriceMinor: event.target.value })}
            />
          </label>
          <label>
            Adjustment minor units
            <input
              type="number"
              value={form.adjustmentMinor}
              onChange={(event) => setForm({ ...form, adjustmentMinor: event.target.value })}
            />
          </label>
          <label>
            Valid until
            <input
              type="datetime-local"
              required
              value={form.validUntil}
              onChange={(event) => setForm({ ...form, validUntil: event.target.value })}
            />
          </label>
          <label>
            Terms
            <textarea
              required
              rows={3}
              value={form.terms}
              onChange={(event) => setForm({ ...form, terms: event.target.value })}
            />
          </label>
          <button type="submit" disabled={busy}>
            {revisionQuoteId.trim() ? "Create revision" : "Create quote"}
          </button>
        </form>
      </section>
      <section aria-labelledby="quote-list-heading">
        <h2 id="quote-list-heading">Quotes</h2>
        {quotes.length === 0 ? <p>No quotes yet.</p> : null}
        {quotes.map((quote) => (
          <article key={quote.id} aria-label={`Quote for ${quote.contactDisplay}`}>
            <h3>
              {quote.contactDisplay} · {quote.status} · {quote.currency}
            </h3>
            <p>
              Quote {quote.id} · Contact {quote.contactId} · Current revision{" "}
              {quote.currentRevisionId ?? "none"}
            </p>
            {quote.revisions.map((revision) => (
              <div key={revision.id}>
                <p>
                  Revision {revision.number} · {revision.state} · total {revision.totalMinor} ·{" "}
                  {revision.currency} · content {revision.contentDigest.slice(0, 12)}
                </p>
                <p>
                  {revision.templateSnapshot
                    ? `Template ${revision.templateSnapshot.name} v${revision.templateSnapshot.version}: ${revision.templateSnapshot.title}`
                    : "Blank proposal template"}{" "}
                  · approval requirement {revision.approvalRequirement} ·{" "}
                  <a
                    href={`/api/v1/quotes/${encodeURIComponent(quote.id)}/revisions/${encodeURIComponent(revision.id)}/pdf`}
                  >
                    Download private PDF
                  </a>
                </p>
                <ul>
                  {revision.lines.map((line) => (
                    <li
                      key={`${revision.id}-${line.description}-${line.quantity}-${line.unitPriceMinor}-${line.adjustmentMinor}-${line.amountMinor}-${line.serviceId ?? ""}-${line.locationId ?? ""}`}
                    >
                      {line.description} × {line.quantity} @ {line.unitPriceMinor} +{" "}
                      {line.adjustmentMinor} = {line.amountMinor}
                    </li>
                  ))}
                </ul>
                <p>
                  Valid until {new Date(revision.validUntil).toLocaleString()} · Terms:{" "}
                  {revision.terms}
                </p>
                {revision.state === "draft" ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void sendRevision(quote.id, revision.id)}
                  >
                    Send revision {revision.number}
                  </button>
                ) : null}
              </div>
            ))}
            <h4>Decisions</h4>
            {quote.decisions.length === 0 ? <p>No decision yet.</p> : null}
            <ul>
              {quote.decisions.map((decision) => (
                <li key={decision.revisionId}>
                  {decision.outcome} by {decision.actorKey} at{" "}
                  {new Date(decision.at).toLocaleString()}
                  {decision.evidenceId ? ` · evidence ${decision.evidenceId}` : ""}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </section>
    </>
  );
}
