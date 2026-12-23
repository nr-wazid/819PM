import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  FunnelJourneyRecord,
  FunnelJourneyState,
  FunnelStepFactRecord,
  FunnelVersionRecord,
} from "./types";

export interface FunnelSession {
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
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}

const VERSION_COLUMNS = sql`id, key, version, steps, goal, inactivity_min, created_at`;
const JOURNEY_COLUMNS = sql`id, version_id, correlation, state, last_at, completed_at, abandoned_at, created_at, updated_at, revision`;
const FACT_COLUMNS = sql`id, journey_id, step_key, source_key, kind, entity_id, occurred_at, created_at`;
const JOURNEY_JOIN_COLUMNS = sql`j.id, j.version_id, j.correlation, j.state, j.last_at, j.completed_at, j.abandoned_at, j.created_at, j.updated_at, j.revision`;

function mapVersion(row: Record<string, unknown>): FunnelVersionRecord {
  return {
    id: String(row.id),
    key: String(row.key),
    version: toNumber(row.version, "version"),
    steps: toJson<Record<string, unknown>[]>(row.steps),
    goal: String(row.goal),
    inactivityMin: toNumber(row.inactivity_min, "inactivity_min"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapJourney(row: Record<string, unknown>): FunnelJourneyRecord {
  return {
    id: String(row.id),
    versionId: String(row.version_id),
    correlation: String(row.correlation),
    state: String(row.state) as FunnelJourneyState,
    lastAt: toNumber(row.last_at, "last_at"),
    completedAt: nullableNumber(row.completed_at, "completed_at"),
    abandonedAt: nullableNumber(row.abandoned_at, "abandoned_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapFact(row: Record<string, unknown>): FunnelStepFactRecord {
  return {
    id: String(row.id),
    journeyId: String(row.journey_id),
    stepKey: String(row.step_key),
    sourceKey: String(row.source_key),
    kind: String(row.kind),
    entityId: String(row.entity_id),
    occurredAt: toNumber(row.occurred_at, "occurred_at"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createFunnelOperations(dialect: DatabaseDialect, session: FunnelSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getVersion = async (id: string): Promise<FunnelVersionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${VERSION_COLUMNS} FROM funnel_version WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapVersion(rows[0]) : null;
  };
  const getJourney = async (id: string): Promise<FunnelJourneyRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${JOURNEY_COLUMNS} FROM funnel_journey WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapJourney(rows[0]) : null;
  };
  return {
    async createVersion(input: {
      key: string;
      steps: readonly Record<string, unknown>[];
      goal: string;
      inactivityMin: number;
      at: number;
    }): Promise<FunnelVersionRecord> {
      const maxRows = await session.all<Record<string, unknown>>(sql`
        SELECT COALESCE(MAX(version), 0) AS max_version FROM funnel_version WHERE key = ${input.key}
      `);
      const version = toNumber(maxRows[0]?.max_version ?? 0, "max_version") + 1;
      const id = newId();
      await session.run(sql`
        INSERT INTO funnel_version (id, key, version, steps, goal, inactivity_min, created_at)
        VALUES (${id}, ${input.key}, ${version}, ${jsonValue(dialect, input.steps)},
                ${input.goal}, ${input.inactivityMin}, ${input.at})
      `);
      const created = await getVersion(id);
      if (!created) throw new Error("Funnel version create failed");
      return created;
    },
    getVersion,
    async getVersionByKeyVersion(
      key: string,
      version: number,
    ): Promise<FunnelVersionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VERSION_COLUMNS} FROM funnel_version
        WHERE key = ${key} AND version = ${version}
        LIMIT 1
      `);
      return rows[0] ? mapVersion(rows[0]) : null;
    },
    async getLatestVersion(key: string): Promise<FunnelVersionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VERSION_COLUMNS} FROM funnel_version
        WHERE key = ${key}
        ORDER BY version DESC LIMIT 1
      `);
      return rows[0] ? mapVersion(rows[0]) : null;
    },
    async listAllVersions(): Promise<readonly FunnelVersionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VERSION_COLUMNS} FROM funnel_version
        ORDER BY key ASC, version DESC
      `);
      return rows.map(mapVersion);
    },
    async listVersionsByKey(key: string): Promise<readonly FunnelVersionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VERSION_COLUMNS} FROM funnel_version
        WHERE key = ${key}
        ORDER BY version DESC
      `);
      return rows.map(mapVersion);
    },
    async createJourney(input: {
      versionId: string;
      correlation: string;
      at: number;
    }): Promise<FunnelJourneyRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO funnel_journey (
          id, version_id, correlation, state, last_at, completed_at, abandoned_at,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.versionId}, ${input.correlation}, 'active', ${input.at},
          NULL, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getJourney(id);
      if (!created) throw new Error("Funnel journey create failed");
      return created;
    },
    getJourney,
    async getJourneyForUpdate(id: string): Promise<FunnelJourneyRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${JOURNEY_COLUMNS} FROM funnel_journey WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapJourney(rows[0]) : null;
    },
    async getJourneyByVersionCorrelation(
      versionId: string,
      correlation: string,
    ): Promise<FunnelJourneyRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${JOURNEY_COLUMNS} FROM funnel_journey
        WHERE version_id = ${versionId} AND correlation = ${correlation}
        LIMIT 1
      `);
      return rows[0] ? mapJourney(rows[0]) : null;
    },
    async getJourneyByKeyCorrelation(
      key: string,
      correlation: string,
    ): Promise<FunnelJourneyRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${JOURNEY_JOIN_COLUMNS} FROM funnel_journey j
        JOIN funnel_version v ON v.id = j.version_id
        WHERE v.key = ${key} AND j.correlation = ${correlation}
        ORDER BY j.created_at DESC, j.id DESC
        LIMIT 1
      `);
      return rows[0] ? mapJourney(rows[0]) : null;
    },
    async listJourneys(versionId?: string): Promise<readonly FunnelJourneyRecord[]> {
      const rows = versionId
        ? await session.all<Record<string, unknown>>(sql`
            SELECT ${JOURNEY_COLUMNS} FROM funnel_journey
            WHERE version_id = ${versionId}
            ORDER BY last_at DESC, id DESC
          `)
        : await session.all<Record<string, unknown>>(sql`
            SELECT ${JOURNEY_COLUMNS} FROM funnel_journey
            ORDER BY last_at DESC, id DESC
          `);
      return rows.map(mapJourney);
    },
    async updateJourney(input: {
      id: string;
      state: FunnelJourneyState;
      lastAt: number;
      completedAt: number | null;
      abandonedAt: number | null;
      at: number;
    }): Promise<FunnelJourneyRecord | null> {
      await session.run(sql`
        UPDATE funnel_journey
        SET state = ${input.state}, last_at = ${input.lastAt},
            completed_at = ${input.completedAt}, abandoned_at = ${input.abandonedAt},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getJourney(input.id);
    },
    async getStepFactBySourceKey(
      journeyId: string,
      sourceKey: string,
    ): Promise<FunnelStepFactRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FACT_COLUMNS} FROM funnel_step_fact
        WHERE journey_id = ${journeyId} AND source_key = ${sourceKey}
        LIMIT 1
      `);
      return rows[0] ? mapFact(rows[0]) : null;
    },
    async createStepFact(input: {
      journeyId: string;
      stepKey: string;
      sourceKey: string;
      kind: string;
      entityId: string;
      occurredAt: number;
      at: number;
    }): Promise<FunnelStepFactRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO funnel_step_fact (
          id, journey_id, step_key, source_key, kind, entity_id, occurred_at, created_at
        ) VALUES (
          ${id}, ${input.journeyId}, ${input.stepKey}, ${input.sourceKey},
          ${input.kind}, ${input.entityId}, ${input.occurredAt}, ${input.at}
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FACT_COLUMNS} FROM funnel_step_fact WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Funnel step fact create failed");
      return mapFact(rows[0]);
    },
    async listStepFacts(journeyId: string): Promise<readonly FunnelStepFactRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FACT_COLUMNS} FROM funnel_step_fact
        WHERE journey_id = ${journeyId}
        ORDER BY occurred_at ASC, id ASC
      `);
      return rows.map(mapFact);
    },
  };
}
