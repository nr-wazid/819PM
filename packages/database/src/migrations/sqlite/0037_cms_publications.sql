CREATE TABLE `cms_publication` (
	`id` text PRIMARY KEY NOT NULL,
	`collection_key` text NOT NULL,
	`entry_id` text NOT NULL,
	`revision_id` text NOT NULL,
	`locale` text NOT NULL,
	`template_page_key` text NOT NULL,
	`page_key` text NOT NULL,
	`slug` text NOT NULL,
	`path` text NOT NULL,
	`state` text DEFAULT 'published' NOT NULL,
	`expires_at` integer,
	`published_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`collection_key`) REFERENCES `cms_collection`(`key`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`entry_id`) REFERENCES `cms_entry`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`revision_id`) REFERENCES `cms_entry_revision`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "cms_publication_state_check" CHECK(state in ('published', 'expired', 'removed')),
	CONSTRAINT "cms_publication_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cms_publication_entry_locale_uq` ON `cms_publication` (`collection_key`,`entry_id`,`locale`);--> statement-breakpoint
CREATE UNIQUE INDEX `cms_publication_page_locale_uq` ON `cms_publication` (`page_key`,`locale`);--> statement-breakpoint
CREATE INDEX `cms_publication_state_idx` ON `cms_publication` (`state`,`page_key`);--> statement-breakpoint
CREATE TABLE `cms_publication_binding` (
	`id` text PRIMARY KEY NOT NULL,
	`publication_id` text NOT NULL,
	`node_id` text NOT NULL,
	`prop` text NOT NULL,
	`field_id` text NOT NULL,
	`source_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`publication_id`) REFERENCES `cms_publication`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cms_publication_binding_uq` ON `cms_publication_binding` (`publication_id`,`node_id`,`prop`,`field_id`,`source_key`);