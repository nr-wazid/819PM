CREATE TABLE "cms_collection" (
	"key" text PRIMARY KEY NOT NULL,
	"active_schema_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "cms_collection_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "cms_entry" (
	"id" text PRIMARY KEY NOT NULL,
	"collection_key" text NOT NULL,
	"head_revision_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "cms_entry_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "cms_entry_revision" (
	"id" text PRIMARY KEY NOT NULL,
	"entry_id" text NOT NULL,
	"schema_id" text NOT NULL,
	"locale" text NOT NULL,
	"data" jsonb NOT NULL,
	"status" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "cms_entry_revision_status_check" CHECK (status in ('draft', 'published', 'superseded')),
	CONSTRAINT "cms_entry_revision_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "cms_field_binding" (
	"id" text PRIMARY KEY NOT NULL,
	"collection_key" text NOT NULL,
	"field_id" text NOT NULL,
	"consumer" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cms_relation" (
	"id" text PRIMARY KEY NOT NULL,
	"source_revision_id" text NOT NULL,
	"field_key" text NOT NULL,
	"target_key" text NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cms_schema" (
	"id" text PRIMARY KEY NOT NULL,
	"collection_key" text NOT NULL,
	"number" integer NOT NULL,
	"fields" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "cms_schema_number_check" CHECK (number > 0)
);
--> statement-breakpoint
CREATE TABLE "cms_unique_value" (
	"id" text PRIMARY KEY NOT NULL,
	"collection_key" text NOT NULL,
	"field_id" text NOT NULL,
	"scope" text NOT NULL,
	"value" text NOT NULL,
	"owner_entry_id" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cms_entry" ADD CONSTRAINT "cms_entry_collection_key_cms_collection_key_fk" FOREIGN KEY ("collection_key") REFERENCES "public"."cms_collection"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_entry_revision" ADD CONSTRAINT "cms_entry_revision_entry_id_cms_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."cms_entry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_entry_revision" ADD CONSTRAINT "cms_entry_revision_schema_id_cms_schema_id_fk" FOREIGN KEY ("schema_id") REFERENCES "public"."cms_schema"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_field_binding" ADD CONSTRAINT "cms_field_binding_collection_key_cms_collection_key_fk" FOREIGN KEY ("collection_key") REFERENCES "public"."cms_collection"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_relation" ADD CONSTRAINT "cms_relation_source_revision_id_cms_entry_revision_id_fk" FOREIGN KEY ("source_revision_id") REFERENCES "public"."cms_entry_revision"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_schema" ADD CONSTRAINT "cms_schema_collection_key_cms_collection_key_fk" FOREIGN KEY ("collection_key") REFERENCES "public"."cms_collection"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_unique_value" ADD CONSTRAINT "cms_unique_value_collection_key_cms_collection_key_fk" FOREIGN KEY ("collection_key") REFERENCES "public"."cms_collection"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_unique_value" ADD CONSTRAINT "cms_unique_value_owner_entry_id_cms_entry_id_fk" FOREIGN KEY ("owner_entry_id") REFERENCES "public"."cms_entry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cms_entry_collection_idx" ON "cms_entry" USING btree ("collection_key");--> statement-breakpoint
CREATE INDEX "cms_entry_revision_entry_locale_idx" ON "cms_entry_revision" USING btree ("entry_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "cms_field_binding_uq" ON "cms_field_binding" USING btree ("collection_key","field_id","consumer");--> statement-breakpoint
CREATE UNIQUE INDEX "cms_relation_source_field_pos_uq" ON "cms_relation" USING btree ("source_revision_id","field_key","position");--> statement-breakpoint
CREATE UNIQUE INDEX "cms_schema_collection_number_uq" ON "cms_schema" USING btree ("collection_key","number");--> statement-breakpoint
CREATE UNIQUE INDEX "cms_unique_value_uq" ON "cms_unique_value" USING btree ("collection_key","field_id","scope","value");--> statement-breakpoint
CREATE INDEX "cms_unique_value_owner_idx" ON "cms_unique_value" USING btree ("owner_entry_id");