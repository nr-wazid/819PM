CREATE TABLE `quote_template` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`title` text NOT NULL,
	`intro` text DEFAULT '' NOT NULL,
	`footer` text DEFAULT '' NOT NULL,
	`default_terms` text NOT NULL,
	`validity_days` integer NOT NULL,
	`approval_requirement` text DEFAULT 'none' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "quote_template_validity_check" CHECK(validity_days between 1 and 365),
	CONSTRAINT "quote_template_version_check" CHECK(version > 0),
	CONSTRAINT "quote_template_approval_check" CHECK(approval_requirement in ('none', 'document_evidence', 'signed_document_evidence'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quote_template_name_uq` ON `quote_template` (`name`);--> statement-breakpoint
ALTER TABLE `quote_revision` ADD COLUMN `template_id` text;--> statement-breakpoint
ALTER TABLE `quote_revision` ADD COLUMN `template_snapshot` text;--> statement-breakpoint
ALTER TABLE `quote_revision` ADD COLUMN `approval_requirement` text DEFAULT 'none' NOT NULL CHECK(approval_requirement in ('none', 'document_evidence', 'signed_document_evidence'));--> statement-breakpoint
CREATE TABLE `quote_pdf` (
	`id` text PRIMARY KEY NOT NULL,
	`revision_id` text NOT NULL,
	`revision_digest` text NOT NULL,
	`template_version` integer,
	`approval_requirement` text NOT NULL,
	`blob_key` text NOT NULL,
	`digest` text NOT NULL,
	`size` integer NOT NULL,
	`generated_by_key` text NOT NULL,
	`generated_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`revision_id`) REFERENCES `quote_revision`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "quote_pdf_size_check" CHECK(size >= 0),
	CONSTRAINT "quote_pdf_template_version_check" CHECK(template_version is null or template_version > 0),
	CONSTRAINT "quote_pdf_approval_check" CHECK(approval_requirement in ('none', 'document_evidence', 'signed_document_evidence'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quote_pdf_revision_uq` ON `quote_pdf` (`revision_id`);
