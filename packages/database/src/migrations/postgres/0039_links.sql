CREATE TABLE "short_link" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"target" text NOT NULL,
	"utm" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" bigint,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "short_link_expires_check" CHECK (expires_at is null or expires_at > 0),
	CONSTRAINT "short_link_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "short_link_qr" (
	"id" text PRIMARY KEY NOT NULL,
	"link_id" text NOT NULL,
	"format" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "short_link_qr_format_check" CHECK (format in ('svg')),
	CONSTRAINT "short_link_qr_version_check" CHECK (version > 0)
);
--> statement-breakpoint
CREATE TABLE "short_link_touch" (
	"id" text PRIMARY KEY NOT NULL,
	"link_id" text NOT NULL,
	"visit_key" text NOT NULL,
	"occurred_at" bigint NOT NULL,
	"source_key" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "short_link_touch_version_check" CHECK (occurred_at >= 0)
);
--> statement-breakpoint
ALTER TABLE "short_link_qr" ADD CONSTRAINT "short_link_qr_link_id_short_link_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."short_link"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "short_link_touch" ADD CONSTRAINT "short_link_touch_link_id_short_link_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."short_link"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "short_link_slug_uq" ON "short_link" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "short_link_enabled_idx" ON "short_link" USING btree ("enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "short_link_qr_link_format_uq" ON "short_link_qr" USING btree ("link_id","format");--> statement-breakpoint
CREATE INDEX "short_link_qr_link_idx" ON "short_link_qr" USING btree ("link_id");--> statement-breakpoint
CREATE UNIQUE INDEX "short_link_touch_source_key_uq" ON "short_link_touch" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "short_link_touch_link_occurred_idx" ON "short_link_touch" USING btree ("link_id","occurred_at");