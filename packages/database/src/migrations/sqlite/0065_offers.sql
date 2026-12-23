CREATE TABLE `offer` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`kind` text NOT NULL,
	`amount` integer NOT NULL,
	`currency` text,
	`rule` text NOT NULL,
	`starts` integer NOT NULL,
	`ends` integer NOT NULL,
	`total_limit` integer,
	`person_limit` integer,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "offer_kind_check" CHECK(kind in ('percent', 'fixed')),
	CONSTRAINT "offer_amount_check" CHECK(amount > 0),
	CONSTRAINT "offer_percent_bound_check" CHECK(kind <> 'percent' OR amount <= 10000),
	CONSTRAINT "offer_window_check" CHECK(ends > starts),
	CONSTRAINT "offer_currency_check" CHECK(currency is null OR length(currency) = 3),
	CONSTRAINT "offer_limits_check" CHECK((total_limit is null OR total_limit > 0) AND (person_limit is null OR person_limit > 0)),
	CONSTRAINT "offer_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `offer_code_uq` ON `offer` (`code`);--> statement-breakpoint
CREATE INDEX `offer_active_idx` ON `offer` (`archived_at`,`starts`,`ends`);
--> statement-breakpoint
CREATE TABLE `offer_redemption` (
	`id` text PRIMARY KEY NOT NULL,
	`offer_id` text NOT NULL,
	`order_key` text NOT NULL,
	`customer_key` text NOT NULL,
	`pricing_version` text NOT NULL,
	`subtotal` integer NOT NULL,
	`discount` integer NOT NULL,
	`currency` text NOT NULL,
	`state` text NOT NULL,
	`until` integer NOT NULL,
	`consumed_at` integer,
	`released_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`offer_id`) REFERENCES `offer`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "offer_redemption_state_check" CHECK(state in ('reserved', 'consumed', 'released', 'expired')),
	CONSTRAINT "offer_redemption_amounts_check" CHECK(subtotal >= 0 AND discount >= 0 AND discount <= subtotal),
	CONSTRAINT "offer_redemption_until_check" CHECK(until > 0),
	CONSTRAINT "offer_redemption_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `offer_redemption_order_uq` ON `offer_redemption` (`offer_id`,`order_key`);--> statement-breakpoint
CREATE INDEX `offer_redemption_offer_state_idx` ON `offer_redemption` (`offer_id`,`state`,`until`);--> statement-breakpoint
CREATE INDEX `offer_redemption_customer_idx` ON `offer_redemption` (`offer_id`,`customer_key`,`state`,`until`);
