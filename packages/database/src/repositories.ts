import {
  type DomainMapping,
  type InstallationRecord,
  type NewInstallation,
  newId,
} from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  AuditInput,
  AuditRecord,
  DatabaseDialect,
  OutboxInput,
  OutboxRecord,
  UnitOfWorkContext,
} from "./types";

export interface QuerySession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}

function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value))) {
    return Number(value);
  }
  throw new Error(`Expected numeric database value for ${field}`);
}

function toJson<T>(value: unknown): T {
  if (typeof value === "string") {
    return JSON.parse(value) as T;
  }
  return value as T;
}

function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  if (dialect === "postgres") {
    return sql`${serialized}::jsonb`;
  }
  return serialized;
}

function isSingletonValue(dialect: DatabaseDialect): SQL {
  return dialect === "postgres" ? sql`true` : sql`1`;
}

function mapInstallation(row: Record<string, unknown>): InstallationRecord {
  return {
    id: String(row.id),
    domainMappings: toJson<DomainMapping[]>(row.domain_mappings),
    environmentClass: String(row.environment_class) as InstallationRecord["environmentClass"],
    databaseIdentity: String(row.database_identity),
    schemaLevel: toNumber(row.schema_level, "schema_level"),
    operatingState: String(row.operating_state) as InstallationRecord["operatingState"],
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

export function createUnitOfWorkContext(
  dialect: DatabaseDialect,
  session: QuerySession,
): UnitOfWorkContext {
  return {
    installations: {
      async create(input: NewInstallation): Promise<InstallationRecord> {
        const record: InstallationRecord = {
          id: input.id,
          domainMappings: [...input.domainMappings],
          environmentClass: input.environmentClass,
          databaseIdentity: input.databaseIdentity,
          schemaLevel: input.schemaLevel,
          operatingState: input.operatingState,
          createdAt: input.createdAt,
          updatedAt: input.updatedAt,
          revision: input.revision,
        };
        await session.run(sql`
          INSERT INTO installation (
            singleton, id, domain_mappings, environment_class, database_identity,
            schema_level, operating_state, created_at, updated_at, revision
          ) VALUES (
            ${isSingletonValue(dialect)}, ${record.id},
            ${jsonValue(dialect, record.domainMappings)}, ${record.environmentClass},
            ${record.databaseIdentity}, ${record.schemaLevel}, ${record.operatingState},
            ${record.createdAt}, ${record.updatedAt}, ${record.revision}
          )
        `);
        return record;
      },

      async getSingleton(): Promise<InstallationRecord | null> {
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT id, domain_mappings, environment_class, database_identity, schema_level,
                 operating_state, created_at, updated_at, revision
          FROM installation
          WHERE singleton = ${isSingletonValue(dialect)}
          LIMIT 1
        `);
        const row = rows[0];
        return row ? mapInstallation(row) : null;
      },
    },

    audit: {
      async append(input: AuditInput): Promise<AuditRecord> {
        const record: AuditRecord = { ...input, id: input.id ?? newId() };
        await session.run(sql`
          INSERT INTO audit (id, actor_key, action, target_key, outcome, change, trace, at)
          VALUES (
            ${record.id}, ${record.actorKey}, ${record.action}, ${record.targetKey},
            ${record.outcome}, ${jsonValue(dialect, record.change)}, ${record.trace}, ${record.at}
          )
        `);
        return record;
      },
    },

    outbox: {
      async append(input: OutboxInput): Promise<OutboxRecord> {
        const record: OutboxRecord = { ...input, id: input.id ?? newId() };
        await session.run(sql`
          INSERT INTO outbox (
            id, aggregate_type, aggregate_id, stream_sequence, event_type, event_version,
            occurred_at, trace, payload, available_at
          ) VALUES (
            ${record.id}, ${record.aggregateType}, ${record.aggregateId}, ${record.streamSequence},
            ${record.eventType}, ${record.eventVersion}, ${record.occurredAt}, ${record.trace},
            ${jsonValue(dialect, record.payload)}, ${record.availableAt}
          )
        `);
        return record;
      },
    },
  };
}
