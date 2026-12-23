CREATE TABLE `resource` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`capacity` integer DEFAULT 1 NOT NULL,
	`location_id` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`roster_zone` text,
	`roster_version` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "resource_kind_check" CHECK(kind in ('staff', 'room', 'chair', 'equipment')),
	CONSTRAINT "resource_capacity_check" CHECK(capacity > 0),
	CONSTRAINT "resource_enabled_check" CHECK(enabled in (0, 1)),
	CONSTRAINT "resource_roster_version_check" CHECK(roster_version >= 0),
	CONSTRAINT "resource_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `resource_location_kind_idx` ON `resource` (`location_id`,`kind`);--> statement-breakpoint
CREATE INDEX `resource_enabled_idx` ON `resource` (`enabled`);--> statement-breakpoint
CREATE TABLE `staff_profile` (
	`resource_id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`public_bio` text,
	`public_visible` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`resource_id`) REFERENCES `resource`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "staff_profile_public_visible_check" CHECK(public_visible in (0, 1)),
	CONSTRAINT "staff_profile_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_profile_user_uq` ON `staff_profile` (`user_id`);--> statement-breakpoint
CREATE TABLE `resource_qualification` (
	`resource_id` text NOT NULL,
	`service_id` text NOT NULL,
	`location_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`resource_id`, `service_id`, `location_id`),
	FOREIGN KEY (`resource_id`) REFERENCES `resource`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`service_id`) REFERENCES `catalog_service`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `resource_qualification_offering_idx` ON `resource_qualification` (`service_id`,`location_id`);--> statement-breakpoint
CREATE TABLE `offering_requirement` (
	`service_id` text NOT NULL,
	`location_id` text NOT NULL,
	`kind` text NOT NULL,
	`units` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`service_id`, `location_id`, `kind`),
	FOREIGN KEY (`service_id`) REFERENCES `catalog_service`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "offering_requirement_kind_check" CHECK(kind in ('staff', 'room', 'chair', 'equipment')),
	CONSTRAINT "offering_requirement_units_check" CHECK(units > 0)
);
--> statement-breakpoint
CREATE TABLE `resource_shift_rule` (
	`id` text PRIMARY KEY NOT NULL,
	`resource_id` text NOT NULL,
	`position` integer NOT NULL,
	`zone` text NOT NULL,
	`effective_date` text NOT NULL,
	`rule` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`resource_id`) REFERENCES `resource`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "resource_shift_rule_position_check" CHECK(position >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `resource_shift_rule_position_uq` ON `resource_shift_rule` (`resource_id`,`position`);--> statement-breakpoint
CREATE TABLE `resource_block` (
	`id` text PRIMARY KEY NOT NULL,
	`resource_id` text NOT NULL,
	`source_key` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`resource_id`) REFERENCES `resource`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "resource_block_range_check" CHECK(end_at > start_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `resource_block_source_uq` ON `resource_block` (`resource_id`,`source_key`);--> statement-breakpoint
CREATE INDEX `resource_block_range_idx` ON `resource_block` (`resource_id`,`start_at`,`end_at`);
