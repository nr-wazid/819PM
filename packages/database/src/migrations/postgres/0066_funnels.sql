CREATE TABLE "funnel_version" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"version" integer NOT NULL,
	"steps" text NOT NULL,
	"goal" text NOT NULL,
	"inactivity_min" integer NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "funnel_version_version_check" CHECK (version > 0),
	CONSTRAINT "funnel_version_inactivity_check" CHECK (inactivity_min > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "funnel_version_key_version_uq" ON "funnel_version" USING btree ("key","version");--> statement-breakpoint
CREATE INDEX "funnel_version_key_idx" ON "funnel_version" USING btree ("key");
--> statement-breakpoint
CREATE TABLE "funnel_journey" (
	"id" text PRIMARY KEY NOT NULL,
	"version_id" text NOT NULL,
	"correlation" text NOT NULL,
	"state" text NOT NULL,
	"last_at" bigint NOT NULL,
	"completed_at" bigint,
	"abandoned_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "funnel_journey_state_check" CHECK (state in ('active', 'completed', 'abandoned')),
	CONSTRAINT "funnel_journey_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "funnel_journey_version_correlation_uq" ON "funnel_journey" USING btree ("version_id","correlation");--> statement-breakpoint
CREATE INDEX "funnel_journey_state_last_idx" ON "funnel_journey" USING btree ("state","last_at");--> statement-breakpoint
ALTER TABLE "funnel_journey" ADD CONSTRAINT "funnel_journey_version_id_funnel_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."funnel_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE TABLE "funnel_step_fact" (
	"id" text PRIMARY KEY NOT NULL,
	"journey_id" text NOT NULL,
	"step_key" text NOT NULL,
	"source_key" text NOT NULL,
	"kind" text NOT NULL,
	"entity_id" text NOT NULL,
	"occurred_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "funnel_step_fact_occurred_check" CHECK (occurred_at >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "funnel_step_fact_source_uq" ON "funnel_step_fact" USING btree ("journey_id","source_key");--> statement-breakpoint
CREATE INDEX "funnel_step_fact_journey_step_idx" ON "funnel_step_fact" USING btree ("journey_id","step_key");--> statement-breakpoint
ALTER TABLE "funnel_step_fact" ADD CONSTRAINT "funnel_step_fact_journey_id_funnel_journey_id_fk" FOREIGN KEY ("journey_id") REFERENCES "public"."funnel_journey"("id") ON DELETE cascade ON UPDATE no action;
