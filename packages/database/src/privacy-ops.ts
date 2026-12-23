import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  FieldMaskMode,
  FieldMaskRecord,
  PrivacyChoice,
  PrivacyConsentRecord,
  PrivacyDecision,
  PrivacyErasureAction,
  PrivacyErasureEventRecord,
  PrivacyExportContributor,
  PrivacyExportRecord,
  PrivacyHoldRecord,
  PrivacyPolicyRecord,
  PrivacyRequestRecord,
  PrivacyRetentionRuleRecord,
  PrivacySetInput,
  PrivacySetOutcome,
} from "./types";

export interface PrivacySession {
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
function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}
function singletonValue(dialect: DatabaseDialect): SQL {
  return dialect === "postgres" ? sql`true` : sql`1`;
}

function mapFieldMask(row: Record<string, unknown>): FieldMaskRecord {
  return {
    resourceType: String(row.resource_type),
    fieldKey: String(row.field_key),
    requiredAbility: String(row.required_ability),
    mode: String(row.mode) as FieldMaskMode,
    masked: Boolean(row.masked),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapRequest(row: Record<string, unknown>): PrivacyRequestRecord {
  return {
    id: String(row.id),
    subject: String(row.subject),
    kind: String(row.kind),
    state: String(row.state),
    due: toNumber(row.due, "due"),
    holdReason: nullableString(row.hold_reason),
    verifiedVia: String(row.verified_via ?? "session"),
    verifiedAt: nullableNumber(row.verified_at, "verified_at"),
    requestedAt: toNumber(row.requested_at ?? 0, "requested_at"),
    updatedAt: toNumber(row.updated_at ?? 0, "updated_at"),
    revision: toNumber(row.revision ?? 1, "revision"),
  };
}
function mapExport(row: Record<string, unknown>): PrivacyExportRecord {
  const contributors = toJson<unknown>(row.contributors);
  return {
    id: String(row.id),
    requestId: String(row.request_id),
    subject: String(row.subject),
    scopeKey: String(row.scope_key),
    contributors: Array.isArray(contributors)
      ? contributors.filter(
          (entry): entry is PrivacyExportContributor =>
            entry !== null &&
            typeof entry === "object" &&
            typeof (entry as Record<string, unknown>).key === "string" &&
            typeof (entry as Record<string, unknown>).count === "number",
        )
      : [],
    payload: toJson<Record<string, unknown>>(row.payload),
    digest: String(row.digest),
    expiresAt: toNumber(row.expires_at, "expires_at"),
    revokedAt: nullableNumber(row.revoked_at, "revoked_at"),
    accessCount: toNumber(row.access_count, "access_count"),
    lastAccessedAt: nullableNumber(row.last_accessed_at, "last_accessed_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapHold(row: Record<string, unknown>): PrivacyHoldRecord {
  return {
    id: String(row.id),
    subject: String(row.subject),
    dataClass: String(row.data_class),
    reason: String(row.reason),
    state: String(row.state) as PrivacyHoldRecord["state"],
    createdByUserId: nullableString(row.created_by_user_id),
    createdAt: toNumber(row.created_at, "created_at"),
    releasedByUserId: nullableString(row.released_by_user_id),
    releasedAt: nullableNumber(row.released_at, "released_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapRetentionRule(row: Record<string, unknown>): PrivacyRetentionRuleRecord {
  return {
    dataClass: String(row.data_class),
    retentionDays: toNumber(row.retention_days, "retention_days"),
    action: String(row.action) as PrivacyRetentionRuleRecord["action"],
    enabled: Boolean(row.enabled),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapErasureEvent(row: Record<string, unknown>): PrivacyErasureEventRecord {
  return {
    id: String(row.id),
    requestId: String(row.request_id),
    subject: String(row.subject),
    dataClass: String(row.data_class),
    action: String(row.action) as PrivacyErasureAction,
    affected: toNumber(row.affected, "affected"),
    holdReason: nullableString(row.hold_reason),
    at: toNumber(row.at, "at"),
    trace: String(row.trace),
  };
}

const REQUEST_COLUMNS = sql`id, subject, kind, due, state, hold_reason, verified_via, verified_at, requested_at, updated_at, revision`;
const EXPORT_COLUMNS = sql`id, request_id, subject, scope_key, contributors, payload, digest, expires_at, revoked_at, access_count, last_accessed_at, created_at, updated_at, revision`;
const HOLD_COLUMNS = sql`id, subject, data_class, reason, state, created_by_user_id, created_at, released_by_user_id, released_at, updated_at, revision`;
const RULE_COLUMNS = sql`data_class, retention_days, action, enabled, updated_at, revision`;
const EVENT_COLUMNS = sql`id, request_id, subject, data_class, action, affected, hold_reason, at, trace`;
const FIELD_MASK_COLUMNS = sql`resource_type, field_key, required_ability, mode, masked, created_at, updated_at, revision`;

export function createPrivacyOperations(dialect: DatabaseDialect, session: PrivacySession) {
  void jsonValue;
  void boolValue;

  async function currentPolicyVersion(purpose: string): Promise<number | null> {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT version FROM privacy_policy WHERE purpose = ${purpose} ORDER BY version DESC LIMIT 1
    `);
    return rows[0] ? toNumber(rows[0].version, "version") : null;
  }

  async function currentPolicyHeadRevision(): Promise<number> {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT revision FROM policy_head WHERE singleton = ${singletonValue(dialect)} LIMIT 1
    `);
    return rows[0] ? toNumber(rows[0].revision, "revision") : 0;
  }

  async function ensurePolicyHead(at: number): Promise<void> {
    if (dialect === "postgres") {
      await session.run(sql`
        INSERT INTO policy_head (singleton, revision, updated_at)
        VALUES (true, 0, ${at})
        ON CONFLICT (singleton) DO NOTHING
      `);
    } else {
      await session.run(sql`
        INSERT OR IGNORE INTO policy_head (singleton, revision, updated_at)
        VALUES (1, 0, ${at})
      `);
    }
  }

  const getRequest = async (id: string): Promise<PrivacyRequestRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${REQUEST_COLUMNS} FROM data_request WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapRequest(rows[0]) : null;
  };
  const getExportById = async (id: string): Promise<PrivacyExportRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${EXPORT_COLUMNS} FROM privacy_export WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapExport(rows[0]) : null;
  };
  const getExportByTokenHash = async (tokenHash: string): Promise<PrivacyExportRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${EXPORT_COLUMNS} FROM privacy_export WHERE token_hash = ${tokenHash} LIMIT 1
    `);
    return rows[0] ? mapExport(rows[0]) : null;
  };
  const getHoldRow = async (id: string): Promise<PrivacyHoldRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${HOLD_COLUMNS} FROM privacy_hold WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapHold(rows[0]) : null;
  };
  const getFieldMaskRow = async (
    resourceType: string,
    fieldKey: string,
  ): Promise<FieldMaskRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${FIELD_MASK_COLUMNS} FROM privacy_field_mask
      WHERE resource_type = ${resourceType} AND field_key = ${fieldKey}
      LIMIT 1
    `);
    return rows[0] ? mapFieldMask(rows[0]) : null;
  };

  return {
    async listPolicies(): Promise<readonly PrivacyPolicyRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT p.purpose, p.version, p.text_ref
        FROM privacy_policy p
        WHERE p.version = (SELECT MAX(p2.version) FROM privacy_policy p2 WHERE p2.purpose = p.purpose)
        ORDER BY p.purpose
      `);
      return rows.map((row) => ({
        purpose: String(row.purpose),
        version: toNumber(row.version, "version"),
        textRef: String(row.text_ref),
      }));
    },

    async getDecision(input: {
      subject: string;
      purpose: string;
      channel: string;
    }): Promise<PrivacyDecision> {
      const version = await currentPolicyVersion(input.purpose);
      if (version === null) {
        return {
          known: false,
          policyVersion: null,
          effective: "denied",
          at: null,
          decisionId: null,
        };
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT p.decision_id, c.choice, c.version, c.at
        FROM preference p
        JOIN consent c ON c.id = p.decision_id
        WHERE p.subject = ${input.subject} AND p.purpose = ${input.purpose} AND p.channel = ${input.channel}
        LIMIT 1
      `);
      const row = rows[0];
      if (!row) {
        return {
          known: true,
          policyVersion: version,
          effective: "denied",
          at: null,
          decisionId: null,
        };
      }
      const consentVersion = toNumber(row.version, "version");
      const choice = String(row.choice) as PrivacyChoice;
      return {
        known: true,
        policyVersion: version,
        effective: choice === "granted" && consentVersion === version ? "granted" : "denied",
        at: toNumber(row.at, "at"),
        decisionId: String(row.decision_id),
      };
    },

    async setPreference(input: PrivacySetInput): Promise<PrivacySetOutcome> {
      if (
        input.subject.trim().length === 0 ||
        input.purpose.trim().length === 0 ||
        input.channel.trim().length === 0
      ) {
        throw new Error("Preference requires subject, purpose and channel");
      }
      if (input.choice !== "granted" && input.choice !== "denied") {
        throw new Error("Invalid preference choice");
      }
      if (!Number.isSafeInteger(input.policyVersion) || input.policyVersion < 1) {
        throw new Error("policyVersion must be a positive integer");
      }
      if (!Number.isSafeInteger(input.at) || input.at < 0) {
        throw new Error("at must be a non-negative integer");
      }
      const version = await currentPolicyVersion(input.purpose);
      if (version === null) return { status: "unknown_purpose" };
      if (version !== input.policyVersion)
        return { status: "stale_policy", currentVersion: version };
      const decisionId = newId();
      await session.run(sql`
        INSERT INTO consent (id, subject, channel, purpose, version, choice, source, at)
        VALUES (${decisionId}, ${input.subject}, ${input.channel}, ${input.purpose}, ${version}, ${input.choice}, ${input.source}, ${input.at})
      `);
      await session.run(sql`
        INSERT INTO preference (subject, purpose, channel, decision_id)
        VALUES (${input.subject}, ${input.purpose}, ${input.channel}, ${decisionId})
        ON CONFLICT (subject, purpose, channel) DO UPDATE SET decision_id = excluded.decision_id
      `);
      return {
        status: "ok",
        decisionId,
        effective: input.choice,
        at: input.at,
        policyVersion: version,
      };
    },

    async listConsentsForSubject(subject: string): Promise<readonly PrivacyConsentRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id, subject, channel, purpose, version, choice, source, at
        FROM consent WHERE subject = ${subject}
        ORDER BY at ASC, id ASC
      `);
      return rows.map((row) => ({
        id: String(row.id),
        subject: String(row.subject),
        channel: String(row.channel),
        purpose: String(row.purpose),
        version: toNumber(row.version, "version"),
        choice: String(row.choice) as PrivacyChoice,
        source: String(row.source),
        at: toNumber(row.at, "at"),
      }));
    },

    async listFieldMasks(): Promise<readonly FieldMaskRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FIELD_MASK_COLUMNS} FROM privacy_field_mask
        ORDER BY resource_type ASC, field_key ASC
      `);
      return rows.map(mapFieldMask);
    },

    async upsertFieldMask(input: {
      resourceType: string;
      fieldKey: string;
      requiredAbility: string;
      mode: FieldMaskMode;
      masked: boolean;
      at: number;
    }): Promise<{ mask: FieldMaskRecord | null; policyRevision: number; changed: boolean }> {
      const existing = await getFieldMaskRow(input.resourceType, input.fieldKey);
      let changed = false;
      if (!existing) {
        if (!input.masked) {
          return { mask: null, policyRevision: await currentPolicyHeadRevision(), changed: false };
        }
        await session.run(sql`
          INSERT INTO privacy_field_mask (
            resource_type, field_key, required_ability, mode, masked,
            created_at, updated_at, revision
          ) VALUES (
            ${input.resourceType}, ${input.fieldKey}, ${input.requiredAbility}, ${input.mode},
            ${boolValue(dialect, input.masked)}, ${input.at}, ${input.at}, 1
          )
        `);
        changed = true;
      } else if (
        existing.masked !== input.masked ||
        (input.masked &&
          (existing.requiredAbility !== input.requiredAbility || existing.mode !== input.mode))
      ) {
        await session.run(sql`
          UPDATE privacy_field_mask
          SET required_ability = ${input.requiredAbility}, mode = ${input.mode},
              masked = ${boolValue(dialect, input.masked)}, updated_at = ${input.at},
              revision = revision + 1
          WHERE resource_type = ${input.resourceType} AND field_key = ${input.fieldKey}
        `);
        changed = true;
      }
      let policyRevision = await currentPolicyHeadRevision();
      if (changed) {
        await ensurePolicyHead(input.at);
        await session.run(sql`
          UPDATE policy_head
          SET revision = revision + 1, updated_at = ${input.at}
          WHERE singleton = ${singletonValue(dialect)}
        `);
        policyRevision = await currentPolicyHeadRevision();
      }
      return {
        mask: await getFieldMaskRow(input.resourceType, input.fieldKey),
        policyRevision,
        changed,
      };
    },

    async createRequest(input: {
      id?: string;
      subject: string;
      kind: string;
      due: number;
      state: string;
      holdReason?: string | null;
      verifiedVia: string;
      verifiedAt: number | null;
      at: number;
    }): Promise<PrivacyRequestRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO data_request (
          id, subject, kind, due, state, hold_reason, verified_via, verified_at,
          requested_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.subject}, ${input.kind}, ${input.due}, ${input.state},
          ${input.holdReason ?? null}, ${input.verifiedVia}, ${input.verifiedAt},
          ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getRequest(id);
      if (!created) throw new Error("Privacy request create failed");
      return created;
    },
    getRequest,
    async listRequests(input?: {
      kind?: string;
      subject?: string;
      limit?: number;
    }): Promise<readonly PrivacyRequestRecord[]> {
      const kindFilter = input?.kind ? sql`kind = ${input.kind}` : sql`1 = 1`;
      const subjectFilter = input?.subject ? sql`subject = ${input.subject}` : sql`1 = 1`;
      const limit = Math.min(Math.max(input?.limit ?? 100, 1), 200);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REQUEST_COLUMNS} FROM data_request
        WHERE ${kindFilter} AND ${subjectFilter}
        ORDER BY requested_at DESC, id DESC
        LIMIT ${limit}
      `);
      return rows.map(mapRequest);
    },
    async updateRequest(input: {
      id: string;
      state: string;
      holdReason?: string | null;
      at: number;
    }): Promise<PrivacyRequestRecord | null> {
      const existing = await getRequest(input.id);
      if (!existing) return null;
      const holdReason = input.holdReason !== undefined ? input.holdReason : existing.holdReason;
      await session.run(sql`
        UPDATE data_request
        SET state = ${input.state}, hold_reason = ${holdReason}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getRequest(input.id);
    },

    async createExport(input: {
      id?: string;
      requestId: string;
      subject: string;
      scopeKey: string;
      contributors: readonly PrivacyExportContributor[];
      payload: Record<string, unknown>;
      digest: string;
      tokenHash: string;
      expiresAt: number;
      at: number;
    }): Promise<PrivacyExportRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO privacy_export (
          id, request_id, subject, scope_key, contributors, payload, digest, token_hash,
          expires_at, revoked_at, access_count, last_accessed_at, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.requestId}, ${input.subject}, ${input.scopeKey},
          ${jsonValue(dialect, input.contributors)}, ${jsonValue(dialect, input.payload)},
          ${input.digest}, ${input.tokenHash}, ${input.expiresAt}, NULL, 0, NULL,
          ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getExportById(id);
      if (!created) throw new Error("Privacy export create failed");
      return created;
    },
    getExportByTokenHash,
    getExportById,
    async recordExportAccess(input: {
      id: string;
      at: number;
    }): Promise<PrivacyExportRecord | null> {
      await session.run(sql`
        UPDATE privacy_export
        SET access_count = access_count + 1, last_accessed_at = ${input.at},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getExportById(input.id);
    },
    async listExportsBefore(cutoff: number): Promise<readonly PrivacyExportRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXPORT_COLUMNS} FROM privacy_export
        WHERE created_at <= ${cutoff}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapExport);
    },
    async deleteExport(id: string): Promise<boolean> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM privacy_export WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) return false;
      await session.run(sql`DELETE FROM privacy_export WHERE id = ${id}`);
      return true;
    },

    async eraseConsentForSubject(
      subject: string,
    ): Promise<{ preferences: number; consents: number }> {
      const prefRows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM preference WHERE subject = ${subject}
      `);
      const consentsRows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM consent WHERE subject = ${subject}
      `);
      const preferences = Number(prefRows[0]?.count ?? 0);
      const consents = Number(consentsRows[0]?.count ?? 0);
      await session.run(sql`DELETE FROM preference WHERE subject = ${subject}`);
      await session.run(sql`DELETE FROM consent WHERE subject = ${subject}`);
      return { preferences, consents };
    },
    async erasePreferenceFor(input: {
      subject: string;
      purpose: string;
      channel: string;
    }): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM preference
        WHERE subject = ${input.subject} AND purpose = ${input.purpose} AND channel = ${input.channel}
      `);
      const count = Number(rows[0]?.count ?? 0);
      await session.run(sql`
        DELETE FROM preference
        WHERE subject = ${input.subject} AND purpose = ${input.purpose} AND channel = ${input.channel}
      `);
      return count;
    },

    async createHold(input: {
      id?: string;
      subject: string;
      dataClass: string;
      reason: string;
      createdByUserId: string | null;
      at: number;
    }): Promise<PrivacyHoldRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO privacy_hold (
          id, subject, data_class, reason, state, created_by_user_id, created_at,
          released_by_user_id, released_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.subject}, ${input.dataClass}, ${input.reason}, 'active',
          ${input.createdByUserId}, ${input.at}, NULL, NULL, ${input.at}, 1
        )
      `);
      const created = await getHoldRow(id);
      if (!created) throw new Error("Privacy hold create failed");
      return created;
    },
    getHold: getHoldRow,
    async listHolds(input?: {
      subject?: string;
      state?: "active" | "released";
    }): Promise<readonly PrivacyHoldRecord[]> {
      const subjectFilter = input?.subject ? sql`subject = ${input.subject}` : sql`1 = 1`;
      const stateFilter = input?.state ? sql`state = ${input.state}` : sql`1 = 1`;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${HOLD_COLUMNS} FROM privacy_hold
        WHERE ${subjectFilter} AND ${stateFilter}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapHold);
    },
    async releaseHold(input: {
      id: string;
      releasedByUserId: string | null;
      reason?: string;
      at: number;
    }): Promise<PrivacyHoldRecord | null> {
      const existing = await getHoldRow(input.id);
      if (!existing) return null;
      if (existing.state === "released") return existing;
      const reason = input.reason?.trim() ? input.reason.trim() : existing.reason;
      await session.run(sql`
        UPDATE privacy_hold
        SET state = 'released', reason = ${reason}, released_by_user_id = ${input.releasedByUserId},
            released_at = ${input.at}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getHoldRow(input.id);
    },
    async listActiveHolds(subject: string): Promise<readonly PrivacyHoldRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${HOLD_COLUMNS} FROM privacy_hold
        WHERE subject = ${subject} AND state = 'active'
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapHold);
    },

    async upsertRetentionRule(input: {
      dataClass: string;
      retentionDays: number;
      action: "delete" | "anonymize";
      enabled: boolean;
      at: number;
    }): Promise<PrivacyRetentionRuleRecord> {
      const existingRows = await session.all<Record<string, unknown>>(sql`
        SELECT ${RULE_COLUMNS} FROM privacy_retention_rule WHERE data_class = ${input.dataClass} LIMIT 1
      `);
      if (existingRows[0]) {
        await session.run(sql`
          UPDATE privacy_retention_rule
          SET retention_days = ${input.retentionDays}, action = ${input.action},
              enabled = ${boolValue(dialect, input.enabled)}, updated_at = ${input.at},
              revision = revision + 1
          WHERE data_class = ${input.dataClass}
        `);
      } else {
        await session.run(sql`
          INSERT INTO privacy_retention_rule (data_class, retention_days, action, enabled, updated_at, revision)
          VALUES (${input.dataClass}, ${input.retentionDays}, ${input.action}, ${boolValue(dialect, input.enabled)}, ${input.at}, 1)
        `);
      }
      const rule = await session.all<Record<string, unknown>>(sql`
        SELECT ${RULE_COLUMNS} FROM privacy_retention_rule WHERE data_class = ${input.dataClass} LIMIT 1
      `);
      if (!rule[0]) throw new Error("Privacy retention rule save failed");
      return mapRetentionRule(rule[0]);
    },
    async listRetentionRules(): Promise<readonly PrivacyRetentionRuleRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${RULE_COLUMNS} FROM privacy_retention_rule ORDER BY data_class ASC
      `);
      return rows.map(mapRetentionRule);
    },
    async getRetentionRule(dataClass: string): Promise<PrivacyRetentionRuleRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${RULE_COLUMNS} FROM privacy_retention_rule WHERE data_class = ${dataClass} LIMIT 1
      `);
      return rows[0] ? mapRetentionRule(rows[0]) : null;
    },

    async listCompletedRequestsBefore(cutoff: number): Promise<readonly PrivacyRequestRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REQUEST_COLUMNS} FROM data_request
        WHERE requested_at <= ${cutoff}
          AND state IN ('completed', 'partially_completed')
        ORDER BY requested_at ASC, id ASC
      `);
      return rows.map(mapRequest);
    },
    async deleteRequest(id: string): Promise<boolean> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM data_request WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) return false;
      await session.run(sql`DELETE FROM data_request WHERE id = ${id}`);
      return true;
    },

    async insertErasureEvents(input: {
      requestId: string;
      subject: string;
      at: number;
      trace: string;
      results: readonly {
        dataClass: string;
        action: PrivacyErasureAction;
        affected: number;
        holdReason: string | null;
      }[];
    }): Promise<readonly PrivacyErasureEventRecord[]> {
      const created: PrivacyErasureEventRecord[] = [];
      for (const result of input.results) {
        const id = newId();
        await session.run(sql`
          INSERT INTO privacy_erasure_event (
            id, request_id, subject, data_class, action, affected, hold_reason, at, trace
          ) VALUES (
            ${id}, ${input.requestId}, ${input.subject}, ${result.dataClass}, ${result.action},
            ${result.affected}, ${result.holdReason}, ${input.at}, ${input.trace}
          )
        `);
        created.push({
          id,
          requestId: input.requestId,
          subject: input.subject,
          dataClass: result.dataClass,
          action: result.action,
          affected: result.affected,
          holdReason: result.holdReason,
          at: input.at,
          trace: input.trace,
        });
      }
      return created;
    },
    async listErasureEvents(input?: {
      requestId?: string;
      subject?: string;
    }): Promise<readonly PrivacyErasureEventRecord[]> {
      const requestFilter = input?.requestId ? sql`request_id = ${input.requestId}` : sql`1 = 1`;
      const subjectFilter = input?.subject ? sql`subject = ${input.subject}` : sql`1 = 1`;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EVENT_COLUMNS} FROM privacy_erasure_event
        WHERE ${requestFilter} AND ${subjectFilter}
        ORDER BY at ASC, id ASC
      `);
      return rows.map(mapErasureEvent);
    },
  };
}
