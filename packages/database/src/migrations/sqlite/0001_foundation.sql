CREATE TABLE `job` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`due_at` integer NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`lease_until` integer,
	`fence` integer DEFAULT 0 NOT NULL,
	`attempt` integer DEFAULT 0 NOT NULL,
	`payload` text NOT NULL,
	`trace` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "job_state_check" CHECK(state in ('pending', 'leased', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "job_fence_check" CHECK(fence >= 0),
	CONSTRAINT "job_attempt_check" CHECK(attempt >= 0),
	CONSTRAINT "job_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_dedupe_key_unique` ON `job` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `job_state_due_idx` ON `job` (`state`,`due_at`);--> statement-breakpoint
CREATE TABLE `job_attempt` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`number` integer NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`result` text NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `job`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "job_attempt_number_check" CHECK(number > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_attempt_job_number_uq` ON `job_attempt` (`job_id`,`number`);--> statement-breakpoint
CREATE TABLE `policy_grant` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`role_id` text NOT NULL,
	`scope_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `policy_role`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `policy_grant_user_role_scope_uq` ON `policy_grant` (`user_id`,`role_id`,`scope_key`);--> statement-breakpoint
CREATE TABLE `policy_head` (
	`singleton` integer PRIMARY KEY DEFAULT true NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "policy_head_singleton_check" CHECK(singleton = 1),
	CONSTRAINT "policy_head_revision_check" CHECK(revision >= 0)
);
--> statement-breakpoint
CREATE TABLE `policy_role` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`system` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "policy_role_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `policy_role_name_unique` ON `policy_role` (`name`);--> statement-breakpoint
CREATE TABLE `policy_rule` (
	`id` text PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL,
	`ability` text NOT NULL,
	`scope` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `policy_role`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "policy_rule_scope_check" CHECK(scope in ('installation', 'branch', 'self'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `policy_rule_role_ability_scope_uq` ON `policy_rule` (`role_id`,`ability`,`scope`);--> statement-breakpoint
CREATE TABLE `probe` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`observed_at` integer NOT NULL,
	`latency_ms` integer NOT NULL,
	`state` text NOT NULL,
	`detail_code` text NOT NULL,
	CONSTRAINT "probe_state_check" CHECK(state in ('ok', 'degraded', 'failed')),
	CONSTRAINT "probe_latency_check" CHECK(latency_ms >= 0)
);
--> statement-breakpoint
CREATE INDEX `probe_key_observed_at_idx` ON `probe` (`key`,`observed_at`);