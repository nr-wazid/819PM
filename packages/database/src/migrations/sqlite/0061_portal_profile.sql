CREATE TABLE `portal_profile_correction` (
	`id` text PRIMARY KEY NOT NULL,
	`link_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`user_id` text NOT NULL,
	`changes` text NOT NULL,
	`token_hash` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`expires_at` integer NOT NULL,
	`verified_at` integer,
	`applied_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`link_id`) REFERENCES `portal_link`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "portal_profile_correction_state_check" CHECK(state in ('pending', 'applied', 'expired', 'cancelled')),
	CONSTRAINT "portal_profile_correction_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `portal_profile_correction_token_uq` ON `portal_profile_correction` (`token_hash`);--> statement-breakpoint
CREATE INDEX `portal_profile_correction_link_state_idx` ON `portal_profile_correction` (`link_id`,`state`);--> statement-breakpoint
CREATE INDEX `portal_profile_correction_user_state_idx` ON `portal_profile_correction` (`user_id`,`state`);
