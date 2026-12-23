CREATE TABLE "backup_copy" (
	"id" text PRIMARY KEY NOT NULL,
	"backup_id" text NOT NULL,
	"destination_ref" text NOT NULL,
	"storage_key" text NOT NULL,
	"key_ref" text NOT NULL,
	"nonce" text NOT NULL,
	"plaintext_digest" text NOT NULL,
	"plaintext_bytes" bigint NOT NULL,
	"ciphertext_digest" text NOT NULL,
	"ciphertext_bytes" bigint NOT NULL,
	"archive_version" integer DEFAULT 1 NOT NULL,
	"state" text DEFAULT 'stored' NOT NULL,
	"verified_at" bigint,
	"pruned_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "backup_copy_state_check" CHECK (state in ('stored', 'verified', 'pruned')),
	CONSTRAINT "backup_copy_version_check" CHECK (archive_version > 0),
	CONSTRAINT "backup_copy_plaintext_bytes_check" CHECK (plaintext_bytes > 0),
	CONSTRAINT "backup_copy_ciphertext_bytes_check" CHECK (ciphertext_bytes > 0),
	CONSTRAINT "backup_copy_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "backup_copy_storage_key_uq" ON "backup_copy" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "backup_copy_backup_created_idx" ON "backup_copy" USING btree ("backup_id","created_at");--> statement-breakpoint
CREATE INDEX "backup_copy_state_idx" ON "backup_copy" USING btree ("state");--> statement-breakpoint
CREATE TABLE "backup_copy_policy" (
	"singleton" integer PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"interval_minutes" integer DEFAULT 60 NOT NULL,
	"keep" integer DEFAULT 3 NOT NULL,
	"schedule_id" text,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "backup_copy_policy_singleton_check" CHECK (singleton = 1),
	CONSTRAINT "backup_copy_policy_interval_check" CHECK (interval_minutes > 0),
	CONSTRAINT "backup_copy_policy_keep_check" CHECK (keep > 0),
	CONSTRAINT "backup_copy_policy_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "backup_copy" ADD CONSTRAINT "backup_copy_backup_id_backup_id_fk" FOREIGN KEY ("backup_id") REFERENCES "public"."backup"("id") ON DELETE cascade ON UPDATE no action;
