CREATE TABLE "audit" (
	"id" text PRIMARY KEY NOT NULL,
	"actor_key" text NOT NULL,
	"action" text NOT NULL,
	"target_key" text NOT NULL,
	"outcome" text NOT NULL,
	"change" jsonb NOT NULL,
	"trace" text NOT NULL,
	"at" bigint NOT NULL,
	CONSTRAINT "audit_outcome_check" CHECK (outcome in ('success', 'denied', 'failure'))
);
--> statement-breakpoint
CREATE TABLE "installation" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"id" text NOT NULL,
	"domain_mappings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"environment_class" text NOT NULL,
	"database_identity" text NOT NULL,
	"schema_level" integer NOT NULL,
	"operating_state" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "installation_id_unique" UNIQUE("id"),
	CONSTRAINT "installation_singleton_check" CHECK (singleton = true),
	CONSTRAINT "installation_environment_class_check" CHECK (environment_class in ('standalone', 'managed', 'serverless')),
	CONSTRAINT "installation_operating_state_check" CHECK (operating_state in ('installing', 'active', 'maintenance')),
	CONSTRAINT "installation_schema_level_check" CHECK (schema_level >= 0),
	CONSTRAINT "installation_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"aggregate_type" text NOT NULL,
	"aggregate_id" text NOT NULL,
	"stream_sequence" integer NOT NULL,
	"event_type" text NOT NULL,
	"event_version" integer NOT NULL,
	"occurred_at" bigint NOT NULL,
	"trace" text NOT NULL,
	"payload" jsonb NOT NULL,
	"available_at" bigint NOT NULL,
	CONSTRAINT "outbox_stream_sequence_check" CHECK (stream_sequence > 0),
	CONSTRAINT "outbox_event_version_check" CHECK (event_version > 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "schema_journal" (
	"dialect" text NOT NULL,
	"migration_id" text NOT NULL,
	"ordinal" integer NOT NULL,
	"checksum" text NOT NULL,
	"app_min" text NOT NULL,
	"app_max" text NOT NULL,
	"started_at" bigint NOT NULL,
	"completed_at" bigint NOT NULL,
	"disposition" text DEFAULT 'applied' NOT NULL,
	CONSTRAINT "schema_journal_dialect_migration_id_pk" PRIMARY KEY("dialect","migration_id"),
	CONSTRAINT "schema_journal_ordinal_check" CHECK (ordinal >= 0),
	CONSTRAINT "schema_journal_disposition_check" CHECK (disposition = 'applied')
);
--> statement-breakpoint
CREATE INDEX "audit_target_at_idx" ON "audit" USING btree ("target_key","at");--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_stream_sequence_uq" ON "outbox" USING btree ("aggregate_type","aggregate_id","stream_sequence");--> statement-breakpoint
CREATE INDEX "outbox_available_at_idx" ON "outbox" USING btree ("available_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "schema_journal_dialect_ordinal_uq" ON "schema_journal" USING btree ("dialect","ordinal");