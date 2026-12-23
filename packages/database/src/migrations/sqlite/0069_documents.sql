CREATE TABLE `document_checklist` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`due_at` integer,
	`state` text DEFAULT 'open' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "document_checklist_state_check" CHECK(state in ('open', 'completed', 'cancelled')),
	CONSTRAINT "document_checklist_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `document_checklist_contact_idx` ON `document_checklist` (`contact_id`);--> statement-breakpoint
CREATE INDEX `document_checklist_owner_state_idx` ON `document_checklist` (`owner_user_id`,`state`);--> statement-breakpoint
CREATE TABLE `document_item` (
	`id` text PRIMARY KEY NOT NULL,
	`checklist_id` text NOT NULL,
	`label` text NOT NULL,
	`required` integer DEFAULT 1 NOT NULL,
	`allowed_types` text NOT NULL,
	`state` text DEFAULT 'requested' NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`checklist_id`) REFERENCES `document_checklist`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "document_item_required_check" CHECK(required in (0, 1)),
	CONSTRAINT "document_item_state_check" CHECK(state in ('requested', 'quarantined', 'ready_for_review', 'accepted', 'needs_changes')),
	CONSTRAINT "document_item_position_check" CHECK(position >= 0),
	CONSTRAINT "document_item_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `document_item_checklist_position_idx` ON `document_item` (`checklist_id`,`position`);--> statement-breakpoint
CREATE TABLE `document_version` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`number` integer NOT NULL,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`blob_key` text NOT NULL,
	`digest` text NOT NULL,
	`state` text DEFAULT 'quarantined' NOT NULL,
	`review_reason` text,
	`reviewed_by_user_id` text,
	`reviewed_at` integer,
	`uploaded_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `document_item`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reviewed_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "document_version_number_check" CHECK(number > 0),
	CONSTRAINT "document_version_size_check" CHECK(size >= 0),
	CONSTRAINT "document_version_state_check" CHECK(state in ('quarantined', 'ready_for_review', 'accepted', 'needs_changes')),
	CONSTRAINT "document_version_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_version_item_number_uq` ON `document_version` (`item_id`,`number`);--> statement-breakpoint
CREATE INDEX `document_version_item_idx` ON `document_version` (`item_id`);--> statement-breakpoint
CREATE INDEX `document_version_state_idx` ON `document_version` (`state`);--> statement-breakpoint
CREATE TABLE `document_file_grant` (
	`id` text PRIMARY KEY NOT NULL,
	`version_id` text NOT NULL,
	`subject` text NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`version_id`) REFERENCES `document_version`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "document_file_grant_expires_check" CHECK(expires_at >= 0),
	CONSTRAINT "document_file_grant_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `document_file_grant_version_subject_idx` ON `document_file_grant` (`version_id`,`subject`);--> statement-breakpoint
CREATE INDEX `document_file_grant_subject_idx` ON `document_file_grant` (`subject`);
