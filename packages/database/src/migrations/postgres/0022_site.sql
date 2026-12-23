CREATE TABLE "site_dependency" (
	"id" text PRIMARY KEY NOT NULL,
	"release_id" text NOT NULL,
	"source_key" text NOT NULL,
	"consumer" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_live" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"release_id" text,
	"generation" integer DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "site_live_singleton_check" CHECK (singleton = true),
	CONSTRAINT "site_live_generation_check" CHECK (generation >= 0)
);
--> statement-breakpoint
CREATE TABLE "site_page" (
	"key" text PRIMARY KEY NOT NULL,
	"access" text NOT NULL,
	"layout_key" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "site_page_access_check" CHECK (access in ('public', 'protected')),
	CONSTRAINT "site_page_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "site_release" (
	"id" text PRIMARY KEY NOT NULL,
	"base_release_id" text,
	"manifest" jsonb NOT NULL,
	"digest" text NOT NULL,
	"state" text NOT NULL,
	"generation" integer,
	"effective_at" bigint,
	"failure_code" text,
	"failure_detail" jsonb,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"activated_at" bigint,
	CONSTRAINT "site_release_state_check" CHECK (state in ('preparing', 'ready', 'active', 'superseded', 'failed')),
	CONSTRAINT "site_release_generation_check" CHECK (generation IS NULL OR generation > 0)
);
--> statement-breakpoint
CREATE TABLE "site_route" (
	"id" text PRIMARY KEY NOT NULL,
	"release_id" text NOT NULL,
	"locale" text NOT NULL,
	"path" text NOT NULL,
	"kind" text NOT NULL,
	"target_key" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "site_route_kind_check" CHECK (kind in ('page', 'redirect'))
);
--> statement-breakpoint
ALTER TABLE "site_dependency" ADD CONSTRAINT "site_dependency_release_id_site_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."site_release"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_route" ADD CONSTRAINT "site_route_release_id_site_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."site_release"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_dependency_release_source_idx" ON "site_dependency" USING btree ("release_id","source_key");--> statement-breakpoint
CREATE INDEX "site_release_state_idx" ON "site_release" USING btree ("state");--> statement-breakpoint
CREATE UNIQUE INDEX "site_route_release_locale_path_uq" ON "site_route" USING btree ("release_id","locale","path");
--> statement-breakpoint
INSERT INTO "site_live" ("singleton", "release_id", "generation", "updated_at") VALUES (true, NULL, 0, 0) ON CONFLICT ("singleton") DO NOTHING;
