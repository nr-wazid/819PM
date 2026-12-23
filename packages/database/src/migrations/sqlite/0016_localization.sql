CREATE TABLE `local_path` (
	`id` text PRIMARY KEY NOT NULL,
	`locale` text NOT NULL,
	`path` text NOT NULL,
	`subject_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `local_path_locale_path_uq` ON `local_path` (`locale`,`path`);--> statement-breakpoint
CREATE TABLE `locale_config` (
	`tag` text PRIMARY KEY NOT NULL,
	`fallback` text,
	`enabled` integer DEFAULT true NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "locale_config_revision_check" CHECK(revision > 0),
	CONSTRAINT "locale_config_fallback_check" CHECK(fallback IS NULL OR fallback <> tag)
);
--> statement-breakpoint
CREATE TABLE `translation` (
	`id` text PRIMARY KEY NOT NULL,
	`subject_key` text NOT NULL,
	`locale` text NOT NULL,
	`field_key` text NOT NULL,
	`source_version` integer NOT NULL,
	`value` text NOT NULL,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "translation_state_check" CHECK(state in ('draft', 'approved', 'stale')),
	CONSTRAINT "translation_source_version_check" CHECK(source_version > 0),
	CONSTRAINT "translation_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `translation_subject_locale_field_uq` ON `translation` (`subject_key`,`locale`,`field_key`);--> statement-breakpoint
CREATE TABLE `translation_source` (
	`subject_key` text PRIMARY KEY NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`fields` text NOT NULL,
	`required_fields` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "translation_source_version_check" CHECK(version > 0),
	CONSTRAINT "translation_source_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
INSERT OR IGNORE INTO `locale_config` (`tag`, `fallback`, `enabled`, `is_default`, `created_at`, `updated_at`, `revision`) VALUES ('en', NULL, 1, 1, 0, 0, 1);
