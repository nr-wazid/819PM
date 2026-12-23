CREATE TABLE "resource" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"capacity" integer DEFAULT 1 NOT NULL,
	"location_id" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"roster_zone" text,
	"roster_version" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "resource_kind_check" CHECK (kind in ('staff', 'room', 'chair', 'equipment')),
	CONSTRAINT "resource_capacity_check" CHECK (capacity > 0),
	CONSTRAINT "resource_roster_version_check" CHECK (roster_version >= 0),
	CONSTRAINT "resource_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE INDEX "resource_location_kind_idx" ON "resource" USING btree ("location_id","kind");--> statement-breakpoint
CREATE INDEX "resource_enabled_idx" ON "resource" USING btree ("enabled");--> statement-breakpoint
CREATE TABLE "staff_profile" (
	"resource_id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"public_bio" text,
	"public_visible" boolean DEFAULT false NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "staff_profile_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "staff_profile_user_uq" ON "staff_profile" USING btree ("user_id");--> statement-breakpoint
CREATE TABLE "resource_qualification" (
	"resource_id" text NOT NULL,
	"service_id" text NOT NULL,
	"location_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "resource_qualification_pk" PRIMARY KEY("resource_id","service_id","location_id")
);
--> statement-breakpoint
CREATE INDEX "resource_qualification_offering_idx" ON "resource_qualification" USING btree ("service_id","location_id");--> statement-breakpoint
CREATE TABLE "offering_requirement" (
	"service_id" text NOT NULL,
	"location_id" text NOT NULL,
	"kind" text NOT NULL,
	"units" integer NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "offering_requirement_pk" PRIMARY KEY("service_id","location_id","kind"),
	CONSTRAINT "offering_requirement_kind_check" CHECK (kind in ('staff', 'room', 'chair', 'equipment')),
	CONSTRAINT "offering_requirement_units_check" CHECK (units > 0)
);
--> statement-breakpoint
CREATE TABLE "resource_shift_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"resource_id" text NOT NULL,
	"position" integer NOT NULL,
	"zone" text NOT NULL,
	"effective_date" text NOT NULL,
	"rule" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "resource_shift_rule_position_check" CHECK (position >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "resource_shift_rule_position_uq" ON "resource_shift_rule" USING btree ("resource_id","position");--> statement-breakpoint
CREATE TABLE "resource_block" (
	"id" text PRIMARY KEY NOT NULL,
	"resource_id" text NOT NULL,
	"source_key" text NOT NULL,
	"start_at" bigint NOT NULL,
	"end_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "resource_block_range_check" CHECK (end_at > start_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "resource_block_source_uq" ON "resource_block" USING btree ("resource_id","source_key");--> statement-breakpoint
CREATE INDEX "resource_block_range_idx" ON "resource_block" USING btree ("resource_id","start_at","end_at");--> statement-breakpoint
ALTER TABLE "resource" ADD CONSTRAINT "resource_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_profile" ADD CONSTRAINT "staff_profile_resource_id_resource_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resource"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_profile" ADD CONSTRAINT "staff_profile_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_qualification" ADD CONSTRAINT "resource_qualification_resource_id_resource_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resource"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_qualification" ADD CONSTRAINT "resource_qualification_service_id_catalog_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."catalog_service"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_qualification" ADD CONSTRAINT "resource_qualification_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offering_requirement" ADD CONSTRAINT "offering_requirement_service_id_catalog_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."catalog_service"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offering_requirement" ADD CONSTRAINT "offering_requirement_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_shift_rule" ADD CONSTRAINT "resource_shift_rule_resource_id_resource_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resource"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_block" ADD CONSTRAINT "resource_block_resource_id_resource_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resource"("id") ON DELETE cascade ON UPDATE no action;
