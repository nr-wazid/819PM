CREATE TABLE "booking_embed" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"allowed_origin" text NOT NULL,
	"location_id" text,
	"service_id" text,
	"token_hash" text NOT NULL,
	"revoked_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "booking_embed_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "booking_embed_token_uq" ON "booking_embed" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "booking_embed_origin_idx" ON "booking_embed" USING btree ("allowed_origin","revoked_at");--> statement-breakpoint
ALTER TABLE "booking_embed" ADD CONSTRAINT "booking_embed_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_embed" ADD CONSTRAINT "booking_embed_service_id_catalog_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."catalog_service"("id") ON DELETE no action ON UPDATE no action;
