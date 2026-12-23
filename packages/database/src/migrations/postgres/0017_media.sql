CREATE TABLE "asset" (
	"id" text PRIMARY KEY NOT NULL,
	"folder_id" text,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"alt" text NOT NULL,
	"tags" jsonb NOT NULL,
	"visibility" text NOT NULL,
	"state" text NOT NULL,
	"current_version_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "asset_visibility_check" CHECK (visibility in ('public', 'restricted')),
	CONSTRAINT "asset_state_check" CHECK (state in ('draft', 'processing', 'ready', 'failed', 'archived')),
	CONSTRAINT "asset_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "asset_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"version_id" text NOT NULL,
	"consumer" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "asset_version" (
	"id" text PRIMARY KEY NOT NULL,
	"asset_id" text NOT NULL,
	"upload_id" text NOT NULL,
	"blob_id" text NOT NULL,
	"digest" text NOT NULL,
	"focus" jsonb NOT NULL,
	"crop" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "blob" (
	"id" text PRIMARY KEY NOT NULL,
	"digest" text NOT NULL,
	"visibility" text NOT NULL,
	"blob_key" text NOT NULL,
	"size" integer NOT NULL,
	"content_type" text NOT NULL,
	"width" integer,
	"height" integer,
	"state" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "blob_visibility_check" CHECK (visibility in ('public', 'restricted')),
	CONSTRAINT "blob_size_check" CHECK (size >= 0),
	CONSTRAINT "blob_state_check" CHECK (state in ('quarantined', 'clean', 'deleted'))
);
--> statement-breakpoint
CREATE TABLE "folder" (
	"id" text PRIMARY KEY NOT NULL,
	"parent_id" text,
	"name" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "upload" (
	"id" text PRIMARY KEY NOT NULL,
	"asset_id" text NOT NULL,
	"filename" text NOT NULL,
	"declared_size" integer NOT NULL,
	"content_type" text NOT NULL,
	"visibility" text NOT NULL,
	"state" text NOT NULL,
	"digest" text,
	"width" integer,
	"height" integer,
	"quarantine_key" text NOT NULL,
	"version_id" text,
	"error_code" text,
	"expires_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "upload_declared_size_check" CHECK (declared_size > 0),
	CONSTRAINT "upload_visibility_check" CHECK (visibility in ('public', 'restricted')),
	CONSTRAINT "upload_state_check" CHECK (state in ('reserved', 'quarantined', 'finalized', 'rejected', 'expired')),
	CONSTRAINT "upload_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "variant" (
	"id" text PRIMARY KEY NOT NULL,
	"version_id" text NOT NULL,
	"recipe" text NOT NULL,
	"blob_id" text NOT NULL,
	"blob_key" text NOT NULL,
	"digest" text NOT NULL,
	"size" integer NOT NULL,
	"content_type" text NOT NULL,
	"width" integer,
	"height" integer,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "variant_size_check" CHECK (size >= 0)
);
--> statement-breakpoint
ALTER TABLE "asset_usage" ADD CONSTRAINT "asset_usage_version_id_asset_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."asset_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_version" ADD CONSTRAINT "asset_version_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_version" ADD CONSTRAINT "asset_version_blob_id_blob_id_fk" FOREIGN KEY ("blob_id") REFERENCES "public"."blob"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload" ADD CONSTRAINT "upload_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant" ADD CONSTRAINT "variant_version_id_asset_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."asset_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant" ADD CONSTRAINT "variant_blob_id_blob_id_fk" FOREIGN KEY ("blob_id") REFERENCES "public"."blob"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_usage_version_consumer_uq" ON "asset_usage" USING btree ("version_id","consumer");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_version_upload_uq" ON "asset_version" USING btree ("upload_id");--> statement-breakpoint
CREATE INDEX "asset_version_asset_idx" ON "asset_version" USING btree ("asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "blob_digest_visibility_uq" ON "blob" USING btree ("digest","visibility");--> statement-breakpoint
CREATE INDEX "upload_asset_idx" ON "upload" USING btree ("asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "variant_version_recipe_uq" ON "variant" USING btree ("version_id","recipe");