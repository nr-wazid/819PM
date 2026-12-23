CREATE TABLE "payment" (
	"id" text PRIMARY KEY NOT NULL,
	"source_key" text NOT NULL,
	"purpose" text NOT NULL,
	"pricing_version" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"checkout_token_hash" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"reconciliation_reason" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "payment_amount_check" CHECK (amount_minor > 0),
	CONSTRAINT "payment_state_check" CHECK (state in ('pending', 'requires_action', 'settled', 'partially_refunded', 'refunded', 'failed', 'unknown', 'disputed', 'late')),
	CONSTRAINT "payment_version_check" CHECK (version > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_source_key_uq" ON "payment" USING btree ("source_key");--> statement-breakpoint
CREATE INDEX "payment_state_idx" ON "payment" USING btree ("state");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_checkout_token_uq" ON "payment" USING btree ("checkout_token_hash");--> statement-breakpoint
CREATE TABLE "payment_attempt_ref" (
	"id" text PRIMARY KEY NOT NULL,
	"payment_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"key" text NOT NULL,
	"provider_ref" text,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_attempt_ref_key_uq" ON "payment_attempt_ref" USING btree ("key");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_attempt_ref_provider_uq" ON "payment_attempt_ref" USING btree ("connection_id","provider_ref");--> statement-breakpoint
CREATE INDEX "payment_attempt_ref_payment_idx" ON "payment_attempt_ref" USING btree ("payment_id");--> statement-breakpoint
CREATE TABLE "payment_movement" (
	"id" text PRIMARY KEY NOT NULL,
	"payment_id" text NOT NULL,
	"external_key" text NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"posted_at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "payment_movement_kind_check" CHECK (kind in ('charge', 'refund')),
	CONSTRAINT "payment_movement_amount_check" CHECK ((kind = 'charge' AND amount_minor > 0) OR (kind = 'refund' AND amount_minor < 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_movement_external_key_uq" ON "payment_movement" USING btree ("external_key");--> statement-breakpoint
CREATE INDEX "payment_movement_payment_idx" ON "payment_movement" USING btree ("payment_id");--> statement-breakpoint
CREATE TABLE "payment_refund" (
	"id" text PRIMARY KEY NOT NULL,
	"payment_id" text NOT NULL,
	"request_key" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "payment_refund_amount_check" CHECK (amount_minor > 0),
	CONSTRAINT "payment_refund_state_check" CHECK (state in ('pending', 'succeeded', 'failed', 'cancelled')),
	CONSTRAINT "payment_refund_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_refund_request_uq" ON "payment_refund" USING btree ("payment_id","request_key");--> statement-breakpoint
CREATE INDEX "payment_refund_payment_idx" ON "payment_refund" USING btree ("payment_id");--> statement-breakpoint
ALTER TABLE "payment_attempt_ref" ADD CONSTRAINT "payment_attempt_ref_payment_id_payment_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt_ref" ADD CONSTRAINT "payment_attempt_ref_connection_id_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connection"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_movement" ADD CONSTRAINT "payment_movement_payment_id_payment_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refund" ADD CONSTRAINT "payment_refund_payment_id_payment_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payment"("id") ON DELETE cascade ON UPDATE no action;
