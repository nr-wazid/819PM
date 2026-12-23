CREATE TABLE `resource_calendar_sync` (
	`id` text PRIMARY KEY NOT NULL,
	`resource_id` text NOT NULL,
	`connection_id` text NOT NULL,
	`provider` text NOT NULL,
	`calendar_id` text NOT NULL,
	`last_sync_at` integer,
	`last_error_code` text,
	`state` text DEFAULT 'stale' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`resource_id`) REFERENCES `resource`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "resource_calendar_sync_provider_check" CHECK(provider in ('google', 'outlook')),
	CONSTRAINT "resource_calendar_sync_state_check" CHECK(state in ('active', 'stale')),
	CONSTRAINT "resource_calendar_sync_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `resource_calendar_sync_uq` ON `resource_calendar_sync` (`resource_id`,`connection_id`,`calendar_id`);--> statement-breakpoint
CREATE INDEX `resource_calendar_sync_resource_idx` ON `resource_calendar_sync` (`resource_id`);
