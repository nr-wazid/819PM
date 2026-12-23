CREATE TABLE "template" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"purpose" text DEFAULT 'general' NOT NULL,
	"industry" text DEFAULT 'general' NOT NULL,
	"owner_user_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "template_key_unique" UNIQUE("key"),
	CONSTRAINT "template_kind_check" CHECK (kind in ('section')),
	CONSTRAINT "template_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "template_import_map" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"source" text NOT NULL,
	"destination" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "template_import_result" (
	"run_id" text PRIMARY KEY NOT NULL,
	"template_version_id" text NOT NULL,
	"target_design_id" text NOT NULL,
	"mode" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "template_import_result_mode_check" CHECK (mode in ('copy', 'linked'))
);
--> statement-breakpoint
CREATE TABLE "template_version" (
	"id" text PRIMARY KEY NOT NULL,
	"template_id" text NOT NULL,
	"number" integer NOT NULL,
	"content" jsonb NOT NULL,
	"requires" jsonb NOT NULL,
	"rights" text NOT NULL,
	"created_by_user_id" text,
	"created_at" bigint NOT NULL,
	CONSTRAINT "template_version_number_check" CHECK (number > 0)
);
--> statement-breakpoint
ALTER TABLE "template_import_result" ADD CONSTRAINT "template_import_result_template_version_id_template_version_id_fk" FOREIGN KEY ("template_version_id") REFERENCES "public"."template_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_version" ADD CONSTRAINT "template_version_template_id_template_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."template"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "template_import_map_run_source_uq" ON "template_import_map" USING btree ("run_id","source");--> statement-breakpoint
CREATE UNIQUE INDEX "template_version_template_number_uq" ON "template_version" USING btree ("template_id","number");