CREATE TABLE `site_error` (
	`status` integer PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`message` text NOT NULL,
	`layout_key` text DEFAULT 'default' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_error_status_check" CHECK(status in (401, 403, 404, 500)),
	CONSTRAINT "site_error_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_site_page` (
	`key` text PRIMARY KEY NOT NULL,
	`access` text NOT NULL,
	`layout_key` text NOT NULL,
	`password_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_page_access_check" CHECK(access in ('public', 'protected', 'password')),
	CONSTRAINT "site_page_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
INSERT INTO `__new_site_page`("key", "access", "layout_key", "created_at", "updated_at", "revision") SELECT "key", "access", "layout_key", "created_at", "updated_at", "revision" FROM `site_page`;--> statement-breakpoint
DROP TABLE `site_page`;--> statement-breakpoint
ALTER TABLE `__new_site_page` RENAME TO `site_page`;--> statement-breakpoint
PRAGMA foreign_keys=ON;