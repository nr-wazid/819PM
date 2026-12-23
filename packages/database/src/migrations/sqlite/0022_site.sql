CREATE TABLE `site_dependency` (
	`id` text PRIMARY KEY NOT NULL,
	`release_id` text NOT NULL,
	`source_key` text NOT NULL,
	`consumer` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`release_id`) REFERENCES `site_release`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `site_dependency_release_source_idx` ON `site_dependency` (`release_id`,`source_key`);--> statement-breakpoint
CREATE TABLE `site_live` (
	`singleton` integer PRIMARY KEY DEFAULT true NOT NULL,
	`release_id` text,
	`generation` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "site_live_singleton_check" CHECK(singleton = 1),
	CONSTRAINT "site_live_generation_check" CHECK(generation >= 0)
);
--> statement-breakpoint
CREATE TABLE `site_page` (
	`key` text PRIMARY KEY NOT NULL,
	`access` text NOT NULL,
	`layout_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_page_access_check" CHECK(access in ('public', 'protected')),
	CONSTRAINT "site_page_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `site_release` (
	`id` text PRIMARY KEY NOT NULL,
	`base_release_id` text,
	`manifest` text NOT NULL,
	`digest` text NOT NULL,
	`state` text NOT NULL,
	`generation` integer,
	`effective_at` integer,
	`failure_code` text,
	`failure_detail` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`activated_at` integer,
	CONSTRAINT "site_release_state_check" CHECK(state in ('preparing', 'ready', 'active', 'superseded', 'failed')),
	CONSTRAINT "site_release_generation_check" CHECK(generation IS NULL OR generation > 0)
);
--> statement-breakpoint
CREATE INDEX `site_release_state_idx` ON `site_release` (`state`);--> statement-breakpoint
CREATE TABLE `site_route` (
	`id` text PRIMARY KEY NOT NULL,
	`release_id` text NOT NULL,
	`locale` text NOT NULL,
	`path` text NOT NULL,
	`kind` text NOT NULL,
	`target_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`release_id`) REFERENCES `site_release`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "site_route_kind_check" CHECK(kind in ('page', 'redirect'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `site_route_release_locale_path_uq` ON `site_route` (`release_id`,`locale`,`path`);
--> statement-breakpoint
INSERT OR IGNORE INTO `site_live` (`singleton`, `release_id`, `generation`, `updated_at`) VALUES (1, NULL, 0, 0);
