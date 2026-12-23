import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  QuoteApprovalRequirement,
  QuoteDecisionOutcome,
  QuoteDecisionRecord,
  QuotePdfRecord,
  QuoteRecord,
  QuoteRevisionRecord,
  QuoteRevisionState,
  QuoteStatus,
  QuoteTemplateRecord,
  QuoteTemplateSnapshot,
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
const REVISION_COLUMNS = sql`id, quote_id, number, lines, currency, total_minor, valid_until, terms, state, content_digest, sent_at, approval_token_hash, template_id, template_snapshot, approval_requirement, created_at, updated_at, revision`;
const DECISION_COLUMNS = sql`revision_id, quote_id, actor_key, outcome, evidence_id, revision_digest, at`;
const TEMPLATE_COLUMNS = sql`id, name, title, intro, footer, default_terms, validity_days, approval_requirement, version, created_at, updated_at`;
const PDF_COLUMNS = sql`id, revision_id, revision_digest, template_version, approval_requirement, blob_key, digest, size, generated_by_key, generated_at, created_at`;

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
    templateId: nullableString(row.template_id),
    templateSnapshot:
      row.template_snapshot === null || row.template_snapshot === undefined
        ? null
        : toJson<QuoteTemplateSnapshot>(row.template_snapshot),
    approvalRequirement: (() => {
      const value = String(row.approval_requirement ?? "none");
      return value === "document_evidence" || value === "signed_document_evidence"
        ? value
        : ("none" as const);
    })(),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapTemplate(row: Record<string, unknown>): QuoteTemplateRecord {
  const requirement = String(row.approval_requirement ?? "none");
  return {
    id: String(row.id),
    name: String(row.name),
    title: String(row.title),
    intro: String(row.intro ?? ""),
    footer: String(row.footer ?? ""),
    defaultTerms: String(row.default_terms),
    validityDays: toNumber(row.validity_days, "validity_days"),
    approvalRequirement:
      requirement === "document_evidence" || requirement === "signed_document_evidence"
        ? requirement
        : "none",
    version: toNumber(row.version, "version"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapPdf(row: Record<string, unknown>): QuotePdfRecord {
  const requirement = String(row.approval_requirement ?? "none");
  return {
    id: String(row.id),
    revisionId: String(row.revision_id),
    revisionDigest: String(row.revision_digest),
    templateVersion: nullableNumber(row.template_version, "template_version"),
    approvalRequirement:
      requirement === "document_evidence" || requirement === "signed_document_evidence"
        ? requirement
        : "none",
    blobKey: String(row.blob_key),
    digest: String(row.digest),
    size: toNumber(row.size, "size"),
    generatedByKey: String(row.generated_by_key),
    generatedAt: toNumber(row.generated_at, "generated_at"),
    createdAt: toNumber(row.created_at, "created_at"),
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
  const getTemplate = async (id: string): Promise<QuoteTemplateRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${TEMPLATE_COLUMNS} FROM quote_template WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapTemplate(rows[0]) : null;
  };
  const getPdf = async (revisionId: string): Promise<QuotePdfRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${PDF_COLUMNS} FROM quote_pdf WHERE revision_id = ${revisionId} LIMIT 1
    `);
    return rows[0] ? mapPdf(rows[0]) : null;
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
      templateId?: string | null;
      templateSnapshot?: QuoteTemplateSnapshot | null;
      approvalRequirement?: QuoteApprovalRequirement;
      at: number;
    }): Promise<QuoteRevisionRecord> {
      const id = input.id ?? newId();
      const templateSnapshot = input.templateSnapshot
        ? jsonValue(dialect, input.templateSnapshot)
        : sql`NULL`;
      await session.run(sql`
        INSERT INTO quote_revision
          (id, quote_id, number, lines, currency, total_minor, valid_until, terms,
           state, content_digest, sent_at, approval_token_hash, template_id, template_snapshot,
           approval_requirement, created_at, updated_at, revision)
        VALUES
          (${id}, ${input.quoteId}, ${input.number}, ${jsonValue(dialect, input.lines)},
           ${input.currency}, ${input.totalMinor}, ${input.validUntil}, ${input.terms},
           'draft', ${input.contentDigest}, NULL, NULL, ${input.templateId ?? null},
           ${templateSnapshot}, ${input.approvalRequirement ?? "none"},
           ${input.at}, ${input.at}, 1)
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
    async listQuoteTemplates(): Promise<readonly QuoteTemplateRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TEMPLATE_COLUMNS} FROM quote_template
        ORDER BY name ASC, id ASC
      `);
      return rows.map(mapTemplate);
    },
    getQuoteTemplate: getTemplate,
    async getQuoteTemplateByName(name: string): Promise<QuoteTemplateRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TEMPLATE_COLUMNS} FROM quote_template WHERE name = ${name} LIMIT 1
      `);
      return rows[0] ? mapTemplate(rows[0]) : null;
    },
    async createQuoteTemplate(input: {
      id?: string;
      name: string;
      title: string;
      intro: string;
      footer: string;
      defaultTerms: string;
      validityDays: number;
      approvalRequirement: QuoteApprovalRequirement;
      at: number;
    }): Promise<QuoteTemplateRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO quote_template
          (id, name, title, intro, footer, default_terms, validity_days,
           approval_requirement, version, created_at, updated_at)
        VALUES
          (${id}, ${input.name}, ${input.title}, ${input.intro}, ${input.footer},
           ${input.defaultTerms}, ${input.validityDays}, ${input.approvalRequirement},
           1, ${input.at}, ${input.at})
      `);
      const created = await getTemplate(id);
      if (!created) throw new Error("Quote template create failed");
      return created;
    },
    async updateQuoteTemplate(input: {
      id: string;
      name: string;
      title: string;
      intro: string;
      footer: string;
      defaultTerms: string;
      validityDays: number;
      approvalRequirement: QuoteApprovalRequirement;
      at: number;
    }): Promise<QuoteTemplateRecord | null> {
      const existing = await getTemplate(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE quote_template
        SET name = ${input.name}, title = ${input.title}, intro = ${input.intro},
            footer = ${input.footer}, default_terms = ${input.defaultTerms},
            validity_days = ${input.validityDays},
            approval_requirement = ${input.approvalRequirement},
            version = version + 1, updated_at = ${input.at}
        WHERE id = ${input.id}
      `);
      return getTemplate(input.id);
    },
    getQuotePdf: getPdf,
    async createQuotePdf(input: {
      id?: string;
      revisionId: string;
      revisionDigest: string;
      templateVersion: number | null;
      approvalRequirement: QuoteApprovalRequirement;
      blobKey: string;
      digest: string;
      size: number;
      generatedByKey: string;
      generatedAt: number;
      at: number;
    }): Promise<QuotePdfRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO quote_pdf
          (id, revision_id, revision_digest, template_version, approval_requirement,
           blob_key, digest, size, generated_by_key, generated_at, created_at)
        VALUES
          (${id}, ${input.revisionId}, ${input.revisionDigest}, ${input.templateVersion},
           ${input.approvalRequirement}, ${input.blobKey}, ${input.digest},
           ${input.size}, ${input.generatedByKey}, ${input.generatedAt}, ${input.at})
      `);
      const created = await getPdf(input.revisionId);
      if (!created) throw new Error("Quote PDF create failed");
      return created;
    },
  };
}
