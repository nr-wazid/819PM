CREATE TABLE "cms_schema_migration" (
	"id" text PRIMARY KEY NOT NULL,
	"collection_key" text NOT NULL,
	"from_schema_id" text NOT NULL,
	"proposed_fields" jsonb NOT NULL,
	"report" jsonb NOT NULL,
	"state" text NOT NULL,
	"promoted_schema_id" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "cms_schema_migration_state_check" CHECK (state in ('planned', 'promoted', 'failed')),
	CONSTRAINT "cms_schema_migration_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
ALTER TABLE "cms_schema_migration" ADD CONSTRAINT "cms_schema_migration_collection_key_cms_collection_key_fk" FOREIGN KEY ("collection_key") REFERENCES "public"."cms_collection"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_schema_migration" ADD CONSTRAINT "cms_schema_migration_from_schema_id_cms_schema_id_fk" FOREIGN KEY ("from_schema_id") REFERENCES "public"."cms_schema"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_schema_migration" ADD CONSTRAINT "cms_schema_migration_promoted_schema_id_cms_schema_id_fk" FOREIGN KEY ("promoted_schema_id") REFERENCES "public"."cms_schema"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cms_schema_migration_collection_idx" ON "cms_schema_migration" USING btree ("collection_key","created_at");