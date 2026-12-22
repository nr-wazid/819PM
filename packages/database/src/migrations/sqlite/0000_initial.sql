CREATE TABLE `audit` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_key` text NOT NULL,
	`action` text NOT NULL,
	`target_key` text NOT NULL,
	`outcome` text NOT NULL,
	`change` text NOT NULL,
	`trace` text NOT NULL,
	`at` integer NOT NULL,
	CONSTRAINT "audit_outcome_check" CHECK(outcome in ('success', 'denied', 'failure'))
);
--> statement-breakpoint
CREATE INDEX `audit_target_at_idx` ON `audit` (`target_key`,`at`);--> statement-breakpoint
CREATE TABLE `installation` (
	`singleton` integer PRIMARY KEY DEFAULT true NOT NULL,
	`id` text NOT NULL,
	`domain_mappings` text DEFAULT '[]' NOT NULL,
	`environment_class` text NOT NULL,
	`database_identity` text NOT NULL,
	`schema_level` integer NOT NULL,
	`operating_state` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "installation_singleton_check" CHECK(singleton = 1),
	CONSTRAINT "installation_environment_class_check" CHECK(environment_class in ('standalone', 'managed', 'serverless')),
	CONSTRAINT "installation_operating_state_check" CHECK(operating_state in ('installing', 'active', 'maintenance')),
	CONSTRAINT "installation_schema_level_check" CHECK(schema_level >= 0),
	CONSTRAINT "installation_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `installation_id_unique` ON `installation` (`id`);--> statement-breakpoint
CREATE TABLE `outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`aggregate_type` text NOT NULL,
	`aggregate_id` text NOT NULL,
	`stream_sequence` integer NOT NULL,
	`event_type` text NOT NULL,
	`event_version` integer NOT NULL,
	`occurred_at` integer NOT NULL,
	`trace` text NOT NULL,
	`payload` text NOT NULL,
	`available_at` integer NOT NULL,
	CONSTRAINT "outbox_stream_sequence_check" CHECK(stream_sequence > 0),
	CONSTRAINT "outbox_event_version_check" CHECK(event_version > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `outbox_stream_sequence_uq` ON `outbox` (`aggregate_type`,`aggregate_id`,`stream_sequence`);--> statement-breakpoint
CREATE INDEX `outbox_available_at_idx` ON `outbox` (`available_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `schema_journal` (
	`dialect` text NOT NULL,
	`migration_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`checksum` text NOT NULL,
	`app_min` text NOT NULL,
	`app_max` text NOT NULL,
	`started_at` integer NOT NULL,
	`completed_at` integer NOT NULL,
	`disposition` text DEFAULT 'applied' NOT NULL,
	PRIMARY KEY(`dialect`, `migration_id`),
	CONSTRAINT "schema_journal_ordinal_check" CHECK(ordinal >= 0),
	CONSTRAINT "schema_journal_disposition_check" CHECK(disposition = 'applied')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `schema_journal_dialect_ordinal_uq` ON `schema_journal` (`dialect`,`ordinal`);