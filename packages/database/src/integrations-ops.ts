import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  ConnectionRecord,
  ConnectionSecretRecord,
  ConnectionState,
  DatabaseDialect,
  DeliveryInput,
  InboundInput,
} from "./types";

export interface IntegrationSession {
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
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const s = JSON.stringify(value);
  return dialect === "postgres" ? sql`${s}::jsonb` : s;
}
function mapConnection(row: Record<string, unknown>): ConnectionRecord {
  return {
    id: String(row.id),
    kind: String(row.kind),
    provider: String(row.provider),
    label: String(row.label),
    config: toJson<Record<string, unknown>>(row.config),
    secretRef:
      row.secret_ref === null || row.secret_ref === undefined ? null : String(row.secret_ref),
    scopes: toJson<string[]>(row.scopes),
    state: String(row.state) as ConnectionState,
    capabilities: toJson<string[]>(row.capabilities),
    checkedAt:
      row.checked_at === null || row.checked_at === undefined
        ? null
        : toNumber(row.checked_at, "checked_at"),
    lastErrorCode:
      row.last_error_code === null || row.last_error_code === undefined
        ? null
        : String(row.last_error_code),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
const CONNECTION_COLUMNS = sql`id, kind, provider, label, config, secret_ref, scopes, state, capabilities, checked_at, last_error_code, created_at, updated_at, revision`;
export function createIntegrationOperations(dialect: DatabaseDialect, session: IntegrationSession) {
  const readConnection = async (id: string): Promise<ConnectionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${CONNECTION_COLUMNS} FROM connection WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapConnection(rows[0]) : null;
  };
  return {
    async listConnections(): Promise<readonly ConnectionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${CONNECTION_COLUMNS} FROM connection ORDER BY created_at DESC, id DESC`,
      );
      return rows.map(mapConnection);
    },
    getConnection: readConnection,
    async getSecret(secretRef: string): Promise<ConnectionSecretRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id, ciphertext, iv, tag, created_at FROM connection_secret WHERE id = ${secretRef} LIMIT 1
      `);
      const row = rows[0];
      return row
        ? {
            id: String(row.id),
            ciphertext: String(row.ciphertext),
            iv: String(row.iv),
            tag: String(row.tag),
            createdAt: toNumber(row.created_at, "created_at"),
          }
        : null;
    },
    async createConnection(input: {
      id: string;
      kind: string;
      provider: string;
      label: string;
      config: Record<string, unknown>;
      secret?: { ciphertext: string; iv: string; tag: string };
      scopes: string[];
      state: ConnectionState;
      createdAt: number;
    }): Promise<ConnectionRecord> {
      let secretRef: string | null = null;
      if (input.secret) {
        secretRef = newId();
        await session.run(sql`
          INSERT INTO connection_secret (id, ciphertext, iv, tag, created_at)
          VALUES (${secretRef}, ${input.secret.ciphertext}, ${input.secret.iv}, ${input.secret.tag}, ${input.createdAt})
        `);
      }
      await session.run(sql`
        INSERT INTO connection (id, kind, provider, label, config, secret_ref, scopes, state, capabilities, checked_at, last_error_code, created_at, updated_at, revision)
        VALUES (
          ${input.id}, ${input.kind}, ${input.provider}, ${input.label}, ${jsonValue(dialect, input.config)},
          ${secretRef}, ${jsonValue(dialect, input.scopes)}, ${input.state}, ${jsonValue(dialect, [])},
          NULL, NULL, ${input.createdAt}, ${input.createdAt}, 1
        )
      `);
      const created = await readConnection(input.id);
      if (!created) throw new Error("Connection insert failed");
      return created;
    },
    async updateTest(
      id: string,
      input: {
        state: ConnectionState;
        capabilities: string[];
        checkedAt: number;
        lastErrorCode: string | null;
        updatedAt: number;
      },
    ): Promise<ConnectionRecord | null> {
      await session.run(sql`
        UPDATE connection
        SET state = ${input.state}, capabilities = ${jsonValue(dialect, input.capabilities)},
            checked_at = ${input.checkedAt}, last_error_code = ${input.lastErrorCode},
            updated_at = ${input.updatedAt}, revision = revision + 1
        WHERE id = ${id}
      `);
      return readConnection(id);
    },
    async disconnect(id: string, updatedAt: number): Promise<ConnectionRecord | null> {
      const existing = await readConnection(id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE connection SET state = 'disconnected', secret_ref = NULL, updated_at = ${updatedAt}, revision = revision + 1 WHERE id = ${id}
      `);
      if (existing.secretRef) {
        await session.run(sql`DELETE FROM connection_secret WHERE id = ${existing.secretRef}`);
      }
      return readConnection(id);
    },
    async recordInbound(input: InboundInput): Promise<boolean> {
      const rows = await session.all<Record<string, unknown>>(sql`
        INSERT INTO inbound (id, connection_id, provider_id, received, status, payload)
        VALUES (${newId()}, ${input.connectionId}, ${input.providerId}, ${input.received}, ${input.status}, ${jsonValue(dialect, input.payload)})
        ON CONFLICT (connection_id, provider_id) DO NOTHING
        RETURNING id
      `);
      return rows.length === 1;
    },
    async recordDelivery(input: DeliveryInput): Promise<boolean> {
      const rows = await session.all<Record<string, unknown>>(sql`
        INSERT INTO delivery (id, connection_id, event_id, attempt, status, at)
        VALUES (${newId()}, ${input.connectionId}, ${input.eventId}, ${input.attempt}, ${input.status}, ${input.at})
        ON CONFLICT (connection_id, event_id, attempt) DO NOTHING
        RETURNING id
      `);
      return rows.length === 1;
    },
  };
}
