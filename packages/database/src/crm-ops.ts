import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  CrmActivityRecord,
  CrmBulkRunRecord,
  CrmChannelRecord,
  CrmContactRecord,
  CrmContactState,
  CrmImportRunRecord,
  CrmLeadRecord,
  CrmMergeRecord,
  CrmNoteRecord,
  CrmReviewRecord,
  CrmScoreComparator,
  CrmScoreMetric,
  CrmScoreRuleRecord,
  CrmSegmentRecord,
  CrmStageRecord,
  CrmTagRecord,
  DatabaseDialect,
} from "./types";

export interface CrmSession {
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
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}
function mapContact(row: Record<string, unknown>): CrmContactRecord {
  return {
    id: String(row.id),
    display: String(row.display),
    ownerUserId: nullableString(row.owner_user_id),
    state: String(row.state) as CrmContactState,
    mergedIntoId: nullableString(row.merged_into_id),
    fields: toJson<Record<string, unknown>>(row.fields),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapChannel(row: Record<string, unknown>): CrmChannelRecord {
  return {
    id: String(row.id),
    contactId: String(row.contact_id),
    kind: String(row.kind) as CrmChannelRecord["kind"],
    normalized: String(row.normalized),
    verifiedAt: nullableNumber(row.verified_at, "verified_at"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapStage(row: Record<string, unknown>): CrmStageRecord {
  return {
    id: String(row.id),
    pipeline: String(row.pipeline),
    label: String(row.label),
    position: toNumber(row.position, "position"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapScoreRule(row: Record<string, unknown>): CrmScoreRuleRecord {
  return {
    id: String(row.id),
    label: String(row.label),
    metric: String(row.metric) as CrmScoreMetric,
    comparator: String(row.comparator) as CrmScoreComparator,
    value: String(row.value),
    points: toNumber(row.points, "points"),
    enabled: Boolean(row.enabled),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapSegment(row: Record<string, unknown>): CrmSegmentRecord {
  return {
    id: String(row.id),
    label: String(row.label),
    rules: toJson<Record<string, unknown>>(row.rules),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapTag(row: Record<string, unknown>): CrmTagRecord {
  return {
    id: String(row.id),
    contactId: String(row.contact_id),
    label: String(row.label),
    normalized: String(row.normalized),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapOutcomes(value: unknown): Record<string, unknown>[] {
  const parsed = toJson<unknown>(value);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry),
  );
}
function mapImportRun(row: Record<string, unknown>): CrmImportRunRecord {
  return {
    id: String(row.id),
    installationId: String(row.installation_id),
    actorKey: String(row.actor_key),
    idempotencyKey: String(row.idempotency_key),
    requestHash: String(row.request_hash),
    totalRows: toNumber(row.total_rows, "total_rows"),
    createdCount: toNumber(row.created_count, "created_count"),
    updatedCount: toNumber(row.updated_count, "updated_count"),
    candidateCount: toNumber(row.candidate_count, "candidate_count"),
    skippedCount: toNumber(row.skipped_count, "skipped_count"),
    errorCount: toNumber(row.error_count, "error_count"),
    outcomes: mapOutcomes(row.outcomes),
    createdAt: toNumber(row.created_at, "created_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapBulkRun(row: Record<string, unknown>): CrmBulkRunRecord {
  return {
    id: String(row.id),
    installationId: String(row.installation_id),
    actorKey: String(row.actor_key),
    idempotencyKey: String(row.idempotency_key),
    requestHash: String(row.request_hash),
    targetCount: toNumber(row.target_count, "target_count"),
    updatedCount: toNumber(row.updated_count, "updated_count"),
    skippedCount: toNumber(row.skipped_count, "skipped_count"),
    tagsAdded: toNumber(row.tags_added, "tags_added"),
    tagsRemoved: toNumber(row.tags_removed, "tags_removed"),
    fieldsChanged: toNumber(row.fields_changed, "fields_changed"),
    outcomes: mapOutcomes(row.outcomes),
    createdAt: toNumber(row.created_at, "created_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapLead(row: Record<string, unknown>): CrmLeadRecord {
  return {
    id: String(row.id),
    contactId: String(row.contact_id),
    stageId: String(row.stage_id),
    source: String(row.source),
    score: toNumber(row.score, "score"),
    assignedUserId: nullableString(row.assigned_user_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapActivity(row: Record<string, unknown>): CrmActivityRecord {
  return {
    id: String(row.id),
    contactId: String(row.contact_id),
    sourceKey: String(row.source_key),
    kind: String(row.kind),
    at: toNumber(row.at, "at"),
    summary: toJson<Record<string, unknown>>(row.summary),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapNote(row: Record<string, unknown>): CrmNoteRecord {
  return {
    id: String(row.id),
    contactId: String(row.contact_id),
    authorUserId: String(row.author_user_id),
    visibility: String(row.visibility) as CrmNoteRecord["visibility"],
    body: String(row.body),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapReview(row: Record<string, unknown>): CrmReviewRecord {
  const ids = toJson<unknown>(row.candidate_contact_ids);
  return {
    id: String(row.id),
    kind: String(row.kind) as CrmReviewRecord["kind"],
    status: String(row.status) as CrmReviewRecord["status"],
    candidateContactIds: Array.isArray(ids)
      ? ids.filter((entry): entry is string => typeof entry === "string")
      : [],
    newContactId: nullableString(row.new_contact_id),
    sourceKey: nullableString(row.source_key),
    detail: toJson<Record<string, unknown>>(row.detail),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    resolvedAt: nullableNumber(row.resolved_at, "resolved_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapMerge(row: Record<string, unknown>): CrmMergeRecord {
  return {
    id: String(row.id),
    canonicalContactId: String(row.canonical_contact_id),
    sourceContactId: String(row.source_contact_id),
    choices: toJson<Record<string, unknown>>(row.choices),
    mapping: toJson<Record<string, unknown>>(row.mapping),
    createdAt: toNumber(row.created_at, "created_at"),
    reversedAt: nullableNumber(row.reversed_at, "reversed_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

const CONTACT_COLUMNS = sql`id, display, owner_user_id, state, merged_into_id, fields, created_at, updated_at, revision`;
const CHANNEL_COLUMNS = sql`id, contact_id, kind, normalized, verified_at, created_at`;
const STAGE_COLUMNS = sql`id, pipeline, label, position, created_at, updated_at, revision`;
const LEAD_COLUMNS = sql`id, contact_id, stage_id, source, score, assigned_user_id, created_at, updated_at, revision`;
const ACTIVITY_COLUMNS = sql`id, contact_id, source_key, kind, at, summary, created_at`;
const NOTE_COLUMNS = sql`id, contact_id, author_user_id, visibility, body, created_at, updated_at, revision`;
const REVIEW_COLUMNS = sql`id, kind, status, candidate_contact_ids, new_contact_id, source_key, detail, created_at, updated_at, resolved_at, revision`;
const MERGE_COLUMNS = sql`id, canonical_contact_id, source_contact_id, choices, mapping, created_at, reversed_at, revision`;
const SCORE_RULE_COLUMNS = sql`id, label, metric, comparator, value, points, enabled, created_at, updated_at, revision`;
const SEGMENT_COLUMNS = sql`id, label, rules, created_at, updated_at, revision`;
const TAG_COLUMNS = sql`id, contact_id, label, normalized, created_at`;
const IMPORT_RUN_COLUMNS = sql`id, installation_id, actor_key, idempotency_key, request_hash, total_rows, created_count, updated_count, candidate_count, skipped_count, error_count, outcomes, created_at, revision`;
const BULK_RUN_COLUMNS = sql`id, installation_id, actor_key, idempotency_key, request_hash, target_count, updated_count, skipped_count, tags_added, tags_removed, fields_changed, outcomes, created_at, revision`;

export function createCrmOperations(dialect: DatabaseDialect, session: CrmSession) {
  const getContact = async (id: string): Promise<CrmContactRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${CONTACT_COLUMNS} FROM crm_contact WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapContact(rows[0]) : null;
  };
  const getReviewRow = async (id: string): Promise<CrmReviewRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${REVIEW_COLUMNS} FROM crm_review WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapReview(rows[0]) : null;
  };
  const getMergeRow = async (id: string): Promise<CrmMergeRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${MERGE_COLUMNS} FROM crm_merge WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapMerge(rows[0]) : null;
  };
  const getLeadRow = async (id: string): Promise<CrmLeadRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${LEAD_COLUMNS} FROM crm_lead WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapLead(rows[0]) : null;
  };
  const getScoreRule = async (id: string): Promise<CrmScoreRuleRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SCORE_RULE_COLUMNS} FROM crm_score_rule WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapScoreRule(rows[0]) : null;
  };
  const getSegment = async (id: string): Promise<CrmSegmentRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SEGMENT_COLUMNS} FROM crm_segment WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapSegment(rows[0]) : null;
  };
  const getImportRunRow = async (id: string): Promise<CrmImportRunRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${IMPORT_RUN_COLUMNS} FROM crm_import_run WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapImportRun(rows[0]) : null;
  };
  const getImportRunByIdempotencyKeyRow = async (input: {
    installationId: string;
    actorKey: string;
    idempotencyKey: string;
  }): Promise<CrmImportRunRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${IMPORT_RUN_COLUMNS} FROM crm_import_run
      WHERE installation_id = ${input.installationId}
        AND actor_key = ${input.actorKey}
        AND idempotency_key = ${input.idempotencyKey}
      LIMIT 1
    `);
    return rows[0] ? mapImportRun(rows[0]) : null;
  };
  const getBulkRunRow = async (id: string): Promise<CrmBulkRunRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${BULK_RUN_COLUMNS} FROM crm_bulk_run WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapBulkRun(rows[0]) : null;
  };
  const getBulkRunByIdempotencyKeyRow = async (input: {
    installationId: string;
    actorKey: string;
    idempotencyKey: string;
  }): Promise<CrmBulkRunRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${BULK_RUN_COLUMNS} FROM crm_bulk_run
      WHERE installation_id = ${input.installationId}
        AND actor_key = ${input.actorKey}
        AND idempotency_key = ${input.idempotencyKey}
      LIMIT 1
    `);
    return rows[0] ? mapBulkRun(rows[0]) : null;
  };
  const getActivityBySourceKey = async (sourceKey: string): Promise<CrmActivityRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ACTIVITY_COLUMNS} FROM crm_activity WHERE source_key = ${sourceKey} LIMIT 1
    `);
    return rows[0] ? mapActivity(rows[0]) : null;
  };
  const reassign = async (
    table: "crm_channel" | "crm_activity" | "crm_lead" | "crm_note" | "crm_tag",
    fromContactId: string,
    toContactId: string,
  ): Promise<string[]> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT id FROM ${sql.raw(table)} WHERE contact_id = ${fromContactId} ORDER BY id ASC
    `);
    const ids = rows.map((row) => String(row.id));
    if (ids.length > 0) {
      await session.run(sql`
        UPDATE ${sql.raw(table)} SET contact_id = ${toContactId}
        WHERE contact_id = ${fromContactId}
      `);
    }
    return ids;
  };
  const moveByIds = async (
    table: "crm_channel" | "crm_activity" | "crm_lead" | "crm_note" | "crm_tag",
    ids: readonly string[],
    toContactId: string,
  ): Promise<number> => {
    let moved = 0;
    for (const id of ids) {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM ${sql.raw(table)} WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) continue;
      await session.run(sql`
        UPDATE ${sql.raw(table)} SET contact_id = ${toContactId} WHERE id = ${id}
      `);
      moved += 1;
    }
    return moved;
  };

  return {
    async createContact(input: {
      display: string;
      ownerUserId: string | null;
      state: CrmContactState;
      fields: Record<string, unknown>;
      at: number;
    }): Promise<CrmContactRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO crm_contact (
          id, display, owner_user_id, state, merged_into_id, fields,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.display}, ${input.ownerUserId}, ${input.state}, NULL,
          ${jsonValue(dialect, input.fields)}, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getContact(id);
      if (!created) throw new Error("CRM contact create failed");
      return created;
    },
    getContact,
    async getContactForUpdate(id: string): Promise<CrmContactRecord | null> {
      const lock = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CONTACT_COLUMNS} FROM crm_contact WHERE id = ${id} LIMIT 1${lock}
      `);
      return rows[0] ? mapContact(rows[0]) : null;
    },
    async updateContact(input: {
      id: string;
      display?: string;
      ownerUserId?: string | null;
      state?: CrmContactState;
      mergedIntoId?: string | null;
      fields?: Record<string, unknown>;
      at: number;
    }): Promise<CrmContactRecord | null> {
      const existing = await getContact(input.id);
      if (!existing) return null;
      const display = input.display ?? existing.display;
      const ownerUserId =
        input.ownerUserId !== undefined ? input.ownerUserId : existing.ownerUserId;
      const state = input.state ?? existing.state;
      const mergedIntoId =
        input.mergedIntoId !== undefined ? input.mergedIntoId : existing.mergedIntoId;
      const fields = input.fields ?? existing.fields;
      await session.run(sql`
        UPDATE crm_contact
        SET display = ${display}, owner_user_id = ${ownerUserId}, state = ${state},
            merged_into_id = ${mergedIntoId}, fields = ${jsonValue(dialect, fields)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getContact(input.id);
    },
    async listContacts(): Promise<readonly CrmContactRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CONTACT_COLUMNS} FROM crm_contact ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapContact);
    },
    async searchContacts(query: string): Promise<readonly CrmContactRecord[]> {
      const pattern = `%${query.toLowerCase()}%`;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT DISTINCT
          c.id, c.display, c.owner_user_id, c.state, c.merged_into_id, c.fields,
          c.created_at, c.updated_at, c.revision
        FROM crm_contact c
        LEFT JOIN crm_channel ch ON ch.contact_id = c.id
        WHERE c.state <> 'merged'
          AND (
            LOWER(c.display) LIKE ${pattern}
            OR LOWER(ch.normalized) LIKE ${pattern}
          )
        ORDER BY c.created_at ASC, c.id ASC
        LIMIT 100
      `);
      return rows.map(mapContact);
    },
    async addChannel(input: {
      contactId: string;
      kind: "email" | "phone" | "subject";
      normalized: string;
      verifiedAt: number | null;
      at: number;
    }): Promise<CrmChannelRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO crm_channel (id, contact_id, kind, normalized, verified_at, created_at)
        VALUES (${id}, ${input.contactId}, ${input.kind}, ${input.normalized}, ${input.verifiedAt}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CHANNEL_COLUMNS} FROM crm_channel WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("CRM channel create failed");
      return mapChannel(rows[0]);
    },
    async listChannels(contactId: string): Promise<readonly CrmChannelRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CHANNEL_COLUMNS} FROM crm_channel
        WHERE contact_id = ${contactId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapChannel);
    },
    async verifyChannel(input: {
      contactId: string;
      kind: "email" | "phone" | "subject";
      normalized: string;
      at: number;
    }): Promise<CrmChannelRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CHANNEL_COLUMNS} FROM crm_channel
        WHERE contact_id = ${input.contactId} AND kind = ${input.kind}
          AND normalized = ${input.normalized}
        LIMIT 1
      `);
      if (!rows[0]) return null;
      const existing = mapChannel(rows[0]);
      if (existing.verifiedAt !== null) return existing;
      await session.run(sql`
        UPDATE crm_channel SET verified_at = ${input.at} WHERE id = ${existing.id}
      `);
      return { ...existing, verifiedAt: input.at };
    },
    async removeChannel(id: string): Promise<boolean> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM crm_channel WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) return false;
      await session.run(sql`DELETE FROM crm_channel WHERE id = ${id}`);
      return true;
    },
    async findChannelMatches(
      kind: "email" | "phone" | "subject",
      normalized: string,
    ): Promise<
      readonly { readonly contact: CrmContactRecord; readonly channel: CrmChannelRecord }[]
    > {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT
          c.id AS contact_id, c.display, c.owner_user_id, c.state, c.merged_into_id,
          c.fields AS contact_fields, c.created_at AS contact_created_at,
          c.updated_at AS contact_updated_at, c.revision AS contact_revision,
          ch.id AS channel_id, ch.contact_id AS channel_contact_id, ch.kind,
          ch.normalized, ch.verified_at, ch.created_at AS channel_created_at
        FROM crm_channel ch
        JOIN crm_contact c ON c.id = ch.contact_id
        WHERE ch.kind = ${kind} AND ch.normalized = ${normalized}
        ORDER BY c.created_at ASC, c.id ASC, ch.created_at ASC
      `);
      return rows.map((row) => ({
        contact: mapContact({
          id: row.contact_id,
          display: row.display,
          owner_user_id: row.owner_user_id,
          state: row.state,
          merged_into_id: row.merged_into_id,
          fields: row.contact_fields,
          created_at: row.contact_created_at,
          updated_at: row.contact_updated_at,
          revision: row.contact_revision,
        }),
        channel: mapChannel({
          id: row.channel_id,
          contact_id: row.channel_contact_id,
          kind: row.kind,
          normalized: row.normalized,
          verified_at: row.verified_at,
          created_at: row.channel_created_at,
        }),
      }));
    },
    async listStages(): Promise<readonly CrmStageRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${STAGE_COLUMNS} FROM crm_stage ORDER BY pipeline ASC, position ASC
      `);
      return rows.map(mapStage);
    },
    async getStage(id: string): Promise<CrmStageRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${STAGE_COLUMNS} FROM crm_stage WHERE id = ${id} LIMIT 1
      `);
      return rows[0] ? mapStage(rows[0]) : null;
    },
    async getDefaultStage(): Promise<CrmStageRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${STAGE_COLUMNS} FROM crm_stage
        WHERE pipeline = 'default'
        ORDER BY position ASC
        LIMIT 1
      `);
      return rows[0] ? mapStage(rows[0]) : null;
    },
    async createStage(input: {
      pipeline: string;
      label: string;
      position: number;
      at: number;
    }): Promise<CrmStageRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO crm_stage (id, pipeline, label, position, created_at, updated_at, revision)
        VALUES (${id}, ${input.pipeline}, ${input.label}, ${input.position}, ${input.at}, ${input.at}, 1)
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${STAGE_COLUMNS} FROM crm_stage WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("CRM stage create failed");
      return mapStage(rows[0]);
    },
    async updateStage(input: {
      id: string;
      label?: string;
      position?: number;
      at: number;
    }): Promise<CrmStageRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${STAGE_COLUMNS} FROM crm_stage WHERE id = ${input.id} LIMIT 1
      `);
      const existing = rows[0];
      if (!existing) return null;
      const label = input.label ?? String(existing.label);
      const position = input.position ?? toNumber(existing.position, "position");
      await session.run(sql`
        UPDATE crm_stage
        SET label = ${label}, position = ${position}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      const updated = await session.all<Record<string, unknown>>(sql`
        SELECT ${STAGE_COLUMNS} FROM crm_stage WHERE id = ${input.id} LIMIT 1
      `);
      return updated[0] ? mapStage(updated[0]) : null;
    },
    async deleteStage(id: string): Promise<boolean> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM crm_stage WHERE id = ${id} LIMIT 1
      `);
      if (!existing[0]) return false;
      await session.run(sql`DELETE FROM crm_stage WHERE id = ${id}`);
      return true;
    },
    async countLeadsForStage(stageId: string): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM crm_lead WHERE stage_id = ${stageId}
      `);
      return toNumber(rows[0]?.count ?? 0, "count");
    },
    async createLead(input: {
      contactId: string;
      stageId: string;
      source: string;
      score: number;
      assignedUserId: string | null;
      at: number;
    }): Promise<CrmLeadRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO crm_lead (
          id, contact_id, stage_id, source, score, assigned_user_id,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.contactId}, ${input.stageId}, ${input.source}, ${input.score},
          ${input.assignedUserId}, ${input.at}, ${input.at}, 1
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LEAD_COLUMNS} FROM crm_lead WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("CRM lead create failed");
      return mapLead(rows[0]);
    },
    async listLeads(): Promise<readonly CrmLeadRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LEAD_COLUMNS} FROM crm_lead ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapLead);
    },
    async listLeadsForContact(contactId: string): Promise<readonly CrmLeadRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LEAD_COLUMNS} FROM crm_lead
        WHERE contact_id = ${contactId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapLead);
    },
    getLead: getLeadRow,
    async updateLead(input: {
      id: string;
      stageId?: string;
      assignedUserId?: string | null;
      score?: number;
      at: number;
    }): Promise<CrmLeadRecord | null> {
      const existing = await getLeadRow(input.id);
      if (!existing) return null;
      const stageId = input.stageId ?? existing.stageId;
      const assignedUserId =
        input.assignedUserId !== undefined ? input.assignedUserId : existing.assignedUserId;
      const score = input.score ?? existing.score;
      await session.run(sql`
        UPDATE crm_lead
        SET stage_id = ${stageId}, assigned_user_id = ${assignedUserId}, score = ${score},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getLeadRow(input.id);
    },
    async createActivityIfAbsent(input: {
      contactId: string;
      sourceKey: string;
      kind: string;
      at: number;
      summary: Record<string, unknown>;
      createdAt: number;
    }): Promise<{ readonly activity: CrmActivityRecord; readonly created: boolean }> {
      const id = newId();
      if (dialect === "postgres") {
        await session.run(sql`
          INSERT INTO crm_activity (
            id, contact_id, source_key, kind, at, summary, created_at
          ) VALUES (
            ${id}, ${input.contactId}, ${input.sourceKey}, ${input.kind}, ${input.at},
            ${jsonValue(dialect, input.summary)}, ${input.createdAt}
          ) ON CONFLICT (source_key) DO NOTHING
        `);
      } else {
        await session.run(sql`
          INSERT OR IGNORE INTO crm_activity (
            id, contact_id, source_key, kind, at, summary, created_at
          ) VALUES (
            ${id}, ${input.contactId}, ${input.sourceKey}, ${input.kind}, ${input.at},
            ${jsonValue(dialect, input.summary)}, ${input.createdAt}
          )
        `);
      }
      const activity = await getActivityBySourceKey(input.sourceKey);
      if (!activity) throw new Error("CRM activity insert failed");
      return { activity, created: activity.id === id };
    },
    getActivityBySourceKey,
    async listActivitiesForContact(contactId: string): Promise<readonly CrmActivityRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ACTIVITY_COLUMNS} FROM crm_activity
        WHERE contact_id = ${contactId}
        ORDER BY at ASC, created_at ASC, id ASC
      `);
      return rows.map(mapActivity);
    },
    async createNote(input: {
      contactId: string;
      authorUserId: string;
      visibility: "team" | "private";
      body: string;
      at: number;
    }): Promise<CrmNoteRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO crm_note (
          id, contact_id, author_user_id, visibility, body, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.contactId}, ${input.authorUserId}, ${input.visibility},
          ${input.body}, ${input.at}, ${input.at}, 1
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${NOTE_COLUMNS} FROM crm_note WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("CRM note create failed");
      return mapNote(rows[0]);
    },
    async listNotesForContact(contactId: string): Promise<readonly CrmNoteRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${NOTE_COLUMNS} FROM crm_note
        WHERE contact_id = ${contactId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapNote);
    },
    async createReview(input: {
      kind: "duplicate_candidate" | "ambiguous_channel";
      candidateContactIds: readonly string[];
      newContactId: string | null;
      sourceKey: string | null;
      detail: Record<string, unknown>;
      at: number;
    }): Promise<CrmReviewRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO crm_review (
          id, kind, status, candidate_contact_ids, new_contact_id, source_key,
          detail, created_at, updated_at, resolved_at, revision
        ) VALUES (
          ${id}, ${input.kind}, 'open',
          ${jsonValue(dialect, input.candidateContactIds)}, ${input.newContactId},
          ${input.sourceKey}, ${jsonValue(dialect, input.detail)}, ${input.at},
          ${input.at}, NULL, 1
        )
      `);
      const review = await getReviewRow(id);
      if (!review) throw new Error("CRM review create failed");
      return review;
    },
    async listReviews(
      status?: "open" | "resolved" | "dismissed",
    ): Promise<readonly CrmReviewRecord[]> {
      const rows = status
        ? await session.all<Record<string, unknown>>(sql`
            SELECT ${REVIEW_COLUMNS} FROM crm_review
            WHERE status = ${status}
            ORDER BY created_at ASC, id ASC
          `)
        : await session.all<Record<string, unknown>>(sql`
            SELECT ${REVIEW_COLUMNS} FROM crm_review
            ORDER BY created_at ASC, id ASC
          `);
      return rows.map(mapReview);
    },
    async getReview(id: string): Promise<CrmReviewRecord | null> {
      return getReviewRow(id);
    },
    async resolveReview(input: {
      id: string;
      status: "resolved" | "dismissed";
      at: number;
    }): Promise<CrmReviewRecord | null> {
      await session.run(sql`
        UPDATE crm_review
        SET status = ${input.status}, resolved_at = ${input.at}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id} AND status = 'open'
      `);
      return getReviewRow(input.id);
    },
    async createMerge(input: {
      canonicalContactId: string;
      sourceContactId: string;
      choices: Record<string, unknown>;
      mapping: Record<string, unknown>;
      at: number;
    }): Promise<CrmMergeRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO crm_merge (
          id, canonical_contact_id, source_contact_id, choices, mapping,
          created_at, reversed_at, revision
        ) VALUES (
          ${id}, ${input.canonicalContactId}, ${input.sourceContactId},
          ${jsonValue(dialect, input.choices)}, ${jsonValue(dialect, input.mapping)},
          ${input.at}, NULL, 1
        )
      `);
      const merge = await getMergeRow(id);
      if (!merge) throw new Error("CRM merge create failed");
      return merge;
    },
    async getMerge(id: string): Promise<CrmMergeRecord | null> {
      return getMergeRow(id);
    },
    async listMerges(): Promise<readonly CrmMergeRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${MERGE_COLUMNS} FROM crm_merge ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapMerge);
    },
    async updateMergeMapping(input: {
      id: string;
      mapping: Record<string, unknown>;
    }): Promise<CrmMergeRecord | null> {
      const existing = await getMergeRow(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE crm_merge
        SET mapping = ${jsonValue(dialect, input.mapping)}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getMergeRow(input.id);
    },
    async markMergeReversed(id: string, at: number): Promise<CrmMergeRecord | null> {
      await session.run(sql`
        UPDATE crm_merge
        SET reversed_at = ${at}, revision = revision + 1
        WHERE id = ${id} AND reversed_at IS NULL
      `);
      return getMergeRow(id);
    },
    async reassignChannels(fromContactId: string, toContactId: string): Promise<string[]> {
      return reassign("crm_channel", fromContactId, toContactId);
    },
    async reassignActivities(fromContactId: string, toContactId: string): Promise<string[]> {
      return reassign("crm_activity", fromContactId, toContactId);
    },
    async reassignLeads(fromContactId: string, toContactId: string): Promise<string[]> {
      return reassign("crm_lead", fromContactId, toContactId);
    },
    async reassignNotes(fromContactId: string, toContactId: string): Promise<string[]> {
      return reassign("crm_note", fromContactId, toContactId);
    },
    async moveChannelsByIds(ids: readonly string[], toContactId: string): Promise<number> {
      return moveByIds("crm_channel", ids, toContactId);
    },
    async moveActivitiesByIds(ids: readonly string[], toContactId: string): Promise<number> {
      return moveByIds("crm_activity", ids, toContactId);
    },
    async moveLeadsByIds(ids: readonly string[], toContactId: string): Promise<number> {
      return moveByIds("crm_lead", ids, toContactId);
    },
    async moveNotesByIds(ids: readonly string[], toContactId: string): Promise<number> {
      return moveByIds("crm_note", ids, toContactId);
    },
    async moveTagsByIds(ids: readonly string[], toContactId: string): Promise<number> {
      return moveByIds("crm_tag", ids, toContactId);
    },
    async listScoreRules(): Promise<readonly CrmScoreRuleRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCORE_RULE_COLUMNS} FROM crm_score_rule ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapScoreRule);
    },
    getScoreRule,
    async createScoreRule(input: {
      label: string;
      metric: CrmScoreMetric;
      comparator: CrmScoreComparator;
      value: string;
      points: number;
      enabled: boolean;
      at: number;
    }): Promise<CrmScoreRuleRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO crm_score_rule (
          id, label, metric, comparator, value, points, enabled,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.label}, ${input.metric}, ${input.comparator}, ${input.value},
          ${input.points}, ${boolValue(dialect, input.enabled)}, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getScoreRule(id);
      if (!created) throw new Error("CRM score rule create failed");
      return created;
    },
    async updateScoreRule(input: {
      id: string;
      label?: string;
      metric?: CrmScoreMetric;
      comparator?: CrmScoreComparator;
      value?: string;
      points?: number;
      enabled?: boolean;
      at: number;
    }): Promise<CrmScoreRuleRecord | null> {
      const existing = await getScoreRule(input.id);
      if (!existing) return null;
      const label = input.label ?? existing.label;
      const metric = input.metric ?? existing.metric;
      const comparator = input.comparator ?? existing.comparator;
      const value = input.value ?? existing.value;
      const points = input.points ?? existing.points;
      const enabled = input.enabled ?? existing.enabled;
      await session.run(sql`
        UPDATE crm_score_rule
        SET label = ${label}, metric = ${metric}, comparator = ${comparator}, value = ${value},
            points = ${points}, enabled = ${boolValue(dialect, enabled)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getScoreRule(input.id);
    },
    async deleteScoreRule(id: string): Promise<boolean> {
      const existing = await getScoreRule(id);
      if (!existing) return false;
      await session.run(sql`DELETE FROM crm_score_rule WHERE id = ${id}`);
      return true;
    },
    async listSegments(): Promise<readonly CrmSegmentRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SEGMENT_COLUMNS} FROM crm_segment ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapSegment);
    },
    getSegment,
    async createSegment(input: {
      label: string;
      rules: Record<string, unknown>;
      at: number;
    }): Promise<CrmSegmentRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO crm_segment (id, label, rules, created_at, updated_at, revision)
        VALUES (${id}, ${input.label}, ${jsonValue(dialect, input.rules)}, ${input.at}, ${input.at}, 1)
      `);
      const created = await getSegment(id);
      if (!created) throw new Error("CRM segment create failed");
      return created;
    },
    async updateSegment(input: {
      id: string;
      label?: string;
      rules?: Record<string, unknown>;
      at: number;
    }): Promise<CrmSegmentRecord | null> {
      const existing = await getSegment(input.id);
      if (!existing) return null;
      const label = input.label ?? existing.label;
      const rules = input.rules ?? existing.rules;
      await session.run(sql`
        UPDATE crm_segment
        SET label = ${label}, rules = ${jsonValue(dialect, rules)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getSegment(input.id);
    },
    async deleteSegment(id: string): Promise<boolean> {
      const existing = await getSegment(id);
      if (!existing) return false;
      await session.run(sql`DELETE FROM crm_segment WHERE id = ${id}`);
      return true;
    },
    async listTagsForContact(contactId: string): Promise<readonly CrmTagRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TAG_COLUMNS} FROM crm_tag
        WHERE contact_id = ${contactId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapTag);
    },
    async listTags(): Promise<readonly CrmTagRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TAG_COLUMNS} FROM crm_tag ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapTag);
    },
    async getTagForContact(contactId: string, normalized: string): Promise<CrmTagRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TAG_COLUMNS} FROM crm_tag
        WHERE contact_id = ${contactId} AND normalized = ${normalized}
        LIMIT 1
      `);
      return rows[0] ? mapTag(rows[0]) : null;
    },
    async createTag(input: {
      contactId: string;
      label: string;
      normalized: string;
      at: number;
    }): Promise<CrmTagRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO crm_tag (id, contact_id, label, normalized, created_at)
        VALUES (${id}, ${input.contactId}, ${input.label}, ${input.normalized}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TAG_COLUMNS} FROM crm_tag WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("CRM tag create failed");
      return mapTag(rows[0]);
    },
    async removeTag(contactId: string, normalized: string): Promise<boolean> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM crm_tag WHERE contact_id = ${contactId} AND normalized = ${normalized} LIMIT 1
      `);
      const id = rows[0] ? String(rows[0].id) : null;
      if (!id) return false;
      await session.run(sql`DELETE FROM crm_tag WHERE id = ${id}`);
      return true;
    },
    async deleteTagsForContact(contactId: string): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM crm_tag WHERE contact_id = ${contactId}
      `);
      const count = toNumber(rows[0]?.count ?? 0, "count");
      if (count > 0) {
        await session.run(sql`DELETE FROM crm_tag WHERE contact_id = ${contactId}`);
      }
      return count;
    },
    getImportRun: getImportRunRow,
    getImportRunByIdempotencyKey: getImportRunByIdempotencyKeyRow,
    async createImportRun(input: {
      id: string;
      installationId: string;
      actorKey: string;
      idempotencyKey: string;
      requestHash: string;
      totalRows: number;
      createdCount: number;
      updatedCount: number;
      candidateCount: number;
      skippedCount: number;
      errorCount: number;
      outcomes: readonly Record<string, unknown>[];
      at: number;
    }): Promise<CrmImportRunRecord> {
      await session.run(sql`
        INSERT INTO crm_import_run (
          id, installation_id, actor_key, idempotency_key, request_hash, total_rows,
          created_count, updated_count, candidate_count, skipped_count, error_count,
          outcomes, created_at, revision
        ) VALUES (
          ${input.id}, ${input.installationId}, ${input.actorKey}, ${input.idempotencyKey},
          ${input.requestHash}, ${input.totalRows}, ${input.createdCount}, ${input.updatedCount},
          ${input.candidateCount}, ${input.skippedCount}, ${input.errorCount},
          ${jsonValue(dialect, input.outcomes)}, ${input.at}, 1
        )
      `);
      const created = await getImportRunRow(input.id);
      if (!created) throw new Error("CRM import run create failed");
      return created;
    },
    getBulkRun: getBulkRunRow,
    getBulkRunByIdempotencyKey: getBulkRunByIdempotencyKeyRow,
    async createBulkRun(input: {
      id: string;
      installationId: string;
      actorKey: string;
      idempotencyKey: string;
      requestHash: string;
      targetCount: number;
      updatedCount: number;
      skippedCount: number;
      tagsAdded: number;
      tagsRemoved: number;
      fieldsChanged: number;
      outcomes: readonly Record<string, unknown>[];
      at: number;
    }): Promise<CrmBulkRunRecord> {
      await session.run(sql`
        INSERT INTO crm_bulk_run (
          id, installation_id, actor_key, idempotency_key, request_hash, target_count,
          updated_count, skipped_count, tags_added, tags_removed, fields_changed,
          outcomes, created_at, revision
        ) VALUES (
          ${input.id}, ${input.installationId}, ${input.actorKey}, ${input.idempotencyKey},
          ${input.requestHash}, ${input.targetCount}, ${input.updatedCount},
          ${input.skippedCount}, ${input.tagsAdded}, ${input.tagsRemoved},
          ${input.fieldsChanged}, ${jsonValue(dialect, input.outcomes)}, ${input.at}, 1
        )
      `);
      const created = await getBulkRunRow(input.id);
      if (!created) throw new Error("CRM bulk run create failed");
      return created;
    },
  };
}
