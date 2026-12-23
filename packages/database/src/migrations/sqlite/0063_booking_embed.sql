CREATE TABLE `booking_embed` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`allowed_origin` text NOT NULL,
	`location_id` text,
	`service_id` text,
	`token_hash` text NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_id`) REFERENCES `catalog_service`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "booking_embed_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `booking_embed_token_uq` ON `booking_embed` (`token_hash`);--> statement-breakpoint
CREATE INDEX `booking_embed_origin_idx` ON `booking_embed` (`allowed_origin`,`revoked_at`);
