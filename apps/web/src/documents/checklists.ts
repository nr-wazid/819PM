import { normalizeDocumentAllowedTypes } from "@sbp/core";
import type { UnitOfWorkContext } from "@sbp/database";
import { canAccessOwnedResource, type PolicySnapshot } from "@sbp/permissions";
import { resolveCrmAccess } from "../crm";
import {
  buildDocumentChecklistView,
  canAccessChecklist,
  DocumentError,
  documentGrantView,
  documentVersionView,
  loadChecklistAccess,
  loadVersionAccess,
  requireDocumentsAbility,
} from "./common";

export async function createDocumentChecklist(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly contactId: string;
    readonly ownerUserId: string;
    readonly dueAt?: number | null;
    readonly items: readonly {
      readonly label: string;
      readonly required?: boolean;
      readonly allowedTypes?: readonly string[];
    }[];
  },
  at: number,
  traceId: string,
) {
  requireDocumentsAbility(snapshot, actorUserId);
  const contact = await tx.crm.getContact(input.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new DocumentError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  if (!(await tx.scopeRecords.userExists(input.ownerUserId))) {
    throw new DocumentError("INVALID_REQUEST", "ownerUserId must reference an existing user.", 400);
  }
  const canCreate =
    canAccessOwnedResource(
      snapshot,
      actorUserId,
      "documents.review",
      input.ownerUserId,
      input.ownerUserId,
    ) || resolveCrmAccess(snapshot, actorUserId).canAccessContact(contact);
  if (!canCreate) {
    throw new DocumentError(
      "FORBIDDEN",
      "You do not have access to create documents for that contact.",
      403,
    );
  }
  const normalized = [];
  for (const item of input.items) {
    const allowedTypes = normalizeDocumentAllowedTypes(item.allowedTypes);
    if (!allowedTypes) {
      throw new DocumentError(
        "INVALID_REQUEST",
        "Each item needs at least one supported content type.",
        400,
      );
    }
    normalized.push({
      label: item.label.trim(),
      required: item.required ?? true,
      allowedTypes,
    });
  }
  const checklist = await tx.documents.createChecklist({
    contactId: contact.id,
    ownerUserId: input.ownerUserId,
    dueAt: input.dueAt ?? null,
    at,
  });
  for (const [position, item] of normalized.entries()) {
    await tx.documents.createItem({
      checklistId: checklist.id,
      label: item.label,
      required: item.required,
      allowedTypes: item.allowedTypes,
      position,
      at,
    });
  }
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "document.checklist_created",
    targetKey: `document_checklist:${checklist.id}`,
    outcome: "success",
    change: {
      checklistId: checklist.id,
      contactId: contact.id,
      ownerUserId: checklist.ownerUserId,
      dueAt: checklist.dueAt,
      itemCount: normalized.length,
      requiredCount: normalized.filter((item) => item.required).length,
    },
    trace: traceId,
    at,
  });
  return buildDocumentChecklistView(tx, checklist);
}

export async function listDocumentChecklists(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  userId: string,
  filter: { readonly contactId?: string } = {},
) {
  requireDocumentsAbility(snapshot, userId);
  const records = await tx.documents.listChecklists(
    filter.contactId ? { contactId: filter.contactId } : {},
  );
  const views = [];
  for (const record of records) {
    const contact = await tx.crm.getContact(record.contactId);
    if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
    if (!canAccessChecklist(snapshot, userId, record, contact)) continue;
    views.push(await buildDocumentChecklistView(tx, record));
  }
  return views;
}

export async function getDocumentChecklist(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  userId: string,
  checklistId: string,
) {
  const { checklist } = await loadChecklistAccess(tx, snapshot, userId, checklistId);
  return buildDocumentChecklistView(tx, checklist);
}

export async function reviewDocumentVersion(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly versionId: string;
    readonly decision: "accept" | "needs_changes";
    readonly reason?: string;
  },
  at: number,
  traceId: string,
) {
  const { version, item, checklist } = await loadVersionAccess(
    tx,
    snapshot,
    actorUserId,
    input.versionId,
  );
  const targetState = input.decision === "accept" ? "accepted" : "needs_changes";
  const reason = input.reason?.trim() ?? "";
  if (input.decision === "needs_changes" && reason.length === 0) {
    throw new DocumentError("INVALID_REQUEST", "A correction reason is required.", 400);
  }
  if (version.state === "quarantined") {
    throw new DocumentError(
      "DOCUMENT_VERSION_NOT_READY",
      "This document version has not passed quarantine yet.",
      409,
    );
  }
  if (version.state === targetState) {
    return {
      version: documentVersionView(version),
      itemState: item.state,
      checklistState: checklist.state,
    };
  }
  if (version.state === "accepted" || version.state === "needs_changes") {
    throw new DocumentError(
      "DOCUMENT_VERSION_ALREADY_REVIEWED",
      "This document version already has a different review decision.",
      409,
    );
  }
  const updatedVersion = await tx.documents.updateVersionState({
    id: version.id,
    state: targetState,
    reviewReason: targetState === "needs_changes" ? reason.slice(0, 500) : null,
    reviewedByUserId: actorUserId,
    reviewedAt: at,
    at,
  });
  if (!updatedVersion) {
    throw new DocumentError(
      "DOCUMENT_VERSION_NOT_FOUND",
      "That document version does not exist.",
      404,
    );
  }
  const updatedItem = await tx.documents.updateItemState({
    id: item.id,
    state: targetState,
    at,
  });
  if (!updatedItem) {
    throw new DocumentError(
      "DOCUMENT_ITEM_NOT_FOUND",
      "That document requirement does not exist.",
      404,
    );
  }
  let checklistState = checklist.state;
  if (targetState === "accepted" && checklist.state === "open") {
    const allItems = await tx.documents.listItems(checklist.id);
    const requiredAccepted = allItems
      .filter((entry) => entry.required)
      .every((entry) => (entry.id === updatedItem.id ? true : entry.state === "accepted"));
    if (requiredAccepted) {
      const updatedChecklist = await tx.documents.updateChecklistState({
        id: checklist.id,
        state: "completed",
        at,
      });
      if (updatedChecklist) checklistState = updatedChecklist.state;
    }
  }
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "document.reviewed",
    targetKey: `document_version:${version.id}`,
    outcome: "success",
    change: {
      checklistId: checklist.id,
      itemId: item.id,
      versionId: version.id,
      decision: input.decision,
      itemState: targetState,
      checklistState,
      reasonProvided: input.decision === "needs_changes",
    },
    trace: traceId,
    at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("document_item", item.id);
  await tx.outbox.append({
    aggregateType: "document_item",
    aggregateId: item.id,
    streamSequence,
    eventType: "document.reviewed",
    eventVersion: 1,
    occurredAt: at,
    trace: traceId,
    payload: { itemId: item.id, versionId: version.id, state: targetState },
    availableAt: at,
  });
  return {
    version: documentVersionView(updatedVersion),
    itemState: updatedItem.state,
    checklistState,
  };
}

export async function createDocumentGrant(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly versionId: string;
    readonly subject: string;
    readonly expiresAt: number;
  },
  at: number,
  traceId: string,
) {
  const { version, checklist } = await loadVersionAccess(
    tx,
    snapshot,
    actorUserId,
    input.versionId,
  );
  if (version.state === "quarantined") {
    throw new DocumentError(
      "DOCUMENT_VERSION_QUARANTINED",
      "Quarantined documents cannot be shared until inspection completes.",
      409,
    );
  }
  const expectedSubject = `contact:${checklist.contactId}`;
  if (input.subject !== expectedSubject) {
    throw new DocumentError(
      "INVALID_REQUEST",
      "Document grants must target the checklist contact.",
      400,
    );
  }
  if (input.expiresAt <= at) {
    throw new DocumentError("INVALID_REQUEST", "Grant expiry must be in the future.", 400);
  }
  const grant = await tx.documents.createGrant({
    versionId: version.id,
    subject: input.subject,
    expiresAt: input.expiresAt,
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "document.grant_created",
    targetKey: `document_file_grant:${grant.id}`,
    outcome: "success",
    change: {
      grantId: grant.id,
      versionId: version.id,
      subject: grant.subject,
      expiresAt: grant.expiresAt,
    },
    trace: traceId,
    at,
  });
  return documentGrantView(grant);
}

export async function revokeDocumentGrant(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  grantId: string,
  at: number,
  traceId: string,
) {
  requireDocumentsAbility(snapshot, actorUserId);
  const grant = await tx.documents.getGrant(grantId);
  if (!grant) {
    throw new DocumentError("DOCUMENT_GRANT_NOT_FOUND", "That document grant does not exist.", 404);
  }
  const { version } = await loadVersionAccess(tx, snapshot, actorUserId, grant.versionId);
  if (grant.revokedAt !== null) return documentGrantView(grant);
  const updated = await tx.documents.revokeGrant({ id: grant.id, revokedAt: at, at });
  if (!updated) {
    throw new DocumentError("DOCUMENT_GRANT_NOT_FOUND", "That document grant does not exist.", 404);
  }
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "document.grant_revoked",
    targetKey: `document_file_grant:${grant.id}`,
    outcome: "success",
    change: {
      grantId: grant.id,
      versionId: version.id,
      subject: grant.subject,
      revokedAt: updated.revokedAt,
    },
    trace: traceId,
    at,
  });
  return documentGrantView(updated);
}
