import type { UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import { QuoteError, quoteTemplateView, requireQuotesAbility } from "./common";

type TemplateInput = {
  readonly name: string;
  readonly title: string;
  readonly intro?: string;
  readonly footer?: string;
  readonly defaultTerms: string;
  readonly validityDays: number;
  readonly approvalRequirement?: "none" | "document_evidence" | "signed_document_evidence";
};

function normalizedInput(input: TemplateInput) {
  const name = input.name.trim();
  const title = input.title.trim();
  const defaultTerms = input.defaultTerms.trim();
  if (name.length === 0 || title.length === 0 || defaultTerms.length === 0) {
    throw new QuoteError(
      "INVALID_REQUEST",
      "Template name, title and default terms are required.",
      400,
    );
  }
  if (!Number.isInteger(input.validityDays) || input.validityDays < 1 || input.validityDays > 365) {
    throw new QuoteError("INVALID_REQUEST", "Template validity must be 1-365 days.", 400);
  }
  return {
    name,
    title,
    intro: (input.intro ?? "").trim(),
    footer: (input.footer ?? "").trim(),
    defaultTerms,
    validityDays: input.validityDays,
    approvalRequirement: input.approvalRequirement ?? ("none" as const),
  };
}

export async function createQuoteTemplate(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: TemplateInput,
  at: number,
  traceId: string,
) {
  requireQuotesAbility(snapshot, actorUserId);
  const normalized = normalizedInput(input);
  const existing = await tx.quotes.getQuoteTemplateByName(normalized.name);
  if (existing) {
    throw new QuoteError(
      "QUOTE_TEMPLATE_NAME_CONFLICT",
      "A proposal template with that name already exists.",
      409,
    );
  }
  const template = await tx.quotes.createQuoteTemplate({ ...normalized, at });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "quote.template_created",
    targetKey: `quote_template:${template.id}`,
    outcome: "success",
    change: {
      templateId: template.id,
      templateVersion: template.version,
      validityDays: template.validityDays,
      approvalRequirement: template.approvalRequirement,
    },
    trace: traceId,
    at,
  });
  return quoteTemplateView(template);
}

export async function updateQuoteTemplate(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  templateId: string,
  input: TemplateInput,
  at: number,
  traceId: string,
) {
  requireQuotesAbility(snapshot, actorUserId);
  const existing = await tx.quotes.getQuoteTemplate(templateId);
  if (!existing) {
    throw new QuoteError("QUOTE_TEMPLATE_NOT_FOUND", "That quote template does not exist.", 404);
  }
  const normalized = normalizedInput(input);
  const nameOwner = await tx.quotes.getQuoteTemplateByName(normalized.name);
  if (nameOwner && nameOwner.id !== existing.id) {
    throw new QuoteError(
      "QUOTE_TEMPLATE_NAME_CONFLICT",
      "A proposal template with that name already exists.",
      409,
    );
  }
  const updated = await tx.quotes.updateQuoteTemplate({
    id: existing.id,
    ...normalized,
    at,
  });
  if (!updated) {
    throw new QuoteError("QUOTE_TEMPLATE_NOT_FOUND", "That quote template does not exist.", 404);
  }
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "quote.template_updated",
    targetKey: `quote_template:${updated.id}`,
    outcome: "success",
    change: {
      templateId: updated.id,
      templateVersion: updated.version,
      validityDays: updated.validityDays,
      approvalRequirement: updated.approvalRequirement,
    },
    trace: traceId,
    at,
  });
  return quoteTemplateView(updated);
}

export async function listQuoteTemplates(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
) {
  requireQuotesAbility(snapshot, actorUserId);
  const templates = await tx.quotes.listQuoteTemplates();
  return templates.map(quoteTemplateView);
}
