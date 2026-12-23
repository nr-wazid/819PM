CREATE TABLE `queue_state` (
	`location_id` text PRIMARY KEY NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "queue_state_version_check" CHECK(version >= 0)
);
--> statement-breakpoint
CREATE TABLE `queue_ticket` (
	`id` text PRIMARY KEY NOT NULL,
	`location_id` text NOT NULL,
	`day` text NOT NULL,
	`number` integer NOT NULL,
	`booking_id` text,
	`contact_id` text,
	`urgency` integer DEFAULT 0 NOT NULL,
	`state` text DEFAULT 'waiting' NOT NULL,
	`arrived_at` integer NOT NULL,
	`called_at` integer,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`booking_id`) REFERENCES `booking`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "queue_ticket_number_check" CHECK(number > 0),
	CONSTRAINT "queue_ticket_urgency_check" CHECK(urgency >= 0 and urgency <= 10),
	CONSTRAINT "queue_ticket_state_check" CHECK(state in ('waiting', 'called', 'serving', 'completed', 'skipped', 'left')),
	CONSTRAINT "queue_ticket_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `queue_ticket_location_day_number_uq` ON `queue_ticket` (`location_id`,`day`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `queue_ticket_booking_uq` ON `queue_ticket` (`booking_id`);--> statement-breakpoint
CREATE INDEX `queue_ticket_queue_idx` ON `queue_ticket` (`location_id`,`day`,`state`,`urgency`,`arrived_at`);--> statement-breakpoint
CREATE TABLE `queue_wait_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`location_id` text NOT NULL,
	`service_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`window` text NOT NULL,
	`joined_at` integer NOT NULL,
	`state` text DEFAULT 'waiting' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`service_id`) REFERENCES `catalog_service`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "queue_wait_entry_state_check" CHECK(state in ('waiting', 'invited', 'accepted', 'declined', 'expired', 'left')),
	CONSTRAINT "queue_wait_entry_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `queue_wait_entry_queue_idx` ON `queue_wait_entry` (`location_id`,`service_id`,`state`,`joined_at`);--> statement-breakpoint
CREATE TABLE `queue_wait_invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`entry_id` text NOT NULL,
	`location_id` text NOT NULL,
	`service_id` text NOT NULL,
	`hold_id` text NOT NULL,
	`until_at` integer NOT NULL,
	`state` text DEFAULT 'offered' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`entry_id`) REFERENCES `queue_wait_entry`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`service_id`) REFERENCES `catalog_service`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`hold_id`) REFERENCES `booking_hold`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "queue_wait_invitation_state_check" CHECK(state in ('offered', 'accepted', 'declined', 'expired')),
	CONSTRAINT "queue_wait_invitation_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `queue_wait_invitation_hold_uq` ON `queue_wait_invitation` (`hold_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `queue_wait_invitation_entry_uq` ON `queue_wait_invitation` (`entry_id`);--> statement-breakpoint
CREATE INDEX `queue_wait_invitation_offered_idx` ON `queue_wait_invitation` (`location_id`,`state`,`until_at`);
