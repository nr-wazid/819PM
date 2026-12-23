CREATE TABLE "quote" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"current_revision_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "quote_status_check" CHECK (status in ('draft', 'sent', 'accepted', 'declined')),
	CONSTRAINT "quote_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE INDEX "quote_contact_idx" ON "quote" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "quote_status_idx" ON "quote" USING btree ("status");--> statement-breakpoint
CREATE TABLE "quote_revision" (
	"id" text PRIMARY KEY NOT NULL,
	"quote_id" text NOT NULL,
	"number" integer NOT NULL,
	"lines" jsonb NOT NULL,
	"currency" text NOT NULL,
	"total_minor" bigint NOT NULL,
	"valid_until" bigint NOT NULL,
	"terms" text NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"content_digest" text NOT NULL,
	"sent_at" bigint,
	"approval_token_hash" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "quote_revision_number_check" CHECK (number > 0),
	CONSTRAINT "quote_revision_total_check" CHECK (total_minor >= 0),
	CONSTRAINT "quote_revision_valid_until_check" CHECK (valid_until >= 0),
	CONSTRAINT "quote_revision_state_check" CHECK (state in ('draft', 'sent', 'superseded', 'accepted', 'declined')),
	CONSTRAINT "quote_revision_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "quote_revision_quote_number_uq" ON "quote_revision" USING btree ("quote_id","number");--> statement-breakpoint
CREATE INDEX "quote_revision_quote_idx" ON "quote_revision" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "quote_revision_state_idx" ON "quote_revision" USING btree ("state");--> statement-breakpoint
CREATE TABLE "quote_decision" (
	"revision_id" text PRIMARY KEY NOT NULL,
	"quote_id" text NOT NULL,
	"actor_key" text NOT NULL,
	"outcome" text NOT NULL,
	"evidence_id" text,
	"revision_digest" text NOT NULL,
	"at" bigint NOT NULL,
	CONSTRAINT "quote_decision_outcome_check" CHECK (outcome in ('accepted', 'declined'))
);
--> statement-breakpoint
CREATE INDEX "quote_decision_quote_idx" ON "quote_decision" USING btree ("quote_id");--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_revision" ADD CONSTRAINT "quote_revision_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quote"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_decision" ADD CONSTRAINT "quote_decision_revision_id_quote_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."quote_revision"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_decision" ADD CONSTRAINT "quote_decision_quote_id_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quote"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_decision" ADD CONSTRAINT "quote_decision_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;
