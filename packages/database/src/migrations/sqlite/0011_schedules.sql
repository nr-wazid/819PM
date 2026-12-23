CREATE TABLE `job_schedule` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`rule` text NOT NULL,
	`zone` text NOT NULL,
	`payload` text NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`catch_up_policy` text NOT NULL,
	`next_at` integer NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`timeout_ms` integer,
	`concurrency_key` text,
	`concurrency_limit` integer,
	`last_tick_at` integer,
	`last_job_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "job_schedule_catch_up_policy_check" CHECK(catch_up_policy in ('skip', 'run_once')),
	CONSTRAINT "job_schedule_timeout_check" CHECK(timeout_ms is null or timeout_ms > 0),
	CONSTRAINT "job_schedule_concurrency_check" CHECK((concurrency_key is null and concurrency_limit is null) or (concurrency_key is not null and concurrency_limit is not null and concurrency_limit > 0)),
	CONSTRAINT "job_schedule_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_schedule_name_unique` ON `job_schedule` (`name`);--> statement-breakpoint
CREATE INDEX `job_schedule_enabled_next_idx` ON `job_schedule` (`enabled`,`next_at`);--> statement-breakpoint
ALTER TABLE `job` ADD `timeout_ms` integer;--> statement-breakpoint
ALTER TABLE `job` ADD `concurrency_key` text;--> statement-breakpoint
ALTER TABLE `job` ADD `concurrency_limit` integer;