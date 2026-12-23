CREATE TABLE "short_link_utm_preset" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"utm" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "short_link_utm_preset_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "short_link" ADD COLUMN "domain" text;--> statement-breakpoint
CREATE UNIQUE INDEX "short_link_utm_preset_label_uq" ON "short_link_utm_preset" USING btree ("label");