CREATE TABLE "crm_score_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"metric" text NOT NULL,
	"comparator" text NOT NULL,
	"value" text NOT NULL,
	"points" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_score_rule_metric_check" CHECK (metric in ('activity_count', 'channel_count', 'source', 'activity_kind')),
	CONSTRAINT "crm_score_rule_comparator_check" CHECK (comparator in ('gte', 'eq', 'contains')),
	CONSTRAINT "crm_score_rule_points_check" CHECK (points >= 0 and points <= 1000),
	CONSTRAINT "crm_score_rule_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "crm_segment" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "crm_segment_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "crm_score_rule_label_uq" ON "crm_score_rule" USING btree ("label");--> statement-breakpoint
CREATE INDEX "crm_score_rule_enabled_idx" ON "crm_score_rule" USING btree ("enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_segment_label_uq" ON "crm_segment" USING btree ("label");