CREATE TABLE "seo_approved_origin" (
	"origin" text PRIMARY KEY NOT NULL,
	"created_at" bigint NOT NULL,
	"created_by_user_id" text
);
--> statement-breakpoint
CREATE TABLE "seo_link_finding" (
	"id" text PRIMARY KEY NOT NULL,
	"scan_id" text NOT NULL,
	"release_id" text NOT NULL,
	"source_url" text NOT NULL,
	"source_page_key" text NOT NULL,
	"source_kind" text NOT NULL,
	"node_ids" jsonb NOT NULL,
	"link_kind" text NOT NULL,
	"target" text NOT NULL,
	"resolved_path" text,
	"result" text NOT NULL,
	"detail" jsonb,
	"checked_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "seo_link_finding_source_kind_check" CHECK (source_kind in ('page', 'menu')),
	CONSTRAINT "seo_link_finding_link_kind_check" CHECK (link_kind in ('internal', 'external')),
	CONSTRAINT "seo_link_finding_result_check" CHECK (result in ('ok', 'redirected', 'broken_internal', 'broken_external', 'unreachable_external', 'unapproved_external', 'not_checked', 'unsafe_target'))
);
--> statement-breakpoint
ALTER TABLE "seo_link_finding" ADD CONSTRAINT "seo_link_finding_release_id_site_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."site_release"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seo_approved_origin_created_idx" ON "seo_approved_origin" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "seo_link_finding_release_checked_idx" ON "seo_link_finding" USING btree ("release_id","checked_at");--> statement-breakpoint
CREATE INDEX "seo_link_finding_scan_idx" ON "seo_link_finding" USING btree ("scan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seo_link_finding_scan_source_target_uq" ON "seo_link_finding" USING btree ("scan_id","source_url","target");