CREATE TABLE "quote_template" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"intro" text DEFAULT '' NOT NULL,
	"footer" text DEFAULT '' NOT NULL,
	"default_terms" text NOT NULL,
	"validity_days" integer NOT NULL,
	"approval_requirement" text DEFAULT 'none' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "quote_template_validity_check" CHECK (validity_days between 1 and 365),
	CONSTRAINT "quote_template_version_check" CHECK (version > 0),
	CONSTRAINT "quote_template_approval_check" CHECK (approval_requirement in ('none', 'document_evidence', 'signed_document_evidence'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "quote_template_name_uq" ON "quote_template" USING btree ("name");--> statement-breakpoint
ALTER TABLE "quote_revision" ADD COLUMN "template_id" text;--> statement-breakpoint
ALTER TABLE "quote_revision" ADD COLUMN "template_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "quote_revision" ADD COLUMN "approval_requirement" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_revision" ADD CONSTRAINT "quote_revision_approval_requirement_check" CHECK (approval_requirement in ('none', 'document_evidence', 'signed_document_evidence'));--> statement-breakpoint
CREATE TABLE "quote_pdf" (
	"id" text PRIMARY KEY NOT NULL,
	"revision_id" text NOT NULL,
	"revision_digest" text NOT NULL,
	"template_version" integer,
	"approval_requirement" text NOT NULL,
	"blob_key" text NOT NULL,
	"digest" text NOT NULL,
	"size" bigint NOT NULL,
	"generated_by_key" text NOT NULL,
	"generated_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "quote_pdf_size_check" CHECK (size >= 0),
	CONSTRAINT "quote_pdf_template_version_check" CHECK (template_version is null or template_version > 0),
	CONSTRAINT "quote_pdf_approval_check" CHECK (approval_requirement in ('none', 'document_evidence', 'signed_document_evidence'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "quote_pdf_revision_uq" ON "quote_pdf" ("revision_id");--> statement-breakpoint
ALTER TABLE "quote_pdf" ADD CONSTRAINT "quote_pdf_revision_id_quote_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."quote_revision"("id") ON DELETE cascade ON UPDATE no action;
