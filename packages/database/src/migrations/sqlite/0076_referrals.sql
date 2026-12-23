CREATE TABLE `referral_program_rule` (
	`program_id` text PRIMARY KEY NOT NULL,
	`referrer_points` integer NOT NULL,
	`referred_points` integer NOT NULL,
	`hold_seconds` integer NOT NULL,
	`new_customer_only` integer DEFAULT 1 NOT NULL,
	`expires_days` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `loyalty_program`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "referral_rule_points_check" CHECK(referrer_points > 0 and referred_points > 0),
	CONSTRAINT "referral_rule_hold_check" CHECK(hold_seconds >= 0),
	CONSTRAINT "referral_rule_expiry_check" CHECK(expires_days > 0),
	CONSTRAINT "referral_rule_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `referral_invite` (
	`id` text PRIMARY KEY NOT NULL,
	`referrer_contact_id` text NOT NULL,
	`program_id` text NOT NULL,
	`link_id` text NOT NULL,
	`until` integer NOT NULL,
	`rule` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`referrer_contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`) REFERENCES `loyalty_program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`link_id`) REFERENCES `short_link`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "referral_invite_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referral_invite_link_uq` ON `referral_invite` (`link_id`);--> statement-breakpoint
CREATE INDEX `referral_invite_referrer_idx` ON `referral_invite` (`referrer_contact_id`);--> statement-breakpoint
CREATE TABLE `referral_attribution` (
	`id` text PRIMARY KEY NOT NULL,
	`invite_id` text NOT NULL,
	`referrer_contact_id` text NOT NULL,
	`referred_contact_id` text NOT NULL,
	`campaign_key` text NOT NULL,
	`state` text NOT NULL,
	`conflict_reason` text,
	`qualifying_kind` text NOT NULL,
	`qualifying_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`invite_id`) REFERENCES `referral_invite`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`referrer_contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`referred_contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "referral_attribution_state_check" CHECK(state in ('qualified', 'rejected', 'reversed')),
	CONSTRAINT "referral_attribution_kind_check" CHECK(qualifying_kind in ('order', 'payment')),
	CONSTRAINT "referral_attribution_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referral_attribution_referred_campaign_uq` ON `referral_attribution` (`referred_contact_id`,`campaign_key`);--> statement-breakpoint
CREATE INDEX `referral_attribution_invite_idx` ON `referral_attribution` (`invite_id`);--> statement-breakpoint
CREATE INDEX `referral_attribution_referrer_idx` ON `referral_attribution` (`referrer_contact_id`);--> statement-breakpoint
CREATE TABLE `referral_reward` (
	`id` text PRIMARY KEY NOT NULL,
	`attribution_id` text NOT NULL,
	`side` text NOT NULL,
	`points` integer NOT NULL,
	`state` text NOT NULL,
	`points_entry_id` text,
	`release_at` integer,
	`granted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`attribution_id`) REFERENCES `referral_attribution`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`points_entry_id`) REFERENCES `loyalty_points`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "referral_reward_side_check" CHECK(side in ('referrer', 'referred')),
	CONSTRAINT "referral_reward_points_check" CHECK(points > 0),
	CONSTRAINT "referral_reward_state_check" CHECK(state in ('held', 'granted', 'reversed')),
	CONSTRAINT "referral_reward_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referral_reward_attribution_side_uq` ON `referral_reward` (`attribution_id`,`side`);--> statement-breakpoint
CREATE INDEX `referral_reward_state_idx` ON `referral_reward` (`state`);
