CREATE TABLE `portal_link` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`verified_at` integer NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "portal_link_verified_check" CHECK(verified_at >= 0),
	CONSTRAINT "portal_link_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `portal_link_user_contact_uq` ON `portal_link` (`user_id`,`contact_id`);--> statement-breakpoint
CREATE INDEX `portal_link_contact_active_idx` ON `portal_link` (`contact_id`,`revoked_at`);
--> statement-breakpoint
CREATE TABLE `portal_access_grant` (
	`id` text PRIMARY KEY NOT NULL,
	`subject` text NOT NULL,
	`resource_key` text NOT NULL,
	`actions` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "portal_access_grant_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `portal_access_grant_token_uq` ON `portal_access_grant` (`token_hash`);--> statement-breakpoint
CREATE INDEX `portal_access_grant_subject_state_idx` ON `portal_access_grant` (`subject`,`used_at`,`revoked_at`);
