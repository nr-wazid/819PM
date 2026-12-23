CREATE TABLE `search_index_state` (
	`audience` text PRIMARY KEY NOT NULL,
	`active_generation` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "search_index_state_audience_check" CHECK(audience in ('public', 'staff')),
	CONSTRAINT "search_index_state_generation_check" CHECK(active_generation >= 0)
);
--> statement-breakpoint
CREATE TABLE `search_metric` (
	`day` text NOT NULL,
	`term_key` text NOT NULL,
	`scope` text NOT NULL,
	`results` integer DEFAULT 0 NOT NULL,
	`clicks` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`day`, `term_key`, `scope`),
	CONSTRAINT "search_metric_scope_check" CHECK(scope in ('public', 'staff')),
	CONSTRAINT "search_metric_results_check" CHECK(results >= 0),
	CONSTRAINT "search_metric_clicks_check" CHECK(clicks >= 0)
);
--> statement-breakpoint
CREATE TABLE `search_row` (
	`audience` text NOT NULL,
	`subject` text NOT NULL,
	`locale` text NOT NULL,
	`generation` integer NOT NULL,
	`projection` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`audience`, `subject`, `locale`, `generation`),
	CONSTRAINT "search_row_audience_check" CHECK(audience in ('public', 'staff')),
	CONSTRAINT "search_row_generation_check" CHECK(generation > 0)
);
--> statement-breakpoint
CREATE INDEX `search_row_audience_generation_locale_idx` ON `search_row` (`audience`,`generation`,`locale`);
--> statement-breakpoint
INSERT OR IGNORE INTO `search_index_state` (`audience`, `active_generation`, `updated_at`) VALUES ('public', 0, 0), ('staff', 0, 0);
