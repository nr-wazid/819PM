CREATE TABLE `privacy_field_mask` (
	`resource_type` text NOT NULL,
	`field_key` text NOT NULL,
	`required_ability` text NOT NULL,
	`mode` text DEFAULT 'omit' NOT NULL,
	`masked` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	PRIMARY KEY(`resource_type`, `field_key`),
	CONSTRAINT "privacy_field_mask_mode_check" CHECK(mode in ('omit', 'redact')),
	CONSTRAINT "privacy_field_mask_masked_check" CHECK(masked in (0, 1)),
	CONSTRAINT "privacy_field_mask_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `service_identity` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`key_prefix` text NOT NULL,
	`abilities` text NOT NULL,
	`scope_key` text NOT NULL,
	`state` text DEFAULT 'active' NOT NULL,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	`rotated_at` integer,
	`revoked_at` integer,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "service_identity_state_check" CHECK(state in ('active', 'revoked')),
	CONSTRAINT "service_identity_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `service_identity_name_uq` ON `service_identity` (`name`);
--> statement-breakpoint
CREATE UNIQUE INDEX `service_identity_token_hash_uq` ON `service_identity` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `service_identity_state_idx` ON `service_identity` (`state`);
--> statement-breakpoint
ALTER TABLE `data_request` ADD `verified_via` text;
--> statement-breakpoint
ALTER TABLE `data_request` ADD `verified_at` integer;
--> statement-breakpoint
ALTER TABLE `data_request` ADD `requested_at` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `data_request` ADD `updated_at` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `data_request` ADD `revision` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
CREATE TABLE `privacy_export` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`subject` text NOT NULL,
	`scope_key` text NOT NULL,
	`contributors` text NOT NULL,
	`payload` text NOT NULL,
	`digest` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`access_count` integer DEFAULT 0 NOT NULL,
	`last_accessed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`request_id`) REFERENCES `data_request`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "privacy_export_access_count_check" CHECK(access_count >= 0),
	CONSTRAINT "privacy_export_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `privacy_export_token_hash_uq` ON `privacy_export` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `privacy_export_request_idx` ON `privacy_export` (`request_id`);
--> statement-breakpoint
CREATE INDEX `privacy_export_expires_idx` ON `privacy_export` (`expires_at`);
--> statement-breakpoint
CREATE TABLE `privacy_hold` (
	`id` text PRIMARY KEY NOT NULL,
	`subject` text NOT NULL,
	`data_class` text NOT NULL,
	`reason` text NOT NULL,
	`state` text DEFAULT 'active' NOT NULL,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	`released_by_user_id` text,
	`released_at` integer,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "privacy_hold_state_check" CHECK(state in ('active', 'released')),
	CONSTRAINT "privacy_hold_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `privacy_hold_subject_state_idx` ON `privacy_hold` (`subject`,`state`);
--> statement-breakpoint
CREATE TABLE `privacy_retention_rule` (
	`data_class` text PRIMARY KEY NOT NULL,
	`retention_days` integer NOT NULL,
	`action` text DEFAULT 'delete' NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "privacy_retention_rule_days_check" CHECK(retention_days >= 0),
	CONSTRAINT "privacy_retention_rule_action_check" CHECK(action in ('delete', 'anonymize')),
	CONSTRAINT "privacy_retention_rule_enabled_check" CHECK(enabled in (0, 1)),
	CONSTRAINT "privacy_retention_rule_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `privacy_erasure_event` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`subject` text NOT NULL,
	`data_class` text NOT NULL,
	`action` text NOT NULL,
	`affected` integer DEFAULT 0 NOT NULL,
	`hold_reason` text,
	`at` integer NOT NULL,
	`trace` text NOT NULL,
	CONSTRAINT "privacy_erasure_event_action_check" CHECK(action in ('erased', 'anonymized', 'retained', 'replayed')),
	CONSTRAINT "privacy_erasure_event_affected_check" CHECK(affected >= 0)
);
--> statement-breakpoint
CREATE INDEX `privacy_erasure_event_request_idx` ON `privacy_erasure_event` (`request_id`);
--> statement-breakpoint
CREATE INDEX `privacy_erasure_event_subject_idx` ON `privacy_erasure_event` (`subject`);
