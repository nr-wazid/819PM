CREATE TABLE `menu` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`locale` text NOT NULL,
	`head_revision_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "menu_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `menu_key_locale_uq` ON `menu` (`key`,`locale`);--> statement-breakpoint
CREATE TABLE `menu_revision` (
	`id` text PRIMARY KEY NOT NULL,
	`menu_id` text NOT NULL,
	`base_revision_id` text,
	`layout` text NOT NULL,
	`tree` text NOT NULL,
	`unresolved` text NOT NULL,
	`status` text NOT NULL,
	`published_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`menu_id`) REFERENCES `menu`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "menu_revision_layout_check" CHECK(layout in ('bar', 'dropdown', 'mega', 'drawer')),
	CONSTRAINT "menu_revision_status_check" CHECK(status in ('draft', 'published', 'superseded')),
	CONSTRAINT "menu_revision_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `menu_revision_menu_idx` ON `menu_revision` (`menu_id`);--> statement-breakpoint
CREATE TABLE `menu_target` (
	`id` text PRIMARY KEY NOT NULL,
	`revision_id` text NOT NULL,
	`node_id` text NOT NULL,
	`subject` text NOT NULL,
	`kind` text NOT NULL,
	`destination` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`revision_id`) REFERENCES `menu_revision`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "menu_target_kind_check" CHECK(kind in ('subject', 'collection', 'external'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `menu_target_revision_node_uq` ON `menu_target` (`revision_id`,`node_id`);