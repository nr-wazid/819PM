import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type { ScopeRecord, ScopeRecordCreateInput } from "./types";

export interface ScopeRecordSession {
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

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function mapScopeRecord(row: Record<string, unknown>): ScopeRecord {
  return {
    id: String(row.id),
    businessKey: String(row.business_key),
    locationKey: nullableString(row.location_key),
    ownerUserId: nullableString(row.owner_user_id),
    assignedUserId: nullableString(row.assigned_user_id),
    title: String(row.title),
    detail: String(row.detail),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

const SCOPE_RECORD_COLUMNS = sql`id, business_key, location_key, owner_user_id, assigned_user_id, title, detail, created_at, updated_at, revision`;

export function createScopeRecordOperations(session: ScopeRecordSession) {
  const get = async (id: string): Promise<ScopeRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SCOPE_RECORD_COLUMNS} FROM scope_record WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapScopeRecord(rows[0]) : null;
  };
  return {
    async create(input: ScopeRecordCreateInput): Promise<ScopeRecord> {
      if (input.businessKey.trim().length === 0) {
        throw new Error("Scope record requires a businessKey");
      }
      if (input.title.trim().length === 0 || input.detail.trim().length === 0) {
        throw new Error("Scope record requires title and detail");
      }
      if (!Number.isSafeInteger(input.at) || input.at < 0) {
        throw new Error("Scope record at must be a safe integer");
      }
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO scope_record (
          id, business_key, location_key, owner_user_id, assigned_user_id,
          title, detail, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.businessKey}, ${input.locationKey}, ${input.ownerUserId},
          ${input.assignedUserId}, ${input.title}, ${input.detail}, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await get(id);
      if (!created) throw new Error("Scope record insert failed");
      return created;
    },
    get,
    async list(): Promise<readonly ScopeRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCOPE_RECORD_COLUMNS}
        FROM scope_record
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapScopeRecord);
    },
    async listOwnedBy(ownerUserId: string): Promise<readonly ScopeRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCOPE_RECORD_COLUMNS}
        FROM scope_record
        WHERE owner_user_id = ${ownerUserId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapScopeRecord);
    },
    async deleteOwnedBy(ownerUserId: string): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM scope_record WHERE owner_user_id = ${ownerUserId}
      `);
      const count = Number(rows[0]?.count ?? 0);
      if (count > 0) {
        await session.run(sql`
          DELETE FROM scope_record WHERE owner_user_id = ${ownerUserId}
        `);
      }
      return count;
    },
    async userExists(userId: string): Promise<boolean> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM "user" WHERE id = ${userId} LIMIT 1
      `);
      return rows.length === 1;
    },
  };
}
