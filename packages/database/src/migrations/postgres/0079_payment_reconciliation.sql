CREATE TABLE "payment_provider_event" (
	"id" text PRIMARY KEY NOT NULL,
	"payment_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"state" text DEFAULT 'deferred' NOT NULL,
	"received_at" bigint NOT NULL,
	"applied_at" bigint,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "payment_provider_event_state_check" CHECK (state in ('deferred', 'applied', 'failed')),
	CONSTRAINT "payment_provider_event_type_check" CHECK (type in ('payment.settled', 'refund.succeeded', 'dispute.opened', 'dispute.resolved')),
	CONSTRAINT "payment_provider_event_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_provider_event_provider_uq" ON "payment_provider_event" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "payment_provider_event_payment_state_idx" ON "payment_provider_event" USING btree ("payment_id","state");--> statement-breakpoint
CREATE TABLE "payment_dispute" (
	"id" text PRIMARY KEY NOT NULL,
	"payment_id" text NOT NULL,
	"provider_dispute_id" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"state" text DEFAULT 'opened' NOT NULL,
	"reason" text,
	"opened_at" bigint NOT NULL,
	"resolved_at" bigint,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "payment_dispute_amount_check" CHECK (amount_minor > 0),
	CONSTRAINT "payment_dispute_state_check" CHECK (state in ('opened', 'won', 'lost')),
	CONSTRAINT "payment_dispute_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "payment_dispute_provider_uq" ON "payment_dispute" USING btree ("payment_id","provider_dispute_id");--> statement-breakpoint
CREATE INDEX "payment_dispute_payment_state_idx" ON "payment_dispute" USING btree ("payment_id","state");--> statement-breakpoint
ALTER TABLE "payment_provider_event" ADD CONSTRAINT "payment_provider_event_payment_id_payment_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_dispute" ADD CONSTRAINT "payment_dispute_payment_id_payment_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payment"("id") ON DELETE cascade ON UPDATE no action;
