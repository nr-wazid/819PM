CREATE TABLE "seo_meta" (
	"subject" text NOT NULL,
	"locale" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"canonical" text,
	"social_image_asset_version_id" text,
	"indexable" boolean DEFAULT true NOT NULL,
	"schema_json" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" bigint NOT NULL,
	"updated_by_user_id" text,
	CONSTRAINT "seo_meta_subject_locale_pk" PRIMARY KEY("subject","locale"),
	CONSTRAINT "seo_meta_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "seo_scan" (
	"id" text PRIMARY KEY NOT NULL,
	"scan_id" text NOT NULL,
	"release_id" text NOT NULL,
	"url" text NOT NULL,
	"checked_at" bigint NOT NULL,
	"result" text NOT NULL,
	"detail" jsonb,
	"created_at" bigint NOT NULL,
	CONSTRAINT "seo_scan_result_check" CHECK (result in ('ok', 'broken_internal', 'redirected', 'private', 'expired', 'unreachable'))
);
--> statement-breakpoint
ALTER TABLE "seo_scan" ADD CONSTRAINT "seo_scan_release_id_site_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."site_release"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seo_scan_release_checked_idx" ON "seo_scan" USING btree ("release_id","checked_at");--> statement-breakpoint
CREATE INDEX "seo_scan_scan_id_idx" ON "seo_scan" USING btree ("scan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seo_scan_scan_url_uq" ON "seo_scan" USING btree ("scan_id","url");