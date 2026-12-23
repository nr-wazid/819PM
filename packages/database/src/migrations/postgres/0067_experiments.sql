CREATE TABLE "experiment" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"target" text NOT NULL,
	"kind" text NOT NULL,
	"exclusion_group" text NOT NULL,
	"variants" text NOT NULL,
	"control_key" text NOT NULL,
	"weights" text,
	"goal" text,
	"state" text NOT NULL,
	"start_at" bigint,
	"end_at" bigint,
	"conversion_window_ms" bigint,
	"outcome" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "experiment_kind_check" CHECK (kind in ('page', 'headline', 'form', 'offer')),
	CONSTRAINT "experiment_state_check" CHECK (state in ('draft', 'running', 'ended')),
	CONSTRAINT "experiment_conversion_window_check" CHECK (conversion_window_ms is null OR conversion_window_ms > 0),
	CONSTRAINT "experiment_window_check" CHECK (start_at is null OR end_at is null OR end_at > start_at),
	CONSTRAINT "experiment_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE INDEX "experiment_state_group_idx" ON "experiment" USING btree ("state","exclusion_group");--> statement-breakpoint
CREATE TABLE "experiment_assignment" (
	"id" text PRIMARY KEY NOT NULL,
	"experiment_id" text NOT NULL,
	"exclusion_group" text NOT NULL,
	"subject_key" text NOT NULL,
	"variant_key" text NOT NULL,
	"exposed_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "experiment_assignment_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "experiment_assignment_experiment_subject_uq" ON "experiment_assignment" USING btree ("experiment_id","subject_key");--> statement-breakpoint
CREATE UNIQUE INDEX "experiment_assignment_group_subject_uq" ON "experiment_assignment" USING btree ("exclusion_group","subject_key");--> statement-breakpoint
CREATE INDEX "experiment_assignment_experiment_variant_idx" ON "experiment_assignment" USING btree ("experiment_id","variant_key");--> statement-breakpoint
ALTER TABLE "experiment_assignment" ADD CONSTRAINT "experiment_assignment_experiment_id_experiment_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."experiment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE TABLE "experiment_conversion" (
	"id" text PRIMARY KEY NOT NULL,
	"assignment_id" text NOT NULL,
	"experiment_id" text NOT NULL,
	"goal" text NOT NULL,
	"fact_key" text NOT NULL,
	"occurred_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "experiment_conversion_occurred_check" CHECK (occurred_at >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "experiment_conversion_assignment_fact_uq" ON "experiment_conversion" USING btree ("assignment_id","fact_key");--> statement-breakpoint
CREATE INDEX "experiment_conversion_experiment_idx" ON "experiment_conversion" USING btree ("experiment_id","occurred_at");--> statement-breakpoint
ALTER TABLE "experiment_conversion" ADD CONSTRAINT "experiment_conversion_assignment_id_experiment_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."experiment_assignment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiment_conversion" ADD CONSTRAINT "experiment_conversion_experiment_id_experiment_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."experiment"("id") ON DELETE cascade ON UPDATE no action;
