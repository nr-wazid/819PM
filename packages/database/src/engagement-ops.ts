import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  EngagementCreativeRecord,
  EngagementCreativeState,
  EngagementDisplayRecord,
  EngagementExposureRecord,
  EngagementPlacementKind,
  EngagementPlacementRecord,
  EngagementPlacementState,
} from "./types";

export interface EngagementSession {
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

const PLACEMENT_COLUMNS = sql`id, name, kind, slot, priority, group_key, state, created_at, updated_at, revision`;
const CREATIVE_COLUMNS = sql`id, placement_id, design_revision_id, name, content, trigger, audience, schedule, caps, action, state, created_at, updated_at, revision`;
const EXPOSURE_COLUMNS = sql`id, creative_id, scope_key, window_key, shown, last_shown_at, dismissed_at, created_at, updated_at, revision`;
const DISPLAY_COLUMNS = sql`id, creative_id, idempotency_key, exposure_id, at`;

function mapPlacement(row: Record<string, unknown>): EngagementPlacementRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    kind: String(row.kind) as EngagementPlacementKind,
    slot: String(row.slot),
    priority: toNumber(row.priority, "priority"),
    groupKey: String(row.group_key),
    state: String(row.state) as EngagementPlacementState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapCreative(row: Record<string, unknown>): EngagementCreativeRecord {
  const scheduleRaw = row.schedule;
  const schedule =
    scheduleRaw === null || scheduleRaw === undefined
      ? null
      : toJson<Record<string, unknown>>(scheduleRaw);
  return {
    id: String(row.id),
    placementId: String(row.placement_id),
    designRevisionId: nullableString(row.design_revision_id),
    name: String(row.name),
    content: toJson<Record<string, unknown>>(row.content),
    trigger: toJson<Record<string, unknown>>(row.trigger),
    audience: toJson<Record<string, unknown>>(row.audience),
    schedule,
    caps: toJson<Record<string, unknown>>(row.caps),
    action: toJson<Record<string, unknown>>(row.action),
    state: String(row.state) as EngagementCreativeState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapExposure(row: Record<string, unknown>): EngagementExposureRecord {
  return {
    id: String(row.id),
    creativeId: String(row.creative_id),
    scopeKey: String(row.scope_key),
    windowKey: String(row.window_key),
    shown: toNumber(row.shown, "shown"),
    lastShownAt: nullableNumber(row.last_shown_at, "last_shown_at"),
    dismissedAt: nullableNumber(row.dismissed_at, "dismissed_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapDisplay(row: Record<string, unknown>): EngagementDisplayRecord {
  return {
    id: String(row.id),
    creativeId: String(row.creative_id),
    idempotencyKey: String(row.idempotency_key),
    exposureId: String(row.exposure_id),
    at: toNumber(row.at, "at"),
  };
}

export function createEngagementOperations(dialect: DatabaseDialect, session: EngagementSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;

  const getPlacement = async (id: string): Promise<EngagementPlacementRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${PLACEMENT_COLUMNS} FROM engagement_placement WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapPlacement(rows[0]) : null;
  };
  const getCreative = async (id: string): Promise<EngagementCreativeRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${CREATIVE_COLUMNS} FROM engagement_creative WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapCreative(rows[0]) : null;
  };
  const getExposure = async (input: {
    creativeId: string;
    scopeKey: string;
    windowKey: string;
  }): Promise<EngagementExposureRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${EXPOSURE_COLUMNS} FROM engagement_exposure
      WHERE creative_id = ${input.creativeId}
        AND scope_key = ${input.scopeKey}
        AND window_key = ${input.windowKey}
      LIMIT 1
    `);
    return rows[0] ? mapExposure(rows[0]) : null;
  };

  return {
    async createPlacement(input: {
      id?: string;
      name: string;
      kind: EngagementPlacementKind;
      slot: string;
      priority: number;
      groupKey: string;
      state: EngagementPlacementState;
      at: number;
    }): Promise<EngagementPlacementRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO engagement_placement (
          id, name, kind, slot, priority, group_key, state, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.name}, ${input.kind}, ${input.slot}, ${input.priority},
          ${input.groupKey}, ${input.state}, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getPlacement(id);
      if (!created) throw new Error("Engagement placement create failed");
      return created;
    },
    getPlacement,
    async getPlacementForUpdate(id: string): Promise<EngagementPlacementRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PLACEMENT_COLUMNS} FROM engagement_placement WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapPlacement(rows[0]) : null;
    },
    async listPlacements(): Promise<readonly EngagementPlacementRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PLACEMENT_COLUMNS} FROM engagement_placement
        ORDER BY priority DESC, id ASC
      `);
      return rows.map(mapPlacement);
    },
    async updatePlacement(input: {
      id: string;
      name: string;
      kind: EngagementPlacementKind;
      slot: string;
      priority: number;
      groupKey: string;
      at: number;
    }): Promise<EngagementPlacementRecord | null> {
      await session.run(sql`
        UPDATE engagement_placement
        SET name = ${input.name}, kind = ${input.kind}, slot = ${input.slot},
            priority = ${input.priority}, group_key = ${input.groupKey},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getPlacement(input.id);
    },
    async setPlacementState(input: {
      id: string;
      state: EngagementPlacementState;
      at: number;
    }): Promise<EngagementPlacementRecord | null> {
      await session.run(sql`
        UPDATE engagement_placement
        SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getPlacement(input.id);
    },
    async createCreative(input: {
      id?: string;
      placementId: string;
      designRevisionId: string | null;
      name: string;
      content: Record<string, unknown>;
      trigger: Record<string, unknown>;
      audience: Record<string, unknown>;
      schedule: Record<string, unknown> | null;
      caps: Record<string, unknown>;
      action: Record<string, unknown>;
      state: EngagementCreativeState;
      at: number;
    }): Promise<EngagementCreativeRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO engagement_creative (
          id, placement_id, design_revision_id, name, content, trigger, audience,
          schedule, caps, action, state, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.placementId}, ${input.designRevisionId}, ${input.name},
          ${jsonValue(dialect, input.content)}, ${jsonValue(dialect, input.trigger)},
          ${jsonValue(dialect, input.audience)},
          ${input.schedule === null ? null : jsonValue(dialect, input.schedule)},
          ${jsonValue(dialect, input.caps)}, ${jsonValue(dialect, input.action)},
          ${input.state}, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getCreative(id);
      if (!created) throw new Error("Engagement creative create failed");
      return created;
    },
    getCreative,
    async getCreativeForUpdate(id: string): Promise<EngagementCreativeRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CREATIVE_COLUMNS} FROM engagement_creative WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapCreative(rows[0]) : null;
    },
    async listCreatives(): Promise<readonly EngagementCreativeRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CREATIVE_COLUMNS} FROM engagement_creative
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapCreative);
    },
    async listCreativesForPlacement(
      placementId: string,
    ): Promise<readonly EngagementCreativeRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CREATIVE_COLUMNS} FROM engagement_creative
        WHERE placement_id = ${placementId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapCreative);
    },
    async updateCreativeConfig(input: {
      id: string;
      designRevisionId: string | null;
      name: string;
      content: Record<string, unknown>;
      trigger: Record<string, unknown>;
      audience: Record<string, unknown>;
      caps: Record<string, unknown>;
      action: Record<string, unknown>;
      at: number;
    }): Promise<EngagementCreativeRecord | null> {
      await session.run(sql`
        UPDATE engagement_creative
        SET design_revision_id = ${input.designRevisionId}, name = ${input.name},
            content = ${jsonValue(dialect, input.content)},
            trigger = ${jsonValue(dialect, input.trigger)},
            audience = ${jsonValue(dialect, input.audience)},
            caps = ${jsonValue(dialect, input.caps)},
            action = ${jsonValue(dialect, input.action)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getCreative(input.id);
    },
    async scheduleCreative(input: {
      id: string;
      schedule: Record<string, unknown>;
      at: number;
    }): Promise<EngagementCreativeRecord | null> {
      await session.run(sql`
        UPDATE engagement_creative
        SET schedule = ${jsonValue(dialect, input.schedule)}, state = 'scheduled',
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getCreative(input.id);
    },
    async setCreativeState(input: {
      id: string;
      state: EngagementCreativeState;
      at: number;
    }): Promise<EngagementCreativeRecord | null> {
      await session.run(sql`
        UPDATE engagement_creative
        SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getCreative(input.id);
    },
    getExposure,
    async getExposureById(id: string): Promise<EngagementExposureRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXPOSURE_COLUMNS} FROM engagement_exposure WHERE id = ${id} LIMIT 1
      `);
      return rows[0] ? mapExposure(rows[0]) : null;
    },
    async getExposureForUpdate(input: {
      creativeId: string;
      scopeKey: string;
      windowKey: string;
    }): Promise<EngagementExposureRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXPOSURE_COLUMNS} FROM engagement_exposure
        WHERE creative_id = ${input.creativeId}
          AND scope_key = ${input.scopeKey}
          AND window_key = ${input.windowKey}
        LIMIT 1${lockClause}
      `);
      return rows[0] ? mapExposure(rows[0]) : null;
    },
    async listExposuresForCreativeScope(
      creativeId: string,
      scopeKey: string,
    ): Promise<readonly EngagementExposureRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXPOSURE_COLUMNS} FROM engagement_exposure
        WHERE creative_id = ${creativeId} AND scope_key = ${scopeKey}
        ORDER BY updated_at DESC, id DESC
      `);
      return rows.map(mapExposure);
    },
    async listExposuresForCreative(
      creativeId: string,
    ): Promise<readonly EngagementExposureRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXPOSURE_COLUMNS} FROM engagement_exposure
        WHERE creative_id = ${creativeId}
        ORDER BY updated_at DESC, id DESC
      `);
      return rows.map(mapExposure);
    },
    async createExposure(input: {
      id?: string;
      creativeId: string;
      scopeKey: string;
      windowKey: string;
      at: number;
    }): Promise<EngagementExposureRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO engagement_exposure (
          id, creative_id, scope_key, window_key, shown, last_shown_at, dismissed_at,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.creativeId}, ${input.scopeKey}, ${input.windowKey},
          0, NULL, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getExposure({
        creativeId: input.creativeId,
        scopeKey: input.scopeKey,
        windowKey: input.windowKey,
      });
      if (!created) throw new Error("Engagement exposure create failed");
      return created;
    },
    async reserveExposureShown(input: {
      id: string;
      at: number;
    }): Promise<EngagementExposureRecord | null> {
      await session.run(sql`
        UPDATE engagement_exposure
        SET shown = shown + 1, last_shown_at = ${input.at},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXPOSURE_COLUMNS} FROM engagement_exposure WHERE id = ${input.id} LIMIT 1
      `);
      return rows[0] ? mapExposure(rows[0]) : null;
    },
    async dismissExposure(input: {
      id: string;
      at: number;
    }): Promise<EngagementExposureRecord | null> {
      await session.run(sql`
        UPDATE engagement_exposure
        SET dismissed_at = ${input.at}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXPOSURE_COLUMNS} FROM engagement_exposure WHERE id = ${input.id} LIMIT 1
      `);
      return rows[0] ? mapExposure(rows[0]) : null;
    },
    async getDisplay(input: {
      creativeId: string;
      idempotencyKey: string;
    }): Promise<EngagementDisplayRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${DISPLAY_COLUMNS} FROM engagement_display
        WHERE creative_id = ${input.creativeId}
          AND idempotency_key = ${input.idempotencyKey}
        LIMIT 1
      `);
      return rows[0] ? mapDisplay(rows[0]) : null;
    },
    async createDisplay(input: {
      id?: string;
      creativeId: string;
      idempotencyKey: string;
      exposureId: string;
      at: number;
    }): Promise<EngagementDisplayRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO engagement_display (id, creative_id, idempotency_key, exposure_id, at)
        VALUES (${id}, ${input.creativeId}, ${input.idempotencyKey}, ${input.exposureId}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${DISPLAY_COLUMNS} FROM engagement_display WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Engagement display create failed");
      return mapDisplay(rows[0]);
    },
  };
}
