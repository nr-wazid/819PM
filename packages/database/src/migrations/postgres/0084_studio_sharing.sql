ALTER TABLE "design_binding" ADD COLUMN "subfield" text;--> statement-breakpoint
CREATE TABLE "design_shared_section" (
	"key" text PRIMARY KEY NOT NULL,
	"content" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by_user_id" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "design_shared_section_revision_check" CHECK (revision > 0)
);
