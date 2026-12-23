CREATE TABLE `document_signature` (
	`id` text PRIMARY KEY NOT NULL,
	`version_id` text NOT NULL,
	`signer_subject` text NOT NULL,
	`signer_user_id` text NOT NULL,
	`digest` text NOT NULL,
	`statement` text NOT NULL,
	`evidence` text NOT NULL,
	`signed_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`version_id`) REFERENCES `document_version`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "document_signature_statement_check" CHECK(length(statement) > 0),
	CONSTRAINT "document_signature_signed_at_check" CHECK(signed_at >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_signature_version_signer_uq` ON `document_signature` (`version_id`,`signer_subject`);--> statement-breakpoint
CREATE INDEX `document_signature_version_idx` ON `document_signature` (`version_id`);
