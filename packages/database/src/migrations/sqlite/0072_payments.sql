CREATE TABLE `payment` (
	`id` text PRIMARY KEY NOT NULL,
	`source_key` text NOT NULL,
	`purpose` text NOT NULL,
	`pricing_version` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`checkout_token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`reconciliation_reason` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "payment_amount_check" CHECK(amount_minor > 0),
	CONSTRAINT "payment_state_check" CHECK(state in ('pending', 'requires_action', 'settled', 'partially_refunded', 'refunded', 'failed', 'unknown', 'disputed', 'late')),
	CONSTRAINT "payment_version_check" CHECK(version > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_source_key_uq` ON `payment` (`source_key`);--> statement-breakpoint
CREATE INDEX `payment_state_idx` ON `payment` (`state`);--> statement-breakpoint
CREATE UNIQUE INDEX `payment_checkout_token_uq` ON `payment` (`checkout_token_hash`);--> statement-breakpoint
CREATE TABLE `payment_attempt_ref` (
	`id` text PRIMARY KEY NOT NULL,
	`payment_id` text NOT NULL,
	`connection_id` text NOT NULL,
	`key` text NOT NULL,
	`provider_ref` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_attempt_ref_key_uq` ON `payment_attempt_ref` (`key`);--> statement-breakpoint
CREATE UNIQUE INDEX `payment_attempt_ref_provider_uq` ON `payment_attempt_ref` (`connection_id`,`provider_ref`);--> statement-breakpoint
CREATE INDEX `payment_attempt_ref_payment_idx` ON `payment_attempt_ref` (`payment_id`);--> statement-breakpoint
CREATE TABLE `payment_movement` (
	`id` text PRIMARY KEY NOT NULL,
	`payment_id` text NOT NULL,
	`external_key` text NOT NULL,
	`kind` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`posted_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "payment_movement_kind_check" CHECK(kind in ('charge', 'refund')),
	CONSTRAINT "payment_movement_amount_check" CHECK((kind = 'charge' AND amount_minor > 0) OR (kind = 'refund' AND amount_minor < 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_movement_external_key_uq` ON `payment_movement` (`external_key`);--> statement-breakpoint
CREATE INDEX `payment_movement_payment_idx` ON `payment_movement` (`payment_id`);--> statement-breakpoint
CREATE TABLE `payment_refund` (
	`id` text PRIMARY KEY NOT NULL,
	`payment_id` text NOT NULL,
	`request_key` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "payment_refund_amount_check" CHECK(amount_minor > 0),
	CONSTRAINT "payment_refund_state_check" CHECK(state in ('pending', 'succeeded', 'failed', 'cancelled')),
	CONSTRAINT "payment_refund_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_refund_request_uq` ON `payment_refund` (`payment_id`,`request_key`);--> statement-breakpoint
CREATE INDEX `payment_refund_payment_idx` ON `payment_refund` (`payment_id`);
