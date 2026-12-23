CREATE TABLE `cms_collection` (
	`key` text PRIMARY KEY NOT NULL,
	`active_schema_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "cms_collection_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `cms_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_key` text NOT NULL,
	`head_revision_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`collection_key`) REFERENCES `cms_collection`(`key`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "cms_entry_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `cms_entry_collection_idx` ON `cms_entry` (`collection_key`);--> statement-breakpoint
CREATE TABLE `cms_entry_revision` (
	`id` text PRIMARY KEY NOT NULL,
	`entry_id` text NOT NULL,
	`schema_id` text NOT NULL,
	`locale` text NOT NULL,
	`data` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`entry_id`) REFERENCES `cms_entry`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`schema_id`) REFERENCES `cms_schema`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "cms_entry_revision_status_check" CHECK(status in ('draft', 'published', 'superseded')),
	CONSTRAINT "cms_entry_revision_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `cms_entry_revision_entry_locale_idx` ON `cms_entry_revision` (`entry_id`,`locale`);--> statement-breakpoint
CREATE TABLE `cms_field_binding` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_key` text NOT NULL,
	`field_id` text NOT NULL,
	`consumer` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`collection_key`) REFERENCES `cms_collection`(`key`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cms_field_binding_uq` ON `cms_field_binding` (`collection_key`,`field_id`,`consumer`);--> statement-breakpoint
CREATE TABLE `cms_relation` (
	`id` text PRIMARY KEY NOT NULL,
	`source_revision_id` text NOT NULL,
	`field_key` text NOT NULL,
	`target_key` text NOT NULL,
	`position` integer NOT NULL,
	FOREIGN KEY (`source_revision_id`) REFERENCES `cms_entry_revision`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cms_relation_source_field_pos_uq` ON `cms_relation` (`source_revision_id`,`field_key`,`position`);--> statement-breakpoint
CREATE TABLE `cms_schema` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_key` text NOT NULL,
	`number` integer NOT NULL,
	`fields` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`collection_key`) REFERENCES `cms_collection`(`key`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "cms_schema_number_check" CHECK(number > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cms_schema_collection_number_uq` ON `cms_schema` (`collection_key`,`number`);--> statement-breakpoint
CREATE TABLE `cms_unique_value` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_key` text NOT NULL,
	`field_id` text NOT NULL,
	`scope` text NOT NULL,
	`value` text NOT NULL,
	`owner_entry_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`collection_key`) REFERENCES `cms_collection`(`key`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_entry_id`) REFERENCES `cms_entry`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cms_unique_value_uq` ON `cms_unique_value` (`collection_key`,`field_id`,`scope`,`value`);--> statement-breakpoint
CREATE INDEX `cms_unique_value_owner_idx` ON `cms_unique_value` (`owner_entry_id`);