CREATE TABLE "cms_publication" (
	"id" text PRIMARY KEY NOT NULL,
	"collection_key" text NOT NULL,
	"entry_id" text NOT NULL,
	"revision_id" text NOT NULL,
	"locale" text NOT NULL,
	"template_page_key" text NOT NULL,
	"page_key" text NOT NULL,
	"slug" text NOT NULL,
	"path" text NOT NULL,
	"state" text DEFAULT 'published' NOT NULL,
	"expires_at" bigint,
	"published_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "cms_publication_state_check" CHECK (state in ('published', 'expired', 'removed')),
	CONSTRAINT "cms_publication_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE TABLE "cms_publication_binding" (
	"id" text PRIMARY KEY NOT NULL,
	"publication_id" text NOT NULL,
	"node_id" text NOT NULL,
	"prop" text NOT NULL,
	"field_id" text NOT NULL,
	"source_key" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cms_publication" ADD CONSTRAINT "cms_publication_collection_key_cms_collection_key_fk" FOREIGN KEY ("collection_key") REFERENCES "public"."cms_collection"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_publication" ADD CONSTRAINT "cms_publication_entry_id_cms_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."cms_entry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_publication" ADD CONSTRAINT "cms_publication_revision_id_cms_entry_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."cms_entry_revision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_publication_binding" ADD CONSTRAINT "cms_publication_binding_publication_id_cms_publication_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."cms_publication"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cms_publication_entry_locale_uq" ON "cms_publication" USING btree ("collection_key","entry_id","locale");--> statement-breakpoint
CREATE UNIQUE INDEX "cms_publication_page_locale_uq" ON "cms_publication" USING btree ("page_key","locale");--> statement-breakpoint
CREATE INDEX "cms_publication_state_idx" ON "cms_publication" USING btree ("state","page_key");--> statement-breakpoint
CREATE UNIQUE INDEX "cms_publication_binding_uq" ON "cms_publication_binding" USING btree ("publication_id","node_id","prop","field_id","source_key");