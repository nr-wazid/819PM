import { newId } from "@sbp/core";
import {
  NOTICE_KIND_ABILITIES,
  NOTICE_SEVERITIES,
  type NoticeSeverity,
  OWNER_BOOTSTRAP_SCOPE_KEY,
} from "@sbp/permissions";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  MarkNoticeReadOutcome,
  NoticeFanOutInput,
  NoticeFanOutResult,
  NoticeListFilter,
  NoticeRecipientInput,
  NoticeRecipientResult,
  NoticeRecord,
} from "./types";

export interface NotificationSession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}
function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value)))
    return Number(value);
  throw new Error(`Expected numeric database value for ${field}`);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}
function mapNotice(row: Record<string, unknown>): NoticeRecord {
  return {
    id: String(row.id),
    recipientUserId: String(row.recipient_user_id),
    sourceKey: String(row.source_key),
    kind: String(row.kind),
    target: String(row.target),
    severity: String(row.severity) as NoticeSeverity,
    readAt:
      row.read_at === null || row.read_at === undefined ? null : toNumber(row.read_at, "read_at"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
export function createNotificationOperations(
  dialect: DatabaseDialect,
  session: NotificationSession,
) {
  const validateNotice = (input: {
    sourceKey: string;
    kind: string;
    target: string;
    severity: string;
    at: number;
  }): void => {
    if (
      input.sourceKey.trim().length === 0 ||
      input.kind.trim().length === 0 ||
      input.target.trim().length === 0
    ) {
      throw new Error("Notice requires sourceKey, kind and target");
    }
    if (!NOTICE_SEVERITIES.includes(input.severity as NoticeSeverity)) {
      throw new Error("Invalid notice severity");
    }
    if (!Number.isSafeInteger(input.at) || input.at < 0)
      throw new Error("at must be a safe integer");
    const requiredAbility = NOTICE_KIND_ABILITIES[input.kind];
    if (!requiredAbility) throw new Error(`Unknown notice kind: ${input.kind}`);
  };
  const insertForRecipient = async (input: {
    recipientUserId: string;
    sourceKey: string;
    kind: string;
    target: string;
    severity: NoticeSeverity;
    at: number;
    trace: string;
  }): Promise<NoticeRecord | null> => {
    const noticeId = newId();
    const inserted = await session.all<Record<string, unknown>>(sql`
      INSERT INTO notice (id, recipient_user_id, source_key, kind, target, severity, read_at, created_at)
      VALUES (${noticeId}, ${input.recipientUserId}, ${input.sourceKey}, ${input.kind}, ${input.target}, ${input.severity}, NULL, ${input.at})
      ON CONFLICT (recipient_user_id, source_key) DO NOTHING
      RETURNING id
    `);
    if (inserted.length !== 1) return null;
    const record: NoticeRecord = {
      id: noticeId,
      recipientUserId: input.recipientUserId,
      sourceKey: input.sourceKey,
      kind: input.kind,
      target: input.target,
      severity: input.severity,
      readAt: null,
      createdAt: input.at,
    };
    await session.run(sql`
      INSERT INTO outbox (id, aggregate_type, aggregate_id, stream_sequence, event_type, event_version, occurred_at, trace, payload, available_at)
      VALUES (
        ${newId()}, 'notice', ${noticeId}, 1, 'notice.created', 1, ${input.at}, ${input.trace},
        ${jsonValue(dialect, { noticeId })}, ${input.at}
      )
    `);
    return record;
  };
  return {
    async fanOut(input: NoticeFanOutInput): Promise<NoticeFanOutResult> {
      validateNotice(input);
      const requiredAbility = NOTICE_KIND_ABILITIES[input.kind];
      if (!requiredAbility) throw new Error(`Unknown notice kind: ${input.kind}`);

      const recipientRows = await session.all<Record<string, unknown>>(sql`
        SELECT DISTINCT g.user_id
        FROM policy_grant g
        JOIN policy_rule r ON r.role_id = g.role_id
        WHERE r.ability = ${requiredAbility} AND g.scope_key = ${OWNER_BOOTSTRAP_SCOPE_KEY}
        ORDER BY g.user_id
      `);
      const recipients = recipientRows.map((row) => String(row.user_id));
      const created: NoticeRecord[] = [];
      for (const recipientUserId of recipients) {
        const record = await insertForRecipient({ ...input, recipientUserId });
        if (record) created.push(record);
      }
      return { created, recipientCount: recipients.length };
    },

    async createForRecipient(input: NoticeRecipientInput): Promise<NoticeRecipientResult> {
      validateNotice(input);
      if (input.recipientUserId.trim().length === 0) {
        throw new Error("Notice recipient is required");
      }
      const notice = await insertForRecipient(input);
      return { created: notice !== null, notice };
    },

    async listForRecipient(
      recipientUserId: string,
      filter: NoticeListFilter = {},
    ): Promise<readonly NoticeRecord[]> {
      const conditions: SQL[] = [sql`recipient_user_id = ${recipientUserId}`];
      if (filter.state === "unread") conditions.push(sql`read_at IS NULL`);
      if (filter.kind) conditions.push(sql`kind = ${filter.kind}`);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id, recipient_user_id, source_key, kind, target, severity, read_at, created_at
        FROM notice
        WHERE ${sql.join(conditions, sql` AND `)}
        ORDER BY CASE WHEN read_at IS NULL THEN 0 ELSE 1 END ASC, created_at DESC, id DESC
      `);
      return rows.map(mapNotice);
    },

    async countUnread(recipientUserId: string): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM notice WHERE recipient_user_id = ${recipientUserId} AND read_at IS NULL
      `);
      return toNumber(rows[0]?.count ?? 0, "count");
    },

    async markRead(input: {
      noticeId: string;
      recipientUserId: string;
      at: number;
    }): Promise<MarkNoticeReadOutcome> {
      if (!Number.isSafeInteger(input.at) || input.at < 0)
        throw new Error("at must be a safe integer");
      const rows = await session.all<Record<string, unknown>>(sql`
        UPDATE notice
        SET read_at = COALESCE(read_at, ${input.at})
        WHERE id = ${input.noticeId} AND recipient_user_id = ${input.recipientUserId}
        RETURNING read_at
      `);
      const row = rows[0];
      if (!row) return { status: "not_found" };
      return { status: "ok", readAt: toNumber(row.read_at, "read_at") };
    },
  };
}
