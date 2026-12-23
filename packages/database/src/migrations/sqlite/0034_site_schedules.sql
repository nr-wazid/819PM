CREATE TABLE `site_schedule` (
	`id` text PRIMARY KEY NOT NULL,
	`action` text NOT NULL,
	`scope` text NOT NULL,
	`page_key` text,
	`locale` text,
	`release_id` text,
	`base_generation` integer NOT NULL,
	`base_release_id` text,
	`scheduled_at` integer NOT NULL,
	`state` text DEFAULT 'scheduled' NOT NULL,
	`failure_code` text,
	`failure_detail` text,
	`applied_generation` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`release_id`) REFERENCES `site_release`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "site_schedule_action_check" CHECK(action in ('publish', 'unpublish', 'expire')),
	CONSTRAINT "site_schedule_scope_check" CHECK(scope in ('page', 'site')),
	CONSTRAINT "site_schedule_target_check" CHECK((scope = 'site' and page_key is null and locale is null) or (scope = 'page' and page_key is not null)),
	CONSTRAINT "site_schedule_state_check" CHECK(state in ('scheduled', 'applied', 'cancelled', 'missed', 'failed')),
	CONSTRAINT "site_schedule_base_generation_check" CHECK(base_generation >= 0),
	CONSTRAINT "site_schedule_applied_generation_check" CHECK(applied_generation is null or applied_generation > 0),
	CONSTRAINT "site_schedule_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `site_schedule_state_scheduled_idx` ON `site_schedule` (`state`,`scheduled_at`);