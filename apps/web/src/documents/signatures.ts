import { createHash } from "node:crypto";
import { documentVersionDeliveryAllowed, type ObjectStorage } from "@sbp/core";
import type { PortalLinkRecord, UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import {
  DocumentError,
  documentSignatureView,
  loadVersionAccess,
  readVerifiedDocumentBytes,
} from "./common";

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export async function signPortalDocumentVersion(
  tx: UnitOfWorkContext,
  input: {
    readonly links: readonly PortalLinkRecord[];
    readonly userId: string;
    readonly versionId: string;
    readonly versionNumber: number;
    readonly digest: string;
    readonly intent: "sign_document";
    readonly statement: string;
    readonly regulated?: boolean;
    readonly regulatedReviewRef: string | null;
    readonly storage: ObjectStorage;
    readonly at: number;
    readonly traceId: string;
  },
) {
  const version = await tx.documents.getVersion(input.versionId);
  if (!version) {
    throw new DocumentError(
      "DOCUMENT_VERSION_NOT_FOUND",
      "That document version does not exist.",
      404,
    );
  }
  const item = await tx.documents.getItem(version.itemId);
  if (!item) {
    throw new DocumentError(
      "DOCUMENT_VERSION_NOT_FOUND",
      "That document version does not exist.",
      404,
    );
  }
  const checklist = await tx.documents.getChecklist(item.checklistId);
  if (!checklist) {
    throw new DocumentError(
      "DOCUMENT_VERSION_NOT_FOUND",
      "That document version does not exist.",
      404,
    );
  }
  const ownerLink = input.links.find((candidate) => candidate.contactId === checklist.contactId);
  if (!ownerLink) {
    throw new DocumentError(
      "DOCUMENT_VERSION_NOT_FOUND",
      "That document version does not exist.",
      404,
    );
  }
  const contact = await tx.crm.getContact(checklist.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new DocumentError(
      "DOCUMENT_VERSION_NOT_FOUND",
      "That document version does not exist.",
      404,
    );
  }
  if (input.versionNumber !== version.number) {
    throw new DocumentError(
      "DOCUMENT_SIGNATURE_VERSION_MISMATCH",
      "That document version number no longer matches the current record.",
      409,
    );
  }
  if (input.digest !== version.digest) {
    throw new DocumentError(
      "DOCUMENT_SIGNATURE_DIGEST_MISMATCH",
      "The signed bytes do not match this exact document version.",
      409,
    );
  }
  const regulated = input.regulated === true;
  const assurance = regulated ? "regulated" : "standard";
  const statement = input.statement.trim();
  const signerSubject = `contact:${contact.id}`;
  const existing = await tx.documents.getSignature(version.id, signerSubject);
  if (existing) {
    const existingAssurance =
      typeof existing.evidence.assurance === "string" ? existing.evidence.assurance : "standard";
    if (
      existing.digest !== version.digest ||
      existing.statement !== statement ||
      existingAssurance !== assurance
    ) {
      throw new DocumentError(
        "DOCUMENT_SIGNATURE_CONFLICT",
        "This document version was already signed with different intent evidence.",
        409,
      );
    }
    return { signature: documentSignatureView(existing), replayed: true };
  }
  if (!documentVersionDeliveryAllowed({ versionState: version.state, channel: "portal" })) {
    throw new DocumentError(
      "DOCUMENT_VERSION_QUARANTINED",
      "Quarantined documents cannot be signed.",
      409,
    );
  }
  if (
    checklist.state === "cancelled" ||
    (version.state !== "ready_for_review" && version.state !== "accepted")
  ) {
    throw new DocumentError(
      "DOCUMENT_VERSION_NOT_SIGNABLE",
      "Only inspected or accepted versions with no outstanding correction can be signed.",
      409,
    );
  }
  if (regulated && !input.regulatedReviewRef) {
    throw new DocumentError(
      "DOCUMENT_SIGNATURE_REGULATED_UNAVAILABLE",
      "Regulated signature uses require a recorded legal or compliance review reference.",
      409,
    );
  }
  // Signing verifies the private object against its immutable digest before evidence is recorded.
  await readVerifiedDocumentBytes(input.storage, version);
  const evidenceBase: Record<string, unknown> = {
    method: "portal_explicit_intent",
    assurance,
    versionId: version.id,
    versionNumber: version.number,
    versionDigest: version.digest,
    checklistId: checklist.id,
    itemId: item.id,
    intent: input.intent,
    signerSubject,
    signerUserId: input.userId,
    ...(regulated && input.regulatedReviewRef
      ? { regulatedReviewRef: input.regulatedReviewRef }
      : {}),
  };
  const statementDigest = sha256Text(statement);
  const evidenceDigest = sha256Text(
    JSON.stringify({
      ...evidenceBase,
      statementDigest,
      signedAt: input.at,
    }),
  );
  const evidence = { ...evidenceBase, statementDigest, evidenceDigest };
  const signature = await tx.documents.createSignature({
    versionId: version.id,
    signerSubject,
    signerUserId: input.userId,
    digest: version.digest,
    statement,
    evidence,
    signedAt: input.at,
    at: input.at,
  });
  await tx.audit.append({
    actorKey: `user:${input.userId}`,
    action: "document.signed",
    targetKey: `document_signature:${signature.id}`,
    outcome: "success",
    change: {
      signingId: signature.id,
      checklistId: checklist.id,
      itemId: item.id,
      versionId: version.id,
      versionNumber: version.number,
      digest: signature.digest,
      signerSubject: signature.signerSubject,
      signedAt: signature.signedAt,
      assurance,
      regulatedUse: regulated,
      regulatedReviewProvided: regulated && input.regulatedReviewRef !== null,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("document_version", version.id);
  await tx.outbox.append({
    aggregateType: "document_version",
    aggregateId: version.id,
    streamSequence,
    eventType: "document.signed",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: {
      signingId: signature.id,
      versionId: version.id,
      checklistId: checklist.id,
      itemId: item.id,
      digest: signature.digest,
      signerSubject: signature.signerSubject,
      signedAt: signature.signedAt,
      assurance,
    },
    availableAt: input.at,
  });
  return { signature: documentSignatureView(signature), replayed: false };
}

export async function listDocumentVersionSignatures(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  userId: string,
  versionId: string,
) {
  const { version } = await loadVersionAccess(tx, snapshot, userId, versionId);
  const signatures = await tx.documents.listSignaturesForVersion(version.id);
  return signatures.map(documentSignatureView);
}
