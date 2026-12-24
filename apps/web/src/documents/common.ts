import {
  documentVersionDeliveryAllowed,
  isSafeUploadObjectKey,
  type ObjectStorage,
  sha256HexBytes,
  uploadPolicyForDocument,
  validateDocumentBytes,
} from "@sbp/core";
import type {
  CrmContactRecord,
  DocumentChecklistRecord,
  DocumentFileGrantRecord,
  DocumentReminderRecord,
  DocumentRequirementItemRecord,
  DocumentSignatureRecord,
  DocumentVersionRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { actorHasAbility, canAccessOwnedResource, type PolicySnapshot } from "@sbp/permissions";
import { resolveCrmAccess } from "../crm";

export class DocumentError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 401 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 401 | 403 | 404 | 409) {
    super(message);
    this.name = "DocumentError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function documentVersionView(version: DocumentVersionRecord) {
  return {
    id: version.id,
    itemId: version.itemId,
    number: version.number,
    filename: version.filename,
    contentType: version.contentType,
    size: version.size,
    digest: version.digest,
    state: version.state,
    reviewReason: version.reviewReason,
    reviewedByUserId: version.reviewedByUserId,
    reviewedAt: version.reviewedAt,
    createdAt: version.createdAt,
    updatedAt: version.updatedAt,
    revision: version.revision,
  };
}

export function documentGrantView(grant: DocumentFileGrantRecord) {
  return {
    id: grant.id,
    versionId: grant.versionId,
    subject: grant.subject,
    expiresAt: grant.expiresAt,
    scope: grant.scope,
    note: grant.note,
    revokedAt: grant.revokedAt,
    createdAt: grant.createdAt,
    updatedAt: grant.updatedAt,
    revision: grant.revision,
  };
}
export function documentReminderView(reminder: DocumentReminderRecord) {
  return {
    id: reminder.id,
    checklistId: reminder.checklistId,
    sourceKey: reminder.sourceKey,
    scheduledFor: reminder.scheduledFor,
    state: reminder.state,
    note: reminder.note,
    sentAt: reminder.sentAt,
    createdAt: reminder.createdAt,
    updatedAt: reminder.updatedAt,
    revision: reminder.revision,
  };
}

export function documentSignatureView(signature: DocumentSignatureRecord) {
  return {
    id: signature.id,
    versionId: signature.versionId,
    signerSubject: signature.signerSubject,
    signerUserId: signature.signerUserId,
    digest: signature.digest,
    statement: signature.statement,
    evidence: signature.evidence,
    signedAt: signature.signedAt,
    createdAt: signature.createdAt,
  };
}

export function requireDocumentsAbility(snapshot: PolicySnapshot, userId: string): void {
  if (!actorHasAbility(snapshot, userId, "documents.review")) {
    throw new DocumentError("FORBIDDEN", "You do not have access to review documents.", 403);
  }
}

export function canAccessChecklist(
  snapshot: PolicySnapshot,
  userId: string,
  checklist: DocumentChecklistRecord,
  contact: CrmContactRecord,
): boolean {
  if (!actorHasAbility(snapshot, userId, "documents.review")) return false;
  return (
    canAccessOwnedResource(
      snapshot,
      userId,
      "documents.review",
      checklist.ownerUserId,
      checklist.ownerUserId,
    ) || resolveCrmAccess(snapshot, userId).canAccessContact(contact)
  );
}

export async function loadChecklistAccess(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  userId: string,
  checklistId: string,
): Promise<{
  readonly checklist: DocumentChecklistRecord;
  readonly contact: CrmContactRecord;
}> {
  requireDocumentsAbility(snapshot, userId);
  const checklist = await tx.documents.getChecklist(checklistId);
  if (!checklist) {
    throw new DocumentError(
      "DOCUMENT_CHECKLIST_NOT_FOUND",
      "That document checklist does not exist.",
      404,
    );
  }
  const contact = await tx.crm.getContact(checklist.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new DocumentError(
      "DOCUMENT_CHECKLIST_NOT_FOUND",
      "That document checklist does not exist.",
      404,
    );
  }
  if (!canAccessChecklist(snapshot, userId, checklist, contact)) {
    throw new DocumentError("FORBIDDEN", "You do not have access to that document checklist.", 403);
  }
  return { checklist, contact };
}

export async function loadVersionAccess(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  userId: string,
  versionId: string,
): Promise<{
  readonly version: DocumentVersionRecord;
  readonly item: DocumentRequirementItemRecord;
  readonly checklist: DocumentChecklistRecord;
  readonly contact: CrmContactRecord;
}> {
  requireDocumentsAbility(snapshot, userId);
  const version = await tx.documents.getVersion(versionId);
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
  const { checklist, contact } = await loadChecklistAccess(tx, snapshot, userId, item.checklistId);
  return { version, item, checklist, contact };
}

export async function buildDocumentChecklistView(
  tx: UnitOfWorkContext,
  checklist: DocumentChecklistRecord,
) {
  const contact = await tx.crm.getContact(checklist.contactId);
  const items = await tx.documents.listItems(checklist.id);
  const itemViews = [];
  for (const item of items) {
    const versions = await tx.documents.listVersions(item.id);
    itemViews.push({
      id: item.id,
      checklistId: item.checklistId,
      label: item.label,
      required: item.required,
      allowedTypes: [...item.allowedTypes],
      state: item.state,
      versions: versions.map(documentVersionView),
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      revision: item.revision,
    });
  }
  const grants = await tx.documents.listGrantsForChecklist(checklist.id);
  const reminders = await tx.documents.listReminders(checklist.id);
  const signatures = await tx.documents.listSignaturesForChecklist(checklist.id);
  return {
    id: checklist.id,
    contactId: checklist.contactId,
    contactDisplay: contact?.display ?? checklist.contactId,
    ownerUserId: checklist.ownerUserId,
    dueAt: checklist.dueAt,
    state: checklist.state,
    items: itemViews,
    grants: grants.map(documentGrantView),
    reminders: reminders.map(documentReminderView),
    signatures: signatures.map(documentSignatureView),
    createdAt: checklist.createdAt,
    updatedAt: checklist.updatedAt,
    revision: checklist.revision,
  };
}

export async function readVerifiedDocumentBytes(
  storage: ObjectStorage,
  version: DocumentVersionRecord,
): Promise<Uint8Array> {
  if (!documentVersionDeliveryAllowed({ versionState: version.state, channel: "staff" })) {
    throw new DocumentError(
      "DOCUMENT_VERSION_QUARANTINED",
      "Quarantined documents cannot be read.",
      409,
    );
  }
  if (!isSafeUploadObjectKey(uploadPolicyForDocument(), version.blobKey)) {
    throw new DocumentError(
      "DOCUMENT_OBJECT_INVALID",
      "The stored document failed storage policy validation.",
      404,
    );
  }
  let bytes: Uint8Array;
  try {
    bytes = await storage.getObject(version.blobKey);
  } catch {
    throw new DocumentError("DOCUMENT_OBJECT_MISSING", "The stored document is unavailable.", 404);
  }
  if (sha256HexBytes(bytes) !== version.digest) {
    throw new DocumentError(
      "DOCUMENT_OBJECT_INVALID",
      "The stored document failed integrity verification.",
      404,
    );
  }
  const validation = validateDocumentBytes(bytes, version.contentType);
  if (!validation.ok) {
    throw new DocumentError(
      "DOCUMENT_OBJECT_INVALID",
      "The stored document failed inspection.",
      404,
    );
  }
  return bytes;
}
