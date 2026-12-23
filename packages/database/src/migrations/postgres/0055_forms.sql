CREATE TABLE "form" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"live_version_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "form_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "form_key_uq" ON "form" USING btree ("key");--> statement-breakpoint
CREATE TABLE "form_version" (
	"id" text PRIMARY KEY NOT NULL,
	"form_id" text NOT NULL,
	"number" integer NOT NULL,
	"fields" jsonb NOT NULL,
	"steps" jsonb NOT NULL,
	"conditions" jsonb NOT NULL,
	"actions" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"published_at" bigint,
	CONSTRAINT "form_version_number_check" CHECK (number > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "form_version_form_number_uq" ON "form_version" USING btree ("form_id","number");--> statement-breakpoint
CREATE TABLE "form_submission" (
	"id" text PRIMARY KEY NOT NULL,
	"form_id" text NOT NULL,
	"version_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"subject_key" text NOT NULL,
	"answers" jsonb NOT NULL,
	"attribution" jsonb NOT NULL,
	"identity_status" text NOT NULL,
	"contact_id" text,
	"review_id" text,
	"activity_id" text,
	"status" text NOT NULL,
	"rate_key" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "form_submission_status_check" CHECK (status in ('received', 'processed', 'failed')),
	CONSTRAINT "form_submission_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "form_submission_version_idem_uq" ON "form_submission" USING btree ("version_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "form_submission_form_created_idx" ON "form_submission" USING btree ("form_id","created_at");--> statement-breakpoint
CREATE INDEX "form_submission_rate_idx" ON "form_submission" USING btree ("form_id","rate_key","created_at");--> statement-breakpoint
CREATE TABLE "form_submission_action" (
	"id" text PRIMARY KEY NOT NULL,
	"submission_id" text NOT NULL,
	"action_key" text NOT NULL,
	"action_kind" text NOT NULL,
	"outcome" text NOT NULL,
	"detail" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "form_submission_action_outcome_check" CHECK (outcome in ('completed', 'queued', 'failed', 'skipped')),
	CONSTRAINT "form_submission_action_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "form_submission_action_uq" ON "form_submission_action" USING btree ("submission_id","action_key");--> statement-breakpoint
ALTER TABLE "form_version" ADD CONSTRAINT "form_version_form_id_form_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."form"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_form_id_form_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."form"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_version_id_form_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."form_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission_action" ADD CONSTRAINT "form_submission_action_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE cascade ON UPDATE no action;
