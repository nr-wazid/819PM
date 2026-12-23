CREATE TABLE "instrument" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"form_version_id" text NOT NULL,
	"rules" jsonb NOT NULL,
	"outputs" jsonb NOT NULL,
	"scale" integer,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "instrument_version_check" CHECK (version > 0),
	CONSTRAINT "instrument_kind_check" CHECK (kind in ('screening', 'calculator', 'quiz')),
	CONSTRAINT "instrument_scale_check" CHECK (scale is null or scale > 0),
	CONSTRAINT "instrument_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "instrument_key_version_uq" ON "instrument" USING btree ("key","version");--> statement-breakpoint
CREATE INDEX "instrument_form_version_idx" ON "instrument" USING btree ("form_version_id");--> statement-breakpoint
CREATE TABLE "assessment_result" (
	"id" text PRIMARY KEY NOT NULL,
	"instrument_id" text NOT NULL,
	"submission_id" text,
	"band" text NOT NULL,
	"band_label" text NOT NULL,
	"band_summary" text NOT NULL,
	"score" text,
	"score_formatted" text,
	"reasons" jsonb NOT NULL,
	"assumptions" jsonb NOT NULL,
	"next_step" text NOT NULL,
	"indicative" boolean NOT NULL,
	"route_to_human" boolean NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "assessment_result_indicative_check" CHECK (indicative in (false, true)),
	CONSTRAINT "assessment_result_route_check" CHECK (route_to_human in (false, true))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "assessment_result_instrument_submission_uq" ON "assessment_result" USING btree ("instrument_id","submission_id");--> statement-breakpoint
CREATE INDEX "assessment_result_submission_idx" ON "assessment_result" USING btree ("submission_id");--> statement-breakpoint
ALTER TABLE "instrument" ADD CONSTRAINT "instrument_form_version_id_form_version_id_fk" FOREIGN KEY ("form_version_id") REFERENCES "public"."form_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_result" ADD CONSTRAINT "assessment_result_instrument_id_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_result" ADD CONSTRAINT "assessment_result_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;
