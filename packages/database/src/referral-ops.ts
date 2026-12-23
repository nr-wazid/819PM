import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  ReferralAttributionRecord,
  ReferralAttributionState,
  ReferralInviteRecord,
  ReferralProgramRuleRecord,
  ReferralRewardRecord,
  ReferralRewardSide,
  ReferralRewardState,
} from "./types";

export interface ReferralSession {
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
function booleanValue(dialect: DatabaseDialect, value: boolean): SQL {
  if (dialect === "postgres") return value ? sql`true` : sql`false`;
  return value ? sql`1` : sql`0`;
}

const RULE_COLUMNS = sql`program_id, referrer_points, referred_points, hold_seconds, new_customer_only, expires_days, updated_at, revision`;
const INVITE_COLUMNS = sql`id, referrer_contact_id, program_id, link_id, until, rule, created_at, updated_at, revision`;
const ATTRIBUTION_COLUMNS = sql`id, invite_id, referrer_contact_id, referred_contact_id, campaign_key, state, conflict_reason, qualifying_kind, qualifying_id, created_at, updated_at, revision`;
const REWARD_COLUMNS = sql`id, attribution_id, side, points, state, points_entry_id, release_at, granted_at, created_at, updated_at, revision`;

function mapRule(row: Record<string, unknown>): ReferralProgramRuleRecord {
  return {
    programId: String(row.program_id),
    referrerPoints: toNumber(row.referrer_points, "referrer_points"),
    referredPoints: toNumber(row.referred_points, "referred_points"),
    holdSeconds: toNumber(row.hold_seconds, "hold_seconds"),
    newCustomerOnly: Boolean(row.new_customer_only),
    expiresDays: toNumber(row.expires_days, "expires_days"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapInvite(row: Record<string, unknown>): ReferralInviteRecord {
  return {
    id: String(row.id),
    referrerContactId: String(row.referrer_contact_id),
    programId: String(row.program_id),
    linkId: String(row.link_id),
    until: toNumber(row.until, "until"),
    rule: toJson<Record<string, unknown>>(row.rule),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapAttribution(row: Record<string, unknown>): ReferralAttributionRecord {
  return {
    id: String(row.id),
    inviteId: String(row.invite_id),
    referrerContactId: String(row.referrer_contact_id),
    referredContactId: String(row.referred_contact_id),
    campaignKey: String(row.campaign_key),
    state: String(row.state) as ReferralAttributionState,
    conflictReason: nullableString(row.conflict_reason),
    qualifyingKind: String(row.qualifying_kind) as "order" | "payment",
    qualifyingId: String(row.qualifying_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapReward(row: Record<string, unknown>): ReferralRewardRecord {
  return {
    id: String(row.id),
    attributionId: String(row.attribution_id),
    side: String(row.side) as ReferralRewardSide,
    points: toNumber(row.points, "points"),
    state: String(row.state) as ReferralRewardState,
    pointsEntryId: nullableString(row.points_entry_id),
    releaseAt: nullableNumber(row.release_at, "release_at"),
    grantedAt: nullableNumber(row.granted_at, "granted_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

export function createReferralOperations(dialect: DatabaseDialect, session: ReferralSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getInvite = async (id: string): Promise<ReferralInviteRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${INVITE_COLUMNS} FROM referral_invite WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapInvite(rows[0]) : null;
  };
  const getAttribution = async (id: string): Promise<ReferralAttributionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${ATTRIBUTION_COLUMNS} FROM referral_attribution WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapAttribution(rows[0]) : null;
  };
  const getReward = async (id: string): Promise<ReferralRewardRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${REWARD_COLUMNS} FROM referral_reward WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapReward(rows[0]) : null;
  };
  return {
    async getProgramRule(programId: string): Promise<ReferralProgramRuleRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${RULE_COLUMNS} FROM referral_program_rule WHERE program_id = ${programId} LIMIT 1`,
      );
      return rows[0] ? mapRule(rows[0]) : null;
    },
    async createProgramRule(input: {
      programId: string;
      referrerPoints: number;
      referredPoints: number;
      holdSeconds: number;
      newCustomerOnly: boolean;
      expiresDays: number;
      at: number;
    }): Promise<ReferralProgramRuleRecord> {
      await session.run(
        sql`INSERT INTO referral_program_rule (program_id, referrer_points, referred_points, hold_seconds, new_customer_only, expires_days, updated_at, revision) VALUES (${input.programId}, ${input.referrerPoints}, ${input.referredPoints}, ${input.holdSeconds}, ${booleanValue(dialect, input.newCustomerOnly)}, ${input.expiresDays}, ${input.at}, 1)`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${RULE_COLUMNS} FROM referral_program_rule WHERE program_id = ${input.programId} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Referral rule create failed");
      return mapRule(rows[0]);
    },
    async updateProgramRule(input: {
      programId: string;
      referrerPoints: number;
      referredPoints: number;
      holdSeconds: number;
      newCustomerOnly: boolean;
      expiresDays: number;
      at: number;
    }): Promise<ReferralProgramRuleRecord> {
      await session.run(
        sql`UPDATE referral_program_rule SET referrer_points = ${input.referrerPoints}, referred_points = ${input.referredPoints}, hold_seconds = ${input.holdSeconds}, new_customer_only = ${booleanValue(dialect, input.newCustomerOnly)}, expires_days = ${input.expiresDays}, updated_at = ${input.at}, revision = revision + 1 WHERE program_id = ${input.programId}`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${RULE_COLUMNS} FROM referral_program_rule WHERE program_id = ${input.programId} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Referral rule update failed");
      return mapRule(rows[0]);
    },
    async createInvite(input: {
      id?: string;
      referrerContactId: string;
      programId: string;
      linkId: string;
      until: number;
      rule: Record<string, unknown>;
      at: number;
    }): Promise<ReferralInviteRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO referral_invite (id, referrer_contact_id, program_id, link_id, until, rule, created_at, updated_at, revision) VALUES (${id}, ${input.referrerContactId}, ${input.programId}, ${input.linkId}, ${input.until}, ${jsonValue(dialect, input.rule)}, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getInvite(id);
      if (!created) throw new Error("Referral invite create failed");
      return created;
    },
    getInvite,
    async getInviteByLinkId(linkId: string): Promise<ReferralInviteRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${INVITE_COLUMNS} FROM referral_invite WHERE link_id = ${linkId} LIMIT 1`,
      );
      return rows[0] ? mapInvite(rows[0]) : null;
    },
    async listInvites(): Promise<readonly ReferralInviteRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${INVITE_COLUMNS} FROM referral_invite ORDER BY created_at DESC, id DESC`,
      );
      return rows.map(mapInvite);
    },
    async listInvitesByReferrer(contactId: string): Promise<readonly ReferralInviteRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${INVITE_COLUMNS} FROM referral_invite WHERE referrer_contact_id = ${contactId} ORDER BY created_at DESC, id DESC`,
      );
      return rows.map(mapInvite);
    },
    async createAttribution(input: {
      id?: string;
      inviteId: string;
      referrerContactId: string;
      referredContactId: string;
      campaignKey: string;
      state: ReferralAttributionState;
      conflictReason: string | null;
      qualifyingKind: "order" | "payment";
      qualifyingId: string;
      at: number;
    }): Promise<ReferralAttributionRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO referral_attribution (id, invite_id, referrer_contact_id, referred_contact_id, campaign_key, state, conflict_reason, qualifying_kind, qualifying_id, created_at, updated_at, revision) VALUES (${id}, ${input.inviteId}, ${input.referrerContactId}, ${input.referredContactId}, ${input.campaignKey}, ${input.state}, ${input.conflictReason}, ${input.qualifyingKind}, ${input.qualifyingId}, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getAttribution(id);
      if (!created) throw new Error("Referral attribution create failed");
      return created;
    },
    getAttribution,
    async getAttributionForUpdate(id: string): Promise<ReferralAttributionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ATTRIBUTION_COLUMNS} FROM referral_attribution WHERE id = ${id} LIMIT 1${lockClause}`,
      );
      return rows[0] ? mapAttribution(rows[0]) : null;
    },
    async getAttributionByReferredCampaign(
      referredContactId: string,
      campaignKey: string,
    ): Promise<ReferralAttributionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ATTRIBUTION_COLUMNS} FROM referral_attribution WHERE referred_contact_id = ${referredContactId} AND campaign_key = ${campaignKey} LIMIT 1`,
      );
      return rows[0] ? mapAttribution(rows[0]) : null;
    },
    async listAttributions(): Promise<readonly ReferralAttributionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ATTRIBUTION_COLUMNS} FROM referral_attribution ORDER BY created_at DESC, id DESC`,
      );
      return rows.map(mapAttribution);
    },
    async listAttributionsByReferrer(
      contactId: string,
    ): Promise<readonly ReferralAttributionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ATTRIBUTION_COLUMNS} FROM referral_attribution WHERE referrer_contact_id = ${contactId} ORDER BY created_at DESC, id DESC`,
      );
      return rows.map(mapAttribution);
    },
    async createReward(input: {
      id?: string;
      attributionId: string;
      side: ReferralRewardSide;
      points: number;
      state: ReferralRewardState;
      pointsEntryId: string | null;
      releaseAt: number | null;
      grantedAt: number | null;
      at: number;
    }): Promise<ReferralRewardRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO referral_reward (id, attribution_id, side, points, state, points_entry_id, release_at, granted_at, created_at, updated_at, revision) VALUES (${id}, ${input.attributionId}, ${input.side}, ${input.points}, ${input.state}, ${input.pointsEntryId}, ${input.releaseAt}, ${input.grantedAt}, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getReward(id);
      if (!created) throw new Error("Referral reward create failed");
      return created;
    },
    getReward,
    async listRewards(attributionId: string): Promise<readonly ReferralRewardRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${REWARD_COLUMNS} FROM referral_reward WHERE attribution_id = ${attributionId} ORDER BY side ASC, id ASC`,
      );
      return rows.map(mapReward);
    },
    async updateRewardGrant(input: {
      id: string;
      state: ReferralRewardState;
      pointsEntryId: string | null;
      grantedAt: number | null;
      at: number;
    }): Promise<ReferralRewardRecord | null> {
      await session.run(
        sql`UPDATE referral_reward SET state = ${input.state}, points_entry_id = ${input.pointsEntryId}, granted_at = ${input.grantedAt}, updated_at = ${input.at}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      return getReward(input.id);
    },
  };
}
