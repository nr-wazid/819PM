import type { AuditOutcome, DomainMapping, EnvironmentClass, OperatingState } from "@sbp/core";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const installation = sqliteTable(
  "installation",
  {
    singleton: integer("singleton", { mode: "boolean" }).primaryKey().notNull().default(true),
    id: text("id").notNull().unique(),
    domainMappings: text("domain_mappings", { mode: "json" })
      .$type<DomainMapping[]>()
      .notNull()
      .default(sql`'[]'`),
    environmentClass: text("environment_class").$type<EnvironmentClass>().notNull(),
    databaseIdentity: text("database_identity").notNull(),
    schemaLevel: integer("schema_level").notNull(),
    operatingState: text("operating_state").$type<OperatingState>().notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("installation_singleton_check", sql.raw("singleton = 1")),
    check(
      "installation_environment_class_check",
      sql.raw("environment_class in ('standalone', 'managed', 'serverless')"),
    ),
    check(
      "installation_operating_state_check",
      sql.raw("operating_state in ('installing', 'active', 'maintenance')"),
    ),
    check("installation_schema_level_check", sql.raw("schema_level >= 0")),
    check("installation_revision_check", sql.raw("revision > 0")),
  ],
);

export const schemaJournal = sqliteTable(
  "schema_journal",
  {
    dialect: text("dialect").notNull(),
    migrationId: text("migration_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    checksum: text("checksum").notNull(),
    appMin: text("app_min").notNull(),
    appMax: text("app_max").notNull(),
    startedAt: integer("started_at").notNull(),
    completedAt: integer("completed_at").notNull(),
    disposition: text("disposition").$type<"applied">().notNull().default("applied"),
  },
  (table) => [
    primaryKey({ columns: [table.dialect, table.migrationId] }),
    uniqueIndex("schema_journal_dialect_ordinal_uq").on(table.dialect, table.ordinal),
    check("schema_journal_ordinal_check", sql.raw("ordinal >= 0")),
    check("schema_journal_disposition_check", sql.raw("disposition = 'applied'")),
  ],
);

export const audit = sqliteTable(
  "audit",
  {
    id: text("id").primaryKey(),
    actorKey: text("actor_key").notNull(),
    action: text("action").notNull(),
    targetKey: text("target_key").notNull(),
    outcome: text("outcome").$type<AuditOutcome>().notNull(),
    change: text("change", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    trace: text("trace").notNull(),
    at: integer("at").notNull(),
  },
  (table) => [
    index("audit_target_at_idx").on(table.targetKey, table.at),
    check("audit_outcome_check", sql.raw("outcome in ('success', 'denied', 'failure')")),
  ],
);

export const outbox = sqliteTable(
  "outbox",
  {
    id: text("id").primaryKey(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    streamSequence: integer("stream_sequence").notNull(),
    eventType: text("event_type").notNull(),
    eventVersion: integer("event_version").notNull(),
    occurredAt: integer("occurred_at").notNull(),
    trace: text("trace").notNull(),
    payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    availableAt: integer("available_at").notNull(),
  },
  (table) => [
    uniqueIndex("outbox_stream_sequence_uq").on(
      table.aggregateType,
      table.aggregateId,
      table.streamSequence,
    ),
    index("outbox_available_at_idx").on(table.availableAt),
    check("outbox_stream_sequence_check", sql.raw("stream_sequence > 0")),
    check("outbox_event_version_check", sql.raw("event_version > 0")),
  ],
);

export const sqliteSchema = {
  installation,
  schemaJournal,
  audit,
  outbox,
};
