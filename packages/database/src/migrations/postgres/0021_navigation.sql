CREATE TABLE "menu" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"locale" text NOT NULL,
	"head_revision_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "menu_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "menu_revision" (
	"id" text PRIMARY KEY NOT NULL,
	"menu_id" text NOT NULL,
	"base_revision_id" text,
	"layout" text NOT NULL,
	"tree" jsonb NOT NULL,
	"unresolved" jsonb NOT NULL,
	"status" text NOT NULL,
	"published_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "menu_revision_layout_check" CHECK (layout in ('bar', 'dropdown', 'mega', 'drawer')),
	CONSTRAINT "menu_revision_status_check" CHECK (status in ('draft', 'published', 'superseded')),
	CONSTRAINT "menu_revision_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "menu_target" (
	"id" text PRIMARY KEY NOT NULL,
	"revision_id" text NOT NULL,
	"node_id" text NOT NULL,
	"subject" text NOT NULL,
	"kind" text NOT NULL,
	"destination" text,
	"created_at" bigint NOT NULL,
	CONSTRAINT "menu_target_kind_check" CHECK (kind in ('subject', 'collection', 'external'))
);
--> statement-breakpoint
ALTER TABLE "menu_revision" ADD CONSTRAINT "menu_revision_menu_id_menu_id_fk" FOREIGN KEY ("menu_id") REFERENCES "public"."menu"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_target" ADD CONSTRAINT "menu_target_revision_id_menu_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."menu_revision"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "menu_key_locale_uq" ON "menu" USING btree ("key","locale");--> statement-breakpoint
CREATE INDEX "menu_revision_menu_idx" ON "menu_revision" USING btree ("menu_id");--> statement-breakpoint
CREATE UNIQUE INDEX "menu_target_revision_node_uq" ON "menu_target" USING btree ("revision_id","node_id");