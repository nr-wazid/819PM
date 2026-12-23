CREATE TABLE "asset_batch" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_key" text,
	"folder_id" text,
	"visibility" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "asset_batch_visibility_check" CHECK (visibility in ('public', 'restricted'))
);
--> statement-breakpoint
CREATE TABLE "asset_batch_item" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"item_index" integer NOT NULL,
	"asset_id" text NOT NULL,
	"upload_id" text NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"declared_size" integer NOT NULL,
	"state" text NOT NULL,
	"error_code" text,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "asset_batch_item_size_check" CHECK (declared_size > 0)
);
--> statement-breakpoint
ALTER TABLE "folder" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "asset_batch_item" ADD CONSTRAINT "asset_batch_item_batch_id_asset_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."asset_batch"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_batch_item" ADD CONSTRAINT "asset_batch_item_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_batch_item" ADD CONSTRAINT "asset_batch_item_upload_id_upload_id_fk" FOREIGN KEY ("upload_id") REFERENCES "public"."upload"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_batch_key_uq" ON "asset_batch" USING btree ("batch_key");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_batch_item_index_uq" ON "asset_batch_item" USING btree ("batch_id","item_index");--> statement-breakpoint
CREATE INDEX "asset_batch_item_batch_idx" ON "asset_batch_item" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "asset_batch_item_upload_idx" ON "asset_batch_item" USING btree ("upload_id");