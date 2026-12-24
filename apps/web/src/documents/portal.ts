import { randomUUID } from "node:crypto";
import {
  documentContentDisposition,
  documentObjectKey,
  documentVersionDeliveryAllowed,
  evaluateUploadPolicy,
  isSafeUploadObjectKey,
  type ObjectStorage,
  sanitizeDocumentFilename,
  sha256HexBytes,
  uploadPolicyForDocument,
  validateDocumentBytes,
} from "@sbp/core";
import type {
  DocumentSignatureRecord,
  DocumentVersionRecord,
  PortalLinkRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import {
  DocumentError,
  documentGrantView,
  documentSignatureView,
  documentVersionView,
  readVerifiedDocumentBytes,
} from "./common";

function portalVersionView(
  version: DocumentVersionRecord,
  input: {
    readonly downloadable: boolean;
    readonly canSign: boolean;
    readonly signature: DocumentSignatureRecord | null;
  },
) {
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
    createdAt: version.createdAt,
    updatedAt: version.updatedAt,
    revision: version.revision,
    canDownload: input.downloadable,
    canSign: input.canSign,
    signature: input.signature ? documentSignatureView(input.signature) : null,
  };
}

export async function portalDocumentsView(
  tx: UnitOfWorkContext,
  links: readonly PortalLinkRecord[],
  at: number,
) {
  const checklists = [];
  for (const link of links) {
    const contact = await tx.crm.getContact(link.contactId);
    if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
    const records = await tx.documents.listChecklists({ contactId: contact.id });
    for (const record of records) {
      const items = await tx.documents.listItems(record.id);
      const itemViews = [];
      for (const item of items) {
        const versions = await tx.documents.listVersions(item.id);
        const versionViews = [];
        for (const version of versions) {
          const grants = await tx.documents.listGrantsForVersion(version.id);
          const subject = `contact:${contact.id}`;
          const activeGrant = grants.some(
            (grant) =>
              grant.subject === subject &&
              grant.scope === "download" &&
              grant.revokedAt === null &&
              grant.expiresAt > at,
          );
          const signature = await tx.documents.getSignature(version.id, subject);
          versionViews.push(
            portalVersionView(version, {
              downloadable:
                documentVersionDeliveryAllowed({
                  versionState: version.state,
                  channel: "portal",
                }) && activeGrant,
              canSign:
                record.state !== "cancelled" &&
                signature === null &&
                documentVersionDeliveryAllowed({
                  versionState: version.state,
                  channel: "portal",
                }) &&
                (version.state === "ready_for_review" || version.state === "accepted"),
              signature,
            }),
          );
        }
        itemViews.push({
          id: item.id,
          checklistId: item.checklistId,
          label: item.label,
          required: item.required,
          allowedTypes: [...item.allowedTypes],
          state: item.state,
          canUpload: record.state !== "cancelled" && item.state !== "accepted",
          versions: versionViews,
        });
      }
      checklists.push({
        id: record.id,
        state: record.state,
        dueAt: record.dueAt,
        items: itemViews,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        revision: record.revision,
      });
    }
  }
  return checklists;
}

export async function uploadPortalDocumentVersion(
  tx: UnitOfWorkContext,
  input: {
    readonly links: readonly PortalLinkRecord[];
    readonly userId: string;
    readonly itemId: string;
    readonly bytes: Uint8Array;
    readonly contentType: string;
    readonly filename: string;
    readonly maxBytes: number;
    readonly storage: ObjectStorage;
    readonly at: number;
    readonly traceId: string;
  },
) {
  const initialItem = await tx.documents.getItem(input.itemId);
  if (!initialItem) {
    throw new DocumentError(
      "DOCUMENT_ITEM_NOT_FOUND",
      "That document requirement does not exist.",
      404,
    );
  }
  const checklist = await tx.documents.getChecklist(initialItem.checklistId);
  if (!checklist) {
    throw new DocumentError(
      "DOCUMENT_ITEM_NOT_FOUND",
      "That document requirement does not exist.",
      404,
    );
  }
  const link = input.links.find((candidate) => candidate.contactId === checklist.contactId);
  if (!link) {
    throw new DocumentError(
      "DOCUMENT_ITEM_NOT_FOUND",
      "That document requirement does not exist.",
      404,
    );
  }
  const contact = await tx.crm.getContact(checklist.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new DocumentError(
      "DOCUMENT_ITEM_NOT_FOUND",
      "That document requirement does not exist.",
      404,
    );
  }
  if (initialItem.state === "accepted" || checklist.state === "cancelled") {
    throw new DocumentError(
      "DOCUMENT_ITEM_ACCEPTED",
      "This document requirement is already accepted.",
      409,
    );
  }
  const filename = sanitizeDocumentFilename(input.filename);
  if (!filename) {
    throw new DocumentError("INVALID_REQUEST", "Provide a valid document filename.", 400);
  }
  const contentType = input.contentType.trim().toLowerCase();
  const policy = uploadPolicyForDocument();
  const policyDecision = evaluateUploadPolicy({
    policy,
    contentType,
    declaredSize: input.bytes.byteLength,
    maxBytes: input.maxBytes,
  });
  if (!policyDecision.allowed) {
    if (policyDecision.reason === "content_type_not_allowed") {
      throw new DocumentError(
        "DOCUMENT_TYPE_NOT_ALLOWED",
        "That file type is not allowed for this item.",
        400,
      );
    }
    if (policyDecision.reason === "empty_file") {
      throw new DocumentError("INVALID_REQUEST", "The uploaded file is empty.", 400);
    }
    throw new DocumentError("DOCUMENT_TOO_LARGE", "The uploaded file exceeds the size limit.", 400);
  }
  if (!initialItem.allowedTypes.includes(contentType)) {
    throw new DocumentError(
      "DOCUMENT_TYPE_NOT_ALLOWED",
      "That file type is not allowed for this item.",
      400,
    );
  }
  const validation = validateDocumentBytes(input.bytes, contentType);
  if (!validation.ok) {
    throw new DocumentError(
      "INVALID_DOCUMENT",
      validation.error === "content_type_mismatch"
        ? "The file content does not match its declared type."
        : "The uploaded file is not valid for its type.",
      400,
    );
  }
  const item = await tx.documents.getItemForUpdate(input.itemId);
  if (!item) {
    throw new DocumentError(
      "DOCUMENT_ITEM_NOT_FOUND",
      "That document requirement does not exist.",
      404,
    );
  }
  if (item.state === "accepted") {
    throw new DocumentError(
      "DOCUMENT_ITEM_ACCEPTED",
      "This document requirement is already accepted.",
      409,
    );
  }
  const versions = await tx.documents.listVersions(item.id);
  const nextNumber = (versions[0]?.number ?? 0) + 1;
  const digest = sha256HexBytes(input.bytes);
  const versionId = randomUUID();
  const blobKey = documentObjectKey(versionId, digest);
  if (!isSafeUploadObjectKey(policy, blobKey)) {
    throw new DocumentError(
      "DOCUMENT_STORAGE_FAILED",
      "The document could not be stored safely.",
      409,
    );
  }
  await input.storage.putObject({ key: blobKey, bytes: input.bytes, contentType });
  const stored = await input.storage.getObject(blobKey);
  if (sha256HexBytes(stored) !== digest) {
    throw new DocumentError(
      "DOCUMENT_STORAGE_FAILED",
      "The document could not be stored safely.",
      409,
    );
  }
  const version = await tx.documents.createVersion({
    id: versionId,
    itemId: item.id,
    number: nextNumber,
    filename,
    contentType,
    size: input.bytes.byteLength,
    blobKey,
    digest,
    state: "quarantined",
    uploadedBy: `user:${input.userId}`,
    at: input.at,
  });
  const updatedItem = await tx.documents.updateItemState({
    id: item.id,
    state: "quarantined",
    at: input.at,
  });
  await tx.jobs.enqueue({
    kind: "document.scan",
    dedupeKey: `document.scan:${version.id}`,
    dueAt: input.at,
    payload: { versionId: version.id, itemId: item.id, checklistId: checklist.id },
    trace: input.traceId,
    now: input.at,
  });
  await tx.audit.append({
    actorKey: `user:${input.userId}`,
    action: "document.version_uploaded",
    targetKey: `document_version:${version.id}`,
    outcome: "success",
    change: {
      checklistId: checklist.id,
      itemId: item.id,
      versionId: version.id,
      number: nextNumber,
      mimeType: contentType,
      size: input.bytes.byteLength,
      digest,
      policy,
      policyState: "quarantined",
    },
    trace: input.traceId,
    at: input.at,
  });
  return {
    version: documentVersionView(version),
    itemState: updatedItem?.state ?? "quarantined",
  };
}

export async function readPortalDocumentVersion(
  tx: UnitOfWorkContext,
  input: {
    readonly links: readonly PortalLinkRecord[];
    readonly userId: string;
    readonly versionId: string;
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
  if (!documentVersionDeliveryAllowed({ versionState: version.state, channel: "portal" })) {
    throw new DocumentError(
      "DOCUMENT_VERSION_QUARANTINED",
      "Quarantined documents cannot be downloaded.",
      409,
    );
  }
  const allGrants = await tx.documents.listGrantsForVersion(version.id);
  const ownerLink = input.links.find((candidate) => candidate.contactId === checklist.contactId);
  let linkedSubject: string | null = null;
  if (ownerLink) {
    linkedSubject = `contact:${checklist.contactId}`;
  } else {
    const sharedLink = input.links.find((candidate) =>
      allGrants.some((grant) => grant.subject === `contact:${candidate.contactId}`),
    );
    if (!sharedLink) {
      throw new DocumentError(
        "DOCUMENT_VERSION_NOT_FOUND",
        "That document version does not exist.",
        404,
      );
    }
    linkedSubject = `contact:${sharedLink.contactId}`;
  }
  const grants = allGrants.filter((grant) => grant.subject === linkedSubject);
  const active = grants.some(
    (grant) => grant.scope === "download" && grant.revokedAt === null && grant.expiresAt > input.at,
  );
  if (!active) {
    const latest = [...grants].sort(
      (left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id),
    )[grants.length - 1];
    if (latest?.revokedAt !== null && latest?.revokedAt !== undefined) {
      throw new DocumentError("DOCUMENT_GRANT_REVOKED", "This document share was revoked.", 403);
    }
    if (latest && latest.expiresAt <= input.at) {
      throw new DocumentError("DOCUMENT_GRANT_EXPIRED", "This document share has expired.", 403);
    }
    if (grants.some((grant) => grant.revokedAt !== null)) {
      throw new DocumentError("DOCUMENT_GRANT_REVOKED", "This document share was revoked.", 403);
    }
    if (grants.some((grant) => grant.expiresAt <= input.at)) {
      throw new DocumentError("DOCUMENT_GRANT_EXPIRED", "This document share has expired.", 403);
    }
    throw new DocumentError(
      "DOCUMENT_GRANT_REQUIRED",
      "This document has not been shared with you.",
      403,
    );
  }
  const bytes = await readVerifiedDocumentBytes(input.storage, version);
  await tx.audit.append({
    actorKey: `user:${input.userId}`,
    action: "document.version_downloaded",
    targetKey: `document_version:${version.id}`,
    outcome: "success",
    change: {
      checklistId: checklist.id,
      itemId: item.id,
      versionId: version.id,
      channel: "portal",
    },
    trace: input.traceId,
    at: input.at,
  });
  return {
    bytes,
    version,
    disposition: documentContentDisposition(version.filename),
  };
}

export async function portalSharedDocumentsView(
  tx: UnitOfWorkContext,
  links: readonly PortalLinkRecord[],
  at: number,
) {
  const documents = [];
  for (const link of links) {
    const contact = await tx.crm.getContact(link.contactId);
    if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
    const grants = await tx.documents.listGrantsForSubject(`contact:${contact.id}`);
    for (const grant of grants) {
      const version = await tx.documents.getVersion(grant.versionId);
      if (!version) continue;
      const item = await tx.documents.getItem(version.itemId);
      if (!item) continue;
      const checklist = await tx.documents.getChecklist(item.checklistId);
      if (!checklist || checklist.contactId === contact.id) continue;
      documents.push({
        grantId: grant.id,
        versionId: version.id,
        checklistId: checklist.id,
        itemLabel: item.label,
        version: documentVersionView(version),
        grant: documentGrantView(grant),
        canDownload:
          documentVersionDeliveryAllowed({
            versionState: version.state,
            channel: "portal",
          }) &&
          grant.scope === "download" &&
          grant.revokedAt === null &&
          grant.expiresAt > at,
      });
    }
  }
  return documents;
}
