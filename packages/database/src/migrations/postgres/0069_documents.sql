CREATE TABLE "document_checklist" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"owner_user_id" text NOT NULL,
	"due_at" bigint,
	"state" text DEFAULT 'open' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "document_checklist_state_check" CHECK (state in ('open', 'completed', 'cancelled')),
	CONSTRAINT "document_checklist_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE INDEX "document_checklist_contact_idx" ON "document_checklist" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "document_checklist_owner_state_idx" ON "document_checklist" USING btree ("owner_user_id","state");--> statement-breakpoint
CREATE TABLE "document_item" (
	"id" text PRIMARY KEY NOT NULL,
	"checklist_id" text NOT NULL,
	"label" text NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"allowed_types" jsonb NOT NULL,
	"state" text DEFAULT 'requested' NOT NULL,
	"position" integer NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "document_item_state_check" CHECK (state in ('requested', 'quarantined', 'ready_for_review', 'accepted', 'needs_changes')),
	CONSTRAINT "document_item_position_check" CHECK (position >= 0),
	CONSTRAINT "document_item_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE INDEX "document_item_checklist_position_idx" ON "document_item" USING btree ("checklist_id","position");--> statement-breakpoint
CREATE TABLE "document_version" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"number" integer NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"size" bigint NOT NULL,
	"blob_key" text NOT NULL,
	"digest" text NOT NULL,
	"state" text DEFAULT 'quarantined' NOT NULL,
	"review_reason" text,
	"reviewed_by_user_id" text,
	"reviewed_at" bigint,
	"uploaded_by" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "document_version_number_check" CHECK (number > 0),
	CONSTRAINT "document_version_size_check" CHECK (size >= 0),
	CONSTRAINT "document_version_state_check" CHECK (state in ('quarantined', 'ready_for_review', 'accepted', 'needs_changes')),
	CONSTRAINT "document_version_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "document_version_item_number_uq" ON "document_version" USING btree ("item_id","number");--> statement-breakpoint
CREATE INDEX "document_version_item_idx" ON "document_version" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "document_version_state_idx" ON "document_version" USING btree ("state");--> statement-breakpoint
CREATE TABLE "document_file_grant" (
	"id" text PRIMARY KEY NOT NULL,
	"version_id" text NOT NULL,
	"subject" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"revoked_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "document_file_grant_expires_check" CHECK (expires_at >= 0),
	CONSTRAINT "document_file_grant_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE INDEX "document_file_grant_version_subject_idx" ON "document_file_grant" USING btree ("version_id","subject");--> statement-breakpoint
CREATE INDEX "document_file_grant_subject_idx" ON "document_file_grant" USING btree ("subject");--> statement-breakpoint
ALTER TABLE "document_checklist" ADD CONSTRAINT "document_checklist_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_checklist" ADD CONSTRAINT "document_checklist_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_item" ADD CONSTRAINT "document_item_checklist_id_document_checklist_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "public"."document_checklist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_item_id_document_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."document_item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_reviewed_by_user_id_user_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_file_grant" ADD CONSTRAINT "document_file_grant_version_id_document_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_version"("id") ON DELETE cascade ON UPDATE no action;
