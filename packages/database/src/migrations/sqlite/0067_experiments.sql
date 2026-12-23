CREATE TABLE `experiment` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`target` text NOT NULL,
	`kind` text NOT NULL,
	`exclusion_group` text NOT NULL,
	`variants` text NOT NULL,
	`control_key` text NOT NULL,
	`weights` text,
	`goal` text,
	`state` text NOT NULL,
	`start_at` integer,
	`end_at` integer,
	`conversion_window_ms` integer,
	`outcome` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "experiment_kind_check" CHECK(kind in ('page', 'headline', 'form', 'offer')),
	CONSTRAINT "experiment_state_check" CHECK(state in ('draft', 'running', 'ended')),
	CONSTRAINT "experiment_conversion_window_check" CHECK(conversion_window_ms is null OR conversion_window_ms > 0),
	CONSTRAINT "experiment_window_check" CHECK(start_at is null OR end_at is null OR end_at > start_at),
	CONSTRAINT "experiment_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `experiment_state_group_idx` ON `experiment` (`state`,`exclusion_group`);
--> statement-breakpoint
CREATE TABLE `experiment_assignment` (
	`id` text PRIMARY KEY NOT NULL,
	`experiment_id` text NOT NULL,
	`exclusion_group` text NOT NULL,
	`subject_key` text NOT NULL,
	`variant_key` text NOT NULL,
	`exposed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`experiment_id`) REFERENCES `experiment`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "experiment_assignment_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `experiment_assignment_experiment_subject_uq` ON `experiment_assignment` (`experiment_id`,`subject_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `experiment_assignment_group_subject_uq` ON `experiment_assignment` (`exclusion_group`,`subject_key`);--> statement-breakpoint
CREATE INDEX `experiment_assignment_experiment_variant_idx` ON `experiment_assignment` (`experiment_id`,`variant_key`);
--> statement-breakpoint
CREATE TABLE `experiment_conversion` (
	`id` text PRIMARY KEY NOT NULL,
	`assignment_id` text NOT NULL,
	`experiment_id` text NOT NULL,
	`goal` text NOT NULL,
	`fact_key` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`assignment_id`) REFERENCES `experiment_assignment`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`experiment_id`) REFERENCES `experiment`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "experiment_conversion_occurred_check" CHECK(occurred_at >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `experiment_conversion_assignment_fact_uq` ON `experiment_conversion` (`assignment_id`,`fact_key`);--> statement-breakpoint
CREATE INDEX `experiment_conversion_experiment_idx` ON `experiment_conversion` (`experiment_id`,`occurred_at`);
