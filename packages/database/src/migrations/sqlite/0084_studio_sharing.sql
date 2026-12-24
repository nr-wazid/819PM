ALTER TABLE `design_binding` ADD COLUMN `subfield` text;--> statement-breakpoint
CREATE TABLE `design_shared_section` (
	`key` text PRIMARY KEY NOT NULL,
	`content` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`updated_by_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "design_shared_section_revision_check" CHECK(revision > 0)
);
