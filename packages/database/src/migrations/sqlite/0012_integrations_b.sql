CREATE TABLE `api_credential` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`key_prefix` text NOT NULL,
	`scopes` text NOT NULL,
	`state` text DEFAULT 'active' NOT NULL,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	`rotated_at` integer,
	`revoked_at` integer,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "api_credential_state_check" CHECK(state in ('active', 'revoked')),
	CONSTRAINT "api_credential_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_credential_token_hash_unique` ON `api_credential` (`token_hash`);--> statement-breakpoint
CREATE INDEX `api_credential_state_idx` ON `api_credential` (`state`);--> statement-breakpoint
CREATE TABLE `outbound_subscription` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`url` text NOT NULL,
	`event_types` text NOT NULL,
	`secret_ref` text,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "outbound_subscription_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `outbound_subscription_connection_id_unique` ON `outbound_subscription` (`connection_id`);--> statement-breakpoint
CREATE INDEX `outbound_subscription_enabled_idx` ON `outbound_subscription` (`enabled`);--> statement-breakpoint
CREATE TABLE `outbound_subscription_secret` (
	`id` text PRIMARY KEY NOT NULL,
	`ciphertext` text NOT NULL,
	`iv` text NOT NULL,
	`tag` text NOT NULL,
	`created_at` integer NOT NULL
);
