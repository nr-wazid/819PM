CREATE TABLE "membership_plan_version" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"version" integer NOT NULL,
	"services" jsonb NOT NULL,
	"units" integer NOT NULL,
	"period" jsonb NOT NULL,
	"price_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "membership_plan_version_check" CHECK (version > 0),
	CONSTRAINT "membership_plan_units_check" CHECK (units > 0),
	CONSTRAINT "membership_plan_price_check" CHECK (price_minor > 0),
	CONSTRAINT "membership_plan_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "membership_plan_key_version_uq" ON "membership_plan_version" USING btree ("key","version");--> statement-breakpoint
CREATE TABLE "membership" (
	"id" text PRIMARY KEY NOT NULL,
	"contact_id" text NOT NULL,
	"plan_version_id" text NOT NULL,
	"provider_ref" text,
	"state" text DEFAULT 'active' NOT NULL,
	"paid_until" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "membership_state_check" CHECK (state in ('active', 'expired', 'cancelled')),
	CONSTRAINT "membership_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "membership_contact_plan_uq" ON "membership" USING btree ("contact_id","plan_version_id");--> statement-breakpoint
CREATE INDEX "membership_contact_idx" ON "membership" USING btree ("contact_id");--> statement-breakpoint
CREATE TABLE "membership_period" (
	"id" text PRIMARY KEY NOT NULL,
	"membership_id" text NOT NULL,
	"source_key" text NOT NULL,
	"starts" bigint NOT NULL,
	"ends" bigint NOT NULL,
	"granted" integer NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "membership_period_range_check" CHECK (ends > starts),
	CONSTRAINT "membership_period_granted_check" CHECK (granted > 0),
	CONSTRAINT "membership_period_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "membership_period_source_key_uq" ON "membership_period" USING btree ("source_key");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_period_start_uq" ON "membership_period" USING btree ("membership_id","starts");--> statement-breakpoint
CREATE INDEX "membership_period_membership_idx" ON "membership_period" USING btree ("membership_id");--> statement-breakpoint
CREATE TABLE "membership_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"period_id" text NOT NULL,
	"booking_id" text NOT NULL,
	"units" integer NOT NULL,
	"state" text DEFAULT 'reserved' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "membership_usage_units_check" CHECK (units > 0),
	CONSTRAINT "membership_usage_state_check" CHECK (state in ('reserved', 'consumed', 'released')),
	CONSTRAINT "membership_usage_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "membership_usage_booking_uq" ON "membership_usage" USING btree ("booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_usage_period_booking_uq" ON "membership_usage" USING btree ("period_id","booking_id");--> statement-breakpoint
CREATE INDEX "membership_usage_period_idx" ON "membership_usage" USING btree ("period_id");--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_plan_version_id_membership_plan_version_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."membership_plan_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_period" ADD CONSTRAINT "membership_period_membership_id_membership_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."membership"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_usage" ADD CONSTRAINT "membership_usage_period_id_membership_period_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."membership_period"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_usage" ADD CONSTRAINT "membership_usage_booking_id_booking_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."booking"("id") ON DELETE no action ON UPDATE no action;
