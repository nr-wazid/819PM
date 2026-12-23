import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  DeveloperClientRecord,
  DeveloperIdempotencyRecord,
  DeveloperTraceRefRecord,
  ExtensionRecord,
} from "./types";

export interface DeveloperSession {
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
function mapClient(row: Record<string, unknown>): DeveloperClientRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    scopes: toJson<string[]>(row.scopes),
    secretRef: String(row.secret_ref),
    secretHash: String(row.secret_hash),
    revokedAt: nullableNumber(row.revoked_at, "revoked_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapExtension(row: Record<string, unknown>): ExtensionRecord {
  return {
    key: String(row.key),
    version: String(row.version),
    manifest: toJson<Record<string, unknown>>(row.manifest),
    trust: String(row.trust) as ExtensionRecord["trust"],
    state: String(row.state) as ExtensionRecord["state"],
    installedAt: toNumber(row.installed_at, "installed_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapTraceRef(row: Record<string, unknown>): DeveloperTraceRefRecord {
  return {
    trace: String(row.trace),
    eventId: String(row.event_id),
    deliveryKey: String(row.delivery_key),
    at: toNumber(row.at, "at"),
  };
}
function mapIdempotency(row: Record<string, unknown>): DeveloperIdempotencyRecord {
  return {
    key: String(row.key),
    action: String(row.action),
    actorKey: String(row.actor_key),
    requestHash: String(row.request_hash),
    statusCode: toNumber(row.status_code, "status_code"),
    response: toJson<Record<string, unknown>>(row.response),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
const CLIENT_COLUMNS = sql`id, name, scopes, secret_ref, secret_hash, revoked_at, created_at, updated_at, revision`;
const EXTENSION_COLUMNS = sql`key, version, manifest, trust, state, installed_at, updated_at, revision`;
const TRACE_REF_COLUMNS = sql`trace, event_id, delivery_key, at`;
const IDEMPOTENCY_COLUMNS = sql`key, action, actor_key, request_hash, status_code, response, created_at`;

export function createDeveloperOperations(dialect: DatabaseDialect, session: DeveloperSession) {
  const getClient = async (id: string): Promise<DeveloperClientRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${CLIENT_COLUMNS} FROM developer_client WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapClient(rows[0]) : null;
  };
  const getExtension = async (key: string): Promise<ExtensionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${EXTENSION_COLUMNS} FROM extension WHERE key = ${key} LIMIT 1
    `);
    return rows[0] ? mapExtension(rows[0]) : null;
  };
  const getIdempotency = async (key: string): Promise<DeveloperIdempotencyRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${IDEMPOTENCY_COLUMNS} FROM developer_idempotency WHERE key = ${key} LIMIT 1
    `);
    return rows[0] ? mapIdempotency(rows[0]) : null;
  };
  return {
    async listClients(): Promise<readonly DeveloperClientRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CLIENT_COLUMNS} FROM developer_client ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapClient);
    },
    getClient,
    async getClientByName(name: string): Promise<DeveloperClientRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CLIENT_COLUMNS} FROM developer_client WHERE name = ${name} LIMIT 1
      `);
      return rows[0] ? mapClient(rows[0]) : null;
    },
    async getClientBySecretHash(secretHash: string): Promise<DeveloperClientRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CLIENT_COLUMNS} FROM developer_client WHERE secret_hash = ${secretHash} LIMIT 1
      `);
      return rows[0] ? mapClient(rows[0]) : null;
    },
    async createClient(input: {
      name: string;
      scopes: readonly string[];
      secretRef: string;
      secretHash: string;
      at: number;
    }): Promise<DeveloperClientRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO developer_client (
          id, name, scopes, secret_ref, secret_hash, revoked_at,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.name}, ${jsonValue(dialect, input.scopes)}, ${input.secretRef},
          ${input.secretHash}, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getClient(id);
      if (!created) throw new Error("Developer client create failed");
      return created;
    },
    async revokeClient(input: { id: string; at: number }): Promise<DeveloperClientRecord | null> {
      await session.run(sql`
        UPDATE developer_client
        SET revoked_at = COALESCE(revoked_at, ${input.at}),
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id} AND revoked_at IS NULL
      `);
      return getClient(input.id);
    },
    async listExtensions(): Promise<readonly ExtensionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXTENSION_COLUMNS} FROM extension ORDER BY key ASC
      `);
      return rows.map(mapExtension);
    },
    getExtension,
    async upsertExtension(input: {
      key: string;
      version: string;
      manifest: Record<string, unknown>;
      trust: "trusted" | "untrusted";
      state: "installed" | "disabled";
      at: number;
    }): Promise<ExtensionRecord> {
      const existing = await getExtension(input.key);
      if (existing) {
        await session.run(sql`
          UPDATE extension
          SET version = ${input.version}, manifest = ${jsonValue(dialect, input.manifest)},
              trust = ${input.trust}, state = ${input.state},
              updated_at = ${input.at}, revision = revision + 1
          WHERE key = ${input.key}
        `);
      } else {
        await session.run(sql`
          INSERT INTO extension (
            key, version, manifest, trust, state, installed_at, updated_at, revision
          ) VALUES (
            ${input.key}, ${input.version}, ${jsonValue(dialect, input.manifest)},
            ${input.trust}, ${input.state}, ${input.at}, ${input.at}, 1
          )
        `);
      }
      const saved = await getExtension(input.key);
      if (!saved) throw new Error("Extension upsert failed");
      return saved;
    },
    async recordTraceRef(input: {
      trace: string;
      eventId: string;
      deliveryKey: string;
      at: number;
    }): Promise<void> {
      if (dialect === "postgres") {
        await session.run(sql`
          INSERT INTO developer_trace_ref (trace, event_id, delivery_key, at)
          VALUES (${input.trace}, ${input.eventId}, ${input.deliveryKey}, ${input.at})
          ON CONFLICT (trace, event_id, delivery_key) DO NOTHING
        `);
      } else {
        await session.run(sql`
          INSERT OR IGNORE INTO developer_trace_ref (trace, event_id, delivery_key, at)
          VALUES (${input.trace}, ${input.eventId}, ${input.deliveryKey}, ${input.at})
        `);
      }
    },
    async listTraceRefs(trace: string): Promise<readonly DeveloperTraceRefRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TRACE_REF_COLUMNS} FROM developer_trace_ref
        WHERE trace = ${trace}
        ORDER BY at ASC, event_id ASC, delivery_key ASC
      `);
      return rows.map(mapTraceRef);
    },
    getIdempotency,
    async saveIdempotency(input: {
      key: string;
      action: string;
      actorKey: string;
      requestHash: string;
      statusCode: number;
      response: Record<string, unknown>;
      at: number;
    }): Promise<DeveloperIdempotencyRecord> {
      await session.run(sql`
        INSERT INTO developer_idempotency (
          key, action, actor_key, request_hash, status_code, response, created_at
        ) VALUES (
          ${input.key}, ${input.action}, ${input.actorKey}, ${input.requestHash},
          ${input.statusCode}, ${jsonValue(dialect, input.response)}, ${input.at}
        )
      `);
      const saved = await getIdempotency(input.key);
      if (!saved) throw new Error("Developer idempotency save failed");
      return saved;
    },
  };
}
