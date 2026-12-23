CREATE TABLE `site_finding` (
	`id` text PRIMARY KEY NOT NULL,
	`subject` text NOT NULL,
	`rule` text NOT NULL,
	`release_id` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`release_id`) REFERENCES `site_release`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "site_finding_status_check" CHECK(status in ('open', 'resolved', 'manual_check_required'))
);
--> statement-breakpoint
CREATE INDEX `site_finding_release_idx` ON `site_finding` (`release_id`);--> statement-breakpoint
CREATE TABLE `site_legal_page` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`locale` text NOT NULL,
	`page_key` text NOT NULL,
	`version` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "site_legal_page_version_check" CHECK(version > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `site_legal_page_kind_locale_version_uq` ON `site_legal_page` (`kind`,`locale`,`version`);--> statement-breakpoint
CREATE TABLE `site_policy` (
	`revision` integer PRIMARY KEY NOT NULL,
	`maintenance` integer NOT NULL,
	`message` text DEFAULT '' NOT NULL,
	`retry_at` integer,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text,
	CONSTRAINT "site_policy_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `site_script` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`purpose` text NOT NULL,
	`placement` text NOT NULL,
	`digest` text NOT NULL,
	`approved_by_user_id` text,
	`enabled` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "site_script_placement_check" CHECK(placement in ('head', 'body_start', 'body_end'))
);
--> statement-breakpoint
INSERT OR IGNORE INTO `site_policy` (`revision`, `maintenance`, `message`, `retry_at`, `updated_at`, `updated_by_user_id`) VALUES (1, 0, '', NULL, 0, NULL);
