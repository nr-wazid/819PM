CREATE TABLE "resource_calendar_sync" (
	"id" text PRIMARY KEY NOT NULL,
	"resource_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"provider" text NOT NULL,
	"calendar_id" text NOT NULL,
	"last_sync_at" bigint,
	"last_error_code" text,
	"state" text DEFAULT 'stale' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "resource_calendar_sync_provider_check" CHECK (provider in ('google', 'outlook')),
	CONSTRAINT "resource_calendar_sync_state_check" CHECK (state in ('active', 'stale')),
	CONSTRAINT "resource_calendar_sync_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "resource_calendar_sync_uq" ON "resource_calendar_sync" USING btree ("resource_id","connection_id","calendar_id");--> statement-breakpoint
CREATE INDEX "resource_calendar_sync_resource_idx" ON "resource_calendar_sync" USING btree ("resource_id");--> statement-breakpoint
ALTER TABLE "resource_calendar_sync" ADD CONSTRAINT "resource_calendar_sync_resource_id_resource_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resource"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_calendar_sync" ADD CONSTRAINT "resource_calendar_sync_connection_id_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connection"("id") ON DELETE cascade ON UPDATE no action;
