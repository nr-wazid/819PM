CREATE TABLE `funnel_version` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`version` integer NOT NULL,
	`steps` text NOT NULL,
	`goal` text NOT NULL,
	`inactivity_min` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "funnel_version_version_check" CHECK(version > 0),
	CONSTRAINT "funnel_version_inactivity_check" CHECK(inactivity_min > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `funnel_version_key_version_uq` ON `funnel_version` (`key`,`version`);--> statement-breakpoint
CREATE INDEX `funnel_version_key_idx` ON `funnel_version` (`key`);
--> statement-breakpoint
CREATE TABLE `funnel_journey` (
	`id` text PRIMARY KEY NOT NULL,
	`version_id` text NOT NULL,
	`correlation` text NOT NULL,
	`state` text NOT NULL,
	`last_at` integer NOT NULL,
	`completed_at` integer,
	`abandoned_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`version_id`) REFERENCES `funnel_version`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "funnel_journey_state_check" CHECK(state in ('active', 'completed', 'abandoned')),
	CONSTRAINT "funnel_journey_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `funnel_journey_version_correlation_uq` ON `funnel_journey` (`version_id`,`correlation`);--> statement-breakpoint
CREATE INDEX `funnel_journey_state_last_idx` ON `funnel_journey` (`state`,`last_at`);
--> statement-breakpoint
CREATE TABLE `funnel_step_fact` (
	`id` text PRIMARY KEY NOT NULL,
	`journey_id` text NOT NULL,
	`step_key` text NOT NULL,
	`source_key` text NOT NULL,
	`kind` text NOT NULL,
	`entity_id` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`journey_id`) REFERENCES `funnel_journey`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "funnel_step_fact_occurred_check" CHECK(occurred_at >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `funnel_step_fact_source_uq` ON `funnel_step_fact` (`journey_id`,`source_key`);--> statement-breakpoint
CREATE INDEX `funnel_step_fact_journey_step_idx` ON `funnel_step_fact` (`journey_id`,`step_key`);
