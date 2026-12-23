ALTER TABLE "quote" ADD COLUMN "created_by_user_id" text;
--> statement-breakpoint
CREATE TABLE "service_order" (
	"id" text PRIMARY KEY NOT NULL,
	"source_key" text NOT NULL,
	"contact_id" text NOT NULL,
	"assigned_user_id" text NOT NULL,
	"agreement" jsonb NOT NULL,
	"state" text DEFAULT 'planned' NOT NULL,
	"checklist_id" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "service_order_state_check" CHECK (state in ('planned', 'active', 'waiting', 'completed', 'cancelled')),
	CONSTRAINT "service_order_version_check" CHECK (version > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "service_order_source_key_uq" ON "service_order" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "service_order_contact_idx" ON "service_order" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "service_order_assigned_state_idx" ON "service_order" USING btree ("assigned_user_id","state");--> statement-breakpoint
CREATE TABLE "service_order_milestone" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"due_at" bigint,
	"customer_visible" boolean DEFAULT true NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"completed_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "service_order_milestone_position_check" CHECK (position >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "service_order_milestone_order_position_uq" ON "service_order_milestone" USING btree ("order_id","position");--> statement-breakpoint
CREATE INDEX "service_order_milestone_order_idx" ON "service_order_milestone" USING btree ("order_id");--> statement-breakpoint
CREATE TABLE "order_progress_fact" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"seq" integer NOT NULL,
	"summary" text NOT NULL,
	"public" boolean DEFAULT false NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "order_progress_fact_seq_check" CHECK (seq > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "order_progress_fact_order_seq_uq" ON "order_progress_fact" USING btree ("order_id","seq");--> statement-breakpoint
CREATE INDEX "order_progress_fact_order_idx" ON "order_progress_fact" USING btree ("order_id");--> statement-breakpoint
CREATE TABLE "order_history" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"from_state" text,
	"to_state" text,
	"reason" text DEFAULT '' NOT NULL,
	"actor_user_id" text NOT NULL,
	"change" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" bigint NOT NULL,
	CONSTRAINT "order_history_seq_check" CHECK (seq > 0),
	CONSTRAINT "order_history_kind_check" CHECK (kind in ('created', 'transitioned', 'reopened', 'milestone_completed', 'progress_added'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "order_history_order_seq_uq" ON "order_history" USING btree ("order_id","seq");--> statement-breakpoint
CREATE INDEX "order_history_order_idx" ON "order_history" USING btree ("order_id");--> statement-breakpoint
ALTER TABLE "service_order" ADD CONSTRAINT "service_order_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_order" ADD CONSTRAINT "service_order_assigned_user_id_user_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_order" ADD CONSTRAINT "service_order_checklist_id_document_checklist_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "public"."document_checklist"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_order_milestone" ADD CONSTRAINT "service_order_milestone_order_id_service_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."service_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_progress_fact" ADD CONSTRAINT "order_progress_fact_order_id_service_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."service_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_history" ADD CONSTRAINT "order_history_order_id_service_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."service_order"("id") ON DELETE cascade ON UPDATE no action;
