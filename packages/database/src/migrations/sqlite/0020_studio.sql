CREATE TABLE `design` (
	`id` text PRIMARY KEY NOT NULL,
	`page_key` text NOT NULL,
	`locale` text NOT NULL,
	`head_revision_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "design_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `design_page_locale_uq` ON `design` (`page_key`,`locale`);--> statement-breakpoint
CREATE TABLE `design_binding` (
	`id` text PRIMARY KEY NOT NULL,
	`revision_id` text NOT NULL,
	`node_id` text NOT NULL,
	`prop` text NOT NULL,
	`field_id` text NOT NULL,
	`source_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`revision_id`) REFERENCES `design_revision`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `design_binding_revision_node_prop_uq` ON `design_binding` (`revision_id`,`node_id`,`prop`);--> statement-breakpoint
CREATE TABLE `design_revision` (
	`id` text PRIMARY KEY NOT NULL,
	`design_id` text NOT NULL,
	`base_revision_id` text,
	`schema_version` integer NOT NULL,
	`tree` text NOT NULL,
	`author_user_id` text NOT NULL,
	`issues` text NOT NULL,
	`status` text NOT NULL,
	`released_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`design_id`) REFERENCES `design`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "design_revision_status_check" CHECK(status in ('draft', 'released')),
	CONSTRAINT "design_revision_schema_version_check" CHECK(schema_version > 0),
	CONSTRAINT "design_revision_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `design_revision_design_idx` ON `design_revision` (`design_id`);