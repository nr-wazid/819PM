CREATE TABLE `seo_meta` (
	`subject` text NOT NULL,
	`locale` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`canonical` text,
	`social_image_asset_version_id` text,
	`indexable` integer DEFAULT true NOT NULL,
	`schema_json` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text,
	PRIMARY KEY(`subject`, `locale`),
	CONSTRAINT "seo_meta_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `seo_scan` (
	`id` text PRIMARY KEY NOT NULL,
	`scan_id` text NOT NULL,
	`release_id` text NOT NULL,
	`url` text NOT NULL,
	`checked_at` integer NOT NULL,
	`result` text NOT NULL,
	`detail` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`release_id`) REFERENCES `site_release`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "seo_scan_result_check" CHECK(result in ('ok', 'broken_internal', 'redirected', 'private', 'expired', 'unreachable'))
);
--> statement-breakpoint
CREATE INDEX `seo_scan_release_checked_idx` ON `seo_scan` (`release_id`,`checked_at`);--> statement-breakpoint
CREATE INDEX `seo_scan_scan_id_idx` ON `seo_scan` (`scan_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `seo_scan_scan_url_uq` ON `seo_scan` (`scan_id`,`url`);