CREATE TABLE "design" (
	"id" text PRIMARY KEY NOT NULL,
	"page_key" text NOT NULL,
	"locale" text NOT NULL,
	"head_revision_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "design_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "design_binding" (
	"id" text PRIMARY KEY NOT NULL,
	"revision_id" text NOT NULL,
	"node_id" text NOT NULL,
	"prop" text NOT NULL,
	"field_id" text NOT NULL,
	"source_key" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "design_revision" (
	"id" text PRIMARY KEY NOT NULL,
	"design_id" text NOT NULL,
	"base_revision_id" text,
	"schema_version" integer NOT NULL,
	"tree" jsonb NOT NULL,
	"author_user_id" text NOT NULL,
	"issues" jsonb NOT NULL,
	"status" text NOT NULL,
	"released_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "design_revision_status_check" CHECK (status in ('draft', 'released')),
	CONSTRAINT "design_revision_schema_version_check" CHECK (schema_version > 0),
	CONSTRAINT "design_revision_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "design_binding" ADD CONSTRAINT "design_binding_revision_id_design_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."design_revision"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_revision" ADD CONSTRAINT "design_revision_design_id_design_id_fk" FOREIGN KEY ("design_id") REFERENCES "public"."design"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "design_page_locale_uq" ON "design" USING btree ("page_key","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "design_binding_revision_node_prop_uq" ON "design_binding" USING btree ("revision_id","node_id","prop");--> statement-breakpoint
CREATE INDEX "design_revision_design_idx" ON "design_revision" USING btree ("design_id");