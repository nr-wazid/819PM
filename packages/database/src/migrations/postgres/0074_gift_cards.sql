CREATE TABLE "gift_card" (
	"id" text PRIMARY KEY NOT NULL,
	"lookup_digest" text NOT NULL,
	"suffix" text NOT NULL,
	"currency" text NOT NULL,
	"expires_at" bigint,
	"state" text DEFAULT 'active' NOT NULL,
	"source_key" text NOT NULL,
	"funding_kind" text NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "gift_card_state_check" CHECK (state in ('active', 'empty', 'expired', 'revoked')),
	CONSTRAINT "gift_card_funding_check" CHECK (funding_kind in ('verified_movement', 'adjustment')),
	CONSTRAINT "gift_card_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "gift_card_lookup_digest_uq" ON "gift_card" USING btree ("lookup_digest");--> statement-breakpoint
CREATE UNIQUE INDEX "gift_card_source_key_uq" ON "gift_card" USING btree ("source_key");--> statement-breakpoint
CREATE TABLE "gift_card_entry" (
	"id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"delta" bigint NOT NULL,
	"reference" text NOT NULL,
	"kind" text NOT NULL,
	"at" bigint NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "gift_card_entry_delta_check" CHECK (delta <> 0),
	CONSTRAINT "gift_card_entry_kind_check" CHECK (kind in ('credit', 'debit', 'reversal'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "gift_card_entry_card_reference_uq" ON "gift_card_entry" USING btree ("card_id","reference");--> statement-breakpoint
CREATE INDEX "gift_card_entry_card_idx" ON "gift_card_entry" USING btree ("card_id");--> statement-breakpoint
CREATE TABLE "gift_card_hold" (
	"id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"order_key" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"expires_at" bigint NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "gift_card_hold_amount_check" CHECK (amount_minor > 0),
	CONSTRAINT "gift_card_hold_state_check" CHECK (state in ('active', 'captured', 'released', 'expired')),
	CONSTRAINT "gift_card_hold_revision_check" CHECK (revision > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "gift_card_hold_card_order_uq" ON "gift_card_hold" USING btree ("card_id","order_key");--> statement-breakpoint
CREATE INDEX "gift_card_hold_card_state_idx" ON "gift_card_hold" USING btree ("card_id","state");--> statement-breakpoint
ALTER TABLE "gift_card_entry" ADD CONSTRAINT "gift_card_entry_card_id_gift_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."gift_card"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_card_hold" ADD CONSTRAINT "gift_card_hold_card_id_gift_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."gift_card"("id") ON DELETE no action ON UPDATE no action;
