import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  DocumentChecklistRecord,
  DocumentChecklistState,
  DocumentFileGrantRecord,
  DocumentReminderRecord,
  DocumentReminderState,
  DocumentRequirementItemRecord,
  DocumentRequirementState,
  DocumentSignatureRecord,
  DocumentVersionRecord,
  DocumentVersionState,
} from "./types";

export interface DocumentSession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}

function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value))) {
    return Number(value);
  }
  throw new Error(`Expected numeric database value for ${field}`);
}
function nullableNumber(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : toNumber(value, field);
}
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
function toBoolean(value: unknown, field: string): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value === "true" || value === "t" || value === "1";
  throw new Error(`Expected boolean database value for ${field}`);
}
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function boolValue(dialect: DatabaseDialect, value: boolean): SQL | number {
  return dialect === "postgres" ? sql`${value}` : value ? 1 : 0;
}

const CHECKLIST_COLUMNS = sql`id, contact_id, owner_user_id, due_at, state, created_at, updated_at, revision`;
const ITEM_COLUMNS = sql`id, checklist_id, label, required, allowed_types, state, position, created_at, updated_at, revision`;
const VERSION_COLUMNS = sql`id, item_id, number, filename, content_type, size, blob_key, digest, state, review_reason, reviewed_by_user_id, reviewed_at, uploaded_by, created_at, updated_at, revision`;
const GRANT_COLUMNS = sql`id, version_id, subject, expires_at, scope, note, revoked_at, created_at, updated_at, revision`;
const REMINDER_COLUMNS = sql`id, checklist_id, source_key, scheduled_for, state, note, sent_at, created_at, updated_at, revision`;
const SIGNATURE_COLUMNS = sql`id, version_id, signer_subject, signer_user_id, digest, statement, evidence, signed_at, created_at`;

function mapChecklist(row: Record<string, unknown>): DocumentChecklistRecord {
  return {
    id: String(row.id),
    contactId: String(row.contact_id),
    ownerUserId: String(row.owner_user_id),
    dueAt: nullableNumber(row.due_at, "due_at"),
    state: String(row.state) as DocumentChecklistState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapItem(row: Record<string, unknown>): DocumentRequirementItemRecord {
  const allowed = toJson<unknown>(row.allowed_types);
  return {
    id: String(row.id),
    checklistId: String(row.checklist_id),
    label: String(row.label),
    required: toBoolean(row.required, "required"),
    allowedTypes: Array.isArray(allowed)
      ? allowed.filter((value): value is string => typeof value === "string")
      : [],
    state: String(row.state) as DocumentRequirementState,
    position: toNumber(row.position, "position"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapVersion(row: Record<string, unknown>): DocumentVersionRecord {
  return {
    id: String(row.id),
    itemId: String(row.item_id),
    number: toNumber(row.number, "number"),
    filename: String(row.filename),
    contentType: String(row.content_type),
    size: toNumber(row.size, "size"),
    blobKey: String(row.blob_key),
    digest: String(row.digest),
    state: String(row.state) as DocumentVersionState,
    reviewReason: nullableString(row.review_reason),
    reviewedByUserId: nullableString(row.reviewed_by_user_id),
    reviewedAt: nullableNumber(row.reviewed_at, "reviewed_at"),
    uploadedBy: String(row.uploaded_by),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapGrant(row: Record<string, unknown>): DocumentFileGrantRecord {
  return {
    id: String(row.id),
    versionId: String(row.version_id),
    subject: String(row.subject),
    expiresAt: toNumber(row.expires_at, "expires_at"),
    scope: typeof row.scope === "string" && row.scope.length > 0 ? row.scope : "download",
    note: nullableString(row.note),
    revokedAt: nullableNumber(row.revoked_at, "revoked_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

function mapReminder(row: Record<string, unknown>): DocumentReminderRecord {
  return {
    id: String(row.id),
    checklistId: String(row.checklist_id),
    sourceKey: String(row.source_key),
    scheduledFor: toNumber(row.scheduled_for, "scheduled_for"),
    state: String(row.state) as DocumentReminderState,
    note: nullableString(row.note),
    sentAt: nullableNumber(row.sent_at, "sent_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapSignature(row: Record<string, unknown>): DocumentSignatureRecord {
  return {
    id: String(row.id),
    versionId: String(row.version_id),
    signerSubject: String(row.signer_subject),
    signerUserId: String(row.signer_user_id),
    digest: String(row.digest),
    statement: String(row.statement),
    evidence: toJson<Record<string, unknown>>(row.evidence),
    signedAt: toNumber(row.signed_at, "signed_at"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
export function createDocumentOperations(dialect: DatabaseDialect, session: DocumentSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getChecklist = async (id: string): Promise<DocumentChecklistRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${CHECKLIST_COLUMNS} FROM document_checklist WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapChecklist(rows[0]) : null;
  };
  const getItem = async (id: string): Promise<DocumentRequirementItemRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ITEM_COLUMNS} FROM document_item WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapItem(rows[0]) : null;
  };
  const getVersion = async (id: string): Promise<DocumentVersionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${VERSION_COLUMNS} FROM document_version WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapVersion(rows[0]) : null;
  };
  const getGrant = async (id: string): Promise<DocumentFileGrantRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${GRANT_COLUMNS} FROM document_file_grant WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapGrant(rows[0]) : null;
  };
  const getReminder = async (id: string): Promise<DocumentReminderRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${REMINDER_COLUMNS} FROM document_reminder WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapReminder(rows[0]) : null;
  };

  return {
    async listChecklists(
      filter: { contactId?: string; ownerUserId?: string } = {},
    ): Promise<readonly DocumentChecklistRecord[]> {
      const conditions: SQL[] = [];
      if (filter.contactId) conditions.push(sql`contact_id = ${filter.contactId}`);
      if (filter.ownerUserId) conditions.push(sql`owner_user_id = ${filter.ownerUserId}`);
      const where = conditions.length > 0 ? sql` WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CHECKLIST_COLUMNS} FROM document_checklist${where}
        ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapChecklist);
    },
    getChecklist,
    async getChecklistForUpdate(id: string): Promise<DocumentChecklistRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CHECKLIST_COLUMNS} FROM document_checklist WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapChecklist(rows[0]) : null;
    },
    async createChecklist(input: {
      id?: string;
      contactId: string;
      ownerUserId: string;
      dueAt: number | null;
      state?: DocumentChecklistState;
      at: number;
    }): Promise<DocumentChecklistRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO document_checklist
          (id, contact_id, owner_user_id, due_at, state, created_at, updated_at, revision)
        VALUES
          (${id}, ${input.contactId}, ${input.ownerUserId}, ${input.dueAt},
           ${input.state ?? "open"}, ${input.at}, ${input.at}, 1)
      `);
      const created = await getChecklist(id);
      if (!created) throw new Error("Document checklist create failed");
      return created;
    },
    async updateChecklistState(input: {
      id: string;
      state: DocumentChecklistState;
      at: number;
    }): Promise<DocumentChecklistRecord | null> {
      const existing = await getChecklist(input.id);
      if (!existing) return null;
      if (existing.state === input.state) return existing;
      await session.run(sql`
        UPDATE document_checklist
        SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getChecklist(input.id);
    },
    async listItems(checklistId: string): Promise<readonly DocumentRequirementItemRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ITEM_COLUMNS} FROM document_item
        WHERE checklist_id = ${checklistId}
        ORDER BY position ASC, id ASC
      `);
      return rows.map(mapItem);
    },
    getItem,
    async getItemForUpdate(id: string): Promise<DocumentRequirementItemRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ITEM_COLUMNS} FROM document_item WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapItem(rows[0]) : null;
    },
    async createItem(input: {
      id?: string;
      checklistId: string;
      label: string;
      required: boolean;
      allowedTypes: readonly string[];
      position: number;
      at: number;
    }): Promise<DocumentRequirementItemRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO document_item
          (id, checklist_id, label, required, allowed_types, state, position, created_at, updated_at, revision)
        VALUES
          (${id}, ${input.checklistId}, ${input.label}, ${boolValue(dialect, input.required)},
           ${drizzleJson(dialect, input.allowedTypes)}, 'requested', ${input.position},
           ${input.at}, ${input.at}, 1)
      `);
      const created = await getItem(id);
      if (!created) throw new Error("Document item create failed");
      return created;
    },
    async updateItemState(input: {
      id: string;
      state: DocumentRequirementState;
      at: number;
    }): Promise<DocumentRequirementItemRecord | null> {
      const existing = await getItem(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE document_item
        SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getItem(input.id);
    },
    async listVersions(itemId: string): Promise<readonly DocumentVersionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VERSION_COLUMNS} FROM document_version
        WHERE item_id = ${itemId}
        ORDER BY number DESC, id DESC
      `);
      return rows.map(mapVersion);
    },
    getVersion,
    async getVersionForUpdate(id: string): Promise<DocumentVersionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VERSION_COLUMNS} FROM document_version WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapVersion(rows[0]) : null;
    },
    async createVersion(input: {
      id?: string;
      itemId: string;
      number: number;
      filename: string;
      contentType: string;
      size: number;
      blobKey: string;
      digest: string;
      state: DocumentVersionState;
      uploadedBy: string;
      at: number;
    }): Promise<DocumentVersionRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO document_version
          (id, item_id, number, filename, content_type, size, blob_key, digest, state,
           review_reason, reviewed_by_user_id, reviewed_at, uploaded_by, created_at, updated_at, revision)
        VALUES
          (${id}, ${input.itemId}, ${input.number}, ${input.filename}, ${input.contentType},
           ${input.size}, ${input.blobKey}, ${input.digest}, ${input.state}, NULL, NULL, NULL,
           ${input.uploadedBy}, ${input.at}, ${input.at}, 1)
      `);
      const created = await getVersion(id);
      if (!created) throw new Error("Document version create failed");
      return created;
    },
    async updateVersionState(input: {
      id: string;
      state: DocumentVersionState;
      reviewReason?: string | null;
      reviewedByUserId?: string | null;
      reviewedAt?: number | null;
      at: number;
    }): Promise<DocumentVersionRecord | null> {
      const existing = await getVersion(input.id);
      if (!existing) return null;
      const reviewReason = Object.hasOwn(input, "reviewReason")
        ? (input.reviewReason ?? null)
        : existing.reviewReason;
      const reviewedByUserId = Object.hasOwn(input, "reviewedByUserId")
        ? (input.reviewedByUserId ?? null)
        : existing.reviewedByUserId;
      const reviewedAt = Object.hasOwn(input, "reviewedAt")
        ? (input.reviewedAt ?? null)
        : existing.reviewedAt;
      await session.run(sql`
        UPDATE document_version
        SET state = ${input.state}, review_reason = ${reviewReason},
            reviewed_by_user_id = ${reviewedByUserId}, reviewed_at = ${reviewedAt},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getVersion(input.id);
    },
    async listGrantsForVersion(versionId: string): Promise<readonly DocumentFileGrantRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${GRANT_COLUMNS} FROM document_file_grant
        WHERE version_id = ${versionId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapGrant);
    },
    async listGrantsForChecklist(checklistId: string): Promise<readonly DocumentFileGrantRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT g.id, g.version_id, g.subject, g.expires_at, g.scope, g.note, g.revoked_at,
               g.created_at, g.updated_at, g.revision
        FROM document_file_grant g
        JOIN document_version v ON v.id = g.version_id
        JOIN document_item i ON i.id = v.item_id
        WHERE i.checklist_id = ${checklistId}
        ORDER BY g.created_at ASC, g.id ASC
      `);
      return rows.map(mapGrant);
    },
    async listGrantsForSubject(subject: string): Promise<readonly DocumentFileGrantRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${GRANT_COLUMNS} FROM document_file_grant
        WHERE subject = ${subject}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapGrant);
    },
    async listReminders(checklistId: string): Promise<readonly DocumentReminderRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REMINDER_COLUMNS} FROM document_reminder
        WHERE checklist_id = ${checklistId}
        ORDER BY scheduled_for ASC, id ASC
      `);
      return rows.map(mapReminder);
    },
    getReminder,
    async getReminderBySourceKey(sourceKey: string): Promise<DocumentReminderRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REMINDER_COLUMNS} FROM document_reminder WHERE source_key = ${sourceKey} LIMIT 1
      `);
      return rows[0] ? mapReminder(rows[0]) : null;
    },
    async createReminder(input: {
      id?: string;
      checklistId: string;
      sourceKey: string;
      scheduledFor: number;
      note: string | null;
      at: number;
    }): Promise<DocumentReminderRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO document_reminder
          (id, checklist_id, source_key, scheduled_for, state, note, sent_at, created_at, updated_at, revision)
        VALUES
          (${id}, ${input.checklistId}, ${input.sourceKey}, ${input.scheduledFor},
           'scheduled', ${input.note}, NULL, ${input.at}, ${input.at}, 1)
      `);
      const created = await getReminder(id);
      if (!created) throw new Error("Document reminder create failed");
      return created;
    },
    async updateReminderState(input: {
      id: string;
      state: DocumentReminderState;
      sentAt: number | null;
      at: number;
    }): Promise<DocumentReminderRecord | null> {
      await session.run(sql`
        UPDATE document_reminder
        SET state = ${input.state}, sent_at = ${input.sentAt}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getReminder(input.id);
    },
    getGrant,
    async getGrantForUpdate(id: string): Promise<DocumentFileGrantRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${GRANT_COLUMNS} FROM document_file_grant WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapGrant(rows[0]) : null;
    },
    async createGrant(input: {
      id?: string;
      versionId: string;
      subject: string;
      expiresAt: number;
      scope?: string;
      note?: string | null;
      at: number;
    }): Promise<DocumentFileGrantRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO document_file_grant
          (id, version_id, subject, expires_at, scope, note, revoked_at, created_at, updated_at, revision)
        VALUES
          (${id}, ${input.versionId}, ${input.subject}, ${input.expiresAt},
           ${input.scope ?? "download"}, ${input.note ?? null}, NULL,
           ${input.at}, ${input.at}, 1)
      `);
      const created = await getGrant(id);
      if (!created) throw new Error("Document grant create failed");
      return created;
    },
    async revokeGrant(input: {
      id: string;
      revokedAt: number;
      at: number;
    }): Promise<DocumentFileGrantRecord | null> {
      const existing = await getGrant(input.id);
      if (!existing) return null;
      if (existing.revokedAt !== null) return existing;
      await session.run(sql`
        UPDATE document_file_grant
        SET revoked_at = ${input.revokedAt}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getGrant(input.id);
    },
    async getSignature(
      versionId: string,
      signerSubject: string,
    ): Promise<DocumentSignatureRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SIGNATURE_COLUMNS} FROM document_signature
        WHERE version_id = ${versionId} AND signer_subject = ${signerSubject}
        LIMIT 1
      `);
      return rows[0] ? mapSignature(rows[0]) : null;
    },
    async listSignaturesForVersion(versionId: string): Promise<readonly DocumentSignatureRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SIGNATURE_COLUMNS} FROM document_signature
        WHERE version_id = ${versionId}
        ORDER BY signed_at ASC, id ASC
      `);
      return rows.map(mapSignature);
    },
    async listSignaturesForChecklist(
      checklistId: string,
    ): Promise<readonly DocumentSignatureRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT s.id, s.version_id, s.signer_subject, s.signer_user_id, s.digest,
               s.statement, s.evidence, s.signed_at, s.created_at
        FROM document_signature s
        JOIN document_version v ON v.id = s.version_id
        JOIN document_item i ON i.id = v.item_id
        WHERE i.checklist_id = ${checklistId}
        ORDER BY s.signed_at ASC, s.id ASC
      `);
      return rows.map(mapSignature);
    },
    async createSignature(input: {
      id?: string;
      versionId: string;
      signerSubject: string;
      signerUserId: string;
      digest: string;
      statement: string;
      evidence: Record<string, unknown>;
      signedAt: number;
      at: number;
    }): Promise<DocumentSignatureRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO document_signature
          (id, version_id, signer_subject, signer_user_id, digest, statement, evidence, signed_at, created_at)
        VALUES
          (${id}, ${input.versionId}, ${input.signerSubject}, ${input.signerUserId},
           ${input.digest}, ${input.statement}, ${drizzleJson(dialect, input.evidence)},
           ${input.signedAt}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SIGNATURE_COLUMNS} FROM document_signature WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Document signature create failed");
      return mapSignature(rows[0]);
    },
  };
}

function drizzleJson(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}
