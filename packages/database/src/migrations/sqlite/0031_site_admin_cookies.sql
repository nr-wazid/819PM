CREATE TABLE `site_cookie_category` (
	`key` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`required` integer DEFAULT false NOT NULL,
	`default_enabled` integer DEFAULT false NOT NULL,
	`purpose` text,
	`channel` text,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "site_cookie_category_version_check" CHECK(version > 0)
);
--> statement-breakpoint
ALTER TABLE `site_legal_page` ADD `title` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `site_legal_page` ADD `body` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `site_script` ADD `origin` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `site_script` ADD `consent_category` text DEFAULT 'analytics' NOT NULL;
--> statement-breakpoint
INSERT OR IGNORE INTO `site_cookie_category` (`key`, `name`, `description`, `required`, `default_enabled`, `purpose`, `channel`, `version`, `updated_at`) VALUES ('necessary', 'Necessary', 'Required for sign-in, security and core site operation.', 1, 1, NULL, NULL, 1, 0);
--> statement-breakpoint
INSERT OR IGNORE INTO `site_cookie_category` (`key`, `name`, `description`, `required`, `default_enabled`, `purpose`, `channel`, `version`, `updated_at`) VALUES ('analytics', 'Analytics', 'Optional measurement of visits and aggregate usage.', 0, 0, 'analytics', 'web', 1, 0);
--> statement-breakpoint
INSERT OR IGNORE INTO `site_cookie_category` (`key`, `name`, `description`, `required`, `default_enabled`, `purpose`, `channel`, `version`, `updated_at`) VALUES ('marketing', 'Marketing', 'Optional campaign and advertising measurement.', 0, 0, 'marketing_email', 'email', 1, 0);
