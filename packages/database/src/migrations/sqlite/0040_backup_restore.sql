CREATE TABLE `backup` (
	`id` text PRIMARY KEY NOT NULL,
	`snapshot_key` text NOT NULL,
	`kind` text DEFAULT 'disaster' NOT NULL,
	`destination_ref` text NOT NULL,
	`schema_version` text NOT NULL,
	`cutoff_at` integer NOT NULL,
	`state` text DEFAULT 'preparing' NOT NULL,
	`manifest_ref` text NOT NULL,
	`recovery_key_ref` text NOT NULL,
	`database_digest` text,
	`database_bytes` integer,
	`verified_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "backup_kind_check" CHECK(kind in ('disaster')),
	CONSTRAINT "backup_state_check" CHECK(state in ('preparing', 'captured', 'verified', 'failed')),
	CONSTRAINT "backup_cutoff_check" CHECK(cutoff_at >= 0),
	CONSTRAINT "backup_database_bytes_check" CHECK(database_bytes is null or database_bytes >= 0),
	CONSTRAINT "backup_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backup_snapshot_key_uq` ON `backup` (`snapshot_key`);--> statement-breakpoint
CREATE INDEX `backup_state_idx` ON `backup` (`state`);--> statement-breakpoint
CREATE INDEX `backup_destination_ref_idx` ON `backup` (`destination_ref`);--> statement-breakpoint
CREATE TABLE `backup_object` (
	`id` text PRIMARY KEY NOT NULL,
	`backup_id` text NOT NULL,
	`blob_key` text NOT NULL,
	`digest` text NOT NULL,
	`size` integer NOT NULL,
	`file_ref` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`backup_id`) REFERENCES `backup`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "backup_object_size_check" CHECK(size >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backup_object_backup_blob_uq` ON `backup_object` (`backup_id`,`blob_key`);--> statement-breakpoint
CREATE INDEX `backup_object_backup_idx` ON `backup_object` (`backup_id`);--> statement-breakpoint
CREATE TABLE `recovery_gate` (
	`singleton` integer PRIMARY KEY DEFAULT true NOT NULL,
	`isolated` integer DEFAULT false NOT NULL,
	`restore_id` text,
	`backup_id` text,
	`reason` text DEFAULT '' NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "recovery_gate_singleton_check" CHECK(singleton = 1),
	CONSTRAINT "recovery_gate_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE TABLE `restore` (
	`id` text PRIMARY KEY NOT NULL,
	`backup_id` text NOT NULL,
	`target_ref` text NOT NULL,
	`target_storage_bucket` text NOT NULL,
	`state` text DEFAULT 'verifying' NOT NULL,
	`report` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`verified_at` integer,
	`cutover_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`backup_id`) REFERENCES `backup`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "restore_state_check" CHECK(state in ('verifying', 'verified', 'cutover', 'failed')),
	CONSTRAINT "restore_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE INDEX `restore_backup_idx` ON `restore` (`backup_id`);--> statement-breakpoint
CREATE INDEX `restore_state_idx` ON `restore` (`state`);