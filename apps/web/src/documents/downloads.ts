import {
  documentContentDisposition,
  documentVersionDeliveryAllowed,
  type ObjectStorage,
} from "@sbp/core";
import type { UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import { DocumentError, loadVersionAccess, readVerifiedDocumentBytes } from "./common";

export async function readStaffDocumentVersion(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  userId: string,
  versionId: string,
  storage: ObjectStorage,
  at: number,
  traceId: string,
) {
  const { version, item, checklist } = await loadVersionAccess(tx, snapshot, userId, versionId);
  if (!documentVersionDeliveryAllowed({ versionState: version.state, channel: "staff" })) {
    throw new DocumentError(
      "DOCUMENT_VERSION_QUARANTINED",
      "Quarantined documents cannot be downloaded.",
      409,
    );
  }
  const bytes = await readVerifiedDocumentBytes(storage, version);
  await tx.audit.append({
    actorKey: `user:${userId}`,
    action: "document.version_downloaded",
    targetKey: `document_version:${version.id}`,
    outcome: "success",
    change: {
      checklistId: checklist.id,
      itemId: item.id,
      versionId: version.id,
      channel: "staff",
    },
    trace: traceId,
    at,
  });
  return {
    bytes,
    version,
    disposition: documentContentDisposition(version.filename),
  };
}
