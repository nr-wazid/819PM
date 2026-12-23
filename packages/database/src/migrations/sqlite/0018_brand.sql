CREATE TABLE `brand_revision` (
	`id` text PRIMARY KEY NOT NULL,
	`parent_id` text,
	`tokens` text NOT NULL,
	`resolved_tokens` text NOT NULL,
	`issues` text NOT NULL,
	`components` text NOT NULL,
	`logo_version_id` text,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`published_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`logo_version_id`) REFERENCES `asset_version`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "brand_revision_state_check" CHECK(state in ('draft', 'published', 'superseded')),
	CONSTRAINT "brand_revision_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `font_face` (
	`id` text PRIMARY KEY NOT NULL,
	`family` text NOT NULL,
	`weight` integer NOT NULL,
	`asset_version_id` text NOT NULL,
	`rights_ref` text NOT NULL,
	`reviewed` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`asset_version_id`) REFERENCES `asset_version`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "font_face_weight_check" CHECK(weight > 0)
);
--> statement-breakpoint
CREATE TABLE `icon` (
	`key` text PRIMARY KEY NOT NULL,
	`asset_version_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`asset_version_id`) REFERENCES `asset_version`(`id`) ON UPDATE no action ON DELETE restrict
);
