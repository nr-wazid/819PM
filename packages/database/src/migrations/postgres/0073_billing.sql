CREATE TABLE "billing_series" (
	"name" text PRIMARY KEY NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "billing_series_next_check" CHECK (next_number > 0)
);
--> statement-breakpoint
INSERT INTO "billing_series" ("name", "next_number") VALUES ('invoice', 1), ('receipt', 1), ('credit', 1) ON CONFLICT ("name") DO NOTHING;--> statement-breakpoint
CREATE TABLE "invoice" (
	"id" text PRIMARY KEY NOT NULL,
	"source_key" text NOT NULL,
	"number" text,
	"contact_id" text NOT NULL,
	"currency" text NOT NULL,
	"lines" jsonb NOT NULL,
	"total_minor" bigint NOT NULL,
	"due_date" text NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"seller_snapshot" jsonb,
	"recipient_snapshot" jsonb,
	"issued_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "invoice_total_check" CHECK (total_minor > 0),
	CONSTRAINT "invoice_state_check" CHECK (state in ('draft', 'issued', 'partial', 'paid', 'credited', 'void')),
	CONSTRAINT "invoice_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_source_key_uq" ON "invoice" USING btree ("source_key");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_number_uq" ON "invoice" USING btree ("number");--> statement-breakpoint
CREATE INDEX "invoice_contact_idx" ON "invoice" USING btree ("contact_id");--> statement-breakpoint
CREATE TABLE "invoice_application" (
	"id" text PRIMARY KEY NOT NULL,
	"invoice_id" text NOT NULL,
	"movement_id" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "invoice_application_amount_check" CHECK (amount_minor > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_application_invoice_movement_uq" ON "invoice_application" USING btree ("invoice_id","movement_id");--> statement-breakpoint
CREATE INDEX "invoice_application_movement_idx" ON "invoice_application" USING btree ("movement_id");--> statement-breakpoint
CREATE TABLE "billing_receipt" (
	"id" text PRIMARY KEY NOT NULL,
	"movement_id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"number" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_receipt_movement_uq" ON "billing_receipt" USING btree ("movement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_receipt_number_uq" ON "billing_receipt" USING btree ("number");--> statement-breakpoint
CREATE INDEX "billing_receipt_invoice_idx" ON "billing_receipt" USING btree ("invoice_id");--> statement-breakpoint
CREATE TABLE "invoice_credit" (
	"id" text PRIMARY KEY NOT NULL,
	"invoice_id" text NOT NULL,
	"number" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"reason" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "invoice_credit_amount_check" CHECK (amount_minor > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_credit_number_uq" ON "invoice_credit" USING btree ("number");--> statement-breakpoint
CREATE INDEX "invoice_credit_invoice_idx" ON "invoice_credit" USING btree ("invoice_id");--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_contact_id_crm_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."crm_contact"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_application" ADD CONSTRAINT "invoice_application_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_application" ADD CONSTRAINT "invoice_application_movement_id_payment_movement_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."payment_movement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_movement_id_payment_movement_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."payment_movement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_credit" ADD CONSTRAINT "invoice_credit_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE cascade ON UPDATE no action;
