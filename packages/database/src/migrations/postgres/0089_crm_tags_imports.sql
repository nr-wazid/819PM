CREATE TABLE "crm_tag" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"label" text NOT NULL,
	"normalized" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "crm_tag_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "crm_contact"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "crm_tag_contact_normalized_uq" ON "crm_tag" USING btree ("contact_id","normalized");--> statement-breakpoint
CREATE INDEX "crm_tag_normalized_idx" ON "crm_tag" USING btree ("normalized");--> statement-breakpoint
CREATE TABLE "crm_import_run" (
	"id" text PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"total_rows" integer NOT NULL,
	"created_count" integer NOT NULL,
	"updated_count" integer NOT NULL,
	"candidate_count" integer NOT NULL,
	"skipped_count" integer NOT NULL,
	"error_count" integer NOT NULL,
	"outcomes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_import_run_counts_check" CHECK(total_rows >= 0 and created_count >= 0 and updated_count >= 0 and candidate_count >= 0 and skipped_count >= 0 and error_count >= 0),
	CONSTRAINT "crm_import_run_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "crm_import_run_idempotency_uq" ON "crm_import_run" USING btree ("idempotency_key");--> statement-breakpoint
CREATE TABLE "crm_bulk_run" (
	"id" text PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"target_count" integer NOT NULL,
	"updated_count" integer NOT NULL,
	"skipped_count" integer NOT NULL,
	"tags_added" integer NOT NULL,
	"tags_removed" integer NOT NULL,
	"fields_changed" integer NOT NULL,
	"outcomes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_bulk_run_counts_check" CHECK(target_count >= 0 and updated_count >= 0 and skipped_count >= 0 and tags_added >= 0 and tags_removed >= 0 and fields_changed >= 0),
	CONSTRAINT "crm_bulk_run_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "crm_bulk_run_idempotency_uq" ON "crm_bulk_run" USING btree ("idempotency_key");
