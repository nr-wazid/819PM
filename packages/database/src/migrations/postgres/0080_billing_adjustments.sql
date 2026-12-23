ALTER TABLE "invoice_credit" ADD COLUMN "kind" text DEFAULT 'credit' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_credit" ADD COLUMN "payment_refund_id" text;--> statement-breakpoint
INSERT INTO "billing_series" ("name", "next_number") VALUES ('credit_note', 1), ('adjustment', 1) ON CONFLICT ("name") DO NOTHING;--> statement-breakpoint
CREATE TABLE "billing_refund" (
	"id" text PRIMARY KEY NOT NULL,
	"invoice_id" text NOT NULL,
	"application_id" text NOT NULL,
	"refund_id" text NOT NULL,
	"movement_id" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "billing_refund_amount_check" CHECK (amount_minor > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_refund_refund_application_uq" ON "billing_refund" USING btree ("refund_id","application_id");--> statement-breakpoint
CREATE INDEX "billing_refund_invoice_idx" ON "billing_refund" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "billing_refund_application_idx" ON "billing_refund" USING btree ("application_id");--> statement-breakpoint
CREATE TABLE "invoice_adjustment" (
	"id" text PRIMARY KEY NOT NULL,
	"invoice_id" text NOT NULL,
	"source_key" text NOT NULL,
	"number" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"reason" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "invoice_adjustment_amount_check" CHECK (amount_minor <> 0),
	CONSTRAINT "invoice_adjustment_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_adjustment_source_key_uq" ON "invoice_adjustment" USING btree ("source_key");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_adjustment_number_uq" ON "invoice_adjustment" USING btree ("number");--> statement-breakpoint
CREATE INDEX "invoice_adjustment_invoice_idx" ON "invoice_adjustment" USING btree ("invoice_id");--> statement-breakpoint
CREATE TABLE "invoice_reminder" (
	"id" text PRIMARY KEY NOT NULL,
	"invoice_id" text NOT NULL,
	"source_key" text NOT NULL,
	"scheduled_for" bigint NOT NULL,
	"state" text DEFAULT 'scheduled' NOT NULL,
	"note" text,
	"sent_at" bigint,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "invoice_reminder_state_check" CHECK (state in ('scheduled', 'sent', 'cancelled')),
	CONSTRAINT "invoice_reminder_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_reminder_source_key_uq" ON "invoice_reminder" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "invoice_reminder_invoice_state_idx" ON "invoice_reminder" USING btree ("invoice_id","state");--> statement-breakpoint
CREATE INDEX "invoice_reminder_schedule_idx" ON "invoice_reminder" USING btree ("state","scheduled_for");--> statement-breakpoint
ALTER TABLE "billing_refund" ADD CONSTRAINT "billing_refund_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_refund" ADD CONSTRAINT "billing_refund_application_id_invoice_application_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."invoice_application"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_adjustment" ADD CONSTRAINT "invoice_adjustment_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_reminder" ADD CONSTRAINT "invoice_reminder_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE cascade ON UPDATE no action;
