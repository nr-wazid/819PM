CREATE TABLE `scope_record` (
	`id` text PRIMARY KEY NOT NULL,
	`business_key` text NOT NULL,
	`location_key` text,
	`owner_user_id` text,
	`assigned_user_id` text,
	`title` text NOT NULL,
	`detail` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`assigned_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "scope_record_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `scope_record_business_location_idx` ON `scope_record` (`business_key`,`location_key`);--> statement-breakpoint
CREATE INDEX `scope_record_owner_idx` ON `scope_record` (`owner_user_id`);--> statement-breakpoint
CREATE INDEX `scope_record_assigned_idx` ON `scope_record` (`assigned_user_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_policy_rule` (
	`id` text PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL,
	`ability` text NOT NULL,
	`scope` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `policy_role`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "policy_rule_scope_check" CHECK(scope in ('installation', 'business', 'location', 'branch', 'assigned', 'self'))
);
--> statement-breakpoint
INSERT INTO `__new_policy_rule`("id", "role_id", "ability", "scope", "created_at") SELECT "id", "role_id", "ability", "scope", "created_at" FROM `policy_rule`;--> statement-breakpoint
DROP TABLE `policy_rule`;--> statement-breakpoint
ALTER TABLE `__new_policy_rule` RENAME TO `policy_rule`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `policy_rule_role_ability_scope_uq` ON `policy_rule` (`role_id`,`ability`,`scope`);