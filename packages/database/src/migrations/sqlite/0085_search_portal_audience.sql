CREATE TABLE `search_index_state_new` (
	`audience` text PRIMARY KEY NOT NULL,
	`active_generation` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "search_index_state_audience_check" CHECK(audience in ('public', 'staff', 'portal')),
	CONSTRAINT "search_index_state_generation_check" CHECK(active_generation >= 0)
);
--> statement-breakpoint
INSERT INTO `search_index_state_new` (`audience`, `active_generation`, `updated_at`)
SELECT `audience`, `active_generation`, `updated_at` FROM `search_index_state`;
--> statement-breakpoint
INSERT OR IGNORE INTO `search_index_state_new` (`audience`, `active_generation`, `updated_at`) VALUES ('portal', 0, 0);
--> statement-breakpoint
DROP TABLE `search_index_state`;
--> statement-breakpoint
ALTER TABLE `search_index_state_new` RENAME TO `search_index_state`;
--> statement-breakpoint
CREATE TABLE `search_metric_new` (
	`day` text NOT NULL,
	`term_key` text NOT NULL,
	`scope` text NOT NULL,
	`results` integer DEFAULT 0 NOT NULL,
	`clicks` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`day`, `term_key`, `scope`),
	CONSTRAINT "search_metric_scope_check" CHECK(scope in ('public', 'staff', 'portal')),
	CONSTRAINT "search_metric_results_check" CHECK(results >= 0),
	CONSTRAINT "search_metric_clicks_check" CHECK(clicks >= 0)
);
--> statement-breakpoint
INSERT INTO `search_metric_new` (`day`, `term_key`, `scope`, `results`, `clicks`, `updated_at`)
SELECT `day`, `term_key`, `scope`, `results`, `clicks`, `updated_at` FROM `search_metric`;
--> statement-breakpoint
DROP TABLE `search_metric`;
--> statement-breakpoint
ALTER TABLE `search_metric_new` RENAME TO `search_metric`;
--> statement-breakpoint
CREATE TABLE `search_row_new` (
	`audience` text NOT NULL,
	`subject` text NOT NULL,
	`locale` text NOT NULL,
	`generation` integer NOT NULL,
	`projection` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`audience`, `subject`, `locale`, `generation`),
	CONSTRAINT "search_row_audience_check" CHECK(audience in ('public', 'staff', 'portal')),
	CONSTRAINT "search_row_generation_check" CHECK(generation > 0)
);
--> statement-breakpoint
INSERT INTO `search_row_new` (`audience`, `subject`, `locale`, `generation`, `projection`, `updated_at`)
SELECT `audience`, `subject`, `locale`, `generation`, `projection`, `updated_at` FROM `search_row`;
--> statement-breakpoint
DROP TABLE `search_row`;
--> statement-breakpoint
ALTER TABLE `search_row_new` RENAME TO `search_row`;
--> statement-breakpoint
CREATE INDEX `search_row_audience_generation_locale_idx` ON `search_row` (`audience`,`generation`,`locale`);
