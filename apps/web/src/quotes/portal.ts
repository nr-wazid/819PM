import { createHash } from "node:crypto";
import type { PortalLinkRecord, QuoteRevisionRecord, UnitOfWorkContext } from "@sbp/database";
import { createOrderFromQuoteAcceptance } from "../orders";
import {
  buildPortalQuoteView,
  effectiveQuoteStatus,
  QuoteError,
  validateQuoteEvidence,
} from "./common";

function decisionReceipt(decision: {
  revisionId: string;
  outcome: "accepted" | "declined";
  actorKey: string;
  evidenceId: string | null;
  revisionDigest: string;
  at: number;
}) {
  return {
    revisionId: decision.revisionId,
    outcome: decision.outcome,
    actorKey: decision.actorKey,
    evidenceId: decision.evidenceId,
    revisionDigest: decision.revisionDigest,
    at: decision.at,
  };
}

export async function listPortalQuotes(
  tx: UnitOfWorkContext,
  links: readonly PortalLinkRecord[],
  now: number,
) {
  const quotes = [];
  for (const link of links) {
    const contact = await tx.crm.getContact(link.contactId);
    if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
    const records = await tx.quotes.listQuotes({ contactId: contact.id });
    for (const quote of records) {
      const view = await buildPortalQuoteView(tx, quote, now);
      if (view.revisions.length > 0) quotes.push(view);
    }
  }
  return quotes;
}

export async function decideQuoteRevision(
  tx: UnitOfWorkContext,
  input: {
    readonly links: readonly PortalLinkRecord[];
    readonly userId: string;
    readonly revisionId: string;
    readonly outcome: "accept" | "decline";
    readonly evidenceId?: string;
    readonly approvalToken?: string;
    readonly at: number;
    readonly traceId: string;
  },
) {
  const revisionBeforeLock = await tx.quotes.getRevision(input.revisionId);
  if (!revisionBeforeLock) {
    throw new QuoteError("QUOTE_REVISION_NOT_FOUND", "That quote revision does not exist.", 404);
  }
  const quoteBeforeLock = await tx.quotes.getQuote(revisionBeforeLock.quoteId);
  if (!quoteBeforeLock) {
    throw new QuoteError("QUOTE_NOT_FOUND", "That quote does not exist.", 404);
  }
  if (!input.links.some((link) => link.contactId === quoteBeforeLock.contactId)) {
    throw new QuoteError("QUOTE_FORBIDDEN", "You cannot decide this quote.", 403);
  }
  const contact = await tx.crm.getContact(quoteBeforeLock.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new QuoteError("QUOTE_FORBIDDEN", "You cannot decide this quote.", 403);
  }
  const quote = await tx.quotes.getQuoteForUpdate(quoteBeforeLock.id);
  if (!quote) throw new QuoteError("QUOTE_NOT_FOUND", "That quote does not exist.", 404);
  const revision = await tx.quotes.getRevisionForUpdate(input.revisionId);
  if (!revision) {
    throw new QuoteError("QUOTE_REVISION_NOT_FOUND", "That quote revision does not exist.", 404);
  }
  if (revision.quoteId !== quote.id) {
    throw new QuoteError("QUOTE_REVISION_NOT_FOUND", "That quote revision does not exist.", 404);
  }
  const targetOutcome = input.outcome === "accept" ? "accepted" : "declined";
  const existingDecision = await tx.quotes.getDecision(revision.id);
  if (existingDecision) {
    if (existingDecision.outcome !== targetOutcome) {
      throw new QuoteError(
        "QUOTE_ALREADY_DECIDED",
        "This quote revision already has a decision.",
        409,
      );
    }
    const current = quote.currentRevisionId
      ? await tx.quotes.getRevision(quote.currentRevisionId)
      : null;
    return {
      quoteId: quote.id,
      status: effectiveQuoteStatus(quote, current, input.at),
      replayed: true,
      receipt: decisionReceipt(existingDecision),
    };
  }
  if (quote.currentRevisionId !== revision.id || revision.state === "superseded") {
    throw new QuoteError(
      "QUOTE_SUPERSEDED",
      "A newer quote revision has superseded this approval link.",
      409,
    );
  }
  if (revision.state === "draft") {
    throw new QuoteError("QUOTE_NOT_SENT", "This quote revision has not been sent.", 409);
  }
  if (revision.state === "accepted" || revision.state === "declined") {
    throw new QuoteError(
      "QUOTE_ALREADY_DECIDED",
      "This quote revision already has a decision.",
      409,
    );
  }
  if (revision.validUntil <= input.at) {
    throw new QuoteError("QUOTE_EXPIRED", "This quote revision has expired.", 409);
  }
  if (input.approvalToken !== undefined) {
    const suppliedHash = createHash("sha256").update(input.approvalToken).digest("hex");
    if (!revision.approvalTokenHash || suppliedHash !== revision.approvalTokenHash) {
      throw new QuoteError(
        "QUOTE_APPROVAL_LINK_INVALID",
        "This approval link is no longer valid.",
        409,
      );
    }
  }
  const approvalRequirement = revision.approvalRequirement ?? "none";
  if (
    targetOutcome === "accepted" &&
    approvalRequirement !== "none" &&
    input.evidenceId === undefined
  ) {
    throw new QuoteError(
      "QUOTE_EVIDENCE_REQUIRED",
      "This quote requires accepted document evidence for approval.",
      409,
    );
  }
  let evidenceId: string | null = null;
  if (input.evidenceId !== undefined) {
    const evidence = await validateQuoteEvidence(tx, quote, input.evidenceId);
    if (targetOutcome === "accepted" && approvalRequirement === "signed_document_evidence") {
      const signature = await tx.documents.getSignature(evidence.id, `contact:${quote.contactId}`);
      if (!signature || signature.digest !== evidence.digest) {
        throw new QuoteError(
          "QUOTE_SIGNATURE_EVIDENCE_REQUIRED",
          "This quote requires customer signature evidence on the accepted document.",
          409,
        );
      }
    }
    evidenceId = evidence.id;
  }
  const targetState = targetOutcome;
  const updatedRevision = await tx.quotes.updateRevisionState({
    id: revision.id,
    state: targetState,
    approvalTokenHash: null,
    at: input.at,
  });
  if (!updatedRevision) {
    throw new QuoteError("QUOTE_REVISION_NOT_FOUND", "That quote revision does not exist.", 404);
  }
  const updatedQuote = await tx.quotes.updateQuote({
    id: quote.id,
    status: targetOutcome,
    at: input.at,
  });
  if (!updatedQuote) throw new QuoteError("QUOTE_NOT_FOUND", "That quote does not exist.", 404);
  const actorKey = `user:${input.userId}`;
  const decision = await tx.quotes.createDecision({
    revisionId: revision.id,
    quoteId: quote.id,
    actorKey,
    outcome: targetOutcome,
    evidenceId,
    revisionDigest: revision.contentDigest,
    at: input.at,
  });
  await tx.audit.append({
    actorKey,
    action: "quote.decision_recorded",
    targetKey: `quote:${quote.id}`,
    outcome: "success",
    change: {
      quoteId: quote.id,
      revisionId: revision.id,
      outcome: targetOutcome,
      hasEvidence: evidenceId !== null,
      approvalRequirement,
      signatureEvidenceRequired: approvalRequirement === "signed_document_evidence",
      revisionDigest: revision.contentDigest,
      totalMinor: revision.totalMinor,
      currency: revision.currency,
    },
    trace: input.traceId,
    at: input.at,
  });
  if (targetOutcome === "accepted") {
    const streamSequence = await tx.outbox.nextStreamSequence("quote", quote.id);
    await tx.outbox.append({
      aggregateType: "quote",
      aggregateId: quote.id,
      streamSequence,
      eventType: "quote.accepted",
      eventVersion: 1,
      occurredAt: input.at,
      trace: input.traceId,
      payload: { quoteId: quote.id, revisionId: revision.id },
      availableAt: input.at,
    });
    await createOrderFromQuoteAcceptance(
      tx,
      quote,
      revision,
      input.userId,
      evidenceId,
      input.at,
      input.traceId,
    );
  }
  return {
    quoteId: quote.id,
    status: effectiveQuoteStatus(updatedQuote, updatedRevision, input.at),
    replayed: false,
    receipt: decisionReceipt(decision),
  };
}

export function assertRevisionBelongs(revision: QuoteRevisionRecord, quoteId: string): void {
  if (revision.quoteId !== quoteId) {
    throw new QuoteError("QUOTE_REVISION_NOT_FOUND", "That quote revision does not exist.", 404);
  }
}
