ALTER TABLE "instrument" DROP CONSTRAINT "instrument_kind_check";--> statement-breakpoint
ALTER TABLE "instrument" ADD CONSTRAINT "instrument_kind_check" CHECK (kind in ('screening', 'calculator', 'quiz', 'survey', 'eligibility'));--> statement-breakpoint
ALTER TABLE "assessment_result" ADD COLUMN "currency" text;--> statement-breakpoint
ALTER TABLE "assessment_result" ADD COLUMN "rounding" text;--> statement-breakpoint
ALTER TABLE "assessment_result" ADD COLUMN "precision" integer;
