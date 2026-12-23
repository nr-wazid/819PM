CREATE TABLE "crm_activity" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"source_key" text NOT NULL,
	"kind" text NOT NULL,
	"at" bigint NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "crm_activity_source_key_unique" UNIQUE("source_key")
);
--> statement-breakpoint
CREATE TABLE "crm_channel" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"kind" text NOT NULL,
	"normalized" text NOT NULL,
	"verified_at" bigint,
	"created_at" bigint NOT NULL,
	CONSTRAINT "crm_channel_kind_check" CHECK (kind in ('email', 'phone', 'subject'))
);
--> statement-breakpoint
CREATE TABLE "crm_contact" (
	"id" text PRIMARY KEY NOT NULL,
	"display" text NOT NULL,
	"owner_user_id" text,
	"state" text DEFAULT 'active' NOT NULL,
	"merged_into_id" text,
	"fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_contact_state_check" CHECK (state in ('active', 'candidate', 'merged')),
	CONSTRAINT "crm_contact_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_lead" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"stage_id" text NOT NULL,
	"source" text NOT NULL,
	"score" integer DEFAULT 0 NOT NULL,
	"assigned_user_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_lead_score_check" CHECK (score >= 0),
	CONSTRAINT "crm_lead_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_merge" (
	"id" text PRIMARY KEY NOT NULL,
	"canonical_contact_id" text NOT NULL,
	"source_contact_id" text NOT NULL,
	"choices" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"reversed_at" bigint,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_merge_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_note" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"author_user_id" text NOT NULL,
	"visibility" text NOT NULL,
	"body" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_note_visibility_check" CHECK (visibility in ('team', 'private')),
	CONSTRAINT "crm_note_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_review" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"candidate_contact_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"new_contact_id" text,
	"source_key" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"resolved_at" bigint,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_review_kind_check" CHECK (kind in ('duplicate_candidate', 'ambiguous_channel')),
	CONSTRAINT "crm_review_status_check" CHECK (status in ('open', 'resolved', 'dismissed')),
	CONSTRAINT "crm_review_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_stage" (
	"id" text PRIMARY KEY NOT NULL,
	"pipeline" text NOT NULL,
	"label" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_stage_position_check" CHECK (position > 0),
	CONSTRAINT "crm_stage_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "crm_activity" ADD CONSTRAINT "crm_activity_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_channel" ADD CONSTRAINT "crm_channel_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_lead" ADD CONSTRAINT "crm_lead_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_lead" ADD CONSTRAINT "crm_lead_stage_id_crm_stage_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."crm_stage"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_merge" ADD CONSTRAINT "crm_merge_canonical_contact_id_crm_contact_id_fk" FOREIGN KEY ("canonical_contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_merge" ADD CONSTRAINT "crm_merge_source_contact_id_crm_contact_id_fk" FOREIGN KEY ("source_contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_note" ADD CONSTRAINT "crm_note_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crm_activity_contact_at_idx" ON "crm_activity" USING btree ("contact_id","at");--> statement-breakpoint
CREATE INDEX "crm_channel_lookup_idx" ON "crm_channel" USING btree ("kind","normalized");--> statement-breakpoint
CREATE INDEX "crm_channel_contact_idx" ON "crm_channel" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "crm_contact_state_idx" ON "crm_contact" USING btree ("state");--> statement-breakpoint
CREATE INDEX "crm_contact_merged_into_idx" ON "crm_contact" USING btree ("merged_into_id");--> statement-breakpoint
CREATE INDEX "crm_lead_contact_idx" ON "crm_lead" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "crm_lead_stage_idx" ON "crm_lead" USING btree ("stage_id");--> statement-breakpoint
CREATE INDEX "crm_merge_canonical_idx" ON "crm_merge" USING btree ("canonical_contact_id");--> statement-breakpoint
CREATE INDEX "crm_merge_source_idx" ON "crm_merge" USING btree ("source_contact_id");--> statement-breakpoint
CREATE INDEX "crm_note_contact_idx" ON "crm_note" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "crm_review_status_idx" ON "crm_review" USING btree ("status");--> statement-breakpoint
CREATE INDEX "crm_review_new_contact_idx" ON "crm_review" USING btree ("new_contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_stage_pipeline_label_uq" ON "crm_stage" USING btree ("pipeline","label");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_stage_pipeline_position_uq" ON "crm_stage" USING btree ("pipeline","position");
--> statement-breakpoint
INSERT INTO "crm_stage" ("id", "pipeline", "label", "position", "created_at", "updated_at", "revision") VALUES ('crm-stage-new', 'default', 'New', 1, 0, 0, 1) ON CONFLICT ("id") DO NOTHING;
