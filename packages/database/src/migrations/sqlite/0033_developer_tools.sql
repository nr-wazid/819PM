CREATE TABLE `developer_client` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`scopes` text NOT NULL,
	`secret_ref` text NOT NULL,
	`secret_hash` text NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "developer_client_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `developer_client_name_unique` ON `developer_client` (`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `developer_client_secret_ref_unique` ON `developer_client` (`secret_ref`);--> statement-breakpoint
CREATE UNIQUE INDEX `developer_client_secret_hash_unique` ON `developer_client` (`secret_hash`);--> statement-breakpoint
CREATE TABLE `developer_idempotency` (
	`key` text PRIMARY KEY NOT NULL,
	`action` text NOT NULL,
	`actor_key` text NOT NULL,
	`request_hash` text NOT NULL,
	`status_code` integer NOT NULL,
	`response` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "developer_idempotency_status_check" CHECK(status_code between 200 and 599)
);
--> statement-breakpoint
CREATE TABLE `developer_trace_ref` (
	`trace` text NOT NULL,
	`event_id` text NOT NULL,
	`delivery_key` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`trace`, `event_id`, `delivery_key`)
);
--> statement-breakpoint
CREATE INDEX `developer_trace_ref_trace_at_idx` ON `developer_trace_ref` (`trace`,`at`);--> statement-breakpoint
CREATE TABLE `extension` (
	`key` text PRIMARY KEY NOT NULL,
	`version` text NOT NULL,
	`manifest` text NOT NULL,
	`trust` text NOT NULL,
	`state` text DEFAULT 'installed' NOT NULL,
	`installed_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "extension_trust_check" CHECK(trust in ('trusted', 'untrusted')),
	CONSTRAINT "extension_state_check" CHECK(state in ('installed', 'disabled')),
	CONSTRAINT "extension_revision_check" CHECK(revision > 0)
);
