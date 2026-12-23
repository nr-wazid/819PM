CREATE TABLE "document_signature" (
	"id" text PRIMARY KEY NOT NULL,
	"version_id" text NOT NULL,
	"signer_subject" text NOT NULL,
	"signer_user_id" text NOT NULL,
	"digest" text NOT NULL,
	"statement" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"signed_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "document_signature_statement_check" CHECK (length(statement) > 0),
	CONSTRAINT "document_signature_signed_at_check" CHECK (signed_at >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "document_signature_version_signer_uq" ON "document_signature" ("version_id","signer_subject");--> statement-breakpoint
CREATE INDEX "document_signature_version_idx" ON "document_signature" ("version_id");--> statement-breakpoint
ALTER TABLE "document_signature" ADD CONSTRAINT "document_signature_version_id_document_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_version"("id") ON DELETE cascade ON UPDATE no action;
