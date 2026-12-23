import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  LoyaltyAccountRecord,
  LoyaltyConsumptionRecord,
  LoyaltyPointsKind,
  LoyaltyPointsRecord,
  LoyaltyProgramRecord,
  LoyaltyRewardRecord,
} from "./types";

export interface LoyaltySession {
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

const PROGRAM_COLUMNS = sql`id, version, earn_rules, expiry, active, created_at, updated_at, revision`;
const REWARD_COLUMNS = sql`id, program_id, cost, benefit, created_at, updated_at, revision`;
const POINTS_COLUMNS = sql`id, contact_id, program_id, change, kind, source_key, expires_at, reverses_id, reward_id, reason, at, created_at`;
const CONSUMPTION_COLUMNS = sql`id, redeem_entry_id, earn_entry_id, points, created_at`;

function mapProgram(row: Record<string, unknown>): LoyaltyProgramRecord {
  return {
    id: String(row.id),
    version: toNumber(row.version, "version"),
    earnRules: toJson<Record<string, unknown>>(row.earn_rules),
    expiry: toJson<Record<string, unknown>>(row.expiry),
    active: Boolean(row.active),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapReward(row: Record<string, unknown>): LoyaltyRewardRecord {
  return {
    id: String(row.id),
    programId: String(row.program_id),
    cost: toNumber(row.cost, "cost"),
    benefit: toJson<Record<string, unknown>>(row.benefit),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapPoints(row: Record<string, unknown>): LoyaltyPointsRecord {
  return {
    id: String(row.id),
    contactId: String(row.contact_id),
    programId: String(row.program_id),
    change: toNumber(row.change, "change"),
    kind: String(row.kind) as LoyaltyPointsKind,
    sourceKey: String(row.source_key),
    expiresAt: nullableNumber(row.expires_at, "expires_at"),
    reversesId: nullableString(row.reverses_id),
    rewardId: nullableString(row.reward_id),
    reason: nullableString(row.reason),
    at: toNumber(row.at, "at"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapConsumption(row: Record<string, unknown>): LoyaltyConsumptionRecord {
  return {
    id: String(row.id),
    redeemEntryId: String(row.redeem_entry_id),
    earnEntryId: String(row.earn_entry_id),
    points: toNumber(row.points, "points"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createLoyaltyOperations(dialect: DatabaseDialect, session: LoyaltySession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getProgram = async (id: string): Promise<LoyaltyProgramRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${PROGRAM_COLUMNS} FROM loyalty_program WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapProgram(rows[0]) : null;
  };
  return {
    getProgram,
    async getProgramForUpdate(id: string): Promise<LoyaltyProgramRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PROGRAM_COLUMNS} FROM loyalty_program WHERE id = ${id} LIMIT 1${lockClause}`,
      );
      return rows[0] ? mapProgram(rows[0]) : null;
    },
    async getProgramByVersion(version: number): Promise<LoyaltyProgramRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PROGRAM_COLUMNS} FROM loyalty_program WHERE version = ${version} LIMIT 1`,
      );
      return rows[0] ? mapProgram(rows[0]) : null;
    },
    async listPrograms(): Promise<readonly LoyaltyProgramRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PROGRAM_COLUMNS} FROM loyalty_program ORDER BY version DESC, id DESC`,
      );
      return rows.map(mapProgram);
    },
    async getActiveProgram(): Promise<LoyaltyProgramRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PROGRAM_COLUMNS} FROM loyalty_program WHERE active = ${booleanValue(dialect, true)} ORDER BY version DESC, id DESC LIMIT 1`,
      );
      return rows[0] ? mapProgram(rows[0]) : null;
    },
    async createProgram(input: {
      id?: string;
      version: number;
      earnRules: Record<string, unknown>;
      expiry: Record<string, unknown>;
      active?: boolean;
      at: number;
    }): Promise<LoyaltyProgramRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO loyalty_program (id, version, earn_rules, expiry, active, created_at, updated_at, revision) VALUES (${id}, ${input.version}, ${jsonValue(dialect, input.earnRules)}, ${jsonValue(dialect, input.expiry)}, ${booleanValue(dialect, input.active ?? false)}, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getProgram(id);
      if (!created) throw new Error("Loyalty program create failed");
      return created;
    },
    async updateProgramActive(input: {
      id: string;
      active: boolean;
      at: number;
    }): Promise<LoyaltyProgramRecord | null> {
      await session.run(
        sql`UPDATE loyalty_program SET active = ${booleanValue(dialect, input.active)}, updated_at = ${input.at}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      return getProgram(input.id);
    },
    async deactivateOtherPrograms(input: { exceptId: string; at: number }): Promise<void> {
      await session.run(
        sql`UPDATE loyalty_program SET active = ${booleanValue(dialect, false)}, updated_at = ${input.at}, revision = revision + 1 WHERE active = ${booleanValue(dialect, true)} AND id <> ${input.exceptId}`,
      );
    },
    async getReward(id: string): Promise<LoyaltyRewardRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${REWARD_COLUMNS} FROM loyalty_reward WHERE id = ${id} LIMIT 1`,
      );
      return rows[0] ? mapReward(rows[0]) : null;
    },
    async listRewards(programId?: string): Promise<readonly LoyaltyRewardRecord[]> {
      const rows = programId
        ? await session.all<Record<string, unknown>>(
            sql`SELECT ${REWARD_COLUMNS} FROM loyalty_reward WHERE program_id = ${programId} ORDER BY cost ASC, created_at ASC, id ASC`,
          )
        : await session.all<Record<string, unknown>>(
            sql`SELECT ${REWARD_COLUMNS} FROM loyalty_reward ORDER BY cost ASC, created_at ASC, id ASC`,
          );
      return rows.map(mapReward);
    },
    async createReward(input: {
      id?: string;
      programId: string;
      cost: number;
      benefit: Record<string, unknown>;
      at: number;
    }): Promise<LoyaltyRewardRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO loyalty_reward (id, program_id, cost, benefit, created_at, updated_at, revision) VALUES (${id}, ${input.programId}, ${input.cost}, ${jsonValue(dialect, input.benefit)}, ${input.at}, ${input.at}, 1)`,
      );
      const reward = await session.all<Record<string, unknown>>(
        sql`SELECT ${REWARD_COLUMNS} FROM loyalty_reward WHERE id = ${id} LIMIT 1`,
      );
      if (!reward[0]) throw new Error("Loyalty reward create failed");
      return mapReward(reward[0]);
    },
    async ensureAccount(contactId: string, at: number): Promise<void> {
      if (dialect === "postgres") {
        await session.run(
          sql`INSERT INTO loyalty_account (contact_id, created_at, updated_at) VALUES (${contactId}, ${at}, ${at}) ON CONFLICT (contact_id) DO NOTHING`,
        );
      } else {
        await session.run(
          sql`INSERT OR IGNORE INTO loyalty_account (contact_id, created_at, updated_at) VALUES (${contactId}, ${at}, ${at})`,
        );
      }
    },
    async lockAccount(contactId: string): Promise<LoyaltyAccountRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT contact_id, created_at, updated_at FROM loyalty_account WHERE contact_id = ${contactId} LIMIT 1${lockClause}`,
      );
      const row = rows[0];
      return row
        ? {
            contactId: String(row.contact_id),
            createdAt: toNumber(row.created_at, "created_at"),
            updatedAt: toNumber(row.updated_at, "updated_at"),
          }
        : null;
    },
    async listPoints(contactId: string): Promise<readonly LoyaltyPointsRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${POINTS_COLUMNS} FROM loyalty_points WHERE contact_id = ${contactId} ORDER BY at ASC, created_at ASC, id ASC`,
      );
      return rows.map(mapPoints);
    },
    async getPointsBySourceKey(sourceKey: string): Promise<LoyaltyPointsRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${POINTS_COLUMNS} FROM loyalty_points WHERE source_key = ${sourceKey} LIMIT 1`,
      );
      return rows[0] ? mapPoints(rows[0]) : null;
    },
    async getPointsById(id: string): Promise<LoyaltyPointsRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${POINTS_COLUMNS} FROM loyalty_points WHERE id = ${id} LIMIT 1`,
      );
      return rows[0] ? mapPoints(rows[0]) : null;
    },
    async createPoints(input: {
      id?: string;
      contactId: string;
      programId: string;
      change: number;
      kind: LoyaltyPointsKind;
      sourceKey: string;
      expiresAt: number | null;
      reversesId: string | null;
      rewardId: string | null;
      reason: string | null;
      at: number;
    }): Promise<LoyaltyPointsRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO loyalty_points (id, contact_id, program_id, change, kind, source_key, expires_at, reverses_id, reward_id, reason, at, created_at) VALUES (${id}, ${input.contactId}, ${input.programId}, ${input.change}, ${input.kind}, ${input.sourceKey}, ${input.expiresAt}, ${input.reversesId}, ${input.rewardId}, ${input.reason}, ${input.at}, ${input.at})`,
      );
      const created = await session.all<Record<string, unknown>>(
        sql`SELECT ${POINTS_COLUMNS} FROM loyalty_points WHERE id = ${id} LIMIT 1`,
      );
      if (!created[0]) throw new Error("Loyalty points create failed");
      return mapPoints(created[0]);
    },
    async getConsumedPointsByEarnEntry(contactId: string): Promise<ReadonlyMap<string, number>> {
      const rows = await session.all<{ earn_entry_id: string; consumed: unknown }>(
        sql`SELECT c.earn_entry_id AS earn_entry_id, COALESCE(SUM(c.points), 0) AS consumed FROM loyalty_points_consumption c INNER JOIN loyalty_points e ON e.id = c.earn_entry_id WHERE e.contact_id = ${contactId} GROUP BY c.earn_entry_id`,
      );
      return new Map(
        rows.map((row) => [String(row.earn_entry_id), toNumber(row.consumed, "consumed")]),
      );
    },
    async createConsumption(input: {
      id?: string;
      redeemEntryId: string;
      earnEntryId: string;
      points: number;
      at: number;
    }): Promise<LoyaltyConsumptionRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO loyalty_points_consumption (id, redeem_entry_id, earn_entry_id, points, created_at) VALUES (${id}, ${input.redeemEntryId}, ${input.earnEntryId}, ${input.points}, ${input.at})`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${CONSUMPTION_COLUMNS} FROM loyalty_points_consumption WHERE id = ${id} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Loyalty consumption create failed");
      return mapConsumption(rows[0]);
    },
  };
}
