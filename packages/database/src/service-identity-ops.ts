import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type { DatabaseDialect, ServiceIdentityRecord } from "./types";

export interface ServiceIdentitySession {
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
function mapIdentity(row: Record<string, unknown>): ServiceIdentityRecord {
  const abilities = toJson<unknown>(row.abilities);
  return {
    id: String(row.id),
    name: String(row.name),
    keyPrefix: String(row.key_prefix),
    abilities: Array.isArray(abilities)
      ? abilities.filter((entry): entry is string => typeof entry === "string")
      : [],
    scopeKey: String(row.scope_key),
    state: String(row.state) as ServiceIdentityRecord["state"],
    expiresAt: nullableNumber(row.expires_at, "expires_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    rotatedAt: nullableNumber(row.rotated_at, "rotated_at"),
    revokedAt: nullableNumber(row.revoked_at, "revoked_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

const IDENTITY_COLUMNS = sql`id, name, key_prefix, abilities, scope_key, state, expires_at, created_at, rotated_at, revoked_at, updated_at, revision`;

export function createServiceIdentityOperations(
  dialect: DatabaseDialect,
  session: ServiceIdentitySession,
) {
  const get = async (id: string): Promise<ServiceIdentityRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${IDENTITY_COLUMNS} FROM service_identity WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapIdentity(rows[0]) : null;
  };
  const getByColumn = async (
    column: "name" | "token_hash",
    value: string,
  ): Promise<ServiceIdentityRecord | null> => {
    const columnSql = column === "name" ? sql`name` : sql`token_hash`;
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${IDENTITY_COLUMNS} FROM service_identity WHERE ${columnSql} = ${value} LIMIT 1
    `);
    return rows[0] ? mapIdentity(rows[0]) : null;
  };

  return {
    async list(): Promise<readonly ServiceIdentityRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${IDENTITY_COLUMNS} FROM service_identity ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapIdentity);
    },
    get,
    async getByName(name: string): Promise<ServiceIdentityRecord | null> {
      return getByColumn("name", name);
    },
    async getByTokenHash(tokenHash: string): Promise<ServiceIdentityRecord | null> {
      return getByColumn("token_hash", tokenHash);
    },
    async create(input: {
      id?: string;
      name: string;
      tokenHash: string;
      keyPrefix: string;
      abilities: readonly string[];
      scopeKey: string;
      expiresAt: number | null;
      at: number;
    }): Promise<ServiceIdentityRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO service_identity (
          id, name, token_hash, key_prefix, abilities, scope_key, state, expires_at,
          created_at, rotated_at, revoked_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.name}, ${input.tokenHash}, ${input.keyPrefix},
          ${jsonValue(dialect, input.abilities)}, ${input.scopeKey}, 'active',
          ${input.expiresAt}, ${input.at}, NULL, NULL, ${input.at}, 1
        )
      `);
      const created = await get(id);
      if (!created) throw new Error("Service identity create failed");
      return created;
    },
    async rotate(input: {
      id: string;
      tokenHash: string;
      keyPrefix: string;
      at: number;
    }): Promise<ServiceIdentityRecord | null> {
      const existing = await get(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE service_identity
        SET token_hash = ${input.tokenHash}, key_prefix = ${input.keyPrefix},
            rotated_at = ${input.at}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return get(input.id);
    },
    async revoke(input: { id: string; at: number }): Promise<ServiceIdentityRecord | null> {
      const existing = await get(input.id);
      if (!existing) return null;
      if (existing.state === "revoked") return existing;
      await session.run(sql`
        UPDATE service_identity
        SET state = 'revoked', revoked_at = ${input.at}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      return get(input.id);
    },
  };
}
