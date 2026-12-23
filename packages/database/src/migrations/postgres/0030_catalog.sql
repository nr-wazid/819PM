CREATE TABLE "catalog_category" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"parent_id" text,
	"position" integer NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "catalog_category_position_check" CHECK (position >= 0),
	CONSTRAINT "catalog_category_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "catalog_extra" (
	"id" text PRIMARY KEY NOT NULL,
	"service_id" text NOT NULL,
	"name" text NOT NULL,
	"price" integer NOT NULL,
	"minutes" integer NOT NULL,
	"max_quantity" integer NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "catalog_extra_price_check" CHECK (price >= 0),
	CONSTRAINT "catalog_extra_minutes_check" CHECK (minutes > 0),
	CONSTRAINT "catalog_extra_limit_check" CHECK (max_quantity > 0)
);
--> statement-breakpoint
CREATE TABLE "catalog_offering" (
	"service_id" text NOT NULL,
	"location_id" text NOT NULL,
	"amount" integer,
	"currency" text NOT NULL,
	"visible" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "catalog_offering_service_id_location_id_pk" PRIMARY KEY("service_id","location_id"),
	CONSTRAINT "catalog_offering_amount_check" CHECK (amount IS NULL OR amount >= 0),
	CONSTRAINT "catalog_offering_version_check" CHECK (version > 0)
);
--> statement-breakpoint
CREATE TABLE "catalog_offering_history" (
	"service_id" text NOT NULL,
	"location_id" text NOT NULL,
	"version" integer NOT NULL,
	"amount" integer,
	"currency" text NOT NULL,
	"visible" boolean NOT NULL,
	"recorded_at" bigint NOT NULL,
	CONSTRAINT "catalog_offering_history_service_id_location_id_version_pk" PRIMARY KEY("service_id","location_id","version"),
	CONSTRAINT "catalog_offering_history_version_check" CHECK (version > 0)
);
--> statement-breakpoint
CREATE TABLE "catalog_package_line" (
	"package_service_id" text NOT NULL,
	"item_service_id" text NOT NULL,
	"units" integer DEFAULT 1 NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "catalog_package_line_package_service_id_item_service_id_pk" PRIMARY KEY("package_service_id","item_service_id"),
	CONSTRAINT "catalog_package_line_units_check" CHECK (units > 0),
	CONSTRAINT "catalog_package_line_self_check" CHECK (package_service_id <> item_service_id)
);
--> statement-breakpoint
CREATE TABLE "catalog_service" (
	"id" text PRIMARY KEY NOT NULL,
	"category_id" text NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"pricing" text NOT NULL,
	"duration_min" integer,
	"before_min" integer DEFAULT 0 NOT NULL,
	"after_min" integer DEFAULT 0 NOT NULL,
	"bookable" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "catalog_service_kind_check" CHECK (kind in ('menu_item', 'service', 'package')),
	CONSTRAINT "catalog_service_pricing_check" CHECK (pricing in ('fixed', 'starting', 'free', 'quote')),
	CONSTRAINT "catalog_service_duration_check" CHECK (duration_min IS NULL OR duration_min > 0),
	CONSTRAINT "catalog_service_before_check" CHECK (before_min >= 0),
	CONSTRAINT "catalog_service_after_check" CHECK (after_min >= 0),
	CONSTRAINT "catalog_service_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "catalog_extra" ADD CONSTRAINT "catalog_extra_service_id_catalog_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."catalog_service"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_offering" ADD CONSTRAINT "catalog_offering_service_id_catalog_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."catalog_service"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_package_line" ADD CONSTRAINT "catalog_package_line_package_service_id_catalog_service_id_fk" FOREIGN KEY ("package_service_id") REFERENCES "public"."catalog_service"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_package_line" ADD CONSTRAINT "catalog_package_line_item_service_id_catalog_service_id_fk" FOREIGN KEY ("item_service_id") REFERENCES "public"."catalog_service"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_service" ADD CONSTRAINT "catalog_service_category_id_catalog_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."catalog_category"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_service_category_idx" ON "catalog_service" USING btree ("category_id");