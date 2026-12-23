CREATE TABLE `payment_provider_event` (
	`id` text PRIMARY KEY NOT NULL,
	`payment_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`state` text DEFAULT 'deferred' NOT NULL,
	`received_at` integer NOT NULL,
	`applied_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "payment_provider_event_state_check" CHECK(state in ('deferred', 'applied', 'failed')),
	CONSTRAINT "payment_provider_event_type_check" CHECK(type in ('payment.settled', 'refund.succeeded', 'dispute.opened', 'dispute.resolved')),
	CONSTRAINT "payment_provider_event_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_provider_event_provider_uq` ON `payment_provider_event` (`provider_id`);--> statement-breakpoint
CREATE INDEX `payment_provider_event_payment_state_idx` ON `payment_provider_event` (`payment_id`,`state`);
--> statement-breakpoint
CREATE TABLE `payment_dispute` (
	`id` text PRIMARY KEY NOT NULL,
	`payment_id` text NOT NULL,
	`provider_dispute_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`state` text DEFAULT 'opened' NOT NULL,
	`reason` text,
	`opened_at` integer NOT NULL,
	`resolved_at` integer,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "payment_dispute_amount_check" CHECK(amount_minor > 0),
	CONSTRAINT "payment_dispute_state_check" CHECK(state in ('opened', 'won', 'lost')),
	CONSTRAINT "payment_dispute_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_dispute_provider_uq` ON `payment_dispute` (`payment_id`,`provider_dispute_id`);--> statement-breakpoint
CREATE INDEX `payment_dispute_payment_state_idx` ON `payment_dispute` (`payment_id`,`state`);
