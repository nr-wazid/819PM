import { createHash, randomBytes } from "node:crypto";
import type { UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import {
  buildQuoteView,
  QuoteError,
  quoteRevisionDigest,
  quoteRevisionView,
  requireQuotesAbility,
  resolveQuoteLines,
  resolveQuoteProposalInput,
} from "./common";

export async function createQuote(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly contactId: string;
    readonly currency: string;
    readonly lines: readonly {
      readonly serviceId?: string;
      readonly locationId?: string;
      readonly description?: string;
      readonly quantity: number;
      readonly unitPriceMinor?: number;
      readonly adjustmentMinor?: number;
    }[];
    readonly validUntil?: number;
    readonly terms?: string;
    readonly templateId?: string;
    readonly approvalRequirement?: "none" | "document_evidence" | "signed_document_evidence";
  },
  at: number,
  traceId: string,
) {
  requireQuotesAbility(snapshot, actorUserId);
  const contact = await tx.crm.getContact(input.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new QuoteError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  const currency = input.currency.toUpperCase();
  const proposal = await resolveQuoteProposalInput(tx, input, at);
  const resolved = await resolveQuoteLines(tx, currency, input.lines);
  const quote = await tx.quotes.createQuote({
    contactId: contact.id,
    currency,
    createdByUserId: actorUserId,
    at,
  });
  const contentDigest = quoteRevisionDigest({
    lines: resolved.lines,
    currency,
    totalMinor: resolved.totalMinor,
    validUntil: proposal.validUntil,
    terms: proposal.terms,
    templateSnapshot: proposal.templateSnapshot,
    approvalRequirement: proposal.approvalRequirement,
  });
  const revision = await tx.quotes.createRevision({
    quoteId: quote.id,
    number: 1,
    lines: resolved.lines,
    currency,
    totalMinor: resolved.totalMinor,
    validUntil: proposal.validUntil,
    terms: proposal.terms,
    contentDigest,
    templateId: proposal.templateId,
    templateSnapshot: proposal.templateSnapshot,
    approvalRequirement: proposal.approvalRequirement,
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "quote.created",
    targetKey: `quote:${quote.id}`,
    outcome: "success",
    change: {
      quoteId: quote.id,
      revisionId: revision.id,
      revisionNumber: revision.number,
      contactId: contact.id,
      currency,
      totalMinor: resolved.totalMinor,
      validUntil: proposal.validUntil,
      lineCount: resolved.lines.length,
      revisionDigest: contentDigest,
      templateVersion: proposal.templateSnapshot?.version ?? null,
      approvalRequirement: proposal.approvalRequirement,
    },
    trace: traceId,
    at,
  });
  return buildQuoteView(tx, quote, at);
}

export async function createQuoteRevision(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  quoteId: string,
  input: {
    readonly lines: readonly {
      readonly serviceId?: string;
      readonly locationId?: string;
      readonly description?: string;
      readonly quantity: number;
      readonly unitPriceMinor?: number;
      readonly adjustmentMinor?: number;
    }[];
    readonly validUntil?: number;
    readonly terms?: string;
    readonly templateId?: string;
    readonly approvalRequirement?: "none" | "document_evidence" | "signed_document_evidence";
  },
  at: number,
  traceId: string,
) {
  requireQuotesAbility(snapshot, actorUserId);
  const quote = await tx.quotes.getQuoteForUpdate(quoteId);
  if (!quote) throw new QuoteError("QUOTE_NOT_FOUND", "That quote does not exist.", 404);
  if (quote.status === "accepted") {
    throw new QuoteError(
      "QUOTE_AMENDMENT_REQUIRED",
      "Accepted quotes are immutable; create a separate amendment quote.",
      409,
    );
  }
  const contact = await tx.crm.getContact(quote.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new QuoteError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  const existing = await tx.quotes.listRevisions(quote.id);
  const number = (existing[0]?.number ?? 0) + 1;
  const proposal = await resolveQuoteProposalInput(tx, input, at, existing[0] ?? null);
  const resolved = await resolveQuoteLines(tx, quote.currency, input.lines);
  const contentDigest = quoteRevisionDigest({
    lines: resolved.lines,
    currency: quote.currency,
    totalMinor: resolved.totalMinor,
    validUntil: proposal.validUntil,
    terms: proposal.terms,
    templateSnapshot: proposal.templateSnapshot,
    approvalRequirement: proposal.approvalRequirement,
  });
  const revision = await tx.quotes.createRevision({
    quoteId: quote.id,
    number,
    lines: resolved.lines,
    currency: quote.currency,
    totalMinor: resolved.totalMinor,
    validUntil: proposal.validUntil,
    terms: proposal.terms,
    contentDigest,
    templateId: proposal.templateId,
    templateSnapshot: proposal.templateSnapshot,
    approvalRequirement: proposal.approvalRequirement,
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "quote.revision_created",
    targetKey: `quote:${quote.id}`,
    outcome: "success",
    change: {
      quoteId: quote.id,
      revisionId: revision.id,
      revisionNumber: revision.number,
      currency: quote.currency,
      totalMinor: resolved.totalMinor,
      validUntil: proposal.validUntil,
      lineCount: resolved.lines.length,
      revisionDigest: contentDigest,
      templateVersion: proposal.templateSnapshot?.version ?? null,
      approvalRequirement: proposal.approvalRequirement,
    },
    trace: traceId,
    at,
  });
  return buildQuoteView(tx, quote, at);
}

export async function sendQuoteRevision(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  quoteId: string,
  revisionId: string,
  at: number,
  traceId: string,
) {
  requireQuotesAbility(snapshot, actorUserId);
  const quote = await tx.quotes.getQuoteForUpdate(quoteId);
  if (!quote) throw new QuoteError("QUOTE_NOT_FOUND", "That quote does not exist.", 404);
  if (quote.status === "accepted") {
    throw new QuoteError(
      "QUOTE_AMENDMENT_REQUIRED",
      "Accepted quotes are immutable; create a separate amendment quote.",
      409,
    );
  }
  const revision = await tx.quotes.getRevisionForUpdate(revisionId);
  if (!revision) {
    throw new QuoteError("QUOTE_REVISION_NOT_FOUND", "That quote revision does not exist.", 404);
  }
  if (revision.quoteId !== quote.id) {
    throw new QuoteError("QUOTE_REVISION_NOT_FOUND", "That quote revision does not exist.", 404);
  }
  if (revision.state !== "draft") {
    throw new QuoteError("QUOTE_REVISION_NOT_DRAFT", "Only draft revisions can be sent.", 409);
  }
  if (revision.validUntil <= at) {
    throw new QuoteError("QUOTE_EXPIRED", "That quote revision has expired.", 409);
  }
  const approvalToken = randomBytes(32).toString("base64url");
  const approvalTokenHash = createHash("sha256").update(approvalToken).digest("hex");
  const sent = await tx.quotes.updateRevisionState({
    id: revision.id,
    state: "sent",
    sentAt: at,
    approvalTokenHash,
    at,
  });
  if (!sent) {
    throw new QuoteError("QUOTE_REVISION_NOT_FOUND", "That quote revision does not exist.", 404);
  }
  const supersededCount = await tx.quotes.supersedeSentRevisions(quote.id, revision.id, at);
  const updatedQuote = await tx.quotes.updateQuote({
    id: quote.id,
    status: "sent",
    currentRevisionId: revision.id,
    at,
  });
  if (!updatedQuote) throw new QuoteError("QUOTE_NOT_FOUND", "That quote does not exist.", 404);
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "quote.revision_sent",
    targetKey: `quote:${quote.id}`,
    outcome: "success",
    change: {
      quoteId: quote.id,
      revisionId: revision.id,
      revisionNumber: revision.number,
      supersededCount,
      currency: revision.currency,
      totalMinor: revision.totalMinor,
      validUntil: revision.validUntil,
      revisionDigest: revision.contentDigest,
      templateVersion: revision.templateSnapshot?.version ?? null,
      approvalRequirement: revision.approvalRequirement,
    },
    trace: traceId,
    at,
  });
  return {
    quote: await buildQuoteView(tx, updatedQuote, at),
    revision: quoteRevisionView(sent, at),
    approvalToken,
    approvalPath: `/portal/quotes?revision=${encodeURIComponent(revision.id)}&token=${encodeURIComponent(approvalToken)}`,
  };
}

export async function listQuotes(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  filter: { readonly contactId?: string } = {},
  now: number,
) {
  requireQuotesAbility(snapshot, actorUserId);
  const records = await tx.quotes.listQuotes(filter);
  const views = [];
  for (const record of records) views.push(await buildQuoteView(tx, record, now));
  return views;
}

export async function getQuote(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  quoteId: string,
  now: number,
) {
  requireQuotesAbility(snapshot, actorUserId);
  const quote = await tx.quotes.getQuote(quoteId);
  if (!quote) throw new QuoteError("QUOTE_NOT_FOUND", "That quote does not exist.", 404);
  return buildQuoteView(tx, quote, now);
}
