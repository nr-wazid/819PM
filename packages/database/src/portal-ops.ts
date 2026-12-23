import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  PortalAccessGrantRecord,
  PortalLinkRecord,
  PortalProfileCorrectionRecord,
  PortalProfileCorrectionState,
} from "./types";

export interface PortalSession {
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

const LINK_COLUMNS = sql`id, user_id, contact_id, verified_at, revoked_at, created_at, updated_at, revision`;
const GRANT_COLUMNS = sql`id, subject, resource_key, actions, token_hash, expires_at, used_at, revoked_at, created_at, updated_at, revision`;
const CORRECTION_COLUMNS = sql`id, link_id, contact_id, user_id, changes, token_hash, state, expires_at, verified_at, applied_at, created_at, updated_at, revision`;

function mapLink(row: Record<string, unknown>): PortalLinkRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    contactId: String(row.contact_id),
    verifiedAt: toNumber(row.verified_at, "verified_at"),
    revokedAt: nullableNumber(row.revoked_at, "revoked_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapCorrection(row: Record<string, unknown>): PortalProfileCorrectionRecord {
  const changes = toJson<unknown>(row.changes);
  if (changes === null || typeof changes !== "object" || Array.isArray(changes)) {
    throw new Error("Portal profile correction changes are invalid");
  }
  const normalizedChanges: Record<string, string> = {};
  for (const [key, value] of Object.entries(changes as Record<string, unknown>)) {
    if (typeof value === "string") normalizedChanges[key] = value;
  }
  return {
    id: String(row.id),
    linkId: String(row.link_id),
    contactId: String(row.contact_id),
    userId: String(row.user_id),
    changes: normalizedChanges,
    tokenHash: String(row.token_hash),
    state: String(row.state) as PortalProfileCorrectionState,
    expiresAt: toNumber(row.expires_at, "expires_at"),
    verifiedAt: nullableNumber(row.verified_at, "verified_at"),
    appliedAt: nullableNumber(row.applied_at, "applied_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapGrant(row: Record<string, unknown>): PortalAccessGrantRecord {
  const actions = toJson<unknown>(row.actions);
  if (!Array.isArray(actions) || actions.some((action) => typeof action !== "string")) {
    throw new Error("Portal access grant actions are invalid");
  }
  return {
    id: String(row.id),
    subject: String(row.subject),
    resourceKey: String(row.resource_key),
    actions: actions as string[],
    tokenHash: String(row.token_hash),
    expiresAt: toNumber(row.expires_at, "expires_at"),
    usedAt: nullableNumber(row.used_at, "used_at"),
    revokedAt: nullableNumber(row.revoked_at, "revoked_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

export function createPortalOperations(dialect: DatabaseDialect, session: PortalSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getLink = async (id: string): Promise<PortalLinkRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${LINK_COLUMNS} FROM portal_link WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapLink(rows[0]) : null;
  };
  const getGrant = async (id: string): Promise<PortalAccessGrantRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${GRANT_COLUMNS} FROM portal_access_grant WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapGrant(rows[0]) : null;
  };
  const getProfileCorrection = async (
    id: string,
  ): Promise<PortalProfileCorrectionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${CORRECTION_COLUMNS} FROM portal_profile_correction WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapCorrection(rows[0]) : null;
  };
  const getGrantByTokenHash = async (
    tokenHash: string,
  ): Promise<PortalAccessGrantRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${GRANT_COLUMNS} FROM portal_access_grant WHERE token_hash = ${tokenHash} LIMIT 1
    `);
    return rows[0] ? mapGrant(rows[0]) : null;
  };

  return {
    async createLink(input: {
      id?: string;
      userId: string;
      contactId: string;
      verifiedAt: number;
      at: number;
    }): Promise<PortalLinkRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO portal_link (
          id, user_id, contact_id, verified_at, revoked_at, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.userId}, ${input.contactId}, ${input.verifiedAt}, NULL,
          ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getLink(id);
      if (!created) throw new Error("Portal link create failed");
      return created;
    },

    getLink,

    async getLinkForPair(userId: string, contactId: string): Promise<PortalLinkRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LINK_COLUMNS} FROM portal_link
        WHERE user_id = ${userId} AND contact_id = ${contactId}
        LIMIT 1
      `);
      return rows[0] ? mapLink(rows[0]) : null;
    },

    async updateLink(input: {
      id: string;
      verifiedAt?: number;
      revokedAt?: number | null;
      at: number;
    }): Promise<PortalLinkRecord | null> {
      const existing = await getLink(input.id);
      if (!existing) return null;
      const verifiedAt = input.verifiedAt ?? existing.verifiedAt;
      const revokedAt = Object.hasOwn(input, "revokedAt")
        ? (input.revokedAt ?? null)
        : existing.revokedAt;
      await session.run(sql`
        UPDATE portal_link
        SET verified_at = ${verifiedAt}, revoked_at = ${revokedAt}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getLink(input.id);
    },

    async listLinksForUser(userId: string): Promise<readonly PortalLinkRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LINK_COLUMNS} FROM portal_link
        WHERE user_id = ${userId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapLink);
    },

    async revokeLinksForContact(
      contactId: string,
      keepUserId: string | null,
      at: number,
    ): Promise<number> {
      const conditions: SQL[] = [sql`contact_id = ${contactId}`, sql`revoked_at IS NULL`];
      if (keepUserId !== null) conditions.push(sql`user_id != ${keepUserId}`);
      const where = sql`${sql.join(conditions, sql` AND `)}`;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM portal_link WHERE ${where}
      `);
      const count = toNumber(rows[0]?.count ?? 0, "count");
      if (count > 0) {
        await session.run(sql`
          UPDATE portal_link
          SET revoked_at = ${at}, updated_at = ${at}, revision = revision + 1
          WHERE ${where}
        `);
      }
      return count;
    },

    async createGrant(input: {
      id?: string;
      subject: string;
      resourceKey: string;
      actions: readonly string[];
      tokenHash: string;
      expiresAt: number;
      at: number;
    }): Promise<PortalAccessGrantRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO portal_access_grant (
          id, subject, resource_key, actions, token_hash, expires_at, used_at, revoked_at,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.subject}, ${input.resourceKey}, ${jsonValue(dialect, input.actions)},
          ${input.tokenHash}, ${input.expiresAt}, NULL, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getGrant(id);
      if (!created) throw new Error("Portal access grant create failed");
      return created;
    },

    getGrant,

    getGrantByTokenHash,

    async getGrantByTokenHashForUpdate(tokenHash: string): Promise<PortalAccessGrantRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${GRANT_COLUMNS} FROM portal_access_grant
        WHERE token_hash = ${tokenHash}
        LIMIT 1${lockClause}
      `);
      return rows[0] ? mapGrant(rows[0]) : null;
    },

    async updateGrant(input: {
      id: string;
      usedAt?: number | null;
      revokedAt?: number | null;
      at: number;
    }): Promise<PortalAccessGrantRecord | null> {
      const existing = await getGrant(input.id);
      if (!existing) return null;
      const usedAt = Object.hasOwn(input, "usedAt") ? (input.usedAt ?? null) : existing.usedAt;
      const revokedAt = Object.hasOwn(input, "revokedAt")
        ? (input.revokedAt ?? null)
        : existing.revokedAt;
      await session.run(sql`
        UPDATE portal_access_grant
        SET used_at = ${usedAt}, revoked_at = ${revokedAt}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getGrant(input.id);
    },

    async revokeActiveGrantsForContact(contactId: string, at: number): Promise<number> {
      const subject = `contact:${contactId}`;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM portal_access_grant
        WHERE subject = ${subject} AND used_at IS NULL AND revoked_at IS NULL
      `);
      const count = toNumber(rows[0]?.count ?? 0, "count");
      if (count > 0) {
        await session.run(sql`
          UPDATE portal_access_grant
          SET revoked_at = ${at}, updated_at = ${at}, revision = revision + 1
          WHERE subject = ${subject} AND used_at IS NULL AND revoked_at IS NULL
        `);
      }
      return count;
    },

    async createProfileCorrection(input: {
      id?: string;
      linkId: string;
      contactId: string;
      userId: string;
      changes: Record<string, string>;
      tokenHash: string;
      expiresAt: number;
      at: number;
    }): Promise<PortalProfileCorrectionRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO portal_profile_correction (
          id, link_id, contact_id, user_id, changes, token_hash, state, expires_at,
          verified_at, applied_at, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.linkId}, ${input.contactId}, ${input.userId},
          ${jsonValue(dialect, input.changes)}, ${input.tokenHash}, 'pending',
          ${input.expiresAt}, NULL, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getProfileCorrection(id);
      if (!created) throw new Error("Portal profile correction create failed");
      return created;
    },

    getProfileCorrection,

    async getProfileCorrectionForUpdate(id: string): Promise<PortalProfileCorrectionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CORRECTION_COLUMNS} FROM portal_profile_correction
        WHERE id = ${id}
        LIMIT 1${lockClause}
      `);
      return rows[0] ? mapCorrection(rows[0]) : null;
    },

    async listPendingProfileCorrectionsForLink(
      linkId: string,
    ): Promise<readonly PortalProfileCorrectionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CORRECTION_COLUMNS} FROM portal_profile_correction
        WHERE link_id = ${linkId} AND state = 'pending'
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapCorrection);
    },

    async cancelPendingProfileCorrections(linkId: string, at: number): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM portal_profile_correction
        WHERE link_id = ${linkId} AND state = 'pending'
      `);
      const count = toNumber(rows[0]?.count ?? 0, "count");
      if (count > 0) {
        await session.run(sql`
          UPDATE portal_profile_correction
          SET state = 'cancelled', updated_at = ${at}, revision = revision + 1
          WHERE link_id = ${linkId} AND state = 'pending'
        `);
      }
      return count;
    },

    async updateProfileCorrection(input: {
      id: string;
      state: PortalProfileCorrectionState;
      verifiedAt?: number | null;
      appliedAt?: number | null;
      at: number;
    }): Promise<PortalProfileCorrectionRecord | null> {
      const existing = await getProfileCorrection(input.id);
      if (!existing) return null;
      const verifiedAt = Object.hasOwn(input, "verifiedAt")
        ? (input.verifiedAt ?? null)
        : existing.verifiedAt;
      const appliedAt = Object.hasOwn(input, "appliedAt")
        ? (input.appliedAt ?? null)
        : existing.appliedAt;
      await session.run(sql`
        UPDATE portal_profile_correction
        SET state = ${input.state}, verified_at = ${verifiedAt}, applied_at = ${appliedAt},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getProfileCorrection(input.id);
    },
  };
}
