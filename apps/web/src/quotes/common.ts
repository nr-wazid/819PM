import { createHash } from "node:crypto";
import type { QuoteRevisionState as ContractRevisionState, QuoteLine } from "@sbp/contracts";
import { resolveCatalogLineUnitPrice } from "@sbp/core";
import type {
  DocumentVersionRecord,
  QuoteApprovalRequirement,
  QuoteDecisionRecord,
  QuoteRecord,
  QuoteRevisionRecord,
  QuoteTemplateRecord,
  QuoteTemplateSnapshot,
  UnitOfWorkContext,
} from "@sbp/database";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY, type PolicySnapshot } from "@sbp/permissions";

export class QuoteError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 401 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 401 | 403 | 404 | 409) {
    super(message);
    this.name = "QuoteError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function requireQuotesAbility(snapshot: PolicySnapshot, userId: string): void {
  const decision = evaluatePolicy(snapshot, {
    userId,
    ability: "quotes.decide",
    scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
  });
  if (!decision.allowed) {
    throw new QuoteError("FORBIDDEN", "You do not have access to manage quotes.", 403);
  }
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
}

export function quoteRevisionDigest(input: {
  readonly lines: readonly Record<string, unknown>[];
  readonly currency: string;
  readonly totalMinor: number;
  readonly validUntil: number;
  readonly terms: string;
  readonly templateSnapshot?: QuoteTemplateSnapshot | null;
  readonly approvalRequirement?: QuoteApprovalRequirement;
}): string {
  const payload: Record<string, unknown> = {
    lines: input.lines,
    currency: input.currency,
    totalMinor: input.totalMinor,
    validUntil: input.validUntil,
    terms: input.terms,
  };
  if (input.templateSnapshot) payload.templateSnapshot = input.templateSnapshot;
  if (input.approvalRequirement && input.approvalRequirement !== "none") {
    payload.approvalRequirement = input.approvalRequirement;
  }
  return createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

export function quoteTemplateSnapshot(template: QuoteTemplateRecord): QuoteTemplateSnapshot {
  return {
    id: template.id,
    version: template.version,
    name: template.name,
    title: template.title,
    intro: template.intro,
    footer: template.footer,
  };
}

export function quoteTemplateView(template: QuoteTemplateRecord) {
  return {
    id: template.id,
    name: template.name,
    title: template.title,
    intro: template.intro,
    footer: template.footer,
    defaultTerms: template.defaultTerms,
    validityDays: template.validityDays,
    approvalRequirement: template.approvalRequirement,
    version: template.version,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
  };
}

export function quoteApprovalRequirementLabel(requirement: QuoteApprovalRequirement): string {
  if (requirement === "document_evidence") {
    return "Accepted document evidence required for approval";
  }
  if (requirement === "signed_document_evidence") {
    return "Accepted document evidence with a customer signature required for approval";
  }
  return "No additional approval evidence required";
}

export async function resolveQuoteProposalInput(
  tx: UnitOfWorkContext,
  input: {
    readonly validUntil?: number;
    readonly terms?: string;
    readonly templateId?: string;
    readonly approvalRequirement?: QuoteApprovalRequirement;
  },
  at: number,
  previous?: QuoteRevisionRecord | null,
) {
  let template: QuoteTemplateRecord | null = null;
  if (input.templateId !== undefined) {
    template = await tx.quotes.getQuoteTemplate(input.templateId);
    if (!template) {
      throw new QuoteError("QUOTE_TEMPLATE_NOT_FOUND", "That quote template does not exist.", 404);
    }
  }
  const templateSnapshot = template
    ? quoteTemplateSnapshot(template)
    : (previous?.templateSnapshot ?? null);
  const templateId = template ? template.id : (previous?.templateId ?? null);
  const terms = input.terms ?? template?.defaultTerms;
  const validUntil =
    input.validUntil ?? (template ? at + template.validityDays * 86_400_000 : undefined);
  if (validUntil === undefined || terms === undefined) {
    throw new QuoteError(
      "INVALID_REQUEST",
      "Provide validUntil and terms or select a quote template.",
      400,
    );
  }
  if (validUntil <= at) {
    throw new QuoteError("INVALID_REQUEST", "validUntil must be in the future.", 400);
  }
  const approvalRequirement =
    input.approvalRequirement ??
    template?.approvalRequirement ??
    previous?.approvalRequirement ??
    "none";
  return { terms, validUntil, templateId, templateSnapshot, approvalRequirement };
}

export function effectiveRevisionState(
  revision: QuoteRevisionRecord,
  now: number,
): ContractRevisionState {
  if (revision.state === "sent" && revision.validUntil <= now) return "expired";
  return revision.state;
}

export function effectiveQuoteStatus(
  quote: QuoteRecord,
  currentRevision: QuoteRevisionRecord | null,
  now: number,
): "draft" | "sent" | "expired" | "accepted" | "declined" {
  if (quote.status === "sent" && currentRevision && currentRevision.validUntil <= now) {
    return "expired";
  }
  return quote.status;
}

export function quoteRevisionView(revision: QuoteRevisionRecord, now: number) {
  return {
    id: revision.id,
    quoteId: revision.quoteId,
    number: revision.number,
    lines: revision.lines.map((line) => ({
      serviceId: typeof line.serviceId === "string" ? line.serviceId : null,
      locationId: typeof line.locationId === "string" ? line.locationId : null,
      description: String(line.description ?? ""),
      quantity: Number(line.quantity ?? 0),
      unitPriceMinor: Number(line.unitPriceMinor ?? 0),
      adjustmentMinor: Number(line.adjustmentMinor ?? 0),
      amountMinor: Number(line.amountMinor ?? 0),
    })),
    currency: revision.currency,
    totalMinor: revision.totalMinor,
    validUntil: revision.validUntil,
    terms: revision.terms,
    state: effectiveRevisionState(revision, now),
    contentDigest: revision.contentDigest,
    sentAt: revision.sentAt,
    templateId: revision.templateId,
    templateSnapshot: revision.templateSnapshot,
    approvalRequirement: revision.approvalRequirement,
    createdAt: revision.createdAt,
    updatedAt: revision.updatedAt,
    revision: revision.revision,
  };
}

export function quoteDecisionView(decision: QuoteDecisionRecord) {
  return {
    revisionId: decision.revisionId,
    quoteId: decision.quoteId,
    actorKey: decision.actorKey,
    outcome: decision.outcome,
    evidenceId: decision.evidenceId,
    revisionDigest: decision.revisionDigest,
    at: decision.at,
  };
}

export async function buildQuoteView(tx: UnitOfWorkContext, quote: QuoteRecord, now: number) {
  const contact = await tx.crm.getContact(quote.contactId);
  const revisions = await tx.quotes.listRevisions(quote.id);
  const decisions = await tx.quotes.listDecisions(quote.id);
  const currentRevisionRecord =
    quote.currentRevisionId === null
      ? null
      : (revisions.find((revision) => revision.id === quote.currentRevisionId) ?? null);
  return {
    id: quote.id,
    contactId: quote.contactId,
    contactDisplay: contact?.display ?? quote.contactId,
    currency: quote.currency,
    status: effectiveQuoteStatus(quote, currentRevisionRecord, now),
    currentRevisionId: quote.currentRevisionId,
    currentRevision: currentRevisionRecord ? quoteRevisionView(currentRevisionRecord, now) : null,
    revisions: revisions.map((revision) => quoteRevisionView(revision, now)),
    decisions: decisions.map(quoteDecisionView),
    createdAt: quote.createdAt,
    updatedAt: quote.updatedAt,
    revision: quote.revision,
  };
}

export async function buildPortalQuoteView(tx: UnitOfWorkContext, quote: QuoteRecord, now: number) {
  const revisions = await tx.quotes.listRevisions(quote.id);
  const currentRevisionRecord =
    quote.currentRevisionId === null
      ? null
      : (revisions.find((revision) => revision.id === quote.currentRevisionId) ?? null);
  const decisions = await tx.quotes.listDecisions(quote.id);
  return {
    id: quote.id,
    currency: quote.currency,
    status: effectiveQuoteStatus(quote, currentRevisionRecord, now),
    revisions: revisions
      .filter((revision) => revision.state !== "draft")
      .map((revision) => quoteRevisionView(revision, now)),
    decisions: decisions.map(quoteDecisionView),
    updatedAt: quote.updatedAt,
    revision: quote.revision,
  };
}

export async function resolveQuoteLines(
  tx: UnitOfWorkContext,
  currency: string,
  inputs: readonly {
    readonly serviceId?: string;
    readonly locationId?: string;
    readonly description?: string;
    readonly quantity: number;
    readonly unitPriceMinor?: number;
    readonly adjustmentMinor?: number;
  }[],
): Promise<{ readonly lines: QuoteLine[]; readonly totalMinor: number }> {
  const lines: QuoteLine[] = [];
  let totalMinor = 0;
  for (const input of inputs) {
    let description: string;
    let unitPriceMinor: number;
    let serviceId: string | null = null;
    let locationId: string | null = null;
    if (input.serviceId !== undefined) {
      if (!input.locationId) {
        throw new QuoteError("INVALID_REQUEST", "Catalog lines require a locationId.", 400);
      }
      const service = await tx.catalog.getService(input.serviceId);
      if (!service || !service.active) {
        throw new QuoteError(
          "QUOTE_SERVICE_NOT_FOUND",
          "That catalog service is not available for quoting.",
          404,
        );
      }
      const offering = await tx.catalog.getOffering(service.id, input.locationId);
      if (!offering) {
        throw new QuoteError(
          "QUOTE_SERVICE_NOT_FOUND",
          "That catalog service has no offering at the selected location.",
          404,
        );
      }
      if (offering.currency.toUpperCase() !== currency) {
        throw new QuoteError(
          "QUOTE_CURRENCY_MISMATCH",
          "Catalog offerings must match the quote currency.",
          400,
        );
      }
      const price = resolveCatalogLineUnitPrice({
        pricing: service.pricing,
        offeringAmount: offering.amount,
        ...(input.unitPriceMinor !== undefined
          ? { explicitUnitPriceMinor: input.unitPriceMinor }
          : {}),
      });
      if (!price.ok) {
        if (price.code === "quote_price_required") {
          throw new QuoteError("QUOTE_PRICE_REQUIRED", price.message, 400);
        }
        if (price.code === "quote_price_mismatch") {
          throw new QuoteError("QUOTE_PRICE_MISMATCH", price.message, 400);
        }
        throw new QuoteError("QUOTE_SERVICE_NOT_FOUND", price.message, 404);
      }
      serviceId = service.id;
      locationId = input.locationId;
      description = service.title;
      unitPriceMinor = price.unitPriceMinor;
    } else {
      if (!input.description || input.unitPriceMinor === undefined) {
        throw new QuoteError(
          "INVALID_REQUEST",
          "Custom quote lines require description and unitPriceMinor.",
          400,
        );
      }
      description = input.description.trim();
      unitPriceMinor = input.unitPriceMinor;
    }
    const adjustmentMinor = input.adjustmentMinor ?? 0;
    const amountMinor = input.quantity * unitPriceMinor + adjustmentMinor;
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
      throw new QuoteError(
        "INVALID_REQUEST",
        "Quote line amount must be a non-negative integer.",
        400,
      );
    }
    lines.push({
      serviceId,
      locationId,
      description,
      quantity: input.quantity,
      unitPriceMinor,
      adjustmentMinor,
      amountMinor,
    });
    totalMinor += amountMinor;
    if (!Number.isSafeInteger(totalMinor)) {
      throw new QuoteError("INVALID_REQUEST", "Quote total is out of range.", 400);
    }
  }
  return { lines, totalMinor };
}

export async function validateQuoteEvidence(
  tx: UnitOfWorkContext,
  quote: QuoteRecord,
  evidenceId: string,
): Promise<DocumentVersionRecord> {
  const version = await tx.documents.getVersion(evidenceId);
  if (!version) {
    throw new QuoteError("QUOTE_EVIDENCE_INVALID", "That evidence document does not exist.", 400);
  }
  if (version.state !== "accepted") {
    throw new QuoteError(
      "QUOTE_EVIDENCE_INVALID",
      "Evidence must be an accepted document version.",
      400,
    );
  }
  const item = await tx.documents.getItem(version.itemId);
  const checklist = item ? await tx.documents.getChecklist(item.checklistId) : null;
  if (!item || !checklist || checklist.contactId !== quote.contactId) {
    throw new QuoteError(
      "QUOTE_EVIDENCE_INVALID",
      "Evidence must belong to the quote contact.",
      400,
    );
  }
  return version;
}
