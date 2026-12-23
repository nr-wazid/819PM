CREATE TABLE `loyalty_account` (
	`contact_id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `loyalty_program` (
	`id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`earn_rules` text NOT NULL,
	`expiry` text NOT NULL,
	`active` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "loyalty_program_version_check" CHECK(version > 0),
	CONSTRAINT "loyalty_program_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loyalty_program_version_uq` ON `loyalty_program` (`version`);--> statement-breakpoint
CREATE TABLE `loyalty_reward` (
	`id` text PRIMARY KEY NOT NULL,
	`program_id` text NOT NULL,
	`cost` integer NOT NULL,
	`benefit` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `loyalty_program`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "loyalty_reward_cost_check" CHECK(cost > 0),
	CONSTRAINT "loyalty_reward_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `loyalty_reward_program_idx` ON `loyalty_reward` (`program_id`);--> statement-breakpoint
CREATE TABLE `loyalty_points` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`program_id` text NOT NULL,
	`change` integer NOT NULL,
	`kind` text NOT NULL,
	`source_key` text NOT NULL,
	`expires_at` integer,
	`reverses_id` text,
	`reward_id` text,
	`reason` text,
	`at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`) REFERENCES `loyalty_program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reverses_id`) REFERENCES `loyalty_points`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reward_id`) REFERENCES `loyalty_reward`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "loyalty_points_change_check" CHECK(change <> 0),
	CONSTRAINT "loyalty_points_kind_check" CHECK(kind in ('earn', 'redeem', 'reverse', 'adjust'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loyalty_points_source_key_uq` ON `loyalty_points` (`source_key`);--> statement-breakpoint
CREATE INDEX `loyalty_points_contact_idx` ON `loyalty_points` (`contact_id`);--> statement-breakpoint
CREATE INDEX `loyalty_points_program_idx` ON `loyalty_points` (`program_id`);--> statement-breakpoint
CREATE TABLE `loyalty_points_consumption` (
	`id` text PRIMARY KEY NOT NULL,
	`redeem_entry_id` text NOT NULL,
	`earn_entry_id` text NOT NULL,
	`points` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`redeem_entry_id`) REFERENCES `loyalty_points`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`earn_entry_id`) REFERENCES `loyalty_points`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "loyalty_consumption_points_check" CHECK(points > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loyalty_points_consumption_pair_uq` ON `loyalty_points_consumption` (`redeem_entry_id`,`earn_entry_id`);--> statement-breakpoint
CREATE INDEX `loyalty_points_consumption_earn_idx` ON `loyalty_points_consumption` (`earn_entry_id`);
