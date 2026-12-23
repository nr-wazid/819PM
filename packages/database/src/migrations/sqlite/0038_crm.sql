CREATE TABLE `crm_activity` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`source_key` text NOT NULL,
	`kind` text NOT NULL,
	`at` integer NOT NULL,
	`summary` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crm_activity_source_key_unique` ON `crm_activity` (`source_key`);--> statement-breakpoint
CREATE INDEX `crm_activity_contact_at_idx` ON `crm_activity` (`contact_id`,`at`);--> statement-breakpoint
CREATE TABLE `crm_channel` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`kind` text NOT NULL,
	`normalized` text NOT NULL,
	`verified_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "crm_channel_kind_check" CHECK(kind in ('email', 'phone', 'subject'))
);
--> statement-breakpoint
CREATE INDEX `crm_channel_lookup_idx` ON `crm_channel` (`kind`,`normalized`);--> statement-breakpoint
CREATE INDEX `crm_channel_contact_idx` ON `crm_channel` (`contact_id`);--> statement-breakpoint
CREATE TABLE `crm_contact` (
	`id` text PRIMARY KEY NOT NULL,
	`display` text NOT NULL,
	`owner_user_id` text,
	`state` text DEFAULT 'active' NOT NULL,
	`merged_into_id` text,
	`fields` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_contact_state_check" CHECK(state in ('active', 'candidate', 'merged')),
	CONSTRAINT "crm_contact_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `crm_contact_state_idx` ON `crm_contact` (`state`);--> statement-breakpoint
CREATE INDEX `crm_contact_merged_into_idx` ON `crm_contact` (`merged_into_id`);--> statement-breakpoint
CREATE TABLE `crm_lead` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`stage_id` text NOT NULL,
	`source` text NOT NULL,
	`score` integer DEFAULT 0 NOT NULL,
	`assigned_user_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`stage_id`) REFERENCES `crm_stage`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "crm_lead_score_check" CHECK(score >= 0),
	CONSTRAINT "crm_lead_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `crm_lead_contact_idx` ON `crm_lead` (`contact_id`);--> statement-breakpoint
CREATE INDEX `crm_lead_stage_idx` ON `crm_lead` (`stage_id`);--> statement-breakpoint
CREATE TABLE `crm_merge` (
	`id` text PRIMARY KEY NOT NULL,
	`canonical_contact_id` text NOT NULL,
	`source_contact_id` text NOT NULL,
	`choices` text DEFAULT '{}' NOT NULL,
	`mapping` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`reversed_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`canonical_contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "crm_merge_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `crm_merge_canonical_idx` ON `crm_merge` (`canonical_contact_id`);--> statement-breakpoint
CREATE INDEX `crm_merge_source_idx` ON `crm_merge` (`source_contact_id`);--> statement-breakpoint
CREATE TABLE `crm_note` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`author_user_id` text NOT NULL,
	`visibility` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "crm_note_visibility_check" CHECK(visibility in ('team', 'private')),
	CONSTRAINT "crm_note_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `crm_note_contact_idx` ON `crm_note` (`contact_id`);--> statement-breakpoint
CREATE TABLE `crm_review` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`candidate_contact_ids` text DEFAULT '[]' NOT NULL,
	`new_contact_id` text,
	`source_key` text,
	`detail` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`resolved_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_review_kind_check" CHECK(kind in ('duplicate_candidate', 'ambiguous_channel')),
	CONSTRAINT "crm_review_status_check" CHECK(status in ('open', 'resolved', 'dismissed')),
	CONSTRAINT "crm_review_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `crm_review_status_idx` ON `crm_review` (`status`);--> statement-breakpoint
CREATE INDEX `crm_review_new_contact_idx` ON `crm_review` (`new_contact_id`);--> statement-breakpoint
CREATE TABLE `crm_stage` (
	`id` text PRIMARY KEY NOT NULL,
	`pipeline` text NOT NULL,
	`label` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_stage_position_check" CHECK(position > 0),
	CONSTRAINT "crm_stage_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crm_stage_pipeline_label_uq` ON `crm_stage` (`pipeline`,`label`);--> statement-breakpoint
CREATE UNIQUE INDEX `crm_stage_pipeline_position_uq` ON `crm_stage` (`pipeline`,`position`);
--> statement-breakpoint
INSERT OR IGNORE INTO `crm_stage` (`id`, `pipeline`, `label`, `position`, `created_at`, `updated_at`, `revision`) VALUES ('crm-stage-new', 'default', 'New', 1, 0, 0, 1);
