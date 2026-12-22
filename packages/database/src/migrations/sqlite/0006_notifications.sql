CREATE TABLE `notice` (
	`id` text PRIMARY KEY NOT NULL,
	`recipient_user_id` text NOT NULL,
	`source_key` text NOT NULL,
	`kind` text NOT NULL,
	`target` text NOT NULL,
	`severity` text NOT NULL,
	`read_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`recipient_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notice_severity_check" CHECK(severity in ('info', 'warning', 'critical'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notice_recipient_source_uq` ON `notice` (`recipient_user_id`,`source_key`);--> statement-breakpoint
CREATE INDEX `notice_recipient_read_idx` ON `notice` (`recipient_user_id`,`read_at`);--> statement-breakpoint
CREATE TABLE `notice_preference` (
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`channel` text NOT NULL,
	`mode` text NOT NULL,
	PRIMARY KEY(`user_id`, `kind`, `channel`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notice_preference_mode_check" CHECK(mode in ('immediate', 'digest', 'off'))
);
