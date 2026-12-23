CREATE TABLE `business` (
	`singleton` integer PRIMARY KEY DEFAULT true NOT NULL,
	`name` text NOT NULL,
	`locale` text NOT NULL,
	`currency` text NOT NULL,
	`contact` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "business_singleton_check" CHECK(singleton = 1),
	CONSTRAINT "business_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `business_exception` (
	`id` text PRIMARY KEY NOT NULL,
	`location_id` text NOT NULL,
	`day` text NOT NULL,
	`intervals` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `business_exception_location_day_uq` ON `business_exception` (`location_id`,`day`);--> statement-breakpoint
CREATE TABLE `business_hours` (
	`id` text PRIMARY KEY NOT NULL,
	`location_id` text NOT NULL,
	`weekday` integer NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "business_hours_weekday_check" CHECK(weekday >= 0 AND weekday <= 6)
);
--> statement-breakpoint
CREATE INDEX `business_hours_location_weekday_idx` ON `business_hours` (`location_id`,`weekday`);--> statement-breakpoint
CREATE TABLE `department` (
	`id` text PRIMARY KEY NOT NULL,
	`location_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `department_location_name_uq` ON `department` (`location_id`,`name`);--> statement-breakpoint
CREATE TABLE `location` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`address` text NOT NULL,
	`zone` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`hours_version` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "location_hours_version_check" CHECK(hours_version >= 0),
	CONSTRAINT "location_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `location_active_idx` ON `location` (`active`);