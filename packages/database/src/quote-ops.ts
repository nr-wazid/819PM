import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  QuoteDecisionOutcome,
  QuoteDecisionRecord,
  QuoteRecord,
  QuoteRevisionRecord,
  QuoteRevisionState,
  QuoteStatus,
} from "./types";

export interface QuoteSession {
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
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}

const QUOTE_COLUMNS = sql`id, contact_id, currency, created_by_user_id, status, current_revision_id, created_at, updated_at, revision`;
const REVISION_COLUMNS = sql`id, quote_id, number, lines, currency, total_minor, valid_until, terms, state, content_digest, sent_at, approval_token_hash, created_at, updated_at, revision`;
const DECISION_COLUMNS = sql`revision_id, quote_id, actor_key, outcome, evidence_id, revision_digest, at`;

function mapQuote(row: Record<string, unknown>): QuoteRecord {
  return {
    id: String(row.id),
    contactId: String(row.contact_id),
    currency: String(row.currency),
    createdByUserId: nullableString(row.created_by_user_id),
    status: String(row.status) as QuoteStatus,
    currentRevisionId: nullableString(row.current_revision_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapRevision(row: Record<string, unknown>): QuoteRevisionRecord {
  const lines = toJson<unknown>(row.lines);
  return {
    id: String(row.id),
    quoteId: String(row.quote_id),
    number: toNumber(row.number, "number"),
    lines: Array.isArray(lines)
      ? lines.filter(
          (line): line is Record<string, unknown> =>
            line !== null && typeof line === "object" && !Array.isArray(line),
        )
      : [],
    currency: String(row.currency),
    totalMinor: toNumber(row.total_minor, "total_minor"),
    validUntil: toNumber(row.valid_until, "valid_until"),
    terms: String(row.terms),
    state: String(row.state) as QuoteRevisionState,
    contentDigest: String(row.content_digest),
    sentAt: nullableNumber(row.sent_at, "sent_at"),
    approvalTokenHash: nullableString(row.approval_token_hash),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapDecision(row: Record<string, unknown>): QuoteDecisionRecord {
  return {
    revisionId: String(row.revision_id),
    quoteId: String(row.quote_id),
    actorKey: String(row.actor_key),
    outcome: String(row.outcome) as QuoteDecisionOutcome,
    evidenceId: nullableString(row.evidence_id),
    revisionDigest: String(row.revision_digest),
    at: toNumber(row.at, "at"),
  };
}

export function createQuoteOperations(dialect: DatabaseDialect, session: QuoteSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getQuote = async (id: string): Promise<QuoteRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${QUOTE_COLUMNS} FROM quote WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapQuote(rows[0]) : null;
  };
  const getRevision = async (id: string): Promise<QuoteRevisionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${REVISION_COLUMNS} FROM quote_revision WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapRevision(rows[0]) : null;
  };
  const getDecision = async (revisionId: string): Promise<QuoteDecisionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${DECISION_COLUMNS} FROM quote_decision WHERE revision_id = ${revisionId} LIMIT 1
    `);
    return rows[0] ? mapDecision(rows[0]) : null;
  };
  return {
    async listQuotes(filter: { contactId?: string } = {}): Promise<readonly QuoteRecord[]> {
      const where = filter.contactId ? sql` WHERE contact_id = ${filter.contactId}` : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${QUOTE_COLUMNS} FROM quote${where}
        ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapQuote);
    },
    getQuote,
    async getQuoteForUpdate(id: string): Promise<QuoteRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${QUOTE_COLUMNS} FROM quote WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapQuote(rows[0]) : null;
    },
    async createQuote(input: {
      id?: string;
      contactId: string;
      currency: string;
      createdByUserId?: string | null;
      at: number;
    }): Promise<QuoteRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO quote
          (id, contact_id, currency, created_by_user_id, status, current_revision_id, created_at, updated_at, revision)
        VALUES (${id}, ${input.contactId}, ${input.currency}, ${input.createdByUserId ?? null}, 'draft', NULL, ${input.at}, ${input.at}, 1)
      `);
      const created = await getQuote(id);
      if (!created) throw new Error("Quote create failed");
      return created;
    },
    async updateQuote(input: {
      id: string;
      status?: QuoteStatus;
      currentRevisionId?: string | null;
      at: number;
    }): Promise<QuoteRecord | null> {
      const existing = await getQuote(input.id);
      if (!existing) return null;
      const status = input.status ?? existing.status;
      const currentRevisionId = Object.hasOwn(input, "currentRevisionId")
        ? (input.currentRevisionId ?? null)
        : existing.currentRevisionId;
      await session.run(sql`
        UPDATE quote
        SET status = ${status}, current_revision_id = ${currentRevisionId},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getQuote(input.id);
    },
    async listRevisions(quoteId: string): Promise<readonly QuoteRevisionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REVISION_COLUMNS} FROM quote_revision
        WHERE quote_id = ${quoteId}
        ORDER BY number DESC, id DESC
      `);
      return rows.map(mapRevision);
    },
    getRevision,
    async getRevisionForUpdate(id: string): Promise<QuoteRevisionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REVISION_COLUMNS} FROM quote_revision WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapRevision(rows[0]) : null;
    },
    async createRevision(input: {
      id?: string;
      quoteId: string;
      number: number;
      lines: readonly Record<string, unknown>[];
      currency: string;
      totalMinor: number;
      validUntil: number;
      terms: string;
      contentDigest: string;
      at: number;
    }): Promise<QuoteRevisionRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO quote_revision
          (id, quote_id, number, lines, currency, total_minor, valid_until, terms,
           state, content_digest, sent_at, approval_token_hash, created_at, updated_at, revision)
        VALUES
          (${id}, ${input.quoteId}, ${input.number}, ${jsonValue(dialect, input.lines)},
           ${input.currency}, ${input.totalMinor}, ${input.validUntil}, ${input.terms},
           'draft', ${input.contentDigest}, NULL, NULL, ${input.at}, ${input.at}, 1)
      `);
      const created = await getRevision(id);
      if (!created) throw new Error("Quote revision create failed");
      return created;
    },
    async updateRevisionState(input: {
      id: string;
      state: QuoteRevisionState;
      sentAt?: number | null;
      approvalTokenHash?: string | null;
      at: number;
    }): Promise<QuoteRevisionRecord | null> {
      const existing = await getRevision(input.id);
      if (!existing) return null;
      const sentAt = Object.hasOwn(input, "sentAt") ? (input.sentAt ?? null) : existing.sentAt;
      const approvalTokenHash = Object.hasOwn(input, "approvalTokenHash")
        ? (input.approvalTokenHash ?? null)
        : existing.approvalTokenHash;
      await session.run(sql`
        UPDATE quote_revision
        SET state = ${input.state}, sent_at = ${sentAt},
            approval_token_hash = ${approvalTokenHash},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getRevision(input.id);
    },
    async supersedeSentRevisions(
      quoteId: string,
      keepRevisionId: string,
      at: number,
    ): Promise<number> {
      const rows = await session.all<{ id: string }>(sql`
        UPDATE quote_revision
        SET state = 'superseded', approval_token_hash = NULL,
            updated_at = ${at}, revision = revision + 1
        WHERE quote_id = ${quoteId} AND id <> ${keepRevisionId} AND state = 'sent'
        RETURNING id
      `);
      return rows.length;
    },
    async createDecision(input: {
      revisionId: string;
      quoteId: string;
      actorKey: string;
      outcome: QuoteDecisionOutcome;
      evidenceId: string | null;
      revisionDigest: string;
      at: number;
    }): Promise<QuoteDecisionRecord> {
      await session.run(sql`
        INSERT INTO quote_decision
          (revision_id, quote_id, actor_key, outcome, evidence_id, revision_digest, at)
        VALUES
          (${input.revisionId}, ${input.quoteId}, ${input.actorKey}, ${input.outcome},
           ${input.evidenceId}, ${input.revisionDigest}, ${input.at})
      `);
      const created = await getDecision(input.revisionId);
      if (!created) throw new Error("Quote decision create failed");
      return created;
    },
    getDecision,
    async listDecisions(quoteId: string): Promise<readonly QuoteDecisionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${DECISION_COLUMNS} FROM quote_decision
        WHERE quote_id = ${quoteId}
        ORDER BY at ASC, revision_id ASC
      `);
      return rows.map(mapDecision);
    },
  };
}
