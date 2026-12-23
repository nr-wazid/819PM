CREATE TABLE `form` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`live_version_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "form_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `form_key_uq` ON `form` (`key`);--> statement-breakpoint
CREATE TABLE `form_version` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`number` integer NOT NULL,
	`fields` text NOT NULL,
	`steps` text NOT NULL,
	`conditions` text NOT NULL,
	`actions` text NOT NULL,
	`created_at` integer NOT NULL,
	`published_at` integer,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "form_version_number_check" CHECK(number > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `form_version_form_number_uq` ON `form_version` (`form_id`,`number`);--> statement-breakpoint
CREATE TABLE `form_submission` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`version_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_hash` text NOT NULL,
	`subject_key` text NOT NULL,
	`answers` text NOT NULL,
	`attribution` text NOT NULL,
	`identity_status` text NOT NULL,
	`contact_id` text,
	`review_id` text,
	`activity_id` text,
	`status` text NOT NULL,
	`rate_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`version_id`) REFERENCES `form_version`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "form_submission_status_check" CHECK(status in ('received', 'processed', 'failed')),
	CONSTRAINT "form_submission_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `form_submission_version_idem_uq` ON `form_submission` (`version_id`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `form_submission_form_created_idx` ON `form_submission` (`form_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `form_submission_rate_idx` ON `form_submission` (`form_id`,`rate_key`,`created_at`);--> statement-breakpoint
CREATE TABLE `form_submission_action` (
	`id` text PRIMARY KEY NOT NULL,
	`submission_id` text NOT NULL,
	`action_key` text NOT NULL,
	`action_kind` text NOT NULL,
	`outcome` text NOT NULL,
	`detail` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`submission_id`) REFERENCES `form_submission`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "form_submission_action_outcome_check" CHECK(outcome in ('completed', 'queued', 'failed', 'skipped')),
	CONSTRAINT "form_submission_action_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `form_submission_action_uq` ON `form_submission_action` (`submission_id`,`action_key`);
