CREATE TABLE `booking_series` (
	`id` text PRIMARY KEY NOT NULL,
	`rule` text NOT NULL,
	`zone` text NOT NULL,
	`until` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `booking_hold` (
	`id` text PRIMARY KEY NOT NULL,
	`service_id` text NOT NULL,
	`location_id` text NOT NULL,
	`owner_key` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_hash` text NOT NULL,
	`contact` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`occupied_from` integer NOT NULL,
	`occupied_to` integer NOT NULL,
	`zone` text NOT NULL,
	`expires_at` integer NOT NULL,
	`state` text DEFAULT 'active' NOT NULL,
	`terms` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`service_id`) REFERENCES `catalog_service`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "booking_hold_state_check" CHECK(state in ('active', 'converted', 'expired', 'released')),
	CONSTRAINT "booking_hold_range_check" CHECK(end_at > start_at and occupied_to > occupied_from),
	CONSTRAINT "booking_hold_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `booking_hold_idempotency_uq` ON `booking_hold` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `booking_hold_location_window_idx` ON `booking_hold` (`location_id`,`start_at`,`end_at`);--> statement-breakpoint
CREATE INDEX `booking_hold_state_expires_idx` ON `booking_hold` (`state`,`expires_at`);--> statement-breakpoint
CREATE TABLE `booking` (
	`id` text PRIMARY KEY NOT NULL,
	`hold_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`service_id` text NOT NULL,
	`location_id` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`occupied_from` integer NOT NULL,
	`occupied_to` integer NOT NULL,
	`zone` text NOT NULL,
	`status` text NOT NULL,
	`series_id` text,
	`policy` text NOT NULL,
	`identity_status` text NOT NULL,
	`review_id` text,
	`activity_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`cancelled_at` integer,
	`completed_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`hold_id`) REFERENCES `booking_hold`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_id`) REFERENCES `catalog_service`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`series_id`) REFERENCES `booking_series`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "booking_status_check" CHECK(status in ('confirmed', 'cancelled', 'completed', 'no_show')),
	CONSTRAINT "booking_range_check" CHECK(end_at > start_at and occupied_to > occupied_from),
	CONSTRAINT "booking_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `booking_hold_uq` ON `booking` (`hold_id`);--> statement-breakpoint
CREATE INDEX `booking_location_start_idx` ON `booking` (`location_id`,`start_at`);--> statement-breakpoint
CREATE INDEX `booking_contact_idx` ON `booking` (`contact_id`);--> statement-breakpoint
CREATE INDEX `booking_status_idx` ON `booking` (`status`);--> statement-breakpoint
CREATE TABLE `booking_allocation` (
	`id` text PRIMARY KEY NOT NULL,
	`resource_id` text NOT NULL,
	`hold_id` text NOT NULL,
	`booking_id` text,
	`kind` text NOT NULL,
	`units` integer DEFAULT 1 NOT NULL,
	`from_utc` integer NOT NULL,
	`to_utc` integer NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`resource_id`) REFERENCES `resource`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`hold_id`) REFERENCES `booking_hold`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`booking_id`) REFERENCES `booking`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "booking_allocation_status_check" CHECK(status in ('active', 'converted', 'released')),
	CONSTRAINT "booking_allocation_units_check" CHECK(units > 0),
	CONSTRAINT "booking_allocation_range_check" CHECK(to_utc > from_utc),
	CONSTRAINT "booking_allocation_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `booking_allocation_resource_range_idx` ON `booking_allocation` (`resource_id`,`from_utc`,`to_utc`);--> statement-breakpoint
CREATE INDEX `booking_allocation_hold_idx` ON `booking_allocation` (`hold_id`);--> statement-breakpoint
CREATE INDEX `booking_allocation_booking_idx` ON `booking_allocation` (`booking_id`);--> statement-breakpoint
CREATE INDEX `booking_allocation_status_idx` ON `booking_allocation` (`status`);--> statement-breakpoint
CREATE TABLE `booking_history` (
	`id` text PRIMARY KEY NOT NULL,
	`booking_id` text NOT NULL,
	`seq` integer NOT NULL,
	`action` text NOT NULL,
	`actor_key` text NOT NULL,
	`detail` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`booking_id`) REFERENCES `booking`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "booking_history_seq_check" CHECK(seq > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `booking_history_booking_seq_uq` ON `booking_history` (`booking_id`,`seq`);
