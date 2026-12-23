ALTER TABLE "document_file_grant" ADD COLUMN "scope" text DEFAULT 'download' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_file_grant" ADD COLUMN "note" text;--> statement-breakpoint
CREATE TABLE "document_reminder" (
	"id" text PRIMARY KEY NOT NULL,
	"checklist_id" text NOT NULL,
	"source_key" text NOT NULL,
	"scheduled_for" bigint NOT NULL,
	"state" text DEFAULT 'scheduled' NOT NULL,
	"note" text,
	"sent_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "document_reminder_state_check" CHECK (state in ('scheduled', 'sent', 'cancelled')),
	CONSTRAINT "document_reminder_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "document_reminder_source_key_uq" ON "document_reminder" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "document_reminder_checklist_state_idx" ON "document_reminder" USING btree ("checklist_id","state");--> statement-breakpoint
CREATE INDEX "document_reminder_schedule_idx" ON "document_reminder" USING btree ("state","scheduled_for");--> statement-breakpoint
ALTER TABLE "document_reminder" ADD CONSTRAINT "document_reminder_checklist_id_document_checklist_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "public"."document_checklist"("id") ON DELETE cascade ON UPDATE no action;
