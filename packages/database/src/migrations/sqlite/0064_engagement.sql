CREATE TABLE `engagement_placement` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`slot` text NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`group_key` text NOT NULL,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "engagement_placement_kind_check" CHECK(kind in ('banner', 'inline', 'modal', 'fullscreen', 'slide_in', 'sidebar', 'floating', 'sticky_mobile')),
	CONSTRAINT "engagement_placement_state_check" CHECK(state in ('draft', 'active', 'paused', 'archived')),
	CONSTRAINT "engagement_placement_priority_check" CHECK(priority >= 0),
	CONSTRAINT "engagement_placement_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `engagement_placement_state_priority_idx` ON `engagement_placement` (`state`,`priority`);
--> statement-breakpoint
CREATE TABLE `engagement_creative` (
	`id` text PRIMARY KEY NOT NULL,
	`placement_id` text NOT NULL,
	`design_revision_id` text,
	`name` text NOT NULL,
	`content` text NOT NULL,
	`trigger` text NOT NULL,
	`audience` text NOT NULL,
	`schedule` text,
	`caps` text NOT NULL,
	`action` text NOT NULL,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`placement_id`) REFERENCES `engagement_placement`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`design_revision_id`) REFERENCES `design_revision`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "engagement_creative_state_check" CHECK(state in ('draft', 'scheduled', 'active', 'paused', 'expired', 'archived')),
	CONSTRAINT "engagement_creative_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `engagement_creative_placement_state_idx` ON `engagement_creative` (`placement_id`,`state`);
--> statement-breakpoint
CREATE TABLE `engagement_exposure` (
	`id` text PRIMARY KEY NOT NULL,
	`creative_id` text NOT NULL,
	`scope_key` text NOT NULL,
	`window_key` text NOT NULL,
	`shown` integer DEFAULT 0 NOT NULL,
	`last_shown_at` integer,
	`dismissed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`creative_id`) REFERENCES `engagement_creative`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "engagement_exposure_shown_check" CHECK(shown >= 0),
	CONSTRAINT "engagement_exposure_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `engagement_exposure_scope_window_uq` ON `engagement_exposure` (`creative_id`,`scope_key`,`window_key`);--> statement-breakpoint
CREATE INDEX `engagement_exposure_creative_scope_idx` ON `engagement_exposure` (`creative_id`,`scope_key`,`last_shown_at`);
--> statement-breakpoint
CREATE TABLE `engagement_display` (
	`id` text PRIMARY KEY NOT NULL,
	`creative_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`exposure_id` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`creative_id`) REFERENCES `engagement_creative`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exposure_id`) REFERENCES `engagement_exposure`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "engagement_display_at_check" CHECK(at >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `engagement_display_idem_uq` ON `engagement_display` (`creative_id`,`idempotency_key`);
