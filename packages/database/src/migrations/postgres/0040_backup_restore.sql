CREATE TABLE "backup" (
	"id" text PRIMARY KEY NOT NULL,
	"snapshot_key" text NOT NULL,
	"kind" text DEFAULT 'disaster' NOT NULL,
	"destination_ref" text NOT NULL,
	"schema_version" text NOT NULL,
	"cutoff_at" bigint NOT NULL,
	"state" text DEFAULT 'preparing' NOT NULL,
	"manifest_ref" text NOT NULL,
	"recovery_key_ref" text NOT NULL,
	"database_digest" text,
	"database_bytes" bigint,
	"verified_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "backup_kind_check" CHECK (kind in ('disaster')),
	CONSTRAINT "backup_state_check" CHECK (state in ('preparing', 'captured', 'verified', 'failed')),
	CONSTRAINT "backup_cutoff_check" CHECK (cutoff_at >= 0),
	CONSTRAINT "backup_database_bytes_check" CHECK (database_bytes is null or database_bytes >= 0),
	CONSTRAINT "backup_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "backup_object" (
	"id" text PRIMARY KEY NOT NULL,
	"backup_id" text NOT NULL,
	"blob_key" text NOT NULL,
	"digest" text NOT NULL,
	"size" bigint NOT NULL,
	"file_ref" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "backup_object_size_check" CHECK (size >= 0)
);
--> statement-breakpoint
CREATE TABLE "recovery_gate" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"isolated" boolean DEFAULT false NOT NULL,
	"restore_id" text,
	"backup_id" text,
	"reason" text DEFAULT '' NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "recovery_gate_singleton_check" CHECK (singleton = true),
	CONSTRAINT "recovery_gate_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "restore" (
	"id" text PRIMARY KEY NOT NULL,
	"backup_id" text NOT NULL,
	"target_ref" text NOT NULL,
	"target_storage_bucket" text NOT NULL,
	"state" text DEFAULT 'verifying' NOT NULL,
	"report" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"verified_at" bigint,
	"cutover_at" bigint,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "restore_state_check" CHECK (state in ('verifying', 'verified', 'cutover', 'failed')),
	CONSTRAINT "restore_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "backup_object" ADD CONSTRAINT "backup_object_backup_id_backup_id_fk" FOREIGN KEY ("backup_id") REFERENCES "public"."backup"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restore" ADD CONSTRAINT "restore_backup_id_backup_id_fk" FOREIGN KEY ("backup_id") REFERENCES "public"."backup"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "backup_snapshot_key_uq" ON "backup" USING btree ("snapshot_key");--> statement-breakpoint
CREATE INDEX "backup_state_idx" ON "backup" USING btree ("state");--> statement-breakpoint
CREATE INDEX "backup_destination_ref_idx" ON "backup" USING btree ("destination_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "backup_object_backup_blob_uq" ON "backup_object" USING btree ("backup_id","blob_key");--> statement-breakpoint
CREATE INDEX "backup_object_backup_idx" ON "backup_object" USING btree ("backup_id");--> statement-breakpoint
CREATE INDEX "restore_backup_idx" ON "restore" USING btree ("backup_id");--> statement-breakpoint
CREATE INDEX "restore_state_idx" ON "restore" USING btree ("state");