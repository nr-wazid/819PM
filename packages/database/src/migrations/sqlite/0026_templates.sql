CREATE TABLE `template` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`title` text NOT NULL,
	`purpose` text DEFAULT 'general' NOT NULL,
	`industry` text DEFAULT 'general' NOT NULL,
	`owner_user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "template_kind_check" CHECK(kind in ('section')),
	CONSTRAINT "template_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `template_key_unique` ON `template` (`key`);--> statement-breakpoint
CREATE TABLE `template_import_map` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`source` text NOT NULL,
	`destination` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `template_import_map_run_source_uq` ON `template_import_map` (`run_id`,`source`);--> statement-breakpoint
CREATE TABLE `template_import_result` (
	`run_id` text PRIMARY KEY NOT NULL,
	`template_version_id` text NOT NULL,
	`target_design_id` text NOT NULL,
	`mode` text NOT NULL,
	`result` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`template_version_id`) REFERENCES `template_version`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "template_import_result_mode_check" CHECK(mode in ('copy', 'linked'))
);
--> statement-breakpoint
CREATE TABLE `template_version` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`number` integer NOT NULL,
	`content` text NOT NULL,
	`requires` text NOT NULL,
	`rights` text NOT NULL,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `template`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "template_version_number_check" CHECK(number > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `template_version_template_number_uq` ON `template_version` (`template_id`,`number`);