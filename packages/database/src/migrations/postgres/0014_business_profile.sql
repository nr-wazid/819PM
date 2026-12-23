CREATE TABLE "business" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"name" text NOT NULL,
	"locale" text NOT NULL,
	"currency" text NOT NULL,
	"contact" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "business_singleton_check" CHECK (singleton = true),
	CONSTRAINT "business_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "business_exception" (
	"id" text PRIMARY KEY NOT NULL,
	"location_id" text NOT NULL,
	"day" text NOT NULL,
	"intervals" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "business_hours" (
	"id" text PRIMARY KEY NOT NULL,
	"location_id" text NOT NULL,
	"weekday" integer NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	CONSTRAINT "business_hours_weekday_check" CHECK (weekday >= 0 AND weekday <= 6)
);
--> statement-breakpoint
CREATE TABLE "department" (
	"id" text PRIMARY KEY NOT NULL,
	"location_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "location" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"address" jsonb NOT NULL,
	"zone" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"hours_version" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "location_hours_version_check" CHECK (hours_version >= 0),
	CONSTRAINT "location_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "business_exception" ADD CONSTRAINT "business_exception_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_hours" ADD CONSTRAINT "business_hours_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department" ADD CONSTRAINT "department_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "business_exception_location_day_uq" ON "business_exception" USING btree ("location_id","day");--> statement-breakpoint
CREATE INDEX "business_hours_location_weekday_idx" ON "business_hours" USING btree ("location_id","weekday");--> statement-breakpoint
CREATE UNIQUE INDEX "department_location_name_uq" ON "department" USING btree ("location_id","name");--> statement-breakpoint
CREATE INDEX "location_active_idx" ON "location" USING btree ("active");