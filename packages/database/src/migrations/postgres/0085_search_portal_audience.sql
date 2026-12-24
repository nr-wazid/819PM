ALTER TABLE "search_index_state" DROP CONSTRAINT "search_index_state_audience_check";
--> statement-breakpoint
ALTER TABLE "search_index_state" ADD CONSTRAINT "search_index_state_audience_check" CHECK (audience in ('public', 'staff', 'portal'));
--> statement-breakpoint
INSERT INTO "search_index_state" ("audience", "active_generation", "updated_at") VALUES ('portal', 0, 0) ON CONFLICT ("audience") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "search_row" DROP CONSTRAINT "search_row_audience_check";
--> statement-breakpoint
ALTER TABLE "search_row" ADD CONSTRAINT "search_row_audience_check" CHECK (audience in ('public', 'staff', 'portal'));
--> statement-breakpoint
ALTER TABLE "search_metric" DROP CONSTRAINT "search_metric_scope_check";
--> statement-breakpoint
ALTER TABLE "search_metric" ADD CONSTRAINT "search_metric_scope_check" CHECK (scope in ('public', 'staff', 'portal'));
