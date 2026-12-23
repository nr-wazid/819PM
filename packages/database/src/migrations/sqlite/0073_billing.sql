CREATE TABLE `billing_series` (
	`name` text PRIMARY KEY NOT NULL,
	`next_number` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "billing_series_next_check" CHECK(next_number > 0)
);
--> statement-breakpoint
INSERT OR IGNORE INTO `billing_series` (`name`, `next_number`) VALUES ('invoice', 1), ('receipt', 1), ('credit', 1);--> statement-breakpoint
CREATE TABLE `invoice` (
	`id` text PRIMARY KEY NOT NULL,
	`source_key` text NOT NULL,
	`number` text,
	`contact_id` text NOT NULL,
	`currency` text NOT NULL,
	`lines` text NOT NULL,
	`total_minor` integer NOT NULL,
	`due_date` text NOT NULL,
	`state` text DEFAULT 'draft' NOT NULL,
	`seller_snapshot` text,
	`recipient_snapshot` text,
	`issued_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `crm_contact`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "invoice_total_check" CHECK(total_minor > 0),
	CONSTRAINT "invoice_state_check" CHECK(state in ('draft', 'issued', 'partial', 'paid', 'credited', 'void')),
	CONSTRAINT "invoice_revision_check" CHECK(revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_source_key_uq` ON `invoice` (`source_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_number_uq` ON `invoice` (`number`);--> statement-breakpoint
CREATE INDEX `invoice_contact_idx` ON `invoice` (`contact_id`);--> statement-breakpoint
CREATE TABLE `invoice_application` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`movement_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoice`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`movement_id`) REFERENCES `payment_movement`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "invoice_application_amount_check" CHECK(amount_minor > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_application_invoice_movement_uq` ON `invoice_application` (`invoice_id`,`movement_id`);--> statement-breakpoint
CREATE INDEX `invoice_application_movement_idx` ON `invoice_application` (`movement_id`);--> statement-breakpoint
CREATE TABLE `billing_receipt` (
	`id` text PRIMARY KEY NOT NULL,
	`movement_id` text NOT NULL,
	`invoice_id` text NOT NULL,
	`number` text NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`movement_id`) REFERENCES `payment_movement`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoice`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `billing_receipt_movement_uq` ON `billing_receipt` (`movement_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `billing_receipt_number_uq` ON `billing_receipt` (`number`);--> statement-breakpoint
CREATE INDEX `billing_receipt_invoice_idx` ON `billing_receipt` (`invoice_id`);--> statement-breakpoint
CREATE TABLE `invoice_credit` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`number` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoice`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "invoice_credit_amount_check" CHECK(amount_minor > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_credit_number_uq` ON `invoice_credit` (`number`);--> statement-breakpoint
CREATE INDEX `invoice_credit_invoice_idx` ON `invoice_credit` (`invoice_id`);
