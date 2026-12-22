CREATE TABLE `login_throttle` (
	`key` text PRIMARY KEY NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL,
	`window_started_at` integer NOT NULL,
	`locked_until` integer,
	`updated_at` integer NOT NULL,
	CONSTRAINT "login_throttle_failures_check" CHECK(failures >= 0)
);
--> statement-breakpoint
CREATE TABLE `security_alert` (
	`id` text PRIMARY KEY NOT NULL,
	`rule` text NOT NULL,
	`fingerprint` text NOT NULL,
	`severity` text NOT NULL,
	`state` text NOT NULL,
	`first_at` integer NOT NULL,
	`last_at` integer NOT NULL,
	`occurrences` integer DEFAULT 1 NOT NULL,
	`acknowledged_at` integer,
	`acknowledged_by` text,
	`acknowledgement_reason` text,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "security_alert_severity_check" CHECK(severity in ('info', 'warning', 'critical')),
	CONSTRAINT "security_alert_state_check" CHECK(state in ('open', 'acknowledged')),
	CONSTRAINT "security_alert_occurrences_check" CHECK(occurrences > 0),
	CONSTRAINT "security_alert_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `security_alert_fingerprint_unique` ON `security_alert` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `security_alert_state_last_at_idx` ON `security_alert` (`state`,`last_at`);--> statement-breakpoint
CREATE INDEX `security_alert_rule_idx` ON `security_alert` (`rule`);--> statement-breakpoint
CREATE TABLE `session_warning` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`alert_id` text,
	`created_at` integer NOT NULL,
	`acknowledged_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`alert_id`) REFERENCES `security_alert`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `session_warning_user_created_idx` ON `session_warning` (`user_id`,`created_at`);