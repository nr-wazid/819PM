import type { AuditOutcome, DomainMapping, EnvironmentClass, OperatingState } from "@sbp/core";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const installation = pgTable(
  "installation",
  {
    singleton: boolean("singleton").primaryKey().notNull().default(true),
    id: text("id").notNull().unique(),
    domainMappings: jsonb("domain_mappings")
      .$type<DomainMapping[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    environmentClass: text("environment_class").$type<EnvironmentClass>().notNull(),
    databaseIdentity: text("database_identity").notNull(),
    schemaLevel: integer("schema_level").notNull(),
    operatingState: text("operating_state").$type<OperatingState>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("installation_singleton_check", sql.raw("singleton = true")),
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

export const schemaJournal = pgTable(
  "schema_journal",
  {
    dialect: text("dialect").notNull(),
    migrationId: text("migration_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    checksum: text("checksum").notNull(),
    appMin: text("app_min").notNull(),
    appMax: text("app_max").notNull(),
    startedAt: bigint("started_at", { mode: "number" }).notNull(),
    completedAt: bigint("completed_at", { mode: "number" }).notNull(),
    disposition: text("disposition").$type<"applied">().notNull().default("applied"),
  },
  (table) => [
    primaryKey({ columns: [table.dialect, table.migrationId] }),
    uniqueIndex("schema_journal_dialect_ordinal_uq").on(table.dialect, table.ordinal),
    check("schema_journal_ordinal_check", sql.raw("ordinal >= 0")),
    check("schema_journal_disposition_check", sql.raw("disposition = 'applied'")),
  ],
);

export const audit = pgTable(
  "audit",
  {
    id: text("id").primaryKey(),
    actorKey: text("actor_key").notNull(),
    action: text("action").notNull(),
    targetKey: text("target_key").notNull(),
    outcome: text("outcome").$type<AuditOutcome>().notNull(),
    change: jsonb("change").$type<Record<string, unknown>>().notNull(),
    trace: text("trace").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("audit_target_at_idx").on(table.targetKey, table.at),
    check("audit_outcome_check", sql.raw("outcome in ('success', 'denied', 'failure')")),
  ],
);

export const outbox = pgTable(
  "outbox",
  {
    id: text("id").primaryKey(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    streamSequence: integer("stream_sequence").notNull(),
    eventType: text("event_type").notNull(),
    eventVersion: integer("event_version").notNull(),
    occurredAt: bigint("occurred_at", { mode: "number" }).notNull(),
    trace: text("trace").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    availableAt: bigint("available_at", { mode: "number" }).notNull(),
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

export const postgresSchema = {
  installation,
  schemaJournal,
  audit,
  outbox,
};
