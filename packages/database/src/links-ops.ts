import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  ShortLinkQrRecord,
  ShortLinkRecord,
  ShortLinkTouchRecord,
  ShortLinkUtmPresetRecord,
} from "./types";

export interface LinkSession {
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
function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}
function mapLink(row: Record<string, unknown>): ShortLinkRecord {
  const rawUtm = toJson<unknown>(row.utm);
  const utm =
    rawUtm !== null && typeof rawUtm === "object" && !Array.isArray(rawUtm)
      ? (rawUtm as Record<string, string>)
      : {};
  return {
    id: String(row.id),
    slug: String(row.slug),
    domain: row.domain === null || row.domain === undefined ? null : String(row.domain),
    target: String(row.target),
    utm,
    expiresAt: nullableNumber(row.expires_at, "expires_at"),
    enabled: Boolean(row.enabled),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapUtmPreset(row: Record<string, unknown>): ShortLinkUtmPresetRecord {
  const rawUtm = toJson<unknown>(row.utm);
  const utm =
    rawUtm !== null && typeof rawUtm === "object" && !Array.isArray(rawUtm)
      ? (rawUtm as Record<string, string>)
      : {};
  return {
    id: String(row.id),
    label: String(row.label),
    utm,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapQr(row: Record<string, unknown>): ShortLinkQrRecord {
  return {
    id: String(row.id),
    linkId: String(row.link_id),
    format: String(row.format) as "svg",
    version: toNumber(row.version, "version"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapTouch(row: Record<string, unknown>): ShortLinkTouchRecord {
  return {
    id: String(row.id),
    linkId: String(row.link_id),
    visitKey: String(row.visit_key),
    occurredAt: toNumber(row.occurred_at, "occurred_at"),
    sourceKey: String(row.source_key),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

const LINK_COLUMNS = sql`id, slug, domain, target, utm, expires_at, enabled, created_at, updated_at, revision`;
const PRESET_COLUMNS = sql`id, label, utm, created_at, updated_at, revision`;
const QR_COLUMNS = sql`id, link_id, format, version, created_at, updated_at`;
const TOUCH_COLUMNS = sql`id, link_id, visit_key, occurred_at, source_key, created_at`;

export function createLinkOperations(dialect: DatabaseDialect, session: LinkSession) {
  const getLink = async (id: string): Promise<ShortLinkRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${LINK_COLUMNS} FROM short_link WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapLink(rows[0]) : null;
  };
  const getUtmPreset = async (id: string): Promise<ShortLinkUtmPresetRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${PRESET_COLUMNS} FROM short_link_utm_preset WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapUtmPreset(rows[0]) : null;
  };
  const getQr = async (linkId: string, format: "svg"): Promise<ShortLinkQrRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${QR_COLUMNS} FROM short_link_qr
      WHERE link_id = ${linkId} AND format = ${format}
      LIMIT 1
    `);
    return rows[0] ? mapQr(rows[0]) : null;
  };
  const getTouchBySourceKey = async (sourceKey: string): Promise<ShortLinkTouchRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${TOUCH_COLUMNS} FROM short_link_touch WHERE source_key = ${sourceKey} LIMIT 1
    `);
    return rows[0] ? mapTouch(rows[0]) : null;
  };

  return {
    async createLink(input: {
      slug: string;
      domain: string | null;
      target: string;
      utm: Record<string, string>;
      expiresAt: number | null;
      enabled: boolean;
      at: number;
    }): Promise<ShortLinkRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO short_link (
          id, slug, domain, target, utm, expires_at, enabled, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.slug}, ${input.domain}, ${input.target}, ${jsonValue(dialect, input.utm)},
          ${input.expiresAt}, ${boolValue(dialect, input.enabled)}, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getLink(id);
      if (!created) throw new Error("Short link create failed");
      return created;
    },
    async createQr(input: {
      linkId: string;
      format: "svg";
      version: number;
      at: number;
    }): Promise<ShortLinkQrRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO short_link_qr (id, link_id, format, version, created_at, updated_at)
        VALUES (${id}, ${input.linkId}, ${input.format}, ${input.version}, ${input.at}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${QR_COLUMNS} FROM short_link_qr WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Short link QR create failed");
      return mapQr(rows[0]);
    },
    getLink,
    async getLinkForUpdate(id: string): Promise<ShortLinkRecord | null> {
      const lock = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LINK_COLUMNS} FROM short_link WHERE id = ${id} LIMIT 1${lock}
      `);
      return rows[0] ? mapLink(rows[0]) : null;
    },
    async getLinkBySlug(slug: string): Promise<ShortLinkRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LINK_COLUMNS} FROM short_link WHERE slug = ${slug} LIMIT 1
      `);
      return rows[0] ? mapLink(rows[0]) : null;
    },
    async listLinks(): Promise<readonly ShortLinkRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LINK_COLUMNS} FROM short_link ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapLink);
    },
    async updateLink(input: {
      id: string;
      domain?: string | null;
      target?: string;
      utm?: Record<string, string>;
      expiresAt?: number | null;
      enabled?: boolean;
      at: number;
    }): Promise<ShortLinkRecord | null> {
      const existing = await getLink(input.id);
      if (!existing) return null;
      const domain = Object.hasOwn(input, "domain") ? (input.domain ?? null) : existing.domain;
      const target = input.target ?? existing.target;
      const utm = input.utm ?? existing.utm;
      const expiresAt = Object.hasOwn(input, "expiresAt")
        ? (input.expiresAt ?? null)
        : existing.expiresAt;
      const enabled = input.enabled ?? existing.enabled;
      await session.run(sql`
        UPDATE short_link
        SET domain = ${domain}, target = ${target}, utm = ${jsonValue(dialect, utm)},
            expires_at = ${expiresAt}, enabled = ${boolValue(dialect, enabled)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getLink(input.id);
    },
    getQr,
    async listQr(linkId: string): Promise<readonly ShortLinkQrRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${QR_COLUMNS} FROM short_link_qr
        WHERE link_id = ${linkId}
        ORDER BY format ASC, version ASC
      `);
      return rows.map(mapQr);
    },
    async getOrCreateQr(input: {
      linkId: string;
      format: "svg";
      at: number;
    }): Promise<ShortLinkQrRecord> {
      const existing = await getQr(input.linkId, input.format);
      if (existing) return existing;
      const id = newId();
      await session.run(sql`
        INSERT INTO short_link_qr (id, link_id, format, version, created_at, updated_at)
        VALUES (${id}, ${input.linkId}, ${input.format}, 1, ${input.at}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${QR_COLUMNS} FROM short_link_qr
        WHERE link_id = ${input.linkId} AND format = ${input.format}
        LIMIT 1
      `);
      if (!rows[0]) throw new Error("Short link QR ensure failed");
      return mapQr(rows[0]);
    },
    async createTouchIfAbsent(input: {
      linkId: string;
      visitKey: string;
      occurredAt: number;
      sourceKey: string;
      createdAt: number;
    }): Promise<{ readonly touch: ShortLinkTouchRecord; readonly created: boolean }> {
      const id = newId();
      if (dialect === "postgres") {
        await session.run(sql`
          INSERT INTO short_link_touch (
            id, link_id, visit_key, occurred_at, source_key, created_at
          ) VALUES (
            ${id}, ${input.linkId}, ${input.visitKey}, ${input.occurredAt},
            ${input.sourceKey}, ${input.createdAt}
          ) ON CONFLICT (source_key) DO NOTHING
        `);
      } else {
        await session.run(sql`
          INSERT OR IGNORE INTO short_link_touch (
            id, link_id, visit_key, occurred_at, source_key, created_at
          ) VALUES (
            ${id}, ${input.linkId}, ${input.visitKey}, ${input.occurredAt},
            ${input.sourceKey}, ${input.createdAt}
          )
        `);
      }
      const touch = await getTouchBySourceKey(input.sourceKey);
      if (!touch) throw new Error("Short link touch insert failed");
      return { touch, created: touch.id === id };
    },
    getTouchBySourceKey,
    async listTouches(linkId: string): Promise<readonly ShortLinkTouchRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TOUCH_COLUMNS} FROM short_link_touch
        WHERE link_id = ${linkId}
        ORDER BY occurred_at ASC, id ASC
      `);
      return rows.map(mapTouch);
    },
    async countTouches(linkId: string): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM short_link_touch WHERE link_id = ${linkId}
      `);
      return toNumber(rows[0]?.count ?? 0, "count");
    },
    async listUtmPresets(): Promise<readonly ShortLinkUtmPresetRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PRESET_COLUMNS} FROM short_link_utm_preset ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapUtmPreset);
    },
    getUtmPreset,
    async createUtmPreset(input: {
      label: string;
      utm: Record<string, string>;
      at: number;
    }): Promise<ShortLinkUtmPresetRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO short_link_utm_preset (id, label, utm, created_at, updated_at, revision)
        VALUES (${id}, ${input.label}, ${jsonValue(dialect, input.utm)}, ${input.at}, ${input.at}, 1)
      `);
      const created = await getUtmPreset(id);
      if (!created) throw new Error("Short link UTM preset create failed");
      return created;
    },
    async updateUtmPreset(input: {
      id: string;
      label?: string;
      utm?: Record<string, string>;
      at: number;
    }): Promise<ShortLinkUtmPresetRecord | null> {
      const existing = await getUtmPreset(input.id);
      if (!existing) return null;
      const label = input.label ?? existing.label;
      const utm = input.utm ?? existing.utm;
      await session.run(sql`
        UPDATE short_link_utm_preset
        SET label = ${label}, utm = ${jsonValue(dialect, utm)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getUtmPreset(input.id);
    },
    async deleteUtmPreset(id: string): Promise<boolean> {
      const existing = await getUtmPreset(id);
      if (!existing) return false;
      await session.run(sql`DELETE FROM short_link_utm_preset WHERE id = ${id}`);
      return true;
    },
  };
}
