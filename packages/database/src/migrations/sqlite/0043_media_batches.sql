CREATE TABLE `asset_batch` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_key` text,
	`folder_id` text,
	`visibility` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "asset_batch_visibility_check" CHECK(visibility in ('public', 'restricted'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_batch_key_uq` ON `asset_batch` (`batch_key`);--> statement-breakpoint
CREATE TABLE `asset_batch_item` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`item_index` integer NOT NULL,
	`asset_id` text NOT NULL,
	`upload_id` text NOT NULL,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`declared_size` integer NOT NULL,
	`state` text NOT NULL,
	`error_code` text,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`batch_id`) REFERENCES `asset_batch`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`asset_id`) REFERENCES `asset`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`upload_id`) REFERENCES `upload`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "asset_batch_item_size_check" CHECK(declared_size > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_batch_item_index_uq` ON `asset_batch_item` (`batch_id`,`item_index`);--> statement-breakpoint
CREATE INDEX `asset_batch_item_batch_idx` ON `asset_batch_item` (`batch_id`);--> statement-breakpoint
CREATE INDEX `asset_batch_item_upload_idx` ON `asset_batch_item` (`upload_id`);--> statement-breakpoint
ALTER TABLE `folder` ADD `revision` integer DEFAULT 1 NOT NULL;