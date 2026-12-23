CREATE TABLE `cms_schema_migration` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_key` text NOT NULL,
	`from_schema_id` text NOT NULL,
	`proposed_fields` text NOT NULL,
	`report` text NOT NULL,
	`state` text NOT NULL,
	`promoted_schema_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`collection_key`) REFERENCES `cms_collection`(`key`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_schema_id`) REFERENCES `cms_schema`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`promoted_schema_id`) REFERENCES `cms_schema`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "cms_schema_migration_state_check" CHECK(state in ('planned', 'promoted', 'failed')),
	CONSTRAINT "cms_schema_migration_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `cms_schema_migration_collection_idx` ON `cms_schema_migration` (`collection_key`,`created_at`);