CREATE TABLE `quote` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`currency` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`current_revision_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "quote_status_check" CHECK(status in ('draft', 'sent', 'accepted', 'declined')),
	CONSTRAINT "quote_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `quote_contact_idx` ON `quote` (`contact_id`);--> statement-breakpoint
CREATE INDEX `quote_status_idx` ON `quote` (`status`);--> statement-breakpoint
CREATE TABLE `quote_revision` (
	`id` text PRIMARY KEY NOT NULL,
	`quote_id` text NOT NULL,
	`number` integer NOT NULL,
	`lines` text NOT NULL,
	`currency` text NOT NULL,
	`total_minor` integer NOT NULL,
	`valid_until` integer NOT NULL,
	`terms` text NOT NULL,
	`state` text DEFAULT 'draft' NOT NULL,
	`content_digest` text NOT NULL,
	`sent_at` integer,
	`approval_token_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`quote_id`) REFERENCES `quote`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "quote_revision_number_check" CHECK(number > 0),
	CONSTRAINT "quote_revision_total_check" CHECK(total_minor >= 0),
	CONSTRAINT "quote_revision_valid_until_check" CHECK(valid_until >= 0),
	CONSTRAINT "quote_revision_state_check" CHECK(state in ('draft', 'sent', 'superseded', 'accepted', 'declined')),
	CONSTRAINT "quote_revision_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quote_revision_quote_number_uq` ON `quote_revision` (`quote_id`,`number`);--> statement-breakpoint
CREATE INDEX `quote_revision_quote_idx` ON `quote_revision` (`quote_id`);--> statement-breakpoint
CREATE INDEX `quote_revision_state_idx` ON `quote_revision` (`state`);--> statement-breakpoint
CREATE TABLE `quote_decision` (
	`revision_id` text PRIMARY KEY NOT NULL,
	`quote_id` text NOT NULL,
	`actor_key` text NOT NULL,
	`outcome` text NOT NULL,
	`evidence_id` text,
	`revision_digest` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`revision_id`) REFERENCES `quote_revision`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`quote_id`) REFERENCES `quote`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`evidence_id`) REFERENCES `document_version`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "quote_decision_outcome_check" CHECK(outcome in ('accepted', 'declined'))
);
--> statement-breakpoint
CREATE INDEX `quote_decision_quote_idx` ON `quote_decision` (`quote_id`);
