import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  ApiCredentialRecord,
  ConnectionRecord,
  ConnectionSecretRecord,
  ConnectionState,
  DatabaseDialect,
  DeliveryInput,
  DeliveryRecord,
  InboundInput,
  OutboundSubscriptionRecord,
  SubscriptionSecretRecord,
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
function nullableNumber(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : toNumber(value, field);
}
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}
function mapCredential(row: Record<string, unknown>): ApiCredentialRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    tokenHash: String(row.token_hash),
    keyPrefix: String(row.key_prefix),
    scopes: toJson<string[]>(row.scopes),
    state: String(row.state) as "active" | "revoked",
    expiresAt: nullableNumber(row.expires_at, "expires_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    rotatedAt: nullableNumber(row.rotated_at, "rotated_at"),
    revokedAt: nullableNumber(row.revoked_at, "revoked_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
const CREDENTIAL_COLUMNS = sql`id, name, token_hash, key_prefix, scopes, state, expires_at, created_at, rotated_at, revoked_at, updated_at, revision`;
function mapSubscription(row: Record<string, unknown>): OutboundSubscriptionRecord {
  return {
    id: String(row.id),
    connectionId: String(row.connection_id),
    url: String(row.url),
    eventTypes: toJson<string[]>(row.event_types),
    secretRef: nullableString(row.secret_ref),
    enabled: Boolean(row.enabled),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
const SUBSCRIPTION_COLUMNS = sql`id, connection_id, url, event_types, secret_ref, enabled, created_at, updated_at, revision`;
function mapSubscriptionSecret(row: Record<string, unknown>): SubscriptionSecretRecord {
  return {
    id: String(row.id),
    ciphertext: String(row.ciphertext),
    iv: String(row.iv),
    tag: String(row.tag),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapDelivery(row: Record<string, unknown>): DeliveryRecord {
  return {
    id: String(row.id),
    connectionId: String(row.connection_id),
    eventId: String(row.event_id),
    attempt: toNumber(row.attempt, "attempt"),
    status: String(row.status),
    at: toNumber(row.at, "at"),
  };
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
    async renewConnection(input: {
      id: string;
      config: Record<string, unknown>;
      secret?: { ciphertext: string; iv: string; tag: string };
      at: number;
    }): Promise<ConnectionRecord | null> {
      const existing = await readConnection(input.id);
      if (!existing) return null;
      let nextSecretRef = existing.secretRef;
      if (input.secret) {
        nextSecretRef = newId();
        await session.run(sql`
          INSERT INTO connection_secret (id, ciphertext, iv, tag, created_at)
          VALUES (${nextSecretRef}, ${input.secret.ciphertext}, ${input.secret.iv}, ${input.secret.tag}, ${input.at})
        `);
      }
      await session.run(sql`
        UPDATE connection
        SET config = ${jsonValue(dialect, input.config)}, secret_ref = ${nextSecretRef},
            state = 'configured', capabilities = ${jsonValue(dialect, [])},
            checked_at = NULL, last_error_code = NULL,
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      if (input.secret && existing.secretRef) {
        await session.run(sql`DELETE FROM connection_secret WHERE id = ${existing.secretRef}`);
      }
      return readConnection(input.id);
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
      const subscriptions = await session.all<Record<string, unknown>>(sql`
        SELECT id, secret_ref, enabled FROM outbound_subscription WHERE connection_id = ${id} LIMIT 1
      `);
      const subscription = subscriptions[0];
      if (subscription) {
        if (subscription.secret_ref !== null && subscription.secret_ref !== undefined) {
          await session.run(sql`
            DELETE FROM outbound_subscription_secret WHERE id = ${String(subscription.secret_ref)}
          `);
        }
        if (subscription.enabled || subscription.secret_ref !== null) {
          await session.run(sql`
            UPDATE outbound_subscription
            SET enabled = ${boolValue(dialect, false)}, secret_ref = NULL,
                updated_at = ${updatedAt}, revision = revision + 1
            WHERE id = ${String(subscription.id)}
          `);
        }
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
    async listDeliveries(
      connectionId: string,
      eventId: string,
    ): Promise<readonly DeliveryRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id, connection_id, event_id, attempt, status, at
        FROM delivery
        WHERE connection_id = ${connectionId} AND event_id = ${eventId}
        ORDER BY attempt ASC, id ASC
      `);
      return rows.map(mapDelivery);
    },
    async createCredential(input: {
      name: string;
      tokenHash: string;
      keyPrefix: string;
      scopes: string[];
      expiresAt: number | null;
      at: number;
    }): Promise<ApiCredentialRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO api_credential (
          id, name, token_hash, key_prefix, scopes, state, expires_at,
          created_at, rotated_at, revoked_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.name}, ${input.tokenHash}, ${input.keyPrefix},
          ${jsonValue(dialect, input.scopes)}, 'active', ${input.expiresAt},
          ${input.at}, NULL, NULL, ${input.at}, 1
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CREDENTIAL_COLUMNS} FROM api_credential WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("API credential insert failed");
      return mapCredential(rows[0]);
    },
    async listCredentials(): Promise<readonly ApiCredentialRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CREDENTIAL_COLUMNS} FROM api_credential ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapCredential);
    },
    async getCredential(id: string): Promise<ApiCredentialRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CREDENTIAL_COLUMNS} FROM api_credential WHERE id = ${id} LIMIT 1
      `);
      return rows[0] ? mapCredential(rows[0]) : null;
    },
    async authenticateCredential(input: {
      tokenHash: string;
      now: number;
    }): Promise<ApiCredentialRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CREDENTIAL_COLUMNS} FROM api_credential
        WHERE token_hash = ${input.tokenHash} AND state = 'active'
        LIMIT 1
      `);
      const credential = rows[0] ? mapCredential(rows[0]) : null;
      if (!credential) return null;
      if (credential.expiresAt !== null && credential.expiresAt <= input.now) return null;
      return credential;
    },
    async rotateCredential(
      id: string,
      input: { tokenHash: string; keyPrefix: string; at: number },
    ): Promise<ApiCredentialRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        UPDATE api_credential
        SET token_hash = ${input.tokenHash}, key_prefix = ${input.keyPrefix},
            rotated_at = ${input.at}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${id} AND state = 'active'
        RETURNING id
      `);
      if (rows.length !== 1) return null;
      const updated = await session.all<Record<string, unknown>>(sql`
        SELECT ${CREDENTIAL_COLUMNS} FROM api_credential WHERE id = ${id} LIMIT 1
      `);
      return updated[0] ? mapCredential(updated[0]) : null;
    },
    async revokeCredential(
      id: string,
      at: number,
    ): Promise<{ credential: ApiCredentialRecord; changed: boolean } | null> {
      const existingRows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CREDENTIAL_COLUMNS} FROM api_credential WHERE id = ${id} LIMIT 1
      `);
      const existing = existingRows[0] ? mapCredential(existingRows[0]) : null;
      if (!existing) return null;
      if (existing.state === "revoked") return { credential: existing, changed: false };
      await session.run(sql`
        UPDATE api_credential
        SET state = 'revoked', revoked_at = ${at}, updated_at = ${at}, revision = revision + 1
        WHERE id = ${id}
      `);
      const updated = await session.all<Record<string, unknown>>(sql`
        SELECT ${CREDENTIAL_COLUMNS} FROM api_credential WHERE id = ${id} LIMIT 1
      `);
      if (!updated[0]) throw new Error("API credential revoke lost its row");
      return { credential: mapCredential(updated[0]), changed: true };
    },
    async upsertSubscription(input: {
      connectionId: string;
      url: string;
      eventTypes: string[];
      secret?: { ciphertext: string; iv: string; tag: string };
      at: number;
    }): Promise<{ subscription: OutboundSubscriptionRecord; secretCreated: boolean } | null> {
      const existingConnection = await readConnection(input.connectionId);
      if (!existingConnection) return null;
      const existingRows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SUBSCRIPTION_COLUMNS} FROM outbound_subscription
        WHERE connection_id = ${input.connectionId} LIMIT 1
      `);
      const existing = existingRows[0] ? mapSubscription(existingRows[0]) : null;
      let secretRef = existing?.secretRef ?? null;
      let secretCreated = false;
      if (input.secret) {
        secretRef = newId();
        await session.run(sql`
          INSERT INTO outbound_subscription_secret (id, ciphertext, iv, tag, created_at)
          VALUES (${secretRef}, ${input.secret.ciphertext}, ${input.secret.iv}, ${input.secret.tag}, ${input.at})
        `);
        secretCreated = true;
        if (existing?.secretRef) {
          await session.run(sql`
            DELETE FROM outbound_subscription_secret WHERE id = ${existing.secretRef}
          `);
        }
      }
      if (existing) {
        await session.run(sql`
          UPDATE outbound_subscription
          SET url = ${input.url}, event_types = ${jsonValue(dialect, input.eventTypes)},
              secret_ref = ${secretRef}, enabled = ${boolValue(dialect, true)},
              updated_at = ${input.at}, revision = revision + 1
          WHERE id = ${existing.id}
        `);
      } else {
        if (!secretRef) throw new Error("New outbound subscription requires a secret");
        await session.run(sql`
          INSERT INTO outbound_subscription (
            id, connection_id, url, event_types, secret_ref, enabled,
            created_at, updated_at, revision
          ) VALUES (
            ${newId()}, ${input.connectionId}, ${input.url},
            ${jsonValue(dialect, input.eventTypes)}, ${secretRef},
            ${boolValue(dialect, true)}, ${input.at}, ${input.at}, 1
          )
        `);
      }
      const saved = await session.all<Record<string, unknown>>(sql`
        SELECT ${SUBSCRIPTION_COLUMNS} FROM outbound_subscription
        WHERE connection_id = ${input.connectionId} LIMIT 1
      `);
      if (!saved[0]) throw new Error("Outbound subscription save failed");
      return { subscription: mapSubscription(saved[0]), secretCreated };
    },
    async getSubscriptionByConnection(
      connectionId: string,
    ): Promise<OutboundSubscriptionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SUBSCRIPTION_COLUMNS} FROM outbound_subscription
        WHERE connection_id = ${connectionId} LIMIT 1
      `);
      return rows[0] ? mapSubscription(rows[0]) : null;
    },
    async getSubscriptionSecret(secretRef: string): Promise<SubscriptionSecretRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id, ciphertext, iv, tag, created_at
        FROM outbound_subscription_secret WHERE id = ${secretRef} LIMIT 1
      `);
      return rows[0] ? mapSubscriptionSecret(rows[0]) : null;
    },
    async rotateSubscriptionSecret(input: {
      connectionId: string;
      secret: { ciphertext: string; iv: string; tag: string };
      at: number;
    }): Promise<{ subscription: OutboundSubscriptionRecord; secretCreated: boolean } | null> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT ${SUBSCRIPTION_COLUMNS} FROM outbound_subscription
        WHERE connection_id = ${input.connectionId} LIMIT 1
      `);
      const current = existing[0] ? mapSubscription(existing[0]) : null;
      if (!current) return null;
      const secretRef = newId();
      await session.run(sql`
        INSERT INTO outbound_subscription_secret (id, ciphertext, iv, tag, created_at)
        VALUES (${secretRef}, ${input.secret.ciphertext}, ${input.secret.iv}, ${input.secret.tag}, ${input.at})
      `);
      await session.run(sql`
        UPDATE outbound_subscription
        SET secret_ref = ${secretRef}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${current.id}
      `);
      if (current.secretRef) {
        await session.run(sql`
          DELETE FROM outbound_subscription_secret WHERE id = ${current.secretRef}
        `);
      }
      const updated = await session.all<Record<string, unknown>>(sql`
        SELECT ${SUBSCRIPTION_COLUMNS} FROM outbound_subscription WHERE id = ${current.id} LIMIT 1
      `);
      if (!updated[0]) throw new Error("Outbound subscription rotation lost its row");
      return { subscription: mapSubscription(updated[0]), secretCreated: true };
    },
    async disableSubscription(
      connectionId: string,
      at: number,
    ): Promise<{ subscription: OutboundSubscriptionRecord; changed: boolean } | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SUBSCRIPTION_COLUMNS} FROM outbound_subscription
        WHERE connection_id = ${connectionId} LIMIT 1
      `);
      const existing = rows[0] ? mapSubscription(rows[0]) : null;
      if (!existing) return null;
      if (!existing.enabled && existing.secretRef === null) {
        return { subscription: existing, changed: false };
      }
      if (existing.secretRef) {
        await session.run(sql`
          DELETE FROM outbound_subscription_secret WHERE id = ${existing.secretRef}
        `);
      }
      await session.run(sql`
        UPDATE outbound_subscription
        SET enabled = ${boolValue(dialect, false)}, secret_ref = NULL,
            updated_at = ${at}, revision = revision + 1
        WHERE id = ${existing.id}
      `);
      const updated = await session.all<Record<string, unknown>>(sql`
        SELECT ${SUBSCRIPTION_COLUMNS} FROM outbound_subscription WHERE id = ${existing.id} LIMIT 1
      `);
      if (!updated[0]) throw new Error("Outbound subscription disable lost its row");
      return { subscription: mapSubscription(updated[0]), changed: true };
    },
  };
}
