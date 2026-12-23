CREATE TABLE "brand_revision" (
	"id" text PRIMARY KEY NOT NULL,
	"parent_id" text,
	"tokens" jsonb NOT NULL,
	"resolved_tokens" jsonb NOT NULL,
	"issues" jsonb NOT NULL,
	"components" jsonb NOT NULL,
	"logo_version_id" text,
	"state" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"published_at" bigint,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "brand_revision_state_check" CHECK (state in ('draft', 'published', 'superseded')),
	CONSTRAINT "brand_revision_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "font_face" (
	"id" text PRIMARY KEY NOT NULL,
	"family" text NOT NULL,
	"weight" integer NOT NULL,
	"asset_version_id" text NOT NULL,
	"rights_ref" text NOT NULL,
	"reviewed" boolean DEFAULT false NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "font_face_weight_check" CHECK (weight > 0)
);
--> statement-breakpoint
CREATE TABLE "icon" (
	"key" text PRIMARY KEY NOT NULL,
	"asset_version_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "brand_revision" ADD CONSTRAINT "brand_revision_logo_version_id_asset_version_id_fk" FOREIGN KEY ("logo_version_id") REFERENCES "public"."asset_version"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "font_face" ADD CONSTRAINT "font_face_asset_version_id_asset_version_id_fk" FOREIGN KEY ("asset_version_id") REFERENCES "public"."asset_version"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icon" ADD CONSTRAINT "icon_asset_version_id_asset_version_id_fk" FOREIGN KEY ("asset_version_id") REFERENCES "public"."asset_version"("id") ON DELETE restrict ON UPDATE no action;